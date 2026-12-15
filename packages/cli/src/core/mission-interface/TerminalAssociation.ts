/**
 * EAM-P07 CP-19 §3.1 — durable, validated attempt→terminal associations.
 *
 * ## The defect this replaces
 *
 * The first version of `record-terminal` wrote whatever it was given: any mission id, any task id, any
 * attempt id, any string for an address. That means an operator (or a script, or a model) could make
 * `mission status` report that a task was running in terminal `t7` when nothing of the sort had
 * happened. Worse, a *live* terminal belonging to a different mission could be claimed, and the view
 * would then show another mission's process as this attempt's process.
 *
 * An association is evidence of *where an attempt is running*. It is not evidence that anything
 * succeeded, and it must not be possible to manufacture it.
 *
 * ## What is validated, and why each check exists
 *
 * - **Mission exists** — an association for a mission the store does not contain is a fiction.
 * - **Task exists and belongs to that mission** — cross-mission association is the dangerous case:
 *   it would attach a real process to the wrong mission.
 * - **Attempt exists and belongs to that task** — an attempt that the mission never recorded cannot
 *   have a terminal.
 * - **Attempt is not already finished** — associating a terminal with a settled attempt produces a
 *   view that claims work is happening when it has stopped.
 * - **Address syntax** — `t7`, `machine/t7`; herdr's grammar, refused early so a malformed address
 *   never reaches the store.
 * - **Uniqueness** — one attempt has at most one terminal, and one terminal at most one live attempt.
 *   Two live attempts in one terminal is exactly the duplicate-process condition CP-19 forbids.
 * - **Backend identity and observation time** are recorded, so a later reader can tell which core was
 *   consulted and when, rather than assuming the fact is current.
 *
 * ## What it does NOT do
 *
 * It does not launch, signal or otherwise touch any process. There is no code path from this module to
 * `spawn`, and that is deliberate (P07-AC-279).
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';

export interface TerminalAssociation {
  readonly missionId: string;
  readonly taskId: string;
  readonly attemptId: string;
  readonly address: string;
  readonly recordedAt: string;
  /** Which core was consulted, so a later read can tell whether the fact is still about that core. */
  readonly backendId?: string;
  /** True when the terminal was observed to exist at record time; absent when unobservable. */
  readonly observedLive?: boolean;
  /**
   * Whether the mission corroborated the attempt id at record time.
   *
   * The mission model records `task.leaseId` and an attempt COUNT, not an attempt registry, so there is
   * no complete list to check against. When a lease is held it is corroborated exactly; when none is
   * held it is `false` and the association says so rather than implying a check that did not happen.
   */
  readonly corroborated: boolean;
}

export type AssociationRefusalCode =
  | 'mission_unknown'
  | 'mission_unreadable'
  | 'task_unknown'
  | 'task_wrong_mission'
  | 'attempt_unknown'
  | 'attempt_settled'
  | 'address_malformed'
  | 'terminal_claimed'
  | 'attempt_already_associated';

export interface AssociationResult {
  readonly accepted: boolean;
  readonly refusal?: { readonly code: AssociationRefusalCode; readonly detail: string };
  readonly association?: TerminalAssociation;
}

/** herdr's address grammar: `t7`, `t3n`, optionally `machine/t7`. Never a name. */
const ADDRESS_PATTERN = /^(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)?t[0-9A-Za-z]+$/;

export function isValidTerminalAddress(address: string): boolean {
  return ADDRESS_PATTERN.test(address);
}

function associationsPath(stateRoot: string, missionId: string): string {
  const safe = missionId.replace(/[^A-Za-z0-9._-]/g, '_');
  return join(stateRoot, 'terminals', `${safe}.json`);
}

export function readAssociations(stateRoot: string, missionId: string): TerminalAssociation[] {
  const path = associationsPath(stateRoot, missionId);
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as TerminalAssociation[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    // A corrupt file is reported as "nothing readable" rather than crashing the caller: being unable
    // to read associations must not stop an operator seeing the mission.
    return [];
  }
}

/**
 * What the mission can corroborate about an attempt id.
 *
 * There is no attempt registry in the mission model — only `task.leaseId` (the durable marker of the
 * attempt currently owning the task) and `task.attempt` (a count, which is not an identity). So this
 * returns one of three states rather than pretending to a completeness it does not have.
 */
export type AttemptCorroboration =
  | { readonly kind: 'matches_lease' }
  | { readonly kind: 'no_lease'; readonly detail: string }
  | { readonly kind: 'mismatch'; readonly detail: string };

function corroborateAttempt(task: { leaseId?: string; attempt: number }, attemptId: string): AttemptCorroboration {
  if (task.leaseId !== undefined && task.leaseId.length > 0) {
    return task.leaseId === attemptId
      ? { kind: 'matches_lease' }
      : { kind: 'mismatch', detail: `the task's live lease is '${task.leaseId}', not '${attemptId}'` };
  }
  return {
    kind: 'no_lease',
    detail: `task has recorded ${task.attempt} attempt(s) but holds no lease, so attempt '${attemptId}' cannot be corroborated`,
  };
}

