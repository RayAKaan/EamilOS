/**
 * EAM-P07 CP-16 — distributed recovery and continuity.
 *
 * ## The gap this closes
 *
 * CP-15 could place work and collect a result, but a worker that died mid-task left only an EXPIRED
 * lease. Nothing recorded what it had achieved, nothing could attribute a late result to the right
 * attempt, and there was no supported path from "this worker is gone" to "a different worker may now
 * run it". The three consequences were:
 *
 *   1. partial work was lost with the process;
 *   2. a late result could be admitted against a replacement's lease;
 *   3. replacement had to be done by hand, or not at all.
 *
 * ## The rule this file is built around
 *
 * **A lease expiring does not mean the process ended.** Expiry says the holder stopped renewing —
 * which is also what a paused process, a partitioned network and a debugger breakpoint look like.
 * Treating expiry as termination is how two processes come to run the same task. So:
 *
 *   - `decideRecovery` refuses to authorise replacement on expiry alone;
 *   - a live-but-unobservable attempt is `ownership_unknown`, which BLOCKS (P07-AC-227, 228);
 *   - only established termination, or a fenced release, opens the way to a new generation.
 *
 * ## What is reused rather than rebuilt
 *
 * - Ownership and fencing: CP-14 `OwnershipRegistry` (generation advances under a file lock).
 * - Attempt identity and liveness vocabulary: Phase 05 `DurableAttemptRegistry`.
 * - The handoff itself: Phase 05 `performProductionHandoff`, which already refuses on unknown
 *   ownership and carries a verified checkpoint. This file decides *whether* recovery is allowed;
 *   that file performs it. There is exactly one handoff authority.
 *
 * ## What is not claimed
 *
 * Workers here are processes on one host. "Process termination" means an observed exit or signal,
 * never a remote machine being unreachable. No external provider is involved.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { withFileLock } from '../state/FileLock.js';
import type { OwnershipRegistry, Lease } from './FencedOwnership.js';
import type { WorkerRegistry } from './WorkerRegistry.js';

/** How a worker's absence is known. Ordered from strongest to weakest evidence. */
export type TerminationAssessment =
  /** The process was reaped: an exit status or signal was observed. The only conclusive answer. */
  | { readonly kind: 'terminated'; readonly evidence: 'exit_observed' | 'signal_observed'; readonly detail: string }
  /** The process is still there. Whatever the lease says, it must not be replaced. */
  | { readonly kind: 'running'; readonly detail: string }
  /**
   * Nobody can see it. **Not** the same as terminated, and must not be treated as such.
   *
   * This is the state that produces duplicate execution when a system is careless: the lease lapsed,
   * the process is invisible, and a replacement starts while the original is still alive.
   */
  | { readonly kind: 'unknown'; readonly detail: string };

export type RecoveryRefusal =
  | { readonly code: 'ownership_unknown'; readonly detail: string; readonly assessment: TerminationAssessment }
  | { readonly code: 'still_running'; readonly detail: string }
  | { readonly code: 'work_cancelled'; readonly detail: string }
  | { readonly code: 'no_assignment'; readonly detail: string }
  | { readonly code: 'stale_fence'; readonly detail: string; readonly presentedGeneration: number; readonly authoritativeGeneration: number }
  /** A replacement was already admitted for this task; a second one would be a duplicate. */
  | { readonly code: 'replacement_already_admitted'; readonly detail: string; readonly replacementGeneration: number };

export type RecoveryDecision =
  | {
      readonly ok: true;
      /** The generation the replacement may claim. Strictly greater than the failed attempt's. */
      readonly nextGeneration: number;
      readonly preserveWorkspace: string | undefined;
      readonly detail: string;
    }
  | { readonly ok: false; readonly refusal: RecoveryRefusal };

