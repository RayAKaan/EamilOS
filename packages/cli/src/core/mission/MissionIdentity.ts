/**
 * EAM-P07 CP-01 §B.4 — stable mission identity.
 *
 * ## The defect this corrects
 *
 * `eamilos run` minted a fresh project id on every invocation. Measured: two consecutive runs in one
 * directory produced `tLEQ5E-…` and `rlfHYFc-…`. The durable ownership guard is keyed on mission id,
 * so **every invocation claimed a different mission and the guard could never refuse**.
 *
 * That is the worst shape a safety mechanism can take: correct, tested, wired, and inert. MD-007
 * §B.4 names it a Phase 07 prerequisite, and §B.7 makes stable ownership identity a gate on starting
 * scheduler work.
 *
 * ## What identity is, and is not
 *
 * §B.4 forbids identifying a mission solely by prompt text or solely by directory name. Both are
 * unstable in opposite directions:
 *
 * - **directory alone** — two unrelated objectives in one repo would merge into one mission;
 * - **prompt text alone** — a typo, a rephrase, or an improved description would mint a new mission
 *   and silently bypass ownership, which is the defect being fixed.
 *
 * So identity is the **triple** (workspace root, normalized objective, objective revision) and the
 * *decision* to reuse it is made explicitly and visibly, not by identifier generation.
 *
 * ## The six situations §B.4 requires distinguishing
 *
 * | Situation | Decision |
 * |---|---|
 * | new independent objective | `new_mission` |
 * | repeated invocation of an existing mission | `continue_existing` |
 * | task retry after a failure | `continue_existing` (the attempt changes, not the mission) |
 * | interrupted attempt recovery | `continue_existing` |
 * | explicit new mission, same objective text | `new_mission` (`--new-mission`) |
 * | user-authorised concurrent independent mission | `concurrent_mission` |
 *
 * The last two exist because reuse must never be *forced*: a user who wants a second attempt at the
 * same objective alongside the first is expressing a legitimate intent, and a system that silently
 * refused would be as wrong as one that silently merged.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export type MissionIdentityDecision =
  | 'new_mission'
  | 'continue_existing'
  | 'concurrent_mission';

export interface MissionIdentity {
  /** Workspace-anchored and objective-derived. Stable across invocations. */
  readonly missionId: string;
  readonly workspaceRoot: string;
  /** The normalized objective this identity was derived from — recorded, never used alone. */
  readonly objectiveDigest: string;
  readonly objectiveRevision: number;
  readonly decision: MissionIdentityDecision;
  readonly reasoning: string;
  readonly previouslySeen: boolean;
}

interface MissionRecord {
  missionId: string;
  workspaceRoot: string;
  objectiveDigest: string;
  objectiveRevision: number;
  objective: string;
  firstSeenAt: string;
  lastSeenAt: string;
  /** How many times an invocation has resolved to this identity. */
  invocations: number;
  /** Explicitly authorised concurrent runs, so they are never silently merged. */
  concurrentAuthorisations: number;
}

interface MissionIndex {
  schemaVersion: 1;
  missions: Record<string, MissionRecord>;
}

const INDEX_FILE = join('.eamilos', 'mission-identity.json');

/**
 * Normalize an objective for identity purposes.
 *
 * Case, surrounding whitespace and collapsed internal whitespace only. Nothing semantic: stemming,
 * synonym folding or stop-word removal would make two genuinely different objectives collide, and a
 * collision here merges two unrelated engineering jobs under one ownership record.
 */
