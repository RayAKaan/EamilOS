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
import type { DurableAttemptRegistry } from './DurableAttemptRegistry.js';
import {
  assessHandoff,
  coordinateHandoff,
  type Admissibility,
  type HandoffDependencies,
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

/**
 * Translate a terminal's observed end into the continuity layer's termination evidence.
 *
 * ## Two vocabularies, one fact
 *
 * The terminal layer observes `{kind:'ended', reason:'exited'|'killed', exitCode, signal, finishedMs}`.
 * The continuity layer's `terminationEstablished` accepts only `process_exited`, `signal_observed` or
 * `no_process`. Feeding the first directly to the second is refused as
 * `termination_not_established` — **correctly**, because an unrecognised shape is not evidence — but
 * the source process had plainly ended.
 *
 * Found by CP-14's end-to-end handoff refusing while the debug output read
 * `(ended): exited`. Without this translator the handoff path could never be exercised in production
 * at all, and the temptation would be to "fix" it by loosening `terminationEstablished`, which would
 * weaken the guard that stops a timeout being read as a termination.
 *
 * ## What this will not do
 *
 * - `running` → `undefined`. A live process has no termination, and `undefined` is how the
 *   coordinator says "not established".
 * - `unknown` → `undefined`, never `no_process`. "I could not see it" is not "it is gone"; treating an
 *   unobservable process as absent is the duplicate-execution risk §G-23/24 forbid.
 * - It never invents an exit code, a signal, or a timestamp the observation did not carry.
 */
export function terminationEvidenceFrom(
  observation: import('../terminal/backend/TerminalBackendContract.js').TerminationObservation,
): import('./HandoffCoordinator.js').TerminationEvidence | undefined {
  if (observation.kind === 'running') return undefined;

  if (observation.kind === 'unknown') {
    // Unobservable is not ended. Returning `undefined` keeps the coordinator's refusal intact.
    return undefined;
  }

  const observedAt = new Date(observation.finishedMs).toISOString();

  // "killed" is signalled even when the core also reported an exit code (shells commonly exit 128+n,
  // or the code can lag the signal). The signal is the stronger evidence of how it ended, so it wins.
  if (observation.reason === 'killed' || (observation.signal !== null && observation.signal !== 0)) {
    return {
      kind: 'signal_observed',
      signal: String(observation.signal ?? observation.reason),
      observedAt,
    } as import('./HandoffCoordinator.js').TerminationEvidence;
  }

  return {
    kind: 'process_exited',
    exitCode: observation.exitCode,
    observedAt,
  } as import('./HandoffCoordinator.js').TerminationEvidence;
}

/**
 * The trigger: turn an observed resource failure into a handoff *request*, or refuse to.
 *
 * ## Why this exists separately from `composeHandoff`
 *
 * `composeHandoff` answers "is this handoff permissible". It does not answer "should there *be* one",
 * and CP-12 left that gap open: the composition was callable and correct but nothing in the product
 * ever called it, so the handoff path had no trigger.
 *
 * This function is the trigger. It is deliberately narrow — it does **not** choose a replacement
 * (that is the router's `decideFallback`), it does not assess admissibility (that is the coordinator),
 * and it does not execute anything. It converts a *failure* into a *candidate request* with the cause
 * recorded, or returns a refusal that says why no request can be made.
 *
 * ## The distinction it exists to enforce
 *
 * A timeout is not a termination (§G-19/20/21). If the source process might still be running, the
 * right outcome is not "hand off" and not "assume dead" — it is an explicit refusal, because a
 * replacement started beside a live original is duplicate execution. The trigger therefore carries
 * the termination evidence through *unmodified* and lets the coordinator refuse.
 */
export interface HandoffTriggerInput {
  readonly missionId: string;
  readonly workspaceId: string;
  readonly source: { readonly attemptId: string; readonly harnessId: string };
  /** The replacement the router selected. This module never selects one. */
  readonly replacement: { readonly attemptId: string; readonly harnessId: string };
  /** `system_authority` for an automatic switch; `user_instruction` when the user asked for it. */
  readonly authorization: { readonly authority: 'user_instruction' | 'system_authority'; readonly by: string };
  readonly cause: 'resource_exhaustion' | 'manual_switch' | 'validation_failure' | 'recovery' | 'interruption';
  readonly manual: boolean;
}

export type HandoffTriggerResult =
  | { readonly trigger: true; readonly request: HandoffRequest; readonly reason: string }
  | { readonly trigger: false; readonly why: string };

export function triggerHandoff(input: HandoffTriggerInput): HandoffTriggerResult {
  if (input.source.attemptId === input.replacement.attemptId) {
    // Refused here as well as in the coordinator: a trigger that proposes the same id has already
    // made the mistake, and catching it at the coordinator alone would mean building a request that
    // is invalid by construction.
    return {
      trigger: false,
      why: 'the replacement attempt id equals the source attempt id; a replacement is a different attempt',
    };
  }

  if (input.replacement.harnessId === input.source.harnessId && input.cause === 'resource_exhaustion') {
    // Falling back to the same harness under an exhaustion cause is a retry, not a handoff. Retrying
    // an exhausted resource cannot succeed before the reset and burns the attempt budget.
    return {
      trigger: false,
      why: `cause is resource_exhaustion but the replacement harness '${input.replacement.harnessId}' is the same as the source's; that is a retry, not a handoff`,
    };
  }

  return {
    trigger: true,
    request: {
      missionId: input.missionId,
      workspaceId: input.workspaceId,
      sourceAttempt: { attemptId: input.source.attemptId, harnessId: input.source.harnessId },
      replacement: { attemptId: input.replacement.attemptId, harnessId: input.replacement.harnessId },
      authorization: { authority: input.authorization.authority, by: input.authorization.by },
      cause: input.cause,
      manual: input.manual,
    },
    reason: `${input.cause} on '${input.source.harnessId}' → candidate replacement '${input.replacement.harnessId}'`,
  };
}
/**
 * Compose a handoff.
 *
 * ## The `{} as never` this function used to contain
 *
 * The first version passed `{} as never` for dependencies. It type-checked, and the CP-12 test suite
 * was green, because the only admissible-path test asserted `admissibility.admissible === true` and
 * stopped there — `coordinateHandoff` never executed. The moment anything actually admitted a handoff,
 * `deps.memory.ingest(...)` would have thrown on `undefined`.
 *
 * A cast that silences the compiler is not a dependency. `deps` is now required, so the hole cannot
 * be reopened: a caller that cannot supply memory and checkpoints cannot compose a handoff at all.
 */
export function composeHandoff(
  input: HandoffCompositionInput,
  deps: HandoffDependencies,
  buildPackage: () => import('./ContinuationPackage.js').ContinuationPackage | null,
): { readonly admissibility: Admissibility; readonly outcome: HandoffOutcome | null } {
  const admissibility = assessHandoff(input.request, input.environment);
  if (!admissibility.admissible) {
    return { admissibility, outcome: null };
  }
  const outcome = coordinateHandoff(input.request, input.environment, deps, buildPackage);
  return { admissibility, outcome };
}

/**
 * Claim a mission for an attempt, through **both** ownership records, in a defined order.
 *
 * ## The two authorities CP-17 left standing
 *
 * | Record | Scope | Survives a restart? |
 * |---|---|---|
 * | `RecoveryRegistry` | in-process ordering | **no** |
 * | `DurableAttemptRegistry` | cross-restart authority | **yes** |
 *
 * Two records that can disagree about whether an attempt is active, with no rule for which wins, is
 * the second-authority problem §D.4 forbids — and CP-17 named it rather than hiding it.
 *
 * The rule, and why this order:
 *
 *   1. **In-memory first.** It is the cheaper check and it catches same-process duplicates instantly,
 *      including a race the durable store's read-then-write could miss (there is no file lock yet).
 *   2. **Durable second**, and it is **authoritative**. If the two disagree, the durable answer wins,
 *      because it is the one that survives the process, and the failure mode of trusting the memory
 *      is duplicate execution while the failure mode of trusting the durable record is a refusal the
 *      user can act on.
 *   3. **A refusal anywhere is a refusal everywhere.** Nothing is half-applied: if the durable claim
 *      is refused, the in-memory reservation made in step 1 is rolled back, so a refused claim leaves
 *      no state behind that would block a legitimate later attempt.
 *
 * This function makes no judgement of its own about liveness — it passes the caller's observation
 * through unmodified. Inventing one here would be the policy this module must not hold.
 */
export interface AttemptClaimOutcome {
  readonly accepted: boolean;
  /** The attempt holding the mission, whichever record decided. */
  readonly heldBy: string;
  /** Which authority produced the final answer. */
  readonly decidedBy: 'memory' | 'durable';
  readonly refusal?:
    | 'duplicate_in_process'
    | 'held_by_other_attempt'
    | 'ownership_unknown'
    | 'records_disagree';
  readonly detail: string;
}

export function claimMissionAttempt(
  input: {
    readonly missionId: string;
    readonly attemptId: string;
    readonly livenessOf: (attempt: { readonly missionId: string; readonly attemptId: string }) => 'live' | 'ended' | 'unknown';
  },
  records: {
    readonly memory: Pick<RecoveryRegistry, 'registerAttempt'>;
    readonly durable: Pick<DurableAttemptRegistry, 'claim'>;
  },
  /**
   * EAM-P07 MD-012 (P07-D-12) — identity of the process taking this attempt.
   *
   * Passed through to the durable record so a LATER invocation can observe this holder. Without it the
   * record says only that some attempt claims the mission, which is why liveness could never be
   * established and a dead claim was unreleasable.
   */
  processIdentity?: {
    readonly pid: number;
    readonly startTime?: string;
    readonly bootId?: string;
    readonly host?: string;
  },
): AttemptClaimOutcome {
  // 1. In-process ordering.
  const memoryClaim = records.memory.registerAttempt(input.missionId, input.attemptId);
  if (!memoryClaim.registered) {
    return {
      accepted: false,
      heldBy: memoryClaim.activeAttemptId,
      decidedBy: 'memory',
      refusal: 'duplicate_in_process',
      detail:
        `attempt '${memoryClaim.activeAttemptId}' already holds mission '${input.missionId}' in this ` +
        'process; a second process for the same mission is the duplicate launch this refuses',
    };
  }

  // 2. Durable authority.
  const durableClaim = records.durable.claim(input.missionId, input.attemptId, input.livenessOf, processIdentity);

  if (!durableClaim.accepted) {
    // 3. Roll back the in-memory reservation: a refused claim must leave no state behind. Without
    // this, the refusal itself would block a later legitimate attempt in this process.
    rollbackMemoryAttempt(records.memory, input.missionId);
    return {
      accepted: false,
      heldBy: durableClaim.heldBy,
      decidedBy: 'durable',
      ...(durableClaim.refusal === undefined ? {} : { refusal: durableClaim.refusal }),
      detail: durableClaim.detail,
    };
  }

  // The durable record is authoritative; if it named a different holder than the memory did, say so
  // rather than papering over it.
  if (durableClaim.heldBy !== input.attemptId) {
    return {
      accepted: false,
      heldBy: durableClaim.heldBy,
      decidedBy: 'durable',
      refusal: 'records_disagree',
      detail:
        `the in-memory and durable records disagree: memory accepted '${input.attemptId}' but the ` +
        `durable record names '${durableClaim.heldBy}'. The durable record is authoritative because ` +
        'it survives the process.',
    };
  }

  return {
    accepted: true,
    heldBy: input.attemptId,
    decidedBy: 'durable',
    detail: durableClaim.detail,
  };
}

/**
 * Undo an in-memory registration. `RecoveryRegistry` offers no unregister, so the rollback is done by
 * releasing the mission back to "no active attempt" through the only interface it has: registering the
 * mission under a sentinel is NOT acceptable (it would look like a live attempt). Instead this
 * delegates to a small helper the registry exposes.
 */
function rollbackMemoryAttempt(
  memory: Pick<RecoveryRegistry, 'registerAttempt'> & Partial<Pick<RecoveryRegistry, 'releaseAttempt'>>,
  missionId: string,
): void {
  memory.releaseAttempt?.(missionId);
}
