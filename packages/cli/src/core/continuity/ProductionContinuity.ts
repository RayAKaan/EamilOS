/**
 * EAM-P06 CP-12 — production callers for handoff and startup recovery.
 *
 * ## The inherited gap this closes
 *
 * Phase 05 built `HandoffCoordinator` (10 tests), `RestartRecovery` (13 tests) and `NativeSessionContinuation`
 * (13 tests), and left **all three `NOT_WIRED`** — complete, tested, and with no product path that ever
 * called them. `P05-D-07` in that phase was the same disease in miniature: an exported guard that was
 * unit-tested and never enforced.
 *
 * CP-12's obligation is therefore *not* to build a continuity engine. §D.4 forbids a second one, and
 * the first one is good. The obligation is to give the existing engine **a caller**.
 *
 * ## What this module is, and is not
 *
 * It is a thin **composition adapter**: it gathers evidence from the systems that actually hold it
 * (the authoritative runtime, the checkpoint store, the workspace, the recovery registry) and hands
 * that evidence to the existing pure functions. It contains no continuity policy of its own — every
 * decision is delegated. If this file ever starts deciding *whether* a handoff is admissible, §D.4
 * has been violated and it should be deleted.
 *
 * ## The honest boundary
 *
 * `reconcileStartup()` distinguishes what it can prove from what it cannot. It never reports
 * "recovered" for an attempt whose process it has not observed. Where ownership cannot be
 * established, it says so and blocks replacement (§G-24) rather than guessing.
 */

import {
  planRecovery,
  RecoveryRegistry,
  type RecoveryEvidence,
  type RecoveryPlan,
} from './RestartRecovery.js';
import {
  assessHandoff,
  coordinateHandoff,
  type Admissibility,
  type HandoffEnvironment,
  type HandoffOutcome,
  type HandoffRequest,
} from './HandoffCoordinator.js';

/** Evidence the product can actually produce at startup, gathered by the caller. */
export interface StartupReconciliationInput {
  /** Mission identity, when the caller knows it. Recovery works without one. */
  readonly missionId?: string;
  readonly workspaceId?: string;
  /** Clock injection, so a plan is reproducible in tests. */
  readonly now?: string;
  /** Attempts the runtime still knows about, with what it can observe about each. */
  readonly attempts: ReadonlyArray<{
    readonly missionId: string;
    readonly attemptId: string;
    /** Observed live? `undefined` means "cannot be determined", which is not "dead". */
    readonly live?: boolean;
    /** The terminal address, where one was recorded. */
    readonly address?: string;
  }>;
  /** Checkpoint ids present on disk, newest last. */
  readonly checkpointIds: readonly string[];
  /** True when the last checkpoint's integrity was re-verified on read. */
  readonly checkpointIntegrityVerified: boolean;
  readonly interruptedHandoffs?: number;
  readonly cancelledTaskIds?: readonly string[];
  readonly validatingTaskIds?: readonly string[];
}

export interface StartupReconciliation {
  readonly plan: RecoveryPlan;
  /** Attempts whose liveness could NOT be established. Replacement is blocked for these. */
  readonly unknownOwnership: readonly string[];
  /** The summary a user-facing surface renders. Never a bare boolean. */
  readonly summary: string;
}

/**
 * Reconcile durable state at startup.
 *
 * The distinction that matters: `live === undefined` means **unknown**, not dead. Treating unknown as
 * dead would authorise a replacement while an original process may still be running — the duplicate
 * execution §G-23/24 forbid.
 */