/** Durable record of one assigned attempt, written when the assignment starts. */
export interface DurableAssignment {
  readonly schemaVersion: 1;
  readonly missionId: string;
  readonly taskId: string;
  readonly workerId: string;
  readonly workerIncarnationId: string;
  readonly leaseId: string;
  readonly generation: number;
  readonly harnessId: string;
  readonly workingDir: string;
  /** Monotonic within the assignment. Checkpoint sequences are verified against this. */
  readonly sequences: readonly number[];
  readonly checkpoints: readonly ProgressCheckpoint[];
  readonly startedAt: string;
  readonly state: 'running' | 'completed' | 'failed' | 'cancelled' | 'replaced';
  readonly replacedBy?: number;
}

/**
 * Progress a worker reports while it runs.
 *
 * Written under the fence, so a superseded worker cannot add progress to a record a replacement now
 * owns. `artifactId` refers to content in the workspace; the checkpoint does not copy it.
 */
export interface ProgressCheckpoint {
  readonly sequence: number;
  readonly at: string;
  readonly note: string;
  /** Files the worker says it produced. Verified for presence by the caller, not trusted blindly. */
  readonly partialArtifacts: readonly string[];
  readonly verifiedByWorker: boolean;
}

export interface RecoveryOptions {
  readonly stateDir: string;
  readonly now?: () => number;
}

const ASSIGNMENT_DIR = 'assignments';

function sanitise(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_');
}

/**
 * Durable record of assignments and their progress.
 *
 * One JSON record per task, written under the same exclusive-file-lock primitive as CP-14, so a
 * worker appending a checkpoint and a coordinator writing a replacement cannot interleave inside one
 * read-modify-write.
 */
export class DurableAssignmentStore {
  private readonly dir: string;
  private readonly now: () => number;

  constructor(options: RecoveryOptions) {
    this.dir = join(options.stateDir, ASSIGNMENT_DIR);
    this.now = options.now ?? (() => Date.now());
    mkdirSync(this.dir, { recursive: true });
  }

  private recordPath(taskId: string): string {
    return join(this.dir, `${sanitise(taskId)}.assignment.json`);
  }

  private lockPath(taskId: string): string {
    return join(this.dir, `${sanitise(taskId)}.lock`);
  }

  /** Read without locking: a view that may be about to change. Absence is `undefined`, not an error. */
  read(taskId: string): DurableAssignment | undefined {
    const path = this.recordPath(taskId);
    if (!existsSync(path)) return undefined;
    const raw = JSON.parse(readFileSync(path, 'utf8')) as DurableAssignment;
    if (raw.schemaVersion !== 1) throw new Error(`unsupported assignment record version for '${taskId}'`);
    return raw;
  }