export function normalizeObjective(goal: string): string {
  return goal.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function digestObjective(goal: string): string {
  return createHash('sha256').update(normalizeObjective(goal)).digest('hex').slice(0, 16);
}

/**
 * Derive the mission id.
 *
 * Deliberately a **pure function of workspace and objective**, not a per-invocation counter: an
 * identifier that changes on every call cannot be an ownership key, which is precisely the defect.
 */
export function deriveMissionId(workspaceRoot: string, goal: string): string {
  const root = resolve(workspaceRoot);
  return `m-${createHash('sha256').update(`${root}\u0000${digestObjective(goal)}`).digest('hex').slice(0, 16)}`;
}

function readIndex(workspaceRoot: string): MissionIndex {
  const path = join(resolve(workspaceRoot), INDEX_FILE);
  if (!existsSync(path)) return { schemaVersion: 1, missions: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as MissionIndex;
    if (parsed.schemaVersion !== 1 || typeof parsed.missions !== 'object') {
      return { schemaVersion: 1, missions: {} };
    }
    return parsed;
  } catch {
    // A corrupt index must not silently mint a new identity and bypass the guard. The caller is told;
    // the file is left in place rather than overwritten, so the damage remains inspectable.
    throw new Error(
      `mission identity index at ${path} is unreadable. Refusing to mint a new identity over it: ` +
        'doing so would silently bypass durable ownership for any mission already recorded there.',
    );
  }
}

function writeIndex(workspaceRoot: string, index: MissionIndex): void {
  const path = join(resolve(workspaceRoot), INDEX_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(index, null, 2), 'utf8');
}

export interface ResolveMissionIdentityInput {
  readonly workspaceRoot: string;
  readonly goal: string;
  readonly now?: string;
  /** User asked for a genuinely separate mission with the same objective. */
  readonly forceNewMission?: boolean;
  /** User authorised running alongside an existing mission on the same objective. */
  readonly allowConcurrent?: boolean;
}

/**
 * Resolve the mission identity for this invocation.
 *
 * Reads the durable index and decides explicitly. Never invents a fresh id to escape a conflict.
 */
export function resolveMissionIdentity(input: ResolveMissionIdentityInput): MissionIdentity {
  const workspaceRoot = resolve(input.workspaceRoot);
  const now = input.now ?? new Date().toISOString();
  const objectiveDigest = digestObjective(input.goal);
  const baseId = deriveMissionId(workspaceRoot, input.goal);
  const index = readIndex(workspaceRoot);

  const existing = index.missions[baseId];

  if (existing === undefined) {
    const record: MissionRecord = {
      missionId: baseId,
      workspaceRoot,
      objectiveDigest,
      objectiveRevision: 1,
      objective: input.goal,
      firstSeenAt: now,
      lastSeenAt: now,
      invocations: 1,
      concurrentAuthorisations: 0,
    };
    index.missions[baseId] = record;
    writeIndex(workspaceRoot, index);
    return {
      missionId: baseId,
      workspaceRoot,
      objectiveDigest,
      objectiveRevision: 1,
      decision: 'new_mission',
      reasoning: 'no mission with this workspace and objective is recorded; this is a new mission',
      previouslySeen: false,
    };
  }

  // --- Explicit user intent wins, but is recorded rather than anonymous ---

  if (input.forceNewMission === true) {
    // A revision, not a new random id: the relationship to the original stays visible.
    const revision = existing.objectiveRevision + 1;
    const record: MissionRecord = {
      ...existing,
      missionId: baseId,
      objectiveRevision: revision,
      lastSeenAt: now,
      invocations: existing.invocations + 1,
    };
    index.missions[baseId] = record;
    writeIndex(workspaceRoot, index);
    return {
      missionId: baseId,
      workspaceRoot,
      objectiveDigest,
      objectiveRevision: revision,
      decision: 'new_mission',
      reasoning:
        `an explicit new mission was requested for an objective already recorded (revision ${existing.objectiveRevision}); ` +
        `recorded as revision ${revision} of the same mission so the relationship is not lost`,
      previouslySeen: true,
    };
  }

  if (input.allowConcurrent === true) {
    index.missions[baseId] = {
      ...existing,
      lastSeenAt: now,
      invocations: existing.invocations + 1,
      concurrentAuthorisations: existing.concurrentAuthorisations + 1,
    };
    writeIndex(workspaceRoot, index);
    return {
      missionId: baseId,
      workspaceRoot,
      objectiveDigest,
      objectiveRevision: existing.objectiveRevision,
      decision: 'concurrent_mission',
      reasoning:
        'the user authorised a concurrent run of this mission; the shared mission identity and its ' +
        'ownership record are unchanged, so the attempt layer must distinguish the two attempts',
      previouslySeen: true,
    };
  }

  // --- Default: the same workspace and objective is the same mission ---

  index.missions[baseId] = {
    ...existing,
    lastSeenAt: now,
    invocations: existing.invocations + 1,
  };
  writeIndex(workspaceRoot, index);

  return {
    missionId: baseId,
    workspaceRoot,
    objectiveDigest,
    objectiveRevision: existing.objectiveRevision,
    decision: 'continue_existing',
    reasoning:
      `workspace '${workspaceRoot}' and this objective are already recorded as mission '${baseId}' ` +
      `(invocation ${existing.invocations + 1}, revision ${existing.objectiveRevision}); this invocation ` +
      'continues that mission rather than starting another',
    previouslySeen: true,
  };
}

// ---------------------------------------------------------------------------
// FD-006 §4 — one ownership record for both entry points
// ---------------------------------------------------------------------------

/**
 * Which product entry point is asking.
 *
 * The two are **different user experiences and the same ownership domain**. `eamilos run` executes one
 * objective now; `eamilos mission run` runs a mission with tasks. Neither may be able to launch work
 * that the other would refuse — otherwise "switch entry point" becomes a bypass, which FD-006 §4
 * item 3 requires demonstrating against.
 */
export type ExecutionEntryPoint = 'direct_run' | 'mission_run';

export interface OwnershipClaim {
  readonly accepted: boolean;
  readonly heldBy: string;
  /** Which record produced the answer. */
  readonly decidedBy: 'memory' | 'durable' | 'none';
  readonly refusal?: string;
  readonly detail: string;
}

interface OwnershipRecord {
  missionId: string;
  attemptId: string;
  entryPoint: ExecutionEntryPoint;
  attemptGeneration: number;
  claimedAt: string;
  /**
   * P07-D-12 — the identity of the process that took the claim.
   *
   * Without this the ownership record says *that* an attempt holds the mission but not *which process* is
   * running it, so a later liveness observation has nothing to observe and answers `unknown` forever. That
   * was the defect: the observation code was correct and the data it needed was never written. Absent for
   * claims written by older builds, which correctly degrades to `unknown` rather than to a guess.
   */
  processIdentity?: { pid: number; startTime?: string; bootId?: string; host?: string };
  /** Set only on an observed end. There is no "assumed ended". */
  endedAt?: string;
  endReason?: 'observed' | 'cancelled';
}

interface OwnershipIndex {
  schemaVersion: 1;
  claims: Record<string, OwnershipRecord>;
  generations: Record<string, number>;
}

const OWNERSHIP_FILE = join('.eamilos', 'mission-ownership.json');

function readOwnership(workspaceRoot: string): OwnershipIndex {
  const path = join(resolve(workspaceRoot), OWNERSHIP_FILE);
  if (!existsSync(path)) return { schemaVersion: 1, claims: {}, generations: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as OwnershipIndex;
    if (parsed.schemaVersion !== 1) throw new Error('bad schema');
    return parsed;
  } catch {
    throw new Error(
      `mission ownership record at ${path} is unreadable. Refusing to continue: minting a fresh ` +
        'claim over it would silently authorise a second process for a mission that may already ' +
        'have one running.',
    );
  }
}

function writeOwnership(workspaceRoot: string, index: OwnershipIndex): void {
  const path = join(resolve(workspaceRoot), OWNERSHIP_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(index, null, 2), 'utf8');
}

/**
 * Claim a mission for an attempt, from either entry point, under one rule.
 *
 * `livenessOf` is required for the same reason it is required in `claimMissionAttempt`: a caller that
 * cannot observe the previous attempt must say so, and then the claim is refused. There is no default
 * because the default would be the duplicate-execution assumption.
 *
 * Attempt **generation** increases monotonically per mission and never resets. §F: *"a task retry must
 * not reuse a stale attempt generation"*, and §Q.3 requires stale generation reports to be rejectable.
 * A generation that restarted at 1 after a restart would let a stale worker's report look current.
 */
export function claimMissionOwnership(input: {
  readonly workspaceRoot: string;
  readonly missionId: string;
  readonly attemptId: string;
  readonly entryPoint: ExecutionEntryPoint;
  readonly livenessOf: (previous: {
    attemptId: string;
    generation: number;
    /** The identity recorded when the claim was taken. Absent means the holder cannot be observed. */
    processIdentity?: { pid: number; startTime?: string; bootId?: string; host?: string };
  }) => 'live' | 'ended' | 'unknown';
  /**
   * The identity of the process taking this claim, recorded so a later invocation can observe it.
   *
   * Supplied by the caller rather than read here: which process is executing is known at the entry point
   * and inventing it here would be a second answer to the same question.
   */
  readonly processIdentity?: { pid: number; startTime?: string; bootId?: string; host?: string };
  readonly now?: string;
}): OwnershipClaim & { readonly generation: number } {
  const workspaceRoot = resolve(input.workspaceRoot);
  const now = input.now ?? new Date().toISOString();
  const index = readOwnership(workspaceRoot);
  const existing = index.claims[input.missionId];

  const nextGeneration = (index.generations[input.missionId] ?? 0) + 1;

  const accept = (why: string): OwnershipClaim & { generation: number } => {
    index.claims[input.missionId] = {
      missionId: input.missionId,
      attemptId: input.attemptId,
      entryPoint: input.entryPoint,
      attemptGeneration: nextGeneration,
      claimedAt: now,
      ...(input.processIdentity === undefined ? {} : { processIdentity: input.processIdentity }),
    };
    index.generations[input.missionId] = nextGeneration;
    writeOwnership(workspaceRoot, index);
    return { accepted: true, heldBy: input.attemptId, decidedBy: 'durable', generation: nextGeneration, detail: why };
  };

  if (existing === undefined || existing.endedAt !== undefined) {
    return accept(
      existing === undefined
        ? `mission '${input.missionId}' has no owner; claimed by '${input.attemptId}' via ${input.entryPoint}`
        : `previous attempt '${existing.attemptId}' was observed to end (${existing.endReason}); ` +
          `mission '${input.missionId}' claimed by '${input.attemptId}' via ${input.entryPoint}`,
    );
  }

  // Same attempt re-claiming is idempotent, not a duplicate.
  if (existing.attemptId === input.attemptId) {
    return {
      accepted: true,
      heldBy: input.attemptId,
      decidedBy: 'durable',
      generation: existing.attemptGeneration,
      detail: `attempt '${input.attemptId}' already owns mission '${input.missionId}'; the claim is idempotent`,
    };
  }

  const liveness = input.livenessOf({
    attemptId: existing.attemptId,
    generation: existing.attemptGeneration,
    ...(existing.processIdentity === undefined ? {} : { processIdentity: existing.processIdentity }),
  });

  if (liveness === 'unknown') {
    return {
      accepted: false,
      heldBy: existing.attemptId,
      decidedBy: 'durable',
      refusal: 'ownership_unknown',
      generation: existing.attemptGeneration,
      detail:
        `attempt '${existing.attemptId}' holds mission '${input.missionId}' (via ${existing.entryPoint}, ` +
        `generation ${existing.attemptGeneration}) and its liveness could not be observed. Unobserved is ` +
        `not ended: a replacement started now could run beside a live process (§G-24).`,
    };
  }

  if (liveness === 'live') {
    return {
      accepted: false,
      heldBy: existing.attemptId,
      decidedBy: 'durable',
      refusal: 'held_by_other_attempt',
      generation: existing.attemptGeneration,
      detail:
        `attempt '${existing.attemptId}' holds mission '${input.missionId}' and was OBSERVED LIVE ` +
        `(via ${existing.entryPoint}). A ${input.entryPoint} invocation cannot start beside it.`,
    };
  }

  // Observed ended: supersede, closing the prior record so no two claims remain open.
  return accept(
    `prior attempt '${existing.attemptId}' was OBSERVED to end; mission '${input.missionId}' claimed by ` +
      `'${input.attemptId}' via ${input.entryPoint} at generation ${nextGeneration}`,
  );
}

/** Close a claim because its process is no longer running it. Not a claim of success. */
export function closeMissionOwnership(input: {
  readonly workspaceRoot: string;
  readonly missionId: string;
  readonly attemptId: string;
  readonly reason: 'observed' | 'cancelled';
  readonly now?: string;
}): { readonly closed: boolean; readonly detail: string } {
  const workspaceRoot = resolve(input.workspaceRoot);
  const index = readOwnership(workspaceRoot);
  const existing = index.claims[input.missionId];

  if (existing === undefined) {
    return { closed: false, detail: `mission '${input.missionId}' has no ownership record to close` };
  }
  if (existing.attemptId !== input.attemptId) {
    // Closing someone else's claim would release authority we do not hold.
    return {
      closed: false,
      detail:
        `refusing to close: mission '${input.missionId}' is held by '${existing.attemptId}', not ` +
        `'${input.attemptId}'. Only the holder may end its own claim.`,
    };
  }

  index.claims[input.missionId] = {
    ...existing,
    endedAt: input.now ?? new Date().toISOString(),
    endReason: input.reason,
  };
  writeOwnership(workspaceRoot, index);
  return { closed: true, detail: `mission '${input.missionId}' claim by '${input.attemptId}' closed (${input.reason})` };
}

/** Current ownership of a mission, or nothing. Read-only. */
export function missionOwnership(workspaceRoot: string, missionId: string) {
  const record = readOwnership(resolve(workspaceRoot)).claims[missionId];
  if (record === undefined) return { owned: false as const };
  return {
    owned: record.endedAt === undefined,
    attemptId: record.attemptId,
    entryPoint: record.entryPoint,
    generation: record.attemptGeneration,
    ended: record.endedAt !== undefined,
    endReason: record.endReason,
  };
}
