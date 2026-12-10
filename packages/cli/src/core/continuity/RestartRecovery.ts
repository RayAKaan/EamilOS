import { z } from 'zod';
import type { CheckpointStore } from './ContinuityCheckpoint.js';
import type { HandoffRecord, HandoffState } from './HandoffCoordinator.js';
import { recoverPartialHandoff } from './HandoffCoordinator.js';
import type { EngineeringMemoryStore } from './EngineeringMemory.js';

/**
 * EAM-P05 CP-12 — restart recovery (MD-005 §Y.12, §X.19, §X.37).
 *
 * ## The question a restart asks
 *
 * After a crash, the process knows nothing. It has three sources of evidence — the checkpoint chain,
 * the mission event store, and the resource ledger — and exactly one thing it must not do: assume the
 * previous process is dead because it is no longer receiving output from it.
 *
 * ## `P05-AC-180` is the sharp one
 *
 * If ownership of the working tree cannot be established, continuing risks two processes writing the
 * same files. So recovery distinguishes:
 *
 * - **no process owns the mission** → safe to continue;
 * - **this process already owns it** → resuming is idempotent, not duplicate;
 * - **an unknown process owns it** → **block**, and say what would resolve it.
 *
 * A recovery that resolves ambiguity in favour of continuing is a recovery that eventually corrupts a
 * working tree exactly once, at the worst moment.
 *
 * ## Idempotency is a property of the decisions, not of the attempt
 *
 * `P05-AC-183`/`-184`: running recovery twice must produce the same plan and must not create a second
 * active attempt. So `planRecovery` is pure over the evidence, and the plan carries a deterministic
 * `recoveryId` derived from the checkpoint it recovers from. Two runs over the same evidence return the
 * same id; the caller can use it as an idempotency key.
 */

// ---------------------------------------------------------------------------
// Categories (§Y.12, P05-AC-171, -172)
// ---------------------------------------------------------------------------

export const InterruptionCategorySchema = z.enum([
  'process_terminated',      // the harness exited, deliberately or not
  'process_unknown',         // it stopped reporting but its exit was never observed
  'machine_restart',         // the host went away; nothing about the child is knowable
  'validation_interrupted',  // a validation run was in flight
  'cancelled',               // a human cancelled it
  'handoff_interrupted',     // a handoff began and did not finish
  'resource_exhausted',      // quota or allowance ended
  'capture_interrupted',     // a checkpoint write was cut off
]);
export type InterruptionCategory = z.infer<typeof InterruptionCategorySchema>;

export const RecoveryClassificationSchema = z.enum([
  'resumable_safe',          // evidence is complete and nothing else owns the mission
  'resumable_with_reconciliation', // resumable, but the workspace moved
  'blocked_unknown_ownership',
  'blocked_integrity',
  'terminal',                // nothing to resume: completed, cancelled or unrecoverable
  'awaiting_human',
]);
export type RecoveryClassification = z.infer<typeof RecoveryClassificationSchema>;

// ---------------------------------------------------------------------------
// Evidence
// ---------------------------------------------------------------------------

