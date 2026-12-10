import { z } from 'zod';
import type { EngineeringMemoryStore } from './EngineeringMemory.js';
import type { CheckpointStore } from './ContinuityCheckpoint.js';
import type { ContinuationPackage } from './ContinuationPackage.js';
import type { ResumePlan, ResumeResult } from './NativeSessionContinuation.js';

/**
 * EAM-P05 CP-11 — handoff and ownership (MD-005 §Y.11, §X.19, §X.30).
 *
 * ## The heart of the phase
 *
 * Every other checkpoint builds something a handoff needs. This one decides **when a handoff is
 * legitimate**, and the honest answer is: rarely, and never on the strength of one good reason.
 *
 * ## The prohibition that shapes the design
 *
 * §X.19 / `P05-AC-157`: the original process's termination must be **established** before a replacement
 * starts. Not assumed, not inferred from a timeout, not inferred from "the output stopped". Two
 * processes writing the same working tree is how partial attempts get corrupted, and a checkpoint
 * cannot undo it.
 *
 * So `TerminationEvidence` has no `assumed` variant. A timeout is `unknown`, and `unknown` refuses the
 * handoff with an explanation of what would establish it. A process that exited with a signal *is*
 * established — but a signal we sent is not the same as a process we watched die, and the two carry
 * different evidence.
 *
 * ## Ownership is a transfer, not a flag
 *
 * `P05-AC-164`/`-165`: the attempt holds a **lease**, and the lease is what makes a result attributable.
 * A late result from the previous attempt carries its own attempt id; the coordinator attributes it to
 * that attempt and refuses to apply it to the new one (`P05-AC-166`). A result arriving with a stale
 * lease number is recorded as rejected, not silently discarded — the difference matters when someone
 * asks what happened to an hour of work.
 */

// ---------------------------------------------------------------------------
// Termination (§X.19, P05-AC-157)
// ---------------------------------------------------------------------------

export const TerminationEvidenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('process_exited'), exitCode: z.number().int().nullable(), observedAt: z.string().min(1) }),
  z.object({ kind: z.literal('signal_observed'), signal: z.string().min(1), observedAt: z.string().min(1) }),
  z.object({ kind: z.literal('no_process'), reason: z.string().min(1), observedAt: z.string().min(1) }),
  z.object({
    kind: z.literal('timeout_unknown'),
    waitedMs: z.number().int().nonnegative(),
    observedAt: z.string().min(1),
  }),
  z.object({ kind: z.literal('unknown'), reason: z.string().min(1), observedAt: z.string().min(1) }),
]);
export type TerminationEvidence = z.infer<typeof TerminationEvidenceSchema>;

/** Only these establish termination. `timeout_unknown` and `unknown` do not. */
export function terminationEstablished(evidence: TerminationEvidence): boolean {
  return evidence.kind === 'process_exited' || evidence.kind === 'signal_observed' || evidence.kind === 'no_process';
}

// ---------------------------------------------------------------------------
// Lifecycle (§Y.11, P05-AC-155)
// ---------------------------------------------------------------------------

export const HandoffStateSchema = z.enum([
  'requested',
  'authorizing',
  'terminating_source',
  'capturing',
  'awaiting_replacement',
  'transferring_ownership',
  'completed',
  'refused',
  'failed',
]);
export type HandoffState = z.infer<typeof HandoffStateSchema>;

export const HandoffRecordSchema = z.object({
  schemaVersion: z.literal(1),
  handoffId: z.string().min(1),
  missionId: z.string().min(1),
  workspaceId: z.string().min(1),
  state: HandoffStateSchema,
  sourceAttempt: z.object({ attemptId: z.string().min(1), harnessId: z.string().min(1) }),
  replacementAttempt: z.object({ attemptId: z.string().min(1), harnessId: z.string().min(1) }).nullable(),
  /** Every state transition, in order, with why. The record is the audit trail. */
  transitions: z.array(z.object({ state: HandoffStateSchema, at: z.string().min(1), because: z.string().min(1) })),
  /** Populated on refusal. Never empty for a `refused` record. */
  refusalReason: z.string().min(1).nullable(),
  checkpointId: z.string().min(1).nullable(),
  packageId: z.string().min(1).nullable(),
});
export type HandoffRecord = z.infer<typeof HandoffRecordSchema>;