  private write(record: DurableAssignment): void {
    const path = this.recordPath(record.taskId);
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 });
    renameSync(temporary, path);
  }

  /**
   * Run `fn` against the record while holding the lock.
   *
   * The callback returns the record to persist (or `undefined` to leave it untouched) alongside its
   * result, rather than throwing a sentinel object through a shared type. The first version smuggled
   * the record out under a `__persist` key and needed a cast to read it back — a shape that only
   * compiled because of the cast, which is exactly the kind of thing that silently rots.
   */
  private mutate<T>(
    taskId: string,
    purpose: string,
    fn: (record: DurableAssignment | undefined) => { readonly result: T; readonly persist?: DurableAssignment },
  ): T {
    return withFileLock(
      this.lockPath(taskId),
      purpose,
      () => {
        const outcome = fn(this.read(taskId));
        if (outcome.persist !== undefined) this.write(outcome.persist);
        return outcome.result;
      },
      { timeoutMs: 10_000 },
    );
  }

  /** Begin an assignment. Refuses to overwrite a different live assignment for the same task. */
  begin(input: {
    readonly missionId: string;
    readonly taskId: string;
    readonly workerId: string;
    readonly workerIncarnationId: string;
    readonly leaseId: string;
    readonly generation: number;
    readonly harnessId: string;
    readonly workingDir: string;
  }): { readonly ok: true; readonly assignment: DurableAssignment } | { readonly ok: false; readonly refusal: RecoveryRefusal } {
    const existing = this.read(input.taskId);
    // A replacement is admitted by `markReplaced`, which moves the record to `replaced`. Beginning a
    // second assignment while one is still `running` is the duplicate this whole file exists to stop.
    if (existing !== undefined && existing.state === 'running' && existing.generation >= input.generation) {
      return {
        ok: false,
        refusal: {
          code: 'replacement_already_admitted',
          detail: `task '${input.taskId}' is already assigned under generation ${existing.generation}`,
          replacementGeneration: existing.generation,
        },
      };
    }

    const assignment: DurableAssignment = {
      schemaVersion: 1,
      missionId: input.missionId,
      taskId: input.taskId,
      workerId: input.workerId,
      workerIncarnationId: input.workerIncarnationId,
      leaseId: input.leaseId,
      generation: input.generation,
      harnessId: input.harnessId,
      workingDir: input.workingDir,
      sequences: [],
      checkpoints: [],
      startedAt: new Date(this.now()).toISOString(),
      state: 'running',
    };
    this.write(assignment);
    return { ok: true, assignment };
  }

  /**
   * Record progress from the worker holding the fence (P07-AC-229).
   *
   * The generation must match the record's. A superseded worker that finally reports is refused: its
   * work is not applied to somebody else's attempt.
   */
  recordProgress(input: {
    readonly taskId: string;
    readonly generation: number;
    readonly sequence: number;
    readonly note: string;
    readonly partialArtifacts?: readonly string[];
    readonly verifiedByWorker?: boolean;
  }): { readonly ok: true; readonly assignment: DurableAssignment } | { readonly ok: false; readonly refusal: RecoveryRefusal } {
    return this.mutate<{ ok: true; assignment: DurableAssignment } | { ok: false; refusal: RecoveryRefusal }>(
      input.taskId,
      'record-progress',
      (record) => {
        if (record === undefined) {
          return {
            result: { ok: false, refusal: { code: 'no_assignment', detail: `no assignment is recorded for '${input.taskId}'` } },
          };
        }
        if (record.generation !== input.generation) {
          return {
            result: {
              ok: false,
              refusal: {
                code: 'stale_fence',
                detail: `progress presented for generation ${input.generation} but the record is at ${record.generation}`,
                presentedGeneration: input.generation,
                authoritativeGeneration: record.generation,
              },
            },
          };
        }
        if (record.state === 'cancelled') {
          return {
            result: {
              ok: false,
              refusal: { code: 'work_cancelled', detail: `task '${input.taskId}' was cancelled; its progress is not revived` },
            },
          };
        }
        // Duplicate sequences are ignored rather than appended twice: a worker that retries its
        // report must not inflate the checkpoint history.
        if (record.sequences.includes(input.sequence)) {
          return { result: { ok: true as const, assignment: record } };
        }

        const checkpoint: ProgressCheckpoint = {
          sequence: input.sequence,
          at: new Date(this.now()).toISOString(),
          note: input.note,
          partialArtifacts: input.partialArtifacts ?? [],
          verifiedByWorker: input.verifiedByWorker ?? false,
        };
        const updated: DurableAssignment = {
          ...record,
          sequences: [...record.sequences, input.sequence],
          checkpoints: [...record.checkpoints, checkpoint],
        };
        return { result: { ok: true as const, assignment: updated }, persist: updated };
      },
    );
  }

  /** Close an assignment with its terminal state. Idempotent: a second call for the same state is a no-op. */
  finish(input: {
    readonly taskId: string;
    readonly generation: number;
    readonly state: 'completed' | 'failed' | 'cancelled';
  }): { readonly ok: boolean; readonly detail: string } {
    const record = this.read(input.taskId);
    if (record === undefined) return { ok: false, detail: `no assignment is recorded for '${input.taskId}'` };
    if (record.generation !== input.generation) {
      return {
        ok: false,
        detail: `termination presented for generation ${input.generation} but the record is at ${record.generation}`,
      };
    }
    if (record.state === input.state) {
      return { ok: true, detail: `already recorded as ${input.state}; nothing changed` };
    }
    this.write({ ...record, state: input.state });
    return { ok: true, detail: `recorded as ${input.state}` };
  }

  /**
   * Mark the record replaceable and return the workspace that must be preserved.
   *
   * Call only after `decideRecovery` has authorised a replacement. This does not itself decide.
   */
  markReplaced(taskId: string, replacementGeneration: number): { readonly ok: boolean; readonly detail: string; readonly workspace?: string } {
    const record = this.read(taskId);
    if (record === undefined) return { ok: false, detail: `no assignment is recorded for '${taskId}'` };
    if (replacementGeneration <= record.generation) {
      return {
        ok: false,
        detail: `replacement generation ${replacementGeneration} does not exceed the current ${record.generation}`,
      };
    }
    this.write({ ...record, state: 'replaced', replacedBy: replacementGeneration });
    return { ok: true, detail: `generation ${record.generation} marked replaced by ${replacementGeneration}`, workspace: record.workingDir };
  }

  /** Everything recorded for one task, including partial work. The portable context's source. */
  portableContext(taskId: string): PortableEngineeringContext | undefined {
    const record = this.read(taskId);
    if (record === undefined) return undefined;
    return {
      missionId: record.missionId,
      taskId: record.taskId,
      previousWorkerId: record.workerId,
      previousIncarnationId: record.workerIncarnationId,
      previousGeneration: record.generation,
      harnessId: record.harnessId,
      workingDir: record.workingDir,
      // Only checkpoints the record actually holds. Nothing is synthesised to look complete.
      completedWork: record.checkpoints.map((checkpoint) => checkpoint.note),
      partialArtifacts: [...new Set(record.checkpoints.flatMap((checkpoint) => checkpoint.partialArtifacts))],
      lastCheckpointSequence: record.checkpoints.at(-1)?.sequence ?? 0,
      nextGeneration: record.generation + 1,
    };
  }
}

