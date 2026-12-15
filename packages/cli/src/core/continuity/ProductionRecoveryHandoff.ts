/**
 * EAM-P07 CP-05 / FD-006 §5 — the production CALLER for `performProductionHandoff` (P07-AC-011).
 *
 * ## Why this file exists separately from `ProductionHandoff.ts`
 *
 * `performProductionHandoff` performs the handoff. It does not *decide* whether one is warranted,
 * and it must not: it takes termination evidence, eligibility, and the reservation as inputs
 * precisely so that it cannot invent them. Something on the production path has to observe those
 * facts for real and hand them over.
 *
 * That "something" is this module. It is called from `MissionRuntimeDriver.recover`, which is the
 * ordinary recovery boundary — `RuntimeController` enters `RECOVERING` on a `RECOVERABLE`,
 * `QUOTA_EXHAUSTED` or `WORKER_LOST` execution result and calls `recover()`. No test helper, no
 * operator command, no manual substitution.
 *
 * ## What is observed here, and how
 *
 * | Fact | Source | If absent |
 * |---|---|---|
 * | Did the source attempt end? | the terminal backend, by the source's `eamilos.attempt` label | `unknown` → refused |
 * | Is the checkpoint usable? | `CheckpointStore.verify` (inside the handoff) | refused |
 * | Is the replacement eligible? | `ResourceGate.decide` — the same gate dispatch uses | refused |
 * | Does the replacement hold the reservation? | `ResourceRouter.reserve` — the same router | refused |
 *
 * Every one of those is an EXISTING authority. This module adds no new gate, no new ledger, and no
 * new notion of eligibility; it is the wiring that §7 says is the actual deliverable.
 *
 * ## Why a refused handoff is not an error
 *
 * Recovery has a correct behaviour that is not "hand off": return the interrupted task to READY and
 * let the ordinary scheduler re-run it. That is what recovery did before this module existed, and it
 * remains the fallback. A handoff is an *improvement* on that path (the replacement resumes from a
 * verified checkpoint instead of starting cold), never a precondition for recovery to proceed.
 *
 * So this function never throws and never blocks recovery. It reports what happened.
 */

import { performProductionHandoff, type HandoffProductionOutcome } from './ProductionHandoff.js';
import { missionOwnership } from '../mission/MissionIdentity.js';
import type { TerminalBackend } from '../terminal/backend/TerminalBackendContract.js';
import type { ResourceGate } from '../execution/ResourceGate.js';

/**
 * The observation capability a backend must have for termination to be *observed* rather than assumed.
 *
 * `TerminalBackend` (the launch contract) is deliberately narrow: `capabilities()` and `start()`.
 * Discovery and per-terminal facts live on the concrete `HerdrTerminalBackend`. Naming that
 * capability here — instead of casting the backend to `any` and calling whatever exists — means a
 * backend that cannot observe is refused a handoff rather than quietly producing `unknown` from a
 * method that was never there.
 *
 * `HerdrTerminalBackend` satisfies this structurally; no adapter is needed.
 */
export interface TerminalObserver {
  listOwned(labels: Readonly<Record<string, string>>): Promise<Array<{ address: string; state: 'live' | 'finished' }>>;
  facts(address: string): Promise<{ termination: import('../terminal/backend/TerminalBackendContract.js').TerminationObservation }>;
}

/** How the recovery path reached a handoff decision. Reported, so a caller can print it. */
export interface RecoveryHandoffReport {
  /** True only when a replacement was actually launched. */
  readonly performed: boolean;
  /** Why no handoff was attempted, when none was. */
  readonly skippedReason?: string;
  /** The handoff's own outcome, when one was attempted. */
  readonly outcome?: HandoffProductionOutcome;
  /** The continuation load the replacement is now responsible for. */
  readonly continuationWorkload?: {
    readonly missionId: string;
    readonly taskId: string;
    readonly fromAttemptId: string;
    readonly toAttemptId: string;
    readonly checkpointId: string | null;
    readonly continuationContextBytes: number;
  };
}

export interface RecoveryHandoffOptions {
  readonly workspaceRoot: string;
  readonly missionId: string;
  readonly taskId: string;
  /** The terminal backend, or `null` when herdr-core is not available. */
  readonly backend: TerminalBackend | null;
  /**
   * The same backend, seen as an observer. Required for a handoff: without it, termination cannot be
   * observed and the coordinator must refuse. Pass the concrete `HerdrTerminalBackend`.
   */
  readonly observer?: TerminalObserver | null;
  /** The resource gate dispatch already uses. `undefined` means resources are not gated. */
  readonly resourceGate?: ResourceGate;
  readonly now?: string;
}

/**
 * Attempt a checkpointed handoff for an interrupted task.
 *
 * Returns a report rather than a boolean: "no handoff happened" has several distinct causes and
 * collapsing them would make a refusal indistinguishable from a backend that was never running.
 */