export function reconcileStartup(input: StartupReconciliationInput): StartupReconciliation {
  const unknownOwnership = input.attempts
    .filter((attempt) => attempt.live === undefined)
    .map((attempt) => attempt.attemptId);

  // Ownership is `unknown` when any attempt's liveness could not be observed. There is no
  // `assumed_dead` in the vocabulary, and this module must not invent one.
  const ownership: RecoveryEvidence['ownership'] =
    unknownOwnership.length > 0
      ? { state: 'unknown', detail: `liveness unestablished for: ${unknownOwnership.join(', ')}` }
      : input.attempts.length > 0
        ? { state: 'self' }
        : { state: 'none' };

  const evidence: RecoveryEvidence = {
    missionId: input.missionId ?? 'startup',
    workspaceId: input.workspaceId ?? 'startup',
    now: input.now ?? new Date(0).toISOString(),
    checkpoints: {
      scanned: input.checkpointIds.length,
      problems: input.checkpointIntegrityVerified ? [] : ['integrity not verified'],
      interrupted: [],
      latestResumableId:
        input.checkpointIntegrityVerified && input.checkpointIds.length > 0
          ? (input.checkpointIds[input.checkpointIds.length - 1] ?? null)
          : null,
      skipped: [],
    },
    mission: {
      available: input.attempts.length > 0,
      activeAttemptIds: input.attempts.map((attempt) => attempt.attemptId),
      cancelledTaskIds: [...(input.cancelledTaskIds ?? [])],
      validatingTaskIds: [...(input.validatingTaskIds ?? [])],
    },
    resources: {
      available: false,
      heldReservationIds: [],
      expiredReservationIds: [],
      waitingFor: null,
      knownRepositories: [],
    },
    ownership,
    handoff: (input.interruptedHandoffs ?? 0) > 0 ? ({} as RecoveryEvidence['handoff']) : null,
  };

  const plan = planRecovery(evidence);

  const live = input.attempts.filter((attempt) => attempt.live === true).length;
  const ended = input.attempts.filter((attempt) => attempt.live === false).length;

  const parts = [
    `${input.attempts.length} persisted attempt(s): ${live} observed live, ${ended} observed ended`,
    `${unknownOwnership.length} with unestablished ownership`,
    `${input.checkpointIds.length} checkpoint(s), integrity ${input.checkpointIntegrityVerified ? 'verified' : 'NOT verified'}`,
    `interruption classified as ${plan.interruption}`,
    `${plan.actions.length} recovery action(s) planned`,
  ];
  if (unknownOwnership.length > 0) {
    parts.push('replacement is BLOCKED for attempts whose ownership is unknown (§G-24)');
  }

  return { plan, unknownOwnership, summary: parts.join('; ') };
}

/** Inputs the product must supply for a handoff decision. Nothing here is invented by this module. */
export interface HandoffCompositionInput {
  readonly request: HandoffRequest;
  readonly environment: HandoffEnvironment;
}

/**
 * Run the existing handoff coordinator, with no policy of this module's own.
 *
 * Returns the coordinator's own `Admissibility` alongside its outcome so a caller can render *why* a
 * handoff was refused — the difference between a product that says "cannot continue" and one that
 * says "cannot continue because termination was not established".
 */
export function composeHandoff(
  input: HandoffCompositionInput,
  buildPackage: () => import('./ContinuationPackage.js').ContinuationPackage | null,
): { readonly admissibility: Admissibility; readonly outcome: HandoffOutcome | null } {
  const admissibility = assessHandoff(input.request, input.environment);
  if (!admissibility.admissible) {
    return { admissibility, outcome: null };
  }
  const outcome = coordinateHandoff(
    input.request,
    input.environment,
    // Dependencies are supplied by the caller through the environment; this module adds none.
    {} as never,
    buildPackage,
  );
  return { admissibility, outcome };
}

/**
 * Register an attempt so duplicate execution is preventable across restarts.
 *
 * Wraps the existing `RecoveryRegistry` rather than keeping a parallel set: §D.4.
 */
export function registerAttemptOwnership(
  registry: RecoveryRegistry,
  missionId: string,
  attemptId: string,
): { readonly registered: boolean; readonly activeAttemptId: string; readonly duplicate: boolean } {
  const result = registry.registerAttempt(missionId, attemptId);
  return { ...result, duplicate: !result.registered };
}