// ---------------------------------------------------------------------------
// Preconditions
// ---------------------------------------------------------------------------

export interface HandoffRequest {
  missionId: string;
  workspaceId: string;
  sourceAttempt: { attemptId: string; harnessId: string };
  replacement: { attemptId: string; harnessId: string };
  /** `P05-AC-154`: who authorized this, and on what authority. */
  authorization: { authority: 'user_instruction' | 'system_authority'; by: string };
  /**
   * Why the handoff is happening. A handoff with no stated cause is not reproducible, and
   * `P05-AC-171` needs the category to classify recovery later.
   */
  cause: 'interruption' | 'resource_exhaustion' | 'manual_switch' | 'validation_failure' | 'recovery';
  /** `P05-AC-169`: a manual switch is still subject to mandatory policy. */
  manual: boolean;
}

export interface HandoffEnvironment {
  now: string;
  termination: TerminationEvidence;
  /** `P05-AC-158`: a suitable checkpoint. Null when none is available. */
  checkpoint: { checkpointId: string; sequence: number; stable: boolean; integrityVerified: boolean } | null;
  /** `P05-AC-159`: workspace reconciliation outcome. */
  workspace: { reconciled: boolean; blockingReasons: string[] };
  /** `P05-AC-160`/`-161`: replacement eligibility and policy, rechecked at handoff time. */
  replacement: {
    eligible: boolean;
    eligibilityReason: string;
    resourcePolicyAllows: boolean;
    policyReason: string;
  };
  /** `P05-AC-162`: a reservation must already exist; a handoff does not create one. */
  reservation: { held: boolean; holder: string; resourceKey: string } | null;
  /** `P05-AC-169`: mandatory policy statements that a manual switch must respect. */
  mandatoryPolicy?: Array<{ statement: string; satisfied: boolean }>;
}

export type RefusalCode =
  | 'unauthorized'
  | 'termination_not_established'
  | 'no_suitable_checkpoint'
  | 'workspace_not_reconciled'
  | 'replacement_ineligible'
  | 'resource_policy_refused'
  | 'no_reservation'
  | 'reservation_held_by_other'
  | 'mandatory_policy_violated'
  | 'attempt_identity_reused';

export interface Admissibility {
  admissible: boolean;
  refusals: Array<{ code: RefusalCode; detail: string }>;
}

/**
 * Decide admissibility. Pure: no side effects, so it can be asserted exhaustively in tests and called
 * before anything irreversible happens.
 */