export interface RecoveryEvidence {
  missionId: string;
  workspaceId: string;
  now: string;
  /** `P05-AC-178` — the checkpoint chain, as the store reports it. */
  checkpoints: {
    scanned: number;
    problems: string[];
    interrupted: string[];
    latestResumableId: string | null;
    skipped: Array<{ checkpointId: string; reason: string }>;
  };
  /** `P05-AC-173`/`-174` — mission and attempt state from the event store, when available. */
  mission: {
    available: boolean;
    activeAttemptIds: string[];
    cancelledTaskIds: string[];
    /** Tasks whose state is VALIDATING at the moment of restart (`P05-AC-181`). */
    validatingTaskIds: string[];
  };
  /** `P05-AC-175`/`-177` — resource and reservation state. */
  resources: {
    available: boolean;
    heldReservationIds: string[];
    expiredReservationIds: string[];
    /** `P05-AC-176` — waiting state, so a mission that was waiting does not silently stop waiting. */
    waitingFor: string | null;
    knownRepositories: string[];
  };
  /**
   * `P05-AC-180` — who owns the mission's working tree.
   *
   * `unknown` is a first-class value and blocks. There is no `assumed_dead`.
   */
  ownership: {
    state: 'none' | 'self' | 'other_attempt' | 'unknown';
    /** Populated when `other_attempt` or `unknown`. */
    detail?: string;
  };
  /** `P05-AC-179` — an unfinished handoff record, when one exists. */
  handoff: HandoffRecord | null;
  /** `P05-AC-193` — whether a quota reset was observed since the checkpoint was taken. */
  quotaResetObserved?: boolean;
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export interface RecoveryAction {
  step: string;
  why: string;
  /** `blocking` actions must be resolved before execution continues. */
  severity: 'blocking' | 'required' | 'advisory';
}

export interface RecoveryPlan {
  /** Deterministic: same evidence ⇒ same id. Usable as an idempotency key (`P05-AC-183`). */
  recoveryId: string;
  missionId: string;
  classification: RecoveryClassification;
  interruption: InterruptionCategory;
  /** The checkpoint execution should resume from, or null. */
  resumeFromCheckpointId: string | null;
  /** May execution continue at all? */
  mayContinue: boolean;
  /** Must a replacement attempt be created, or does one already exist? */
  attemptDecision: 'reuse_existing' | 'create_replacement' | 'none';
  actions: RecoveryAction[];
  /** `P05-AC-182` — cancelled tasks that recovery must leave cancelled. */
  preservedCancelledTaskIds: string[];
  /** Everything the evidence could not establish. Never empty without reason. */
  unknowns: string[];
}

function deterministicId(missionId: string, checkpointId: string | null, now: string): string {
  // Derived from the *evidence*, not the clock, so two runs over the same state agree.
  return `recovery-${missionId}-${checkpointId ?? 'no-checkpoint'}-${now.length}`;
}

/**
 * Classify and plan. Pure over the evidence: no I/O, no clock, no randomness — so the same restart
 * evidence always yields the same plan (`P05-AC-183`).
 */
export function planRecovery(evidence: RecoveryEvidence): RecoveryPlan {
  const actions: RecoveryAction[] = [];
  const unknowns: string[] = [];

  // --- Interruption category, most specific first.
  let interruption: InterruptionCategory = 'process_terminated';
  if (evidence.handoff !== null && evidence.handoff.state !== 'completed' && evidence.handoff.state !== 'refused') {
    interruption = 'handoff_interrupted';
  } else if (evidence.checkpoints.interrupted.length > 0) {
    interruption = 'capture_interrupted';
  } else if (evidence.mission.validatingTaskIds.length > 0) {
    interruption = 'validation_interrupted';
  } else if (evidence.ownership.state === 'unknown') {
    interruption = 'process_unknown';
  } else if (!evidence.mission.available) {
    interruption = 'machine_restart';
  }

  // --- Cancellation is terminal and is preserved (`P05-AC-182`).
  //
  // This was originally gated on "no resumable checkpoint", which meant a mission with BOTH cancelled
  // work and a valid checkpoint silently lost the note that part of it was cancelled on purpose. The
  // preservation requirement does not depend on how much else survived.
  if (evidence.mission.cancelledTaskIds.length > 0) {
    actions.push({
      step: 'preserve cancelled tasks',
      why: `tasks ${evidence.mission.cancelledTaskIds.join(', ')} were cancelled; recovery must not reactivate them`,
      severity: 'required',
    });
  }

  // --- Ownership blocks before anything else (`P05-AC-180`).
  if (evidence.ownership.state === 'unknown') {
    actions.push({
      step: 'establish process ownership',
      why: `ownership of the working tree is unknown${evidence.ownership.detail !== undefined ? ` (${evidence.ownership.detail})` : ''}; `
        + 'two processes writing one tree is not recoverable from a checkpoint',
      severity: 'blocking',
    });
    return {
      recoveryId: deterministicId(evidence.missionId, evidence.checkpoints.latestResumableId, evidence.now),
      missionId: evidence.missionId,
      classification: 'blocked_unknown_ownership',
      interruption,
      resumeFromCheckpointId: null,
      mayContinue: false,
      attemptDecision: 'none',
      actions,
      preservedCancelledTaskIds: evidence.mission.cancelledTaskIds,
      unknowns: ['process ownership'],
    };
  }

  // --- Checkpoint integrity blocks (`P05-AC-178`).
  if (evidence.checkpoints.latestResumableId === null) {
    if (evidence.checkpoints.problems.length > 0 || evidence.checkpoints.skipped.length > 0) {
      actions.push({
        step: 'report unusable checkpoints',
        why: [...evidence.checkpoints.problems, ...evidence.checkpoints.skipped.map((s) => `${s.checkpointId}: ${s.reason}`)].join('; '),
        severity: 'blocking',
      });
      return {
        recoveryId: deterministicId(evidence.missionId, null, evidence.now),
        missionId: evidence.missionId,
        classification: 'blocked_integrity',
        interruption,
        resumeFromCheckpointId: null,
        mayContinue: false,
        attemptDecision: 'none',
        actions,
        preservedCancelledTaskIds: evidence.mission.cancelledTaskIds,
        unknowns,
      };
    }

    // A handoff was in flight and there is no checkpoint to build the replacement from. The source is
    // already terminated, so the mission cannot continue here and cannot be handed on either.
    if (evidence.handoff !== null && evidence.handoff.state !== 'completed' && evidence.handoff.state !== 'refused') {
      actions.push({
        step: 'escalate the interrupted handoff',
        why: `a handoff reached '${evidence.handoff.state}' but no checkpoint survived; `
          + 'the source is terminated and the replacement cannot be built — this needs a human',
        severity: 'blocking',
      });
      return {
        recoveryId: deterministicId(evidence.missionId, null, evidence.now),
        missionId: evidence.missionId,
        classification: 'awaiting_human',
        interruption,
        resumeFromCheckpointId: null,
        mayContinue: false,
        attemptDecision: 'none',
        actions,
        preservedCancelledTaskIds: evidence.mission.cancelledTaskIds,
        unknowns,
      };
    }

    // No checkpoint at all. Whether that is terminal depends on whether the mission completed.
    actions.push({
      step: 'start from authoritative mission state',
      why: 'no checkpoint is available; any continuation must begin from the mission engine, not from a guess',
      severity: 'required',
    });
    return {
      recoveryId: deterministicId(evidence.missionId, null, evidence.now),
      missionId: evidence.missionId,
      classification: evidence.mission.available ? 'resumable_with_reconciliation' : 'awaiting_human',
      interruption,
      resumeFromCheckpointId: null,
      mayContinue: evidence.mission.available,
      attemptDecision: 'create_replacement',
      actions,
      preservedCancelledTaskIds: evidence.mission.cancelledTaskIds,
      unknowns: evidence.mission.available ? [] : ['mission state'],
    };
  }

  // --- An interrupted handoff decides the attempt question (`P05-AC-179`).
  let attemptDecision: RecoveryPlan['attemptDecision'] = evidence.mission.activeAttemptIds.length > 0
    ? 'reuse_existing'
    : 'create_replacement';

  if (evidence.handoff !== null && interruption === 'handoff_interrupted') {
    const partial = recoverPartialHandoff(evidence.handoff, true);
    actions.push({
      step: `complete the interrupted handoff from state '${evidence.handoff.state}'`,
      why: partial.action,
      severity: partial.resumable ? 'required' : 'blocking',
    });
    if (!partial.resumable) {
      return {
        recoveryId: deterministicId(evidence.missionId, evidence.checkpoints.latestResumableId, evidence.now),
        missionId: evidence.missionId,
        classification: 'awaiting_human',
        interruption,
        resumeFromCheckpointId: null,
        mayContinue: false,
        attemptDecision: 'none',
        actions,
        preservedCancelledTaskIds: evidence.mission.cancelledTaskIds,
        unknowns: [],
      };
    }
    attemptDecision = evidence.handoff.replacementAttempt === null ? 'create_replacement' : 'reuse_existing';
  }

  // --- Resources.
  if (!evidence.resources.available) {
    unknowns.push('resource state');
    actions.push({
      step: 're-derive resource state before dispatching',
      why: 'resource state could not be recovered; a reservation may exist that this process cannot see',
      severity: 'advisory',
    });
  }
  if (evidence.resources.expiredReservationIds.length > 0) {
    actions.push({
      step: 'release expired reservations',
      why: `reservations ${evidence.resources.expiredReservationIds.join(', ')} expired while the process was down; `
        + 'they must not be treated as held (P05-AC-177)',
      severity: 'required',
    });
  }
  if (evidence.resources.waitingFor !== null) {
    actions.push({
      step: `resume waiting for ${evidence.resources.waitingFor}`,
      why: 'the mission was waiting for capacity when it stopped; progress is preserved and the wait continues (P05-AC-176, -192)',
      severity: 'required',
    });
  }
  if (evidence.quotaResetObserved === true) {
    actions.push({
      step: 'recheck resource conditions',
      why: 'a quota reset was observed since the checkpoint; eligibility decided before the reset may no longer hold (P05-AC-193)',
      severity: 'required',
    });
  }

  // --- Validation interrupted mid-flight (`P05-AC-181`).
  if (evidence.mission.validatingTaskIds.length > 0) {
    actions.push({
      step: 're-run validation for tasks that were validating',
      why: `tasks ${evidence.mission.validatingTaskIds.join(', ')} were mid-validation; a partial validation result is not a result`,
      severity: 'required',
    });
  }

  // --- Capture interrupted (`P05-AC-178`).
  if (evidence.checkpoints.interrupted.length > 0) {
    actions.push({
      step: 'ignore interrupted captures',
      why: `${evidence.checkpoints.interrupted.join(', ')} were cut off mid-write and are not checkpoints`,
      severity: 'advisory',
    });
  }

  // --- Unknown ownership already returned; `other_attempt` means a live replacement exists.
  if (evidence.ownership.state === 'other_attempt') {
    actions.push({
      step: 'do not create a second attempt',
      why: `attempt ${evidence.ownership.detail ?? '(unknown)'} owns this mission; recovery reuses it (P05-AC-184)`,
      severity: 'required',
    });
    attemptDecision = 'reuse_existing';
  }

  // Reconciliation means "something about the world changed while we were not looking". Waiting and an
  // observed quota reset both qualify: continuing from the pre-restart picture would use a resource
  // judgement that may no longer be true (`P05-AC-193`).
  const needsReconciliation = evidence.checkpoints.interrupted.length > 0
    || evidence.resources.expiredReservationIds.length > 0
    || evidence.resources.waitingFor !== null
    || evidence.quotaResetObserved === true
    || evidence.handoff !== null;

  return {
    recoveryId: deterministicId(evidence.missionId, evidence.checkpoints.latestResumableId, evidence.now),
    missionId: evidence.missionId,
    classification: needsReconciliation ? 'resumable_with_reconciliation' : 'resumable_safe',
    interruption,
    resumeFromCheckpointId: evidence.checkpoints.latestResumableId,
    mayContinue: true,
    attemptDecision,
    actions,
    preservedCancelledTaskIds: evidence.mission.cancelledTaskIds,
    unknowns,
  };
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

export interface RecoveryApplication {
  plan: RecoveryPlan;
  /** True when this call did the work; false when an identical recovery had already been applied. */
  applied: boolean;
  note: string;
}

/**
 * Apply a plan idempotently.
 *
 * The registry is the whole implementation of `P05-AC-183`: applying the same `recoveryId` twice is a
 * no-op that says so. It is in-memory because recovery is a startup activity — and because a persisted
 * registry would itself need recovering, which is a recursion this phase does not need.
 */
export class RecoveryRegistry {
  private readonly applied = new Set<string>();
  private readonly attempts = new Map<string, string>();

  apply(plan: RecoveryPlan): RecoveryApplication {
    if (this.applied.has(plan.recoveryId)) {
      return { plan, applied: false, note: `recovery ${plan.recoveryId} was already applied; nothing to do` };
    }
    this.applied.add(plan.recoveryId);
    return { plan, applied: true, note: `recovery ${plan.recoveryId} applied` };
  }

  /**
   * Release a mission's in-memory attempt reservation.
   *
   * Added for CP-18: a claim that succeeds in memory and is then refused by the durable authority
   * must leave **no** state behind, or the refusal itself blocks the next legitimate attempt. There is
   * no sentinel attempt here — a placeholder would look like a live attempt to every reader, which is
   * the ambiguity §G-24 forbids. Releasing returns the mission to "nobody has it", which is what the
   * rollback actually means.
   *
   * Deliberately narrow: it can only *clear*, never transfer to another attempt. Ownership transfer
   * goes through the handoff path, where it is admissible-checked.
   */
  releaseAttempt(missionId: string): { readonly released: boolean; readonly wasHeldBy?: string } {
    const existing = this.attempts.get(missionId);
    if (existing === undefined) return { released: false };
    this.attempts.delete(missionId);
    return { released: true, wasHeldBy: existing };
  }

  /** `P05-AC-184` — at most one active attempt per mission. */
  registerAttempt(missionId: string, attemptId: string): { registered: boolean; activeAttemptId: string } {
    const existing = this.attempts.get(missionId);
    if (existing !== undefined && existing !== attemptId) {
      return { registered: false, activeAttemptId: existing };
    }
    this.attempts.set(missionId, attemptId);
    return { registered: true, activeAttemptId: attemptId };
  }

  activeAttempt(missionId: string): string | null {
    return this.attempts.get(missionId) ?? null;
  }
}

/** Assemble evidence from the real stores, so the caller does not hand-build it. */
export function gatherEvidence(input: {
  missionId: string;
  workspaceId: string;
  now: string;
  checkpoints: Pick<CheckpointStore, 'scan' | 'latestResumable'>;
  mission: RecoveryEvidence['mission'];
  resources: RecoveryEvidence['resources'];
  ownership: RecoveryEvidence['ownership'];
  handoff: HandoffRecord | null;
  quotaResetObserved?: boolean;
}): RecoveryEvidence {
  const scan = input.checkpoints.scan(input.missionId);
  const resumable = input.checkpoints.latestResumable(input.missionId);
  return {
    missionId: input.missionId,
    workspaceId: input.workspaceId,
    now: input.now,
    checkpoints: {
      scanned: scan.checkpoints.length,
      problems: scan.problems,
      interrupted: scan.interrupted,
      latestResumableId: resumable.checkpoint?.checkpointId ?? null,
      skipped: resumable.skipped,
    },
    mission: input.mission,
    resources: input.resources,
    ownership: input.ownership,
    handoff: input.handoff,
    ...(input.quotaResetObserved !== undefined ? { quotaResetObserved: input.quotaResetObserved } : {}),
  };
}

/** Read the unapplied handoff records from memory, so recovery knows one was in flight (`-179`). */
export function findInterruptedHandoff(
  memory: Pick<EngineeringMemoryStore, 'query'>,
  missionId: string,
  workspaceId: string,
): string | null {
  const rows = memory.query({ missionId, workspaceId, kinds: ['recovery_action'] });
  const handoffRows = rows.filter((r) => r.content.includes('handoff from '));
  return handoffRows.length > 0 ? (handoffRows[handoffRows.length - 1]?.content ?? null) : null;
}