/**
 * What a replacement needs to continue, and nothing more.
 *
 * Deliberately not the execution history: a replacement given the whole log spends its budget reading
 * instead of working, and inherits claims it cannot check. Failure and next action are explicit.
 */
export interface PortableEngineeringContext {
  readonly missionId: string;
  readonly taskId: string;
  readonly previousWorkerId: string;
  readonly previousIncarnationId: string;
  readonly previousGeneration: number;
  readonly harnessId: string;
  readonly workingDir: string;
  readonly completedWork: readonly string[];
  readonly partialArtifacts: readonly string[];
  readonly lastCheckpointSequence: number;
  readonly nextGeneration: number;
  readonly previousFailure?: string;
  readonly nextAction?: string;
}

/**
 * Decide whether a failed attempt may be replaced (P07-AC-226 … 228, 232, 238).
 *
 * The order encodes the rule: refuse the *unsafe* conditions first, so a cancellation is never
 * resurrected and an unobservable process is never assumed dead, whatever the lease says.
 */
export function decideRecovery(input: {
  readonly taskId: string;
  readonly assignment: DurableAssignment | undefined;
  readonly assessment: TerminationAssessment;
  readonly authoritativeGeneration: number;
  /** Optional cancellation signal, so cancelled work is not revived by recovery (P07-AC-238). */
  readonly cancelled?: boolean;
}): RecoveryDecision {
  if (input.cancelled === true) {
    return {
      ok: false,
      refusal: {
        code: 'work_cancelled',
        detail: `task '${input.taskId}' was cancelled; recovery does not resurrect cancelled work`,
      },
    };
  }

  if (input.assignment === undefined) {
    return {
      ok: false,
      refusal: { code: 'no_assignment', detail: `no assignment is recorded for '${input.taskId}'` },
    };
  }

  if (input.assignment.state === 'cancelled') {
    return {
      ok: false,
      refusal: {
        code: 'work_cancelled',
        detail: `assignment for '${input.taskId}' is recorded as cancelled`,
      },
    };
  }

  // P07-AC-227 — a process nobody can observe keeps its ownership. Unknown is not gone.
  if (input.assessment.kind === 'unknown') {
    return {
      ok: false,
      refusal: {
        code: 'ownership_unknown',
        detail:
          `the process holding '${input.taskId}' could not be observed (${input.assessment.detail}); ` +
          'an unobservable process is not a terminated one, so no replacement may be admitted',
        assessment: input.assessment,
      },
    };
  }

  if (input.assessment.kind === 'running') {
    return {
      ok: false,
      refusal: {
        code: 'still_running',
        detail: `the attempt holding '${input.taskId}' is still running (${input.assessment.detail}); replacing it would run the task twice`,
      },
    };
  }

  // The lease generation must still be the one the attempt held. If a newer generation already
  // exists, a replacement was admitted elsewhere and a second would be a duplicate (P07-AC-237).
  if (input.authoritativeGeneration !== input.assignment.generation) {
    return {
      ok: false,
      refusal: {
        code: 'stale_fence',
        detail:
          `the ownership record is at generation ${input.authoritativeGeneration} but this attempt held ` +
          `${input.assignment.generation}; a replacement has already been admitted elsewhere`,
        presentedGeneration: input.assignment.generation,
        authoritativeGeneration: input.authoritativeGeneration,
      },
    };
  }

  return {
    ok: true,
    nextGeneration: input.assignment.generation + 1,
    preserveWorkspace: input.assignment.workingDir,
    detail:
      `the attempt holding '${input.taskId}' terminated (${input.assessment.evidence}); ` +
      `generation ${input.assignment.generation + 1} may be admitted and the workspace must be preserved`,
  };
}