export async function attemptRecoveryHandoff(
  options: RecoveryHandoffOptions,
): Promise<RecoveryHandoffReport> {
  const now = options.now ?? new Date().toISOString();

  if (options.backend === null) {
    // BLOCKED, not passed, and not handoff-shaped. §10: a missing backend must not become success.
    return { performed: false, skippedReason: 'no_terminal_backend: herdr-core is not available' };
  }

  // --- Who holds this mission right now? -----------------------------------------------------
  //
  // The source attempt is read from the durable ownership record, not from a variable in this
  // process: after a restart the process that held the claim is gone, and its identity is exactly
  // what must be recovered from disk.
  const ownership = missionOwnership(options.workspaceRoot, options.missionId);
  if (!ownership.owned) {
    return {
      performed: false,
      skippedReason: 'no_live_owner: no open ownership claim names a source attempt to replace',
    };
  }
  const sourceAttemptId = ownership.attemptId;

  // --- Observe the source's termination, from the backend. ------------------------------------
  //
  // A restart means the source is *probably* gone, and "probably" is not evidence (§G-19/20/21).
  // The observation is made against the backend; if the process is still running, the handoff is
  // refused by the coordinator and recovery falls back to re-queueing.
  const observer = options.observer ?? null;
  if (observer === null) {
    return {
      performed: false,
      skippedReason:
        'no_terminal_observer: the backend cannot report per-terminal facts, so the source ' +
        'attempt\'s termination cannot be observed and a handoff would be a guess',
    };
  }
  const observed = await observeTermination(observer, sourceAttemptId);
  const termination = observed.termination;

  // --- Ask the resource authority, not a local guess. ----------------------------------------
  const resources = resolveReplacementEligibility(options.resourceGate, sourceAttemptId);
  if (!resources.eligible) {
    return {
      performed: false,
      skippedReason: `replacement_ineligible: ${resources.reason}`,
    };
  }

  const outcome = await performProductionHandoff(
    {
      workspaceRoot: options.workspaceRoot,
      missionId: options.missionId,
      taskId: options.taskId,
      source: { attemptId: sourceAttemptId, harnessId: resources.sourceHarnessId },
      replacement: { attemptId: resources.replacementAttemptId, harnessId: resources.replacementHarnessId },
      cause: 'recovery',
      authorization: { authority: 'system_authority', by: 'mission-runtime-driver' },
      manual: false,
      termination,
      replacementEligibility: resources.eligibility,
      reservation: resources.reservation,
    },
    { backend: options.backend, now },
  );

  if (!outcome.handedOff) {
    return { performed: false, outcome, skippedReason: 'handoff_refused' };
  }

  return {
    performed: true,
    outcome,
    continuationWorkload: {
      missionId: options.missionId,
      taskId: options.taskId,
      fromAttemptId: sourceAttemptId,
      toAttemptId: resources.replacementAttemptId,
      checkpointId: outcome.checkpointId,
      continuationContextBytes: outcome.continuationContextBytes,
    },
  };
}

/** Indexes of terminals that carry a label, read through the backend's own discovery. */
async function observeTermination(
  backend: TerminalObserver,
  attemptId: string,
): Promise<{ termination: import('../terminal/backend/TerminalBackendContract.js').TerminationObservation }> {
  try {
    const owned = await backend.listOwned({ 'eamilos.attempt': attemptId });
    if (owned.length === 0) {
      // We never saw this attempt running. That is not the same as seeing it end, but a restart
      // proves nothing either; report `unknown` and let the coordinator refuse.
      return {
        termination: {
          kind: 'unknown',
          why: `no terminal carrying eamilos.attempt=${attemptId} was discoverable; termination is not observable`,
        },
      };
    }
    const facts = await backend.facts(owned[0]!.address);
    return { termination: facts.termination };
  } catch (error) {
    return {
      termination: {
        kind: 'unknown',
        why: `termination could not be observed: ${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }
}

interface ResolvedReplacement {
  readonly eligible: boolean;
  readonly reason: string;
  readonly replacementAttemptId: string;
  readonly replacementHarnessId: string;
  readonly sourceHarnessId: string;
  readonly eligibility: {
    readonly eligible: boolean;
    readonly reason: string;
    readonly policyAllows: boolean;
    readonly policyReason: string;
  };
  readonly reservation: { readonly held: boolean; readonly holder: string; readonly resourceKey: string } | null;
}

/**
 * Ask the resource authority whether a replacement may run, and reserve for it.
 *
 * When resources are not gated (`resourceGate === undefined`) there is no authority to consult, and
 * a handoff cannot claim eligibility it never checked. It is refused with that reason rather than
 * being waved through — `assessHandoff` already refuses a missing reservation, and inventing one
 * here is the exact substitution FD-006 §5 forbids in the principal demonstration.
 */
function resolveReplacementEligibility(
  resourceGate: ResourceGate | undefined,
  sourceAttemptId: string,
): ResolvedReplacement {
  const no = (reason: string): ResolvedReplacement => ({
    eligible: false,
    reason,
    replacementAttemptId: '',
    replacementHarnessId: '',
    sourceHarnessId: '',
    eligibility: { eligible: false, reason, policyAllows: false, policyReason: reason },
    reservation: null,
  });

  const router = resourceGate?.routing;
  if (router === undefined || router === null) {
    return no('no resource authority is configured, so replacement eligibility cannot be established');
  }

  const decision = router.route({ requiredCapabilities: [] });
  if (decision.outcome !== 'selected' || decision.selected === null) {
    return no(
      `the resource authority selected no harness for a replacement (${decision.outcome}); ` +
        'an ineligible replacement is not replaced',
    );
  }

  const selected = decision.selected;
  const replacementAttemptId = `${sourceAttemptId}-r${Date.now().toString(36)}`;
  const reservation = router.reserve(decision, {
    amount: 1,
    holder: replacementAttemptId,
    ttlMs: 60 * 60 * 1000,
  });

  if (!reservation.ok || reservation.reservation === null) {
    return no(`the resource authority refused a reservation for the replacement: ${reservation.reason}`);
  }

  return {
    eligible: true,
    reason: `the resource authority selected '${selected.key.harnessId}' and reserved for the replacement`,
    replacementAttemptId,
    replacementHarnessId: selected.key.harnessId,
    sourceHarnessId: selected.key.harnessId,
    eligibility: {
      eligible: true,
      reason: 'selected by the resource authority',
      policyAllows: true,
      policyReason: 'the resource policy admitted the selected harness',
    },
    reservation: {
      held: true,
      holder: replacementAttemptId,
      resourceKey: reservation.reservation.ledgerKey,
    },
  };
}