export function assessHandoff(request: HandoffRequest, environment: HandoffEnvironment): Admissibility {
  const refusals: Array<{ code: RefusalCode; detail: string }> = [];

  if (request.authorization.authority !== 'user_instruction' && request.authorization.authority !== 'system_authority') {
    refusals.push({ code: 'unauthorized', detail: `authority '${request.authorization.authority}' cannot authorize a handoff` });
  }

  // `P05-AC-163`: the replacement must be a different attempt. Reusing the id would make every result
  // attributable to two processes, and there is no way to untangle them afterwards.
  if (request.replacement.attemptId === request.sourceAttempt.attemptId) {
    refusals.push({
      code: 'attempt_identity_reused',
      detail: 'the replacement attempt id equals the source attempt id; ownership transfer requires a distinct attempt',
    });
  }

  if (!terminationEstablished(environment.termination)) {
    const evidence = environment.termination;
    refusals.push({
      code: 'termination_not_established',
      detail: evidence.kind === 'timeout_unknown'
        ? `the source process did not exit within ${evidence.waitedMs}ms and its termination is unknown; `
          + 'a timeout is not a termination — observe the exit or do not hand off'
        : `source termination could not be established (${evidence.kind}): ${'reason' in evidence ? evidence.reason : 'no evidence'}`,
    });
  }

  if (environment.checkpoint === null) {
    refusals.push({ code: 'no_suitable_checkpoint', detail: 'no checkpoint is available to hand off from' });
  } else {
    if (!environment.checkpoint.stable) {
      refusals.push({ code: 'no_suitable_checkpoint', detail: `checkpoint ${environment.checkpoint.checkpointId} is observational, not stable` });
    }
    if (!environment.checkpoint.integrityVerified) {
      refusals.push({ code: 'no_suitable_checkpoint', detail: `checkpoint ${environment.checkpoint.checkpointId} failed its integrity check` });
    }
  }

  if (!environment.workspace.reconciled) {
    refusals.push({
      code: 'workspace_not_reconciled',
      detail: environment.workspace.blockingReasons.join('; ') || 'workspace reconciliation did not complete',
    });
  }

  if (!environment.replacement.eligible) {
    refusals.push({ code: 'replacement_ineligible', detail: environment.replacement.eligibilityReason });
  }
  if (!environment.replacement.resourcePolicyAllows) {
    refusals.push({ code: 'resource_policy_refused', detail: environment.replacement.policyReason });
  }

  if (environment.reservation === null || !environment.reservation.held) {
    refusals.push({ code: 'no_reservation', detail: 'no resource reservation is held (P05-AC-162); a handoff does not create one' });
  } else if (environment.reservation.holder !== request.replacement.attemptId) {
    refusals.push({
      code: 'reservation_held_by_other',
      detail: `reservation ${environment.reservation.resourceKey} is held by ${environment.reservation.holder}, not ${request.replacement.attemptId}`,
    });
  }

  // `P05-AC-169`: switching harness by hand does not suspend mandatory policy.
  for (const policy of environment.mandatoryPolicy ?? []) {
    if (!policy.satisfied) {
      refusals.push({ code: 'mandatory_policy_violated', detail: policy.statement });
    }
  }

  return { admissible: refusals.length === 0, refusals };
}

// ---------------------------------------------------------------------------
// Coordination
// ---------------------------------------------------------------------------

export interface HandoffDependencies {
  memory: Pick<EngineeringMemoryStore, 'ingest'>;
  checkpoints: Pick<CheckpointStore, 'verify'>;
}

export interface HandoffOutcome {
  record: HandoffRecord;
  /** Present only when the handoff completed. */
  package: ContinuationPackage | null;
  /** What the caller should do next, stated plainly. */
  next: string;
}

function transition(record: HandoffRecord, state: HandoffState, at: string, because: string): void {
  record.state = state;
  record.transitions.push({ state, at, because });
}

/**
 * Execute the handoff lifecycle.
 *
 * The order is not cosmetic: authorization → termination → capture → transfer. Anything that changes
 * state on disk (capture) happens only after termination is established, because a capture taken while
 * the source is still writing records a tree that never existed.
 */