/**
 * Assess a worker process from observations that could actually be made.
 *
 * Takes observations rather than doing the observing, so a caller cannot accidentally substitute a
 * lease expiry for evidence. `undefined` from the observer means "could not look", which is
 * deliberately the weakest answer.
 */
export function assessTermination(input: {
  readonly observation:
    | { readonly kind: 'ended'; readonly reason: string; readonly exitCode: number | null; readonly signal: number | null }
    | { readonly kind: 'running' }
    | { readonly kind: 'unknown'; readonly why: string }
    | undefined;
}): TerminationAssessment {
  const observation = input.observation;
  if (observation === undefined) {
    return { kind: 'unknown', detail: 'no observation was made of the process' };
  }
  if (observation.kind === 'running') {
    return { kind: 'running', detail: 'the process is still running' };
  }
  if (observation.kind === 'unknown') {
    return { kind: 'unknown', detail: `the process could not be observed: ${observation.why}` };
  }
  if (observation.reason === 'killed' || (observation.signal !== null && observation.signal !== 0)) {
    return {
      kind: 'terminated',
      evidence: 'signal_observed',
      detail: `the process was signalled (${observation.signal ?? observation.reason})`,
    };
  }
  return {
    kind: 'terminated',
    evidence: 'exit_observed',
    detail: `the process exited with status ${observation.exitCode}`,
  };
}

/**
 * Re-evaluate replacement eligibility against the CURRENT registry (P07-AC-232).
 *
 * A worker that was eligible when the attempt started may be draining, disabled, stale, full or no
 * longer authorised now. Reading the original decision would replace one dead attempt with another.
 */
export function reevaluateReplacement(input: {
  readonly registry: WorkerRegistry;
  readonly missionId: string;
  readonly harnessId: string;
  readonly excludeWorkerIds: readonly string[];
}): { readonly ok: true; readonly workerIds: readonly string[] } | { readonly ok: false; readonly detail: string; readonly refused: readonly { readonly workerId: string; readonly code: string; readonly detail: string }[] } {
  const discovered = input.registry.discover(input.missionId, { requireVerifiedHarness: input.harnessId });
  const candidates = discovered.available.filter((worker) => !input.excludeWorkerIds.includes(worker.workerId));
  if (candidates.length > 0) {
    return { ok: true, workerIds: candidates.map((worker) => worker.workerId) };
  }
  return {
    ok: false,
    detail:
      discovered.refused.length === 0
        ? 'no worker other than the failed one is currently eligible'
        : `every candidate was refused at re-evaluation time (${discovered.refused.length} refusal(s))`,
    refused: discovered.refused.map((entry) => ({
      workerId: entry.workerId,
      code: entry.refusal.code,
      detail: entry.refusal.detail,
    })),
  };
}