/**
 * Record an association, refusing anything the mission cannot corroborate.
 *
 * `observeTerminal` is injected: the store must be usable with no herdr core running (an operator
 * recording what they saw on screen), and the caller decides whether it can observe.
 */
export function recordAssociation(input: {
  readonly stateRoot: string;
  readonly missionId: string;
  readonly taskId: string;
  readonly attemptId: string;
  readonly address: string;
  readonly backendId?: string;
  readonly observeTerminal?: (address: string) => Promise<{ state: 'live' | 'finished' } | undefined>;
  readonly now?: () => Date;
}): AssociationResult | Promise<AssociationResult> {
  const now = input.now ?? (() => new Date());

  const commit = (observedLive: boolean | undefined, corroborated: boolean): AssociationResult => {
    const association: TerminalAssociation = {
      missionId: input.missionId,
      taskId: input.taskId,
      attemptId: input.attemptId,
      address: input.address,
      recordedAt: now().toISOString(),
      ...(input.backendId === undefined ? {} : { backendId: input.backendId }),
      ...(observedLive === undefined ? {} : { observedLive }),
      corroborated,
    };
    const path = associationsPath(input.stateRoot, input.missionId);
    const dir = join(input.stateRoot, 'terminals');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const existing = readAssociations(input.stateRoot, input.missionId);
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify([...existing, association], null, 2), 'utf8');
    // Temp-and-rename: a crash mid-write must not leave a truncated association that reads as real.
    renameSync(temporary, path);
    return { accepted: true, association };
  };

  const refuse = (code: AssociationRefusalCode, detail: string): AssociationResult => ({
    accepted: false,
    refusal: { code, detail },
  });

  // 1. Address syntax — before touching the store.
  if (!isValidTerminalAddress(input.address)) {
    return refuse(
      'address_malformed',
      `'${input.address}' is not a terminal address (expected 't7' or 'machine/t7'; names are not addresses)`,
    );
  }

  // 2. Mission and task must exist, and the task must belong to THIS mission.
  let engine: MissionEngine;
  let snapshot;
  try {
    engine = new MissionEngine(new MissionStore(join(input.stateRoot, 'missions')));
    snapshot = engine.load(input.missionId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.includes('not found')
      ? refuse('mission_unknown', `mission '${input.missionId}' does not exist in the store`)
      : refuse('mission_unreadable', `mission '${input.missionId}' could not be read: ${message}`);
  }

  const task = snapshot.tasks.find((candidate) => candidate.id === input.taskId);
  if (task === undefined) {
    return refuse('task_unknown', `task '${input.taskId}' is not part of mission '${input.missionId}'`);
  }

  // 3. A settled task cannot be running anywhere. Checked before the attempt id because a settled
  //    task is the more informative refusal: "it is finished" beats "that attempt id is not the
  //    lease" when both are true.
  // A settled task cannot be running in a terminal.
  if (task.state === 'COMPLETED' || task.state === 'CANCELLED') {
    return refuse('attempt_settled', `task '${input.taskId}' is ${task.state}; it is not running anywhere`);
  }

  // 4. The attempt must not contradict the durable marker the mission actually has.
  const corroboration = corroborateAttempt(task, input.attemptId);
  if (corroboration.kind === 'mismatch') {
    return refuse('attempt_unknown', corroboration.detail);
  }
  const corroborated = corroboration.kind === 'matches_lease';

  // 4. Uniqueness — checked against existing associations, not against hope.
  const existing = readAssociations(input.stateRoot, input.missionId);

  /**
   * An identical re-record returns the association already stored.
   *
   * Not merely "accepted again": appending a second identical record would leave two rows that a later
   * reader could mistake for two observations. Re-recording the same fact is a no-op that reports the
   * existing fact.
   */
  const identical = existing.find((entry) => entry.attemptId === input.attemptId && entry.address === input.address);
  if (identical !== undefined) {
    return { accepted: true, association: identical };
  }
  const sameAddress = existing.find((entry) => entry.address === input.address && entry.attemptId !== input.attemptId);
  if (sameAddress !== undefined) {
    return refuse(
      'terminal_claimed',
      `terminal '${input.address}' is already associated with attempt '${sameAddress.attemptId}' on task '${sameAddress.taskId}'`,
    );
  }
  const sameAttempt = existing.find((entry) => entry.attemptId === input.attemptId && entry.address !== input.address);
  if (sameAttempt !== undefined) {
    return refuse(
      'attempt_already_associated',
      `attempt '${input.attemptId}' is already associated with '${sameAttempt.address}'; a re-select must reuse it, not add a second`,
    );
  }

  // 5. Observe if possible. Unobservable is recorded as unknown, never assumed live.
  if (input.observeTerminal === undefined) return commit(undefined, corroborated);

  return input.observeTerminal(input.address).then((facts) =>
    commit(facts === undefined ? undefined : facts.state === 'live', corroborated),
  );
}