export function coordinateHandoff(
  request: HandoffRequest,
  environment: HandoffEnvironment,
  deps: HandoffDependencies,
  buildPackage: () => ContinuationPackage | null,
): HandoffOutcome {
  const record: HandoffRecord = {
    schemaVersion: 1,
    handoffId: `handoff-${request.missionId}-${request.replacement.attemptId}`,
    missionId: request.missionId,
    workspaceId: request.workspaceId,
    state: 'requested',
    sourceAttempt: request.sourceAttempt,
    replacementAttempt: null,
    transitions: [{ state: 'requested', at: environment.now, because: `cause: ${request.cause}${request.manual ? ' (manual switch)' : ''}` }],
    refusalReason: null,
    checkpointId: null,
    packageId: null,
  };

  transition(record, 'authorizing', environment.now, 'checking authorization, termination, checkpoint, workspace and resource preconditions');
  const admissibility = assessHandoff(request, environment);

  if (!admissibility.admissible) {
    record.refusalReason = admissibility.refusals.map((r) => `${r.code}: ${r.detail}`).join(' | ');
    transition(record, 'refused', environment.now, record.refusalReason);
    return {
      record,
      package: null,
      next: `Handoff refused. Resolve: ${admissibility.refusals.map((r) => r.code).join(', ')}. `
        + 'The source attempt remains the owner; do not start a replacement.',
    };
  }

  transition(record, 'terminating_source', environment.now, `termination established via ${environment.termination.kind}`);
  transition(record, 'capturing', environment.now, `capturing from checkpoint ${environment.checkpoint?.checkpointId ?? '(none)'}`);

  const built = buildPackage();
  if (built === null) {
    record.refusalReason = 'the continuation package could not be built from the captured state';
    transition(record, 'failed', environment.now, record.refusalReason);
    return {
      record,
      package: null,
      next: 'Handoff failed at capture. The checkpoint remains valid; retry from it after resolving the package error.',
    };
  }

  record.checkpointId = environment.checkpoint?.checkpointId ?? null;
  record.packageId = built.packageId;

  transition(record, 'awaiting_replacement', environment.now, `replacement ${request.replacement.harnessId}/${request.replacement.attemptId} eligible`);
  transition(record, 'transferring_ownership', environment.now, `ownership of ${environment.reservation?.resourceKey ?? '(no reservation)'} moved to ${request.replacement.attemptId}`);

  record.replacementAttempt = request.replacement;
  transition(record, 'completed', environment.now, 'ownership transferred; replacement may start');

  // The handoff itself is engineering history: record it as operational memory with the authority that
  // actually made it. `system_authority` for an automatic handoff, `user_instruction` for a manual one.
  deps.memory.ingest({
    kind: 'recovery_action',
    scope: {
      missionId: request.missionId,
      workspaceId: request.workspaceId,
      attemptId: request.replacement.attemptId,
    },
    now: environment.now,
    content: `handoff from ${request.sourceAttempt.harnessId}/${request.sourceAttempt.attemptId} to `
      + `${request.replacement.harnessId}/${request.replacement.attemptId} (${request.cause}); package ${built.packageId}`,
    provenance: { authority: request.manual ? 'user_instruction' : 'system_authority', at: environment.now, basis: 'handoff coordinator' },
    classification: 'internal',
  });

  return { record, package: built, next: `Replacement ${request.replacement.attemptId} now owns the mission; start it with ${built.packageId}.` };
}

// ---------------------------------------------------------------------------
// Ownership and late results (§Y.11, P05-AC-164, -165, -166, -167)
// ---------------------------------------------------------------------------

export interface OwnershipLease {
  missionId: string;
  attemptId: string;
  /** Monotonic. A later transfer always has a higher number, so a stale holder is detectable. */
  leaseNumber: number;
  grantedAt: string;
}

export class OwnershipRegistry {
  private readonly leases = new Map<string, OwnershipLease>();

  grant(missionId: string, attemptId: string, at: string): OwnershipLease {
    const existing = this.leases.get(missionId);
    if (existing !== undefined && existing.attemptId === attemptId) {
      // Idempotent: re-granting the same attempt is not a duplicate execution.
      return existing;
    }
    const lease: OwnershipLease = {
      missionId,
      attemptId,
      leaseNumber: (existing?.leaseNumber ?? 0) + 1,
      grantedAt: at,
    };
    this.leases.set(missionId, lease);
    return lease;
  }

  /** `P05-AC-165`: an attempt that does not hold the current lease has no authority. */
  holderIsAuthoritative(missionId: string, attemptId: string): boolean {
    return this.leases.get(missionId)?.attemptId === attemptId;
  }

  current(missionId: string): OwnershipLease | null {
    return this.leases.get(missionId) ?? null;
  }
}

export type LateResultDisposition = 'applied' | 'attributed_to_original' | 'rejected_stale';

export interface LateResult {
  missionId: string;
  attemptId: string;
  leaseNumber: number;
  content: string;
}