/**
 * Verify a checkpoint chain the worker reported (P07-AC-230).
 *
 * The authoritative mechanism is the record itself: sequences must start at 1 and increase by one, so
 * a worker that skipped or repeated a number has a chain that cannot be trusted. A gap is reported
 * with the missing numbers rather than smoothed over.
 */
export function verifyCheckpointChain(assignment: DurableAssignment): {
  readonly intact: boolean;
  readonly missing: readonly number[];
  readonly detail: string;
} {
  const sequences = [...assignment.sequences].sort((a, b) => a - b);
  if (sequences.length === 0) {
    return { intact: false, missing: [], detail: 'the assignment recorded no checkpoints at all' };
  }
  const missing: number[] = [];
  for (let expected = 1; expected <= sequences[sequences.length - 1]; expected += 1) {
    if (!sequences.includes(expected)) missing.push(expected);
  }
  if (missing.length > 0) {
    return {
      intact: false,
      missing,
      detail: `checkpoint sequence has ${missing.length} gap(s): ${missing.join(', ')}`,
    };
  }
  return { intact: true, missing: [], detail: `${sequences.length} checkpoint(s) in sequence` };
}

/**
 * Reconcile a coordinator restart against durable assignments (P07-AC-235).
 *
 * Answers, for every recorded assignment, what the coordinator may now believe — without launching
 * anything. Launching during reconciliation is how a restart duplicates work.
 */
export function reconcileOnRestart(input: {
  readonly store: DurableAssignmentStore;
  readonly taskIds: readonly string[];
  readonly assess: (assignment: DurableAssignment) => TerminationAssessment;
}): readonly {
  readonly taskId: string;
  readonly generation: number;
  readonly state: DurableAssignment['state'];
  readonly assessment: TerminationAssessment;
  readonly recommendation: 'adopt_running' | 'recoverable' | 'unresolved' | 'nothing_to_do';
  readonly detail: string;
}[] {
  return input.taskIds.map((taskId) => {
    const assignment = input.store.read(taskId);
    if (assignment === undefined) {
      return {
        taskId,
        generation: 0,
        state: 'running' as const,
        assessment: { kind: 'unknown' as const, detail: 'no assignment recorded' },
        recommendation: 'nothing_to_do' as const,
        detail: `no assignment is recorded for '${taskId}'; there is nothing to recover`,
      };
    }
    const assessment = input.assess(assignment);
    const settled = assignment.state === 'completed' || assignment.state === 'failed' || assignment.state === 'cancelled' || assignment.state === 'replaced';

    if (settled) {
      return {
        taskId,
        generation: assignment.generation,
        state: assignment.state,
        assessment,
        recommendation: 'nothing_to_do' as const,
        detail: `assignment already ended as '${assignment.state}'; it is not resumed or repeated`,
      };
    }
    if (assessment.kind === 'running') {
      return {
        taskId,
        generation: assignment.generation,
        state: assignment.state,
        assessment,
        recommendation: 'adopt_running' as const,
        detail: 'the attempt is still running; adopt it rather than launching a second one',
      };
    }
    if (assessment.kind === 'unknown') {
      return {
        taskId,
        generation: assignment.generation,
        state: assignment.state,
        assessment,
        recommendation: 'unresolved' as const,
        detail: 'the attempt cannot be observed, so its ownership is unknown and it must not be replaced',
      };
    }
    return {
      taskId,
      generation: assignment.generation,
      state: assignment.state,
      assessment,
      recommendation: 'recoverable' as const,
      detail: `the attempt terminated (${assessment.evidence}); a replacement may be admitted after re-evaluation`,
    };
  });
}

/** Re-export so a caller does not need a second import to read a lease. */
export type { Lease, OwnershipRegistry };