/**
 * Attribute a result that arrives after an ownership transfer.
 *
 * `P05-AC-166` requires the result stay associated with the attempt that produced it, and
 * `P05-AC-167` requires that it not cause a second execution. The resolution: record the work under the
 * original attempt as history, and **do not** apply it as the new attempt's output. Discarding it
 * entirely would lose real work; applying it would attribute one process's actions to another.
 */
export function attributeLateResult(
  result: LateResult,
  registry: OwnershipRegistry,
  memory: Pick<EngineeringMemoryStore, 'ingest'>,
  now: string,
): { disposition: LateResultDisposition; detail: string } {
  const lease = registry.current(result.missionId);
  if (lease === null) {
    return { disposition: 'rejected_stale', detail: 'no attempt holds ownership of this mission' };
  }

  if (lease.attemptId === result.attemptId && lease.leaseNumber === result.leaseNumber) {
    return { disposition: 'applied', detail: 'the producing attempt still holds ownership' };
  }

  // Record it against the original attempt, with its own authority. A harness reporting what it did is
  // `harness_claim`; it may not assert verified outcomes (CP-04 enforces that).
  memory.ingest({
    kind: 'unverified_work',
    scope: { missionId: result.missionId, workspaceId: 'unknown', attemptId: result.attemptId },
    now,
    content: `late result from attempt ${result.attemptId} (lease ${result.leaseNumber}, current lease ${lease.leaseNumber}): ${result.content}`,
    provenance: { authority: 'harness_claim', at: now, basis: `attempt ${result.attemptId}`, harnessId: result.attemptId },
    classification: 'internal',
  });

  return {
    disposition: 'attributed_to_original',
    detail: `recorded against attempt ${result.attemptId}; not applied to ${lease.attemptId}, which holds lease ${lease.leaseNumber}`,
  };
}

/** `P05-AC-168`: what a partially completed handoff leaves behind, and what to do. */
export interface PartialHandoffRecovery {
  resumable: boolean;
  fromState: HandoffState;
  checkpointValid: boolean;
  action: string;
}

export function recoverPartialHandoff(record: HandoffRecord, checkpointIntegrityValid: boolean): PartialHandoffRecovery {
  // The current state counts as evidence on its own: a record whose transition log is incomplete must
  // not be read as "nothing happened yet". Failing safe here means assuming the transfer started, which
  // routes to the escalation path instead of starting a third owner on a checkpoint nobody can verify.
  const transferStarted = record.state === 'transferring_ownership'
    || record.transitions.some((t) => t.state === 'transferring_ownership');
  const sourceTerminated = record.state === 'terminating_source'
    || record.transitions.some((t) => t.state === 'terminating_source');

  if (record.state === 'completed') {
    return { resumable: false, fromState: record.state, checkpointValid: checkpointIntegrityValid, action: 'handoff already completed; nothing to recover' };
  }

  if (transferStarted && !checkpointIntegrityValid) {
    return {
      resumable: false,
      fromState: record.state,
      checkpointValid: false,
      action: 'ownership transfer began and the checkpoint no longer verifies: escalate to a human rather than starting a third attempt',
    };
  }

  if (record.state === 'awaiting_replacement' || record.state === 'transferring_ownership') {
    return {
      resumable: true,
      fromState: record.state,
      checkpointValid: checkpointIntegrityValid,
      action: `the source is terminated and the checkpoint is intact: re-run the transfer for ${record.replacementAttempt?.attemptId ?? 'the intended replacement'}`,
    };
  }

  if (sourceTerminated) {
    return {
      resumable: true,
      fromState: record.state,
      checkpointValid: checkpointIntegrityValid,
      action: 'capture failed after termination: rebuild the package from the checkpoint, do not restart the source',
    };
  }

  return {
    resumable: true,
    fromState: record.state,
    checkpointValid: checkpointIntegrityValid,
    action: 'handoff did not reach termination: the source attempt remains authoritative and may continue',
  };
}

/** Exposed for callers that plan a native resume as part of their handoff (§Y.9 integration). */
export interface HandoffNativePlan {
  plan: ResumePlan;
  result: ResumeResult | null;
}
