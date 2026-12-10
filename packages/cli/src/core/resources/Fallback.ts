import type { RetryClass } from '../execution/errorTaxonomy.js';
import type { BillingClass, ResourceKey } from './ResourceIdentity.js';
import { resourceKeyString } from './ResourceIdentity.js';
import type { PolicyId } from './ResourcePolicy.js';
import { POLICIES } from './ResourcePolicy.js';

/**
 * EAM-P04 CP-09 (P04-AC §W.8, V.12, V.16, V.17) — failure classification and safe fallback.
 *
 * ## Three questions, kept apart
 *
 * A failure can be:
 *   (a) **this resource's fault, temporarily** → wait or retry elsewhere
 *   (b) **this resource's fault, permanently** → never retry it for this task
 *   (c) **the task's fault** → retrying anywhere is wrong
 *
 * Phase 03's `FailurePolicy` answers (a) and (b) through `RetryClass`. Phase 04 must add (c) for
 * one specific reason: §D.3 says a **partially completed task must not be blindly rerun**. A
 * timeout after a workspace edit is not a transient failure to be retried — retrying re-applies the
 * edit. So the decision here depends on `evidenceOfPartialWork`, which `RetryClass` alone cannot
 * express.
 *
 * ## What fallback may not do (V.12)
 *
 * Fallback **must not silently change the billing class**. If Free Only selected a free resource and
 * it failed, the router may fall back — but only onto another resource that is also free. Quietly
 * completing the task on a metered resource would spend the founder's money to satisfy a policy
 * whose entire purpose was "do not spend".
 *
 * The mechanism is `pinsBillingClass`, declared by the policy itself, so adding a seventh policy
 * cannot forget it.
 */

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface FallbackCandidate {
  key: ResourceKey;
  displayName: string;
  billingClass: BillingClass;
  /** Whether the founder authorised automatic switching onto this resource (§C.4). */
  automaticSwitchPermitted: boolean;
  /** Whether it passed the availability gate and its own policy evaluation. */
  eligible: boolean;
  /** Optional note from eligibility, for the report. */
  ineligibilityReason?: string;
}

export interface FailureContext {
  policy: PolicyId;
  /** The resource that failed. */
  failedKey: ResourceKey;
  failedBillingClass: BillingClass;
  retryClass: RetryClass;
  /** Retry-after the provider demanded, when it stated one. */
  retryAfterMs: number | null;
  /** Whether a provider-stated reset exists (not whether it has passed). */
  resetAt: string | null;
  /** Attempts already made against this same resource for this task. */
  attemptsOnFailedResource: number;
  /**
   * §D.3 — evidence that work was already done. Set by the caller from workspace diff, checkpoint
   * refs, or execution records. Never inferred from "it ran for a while".
   */
  partialWork: {
    present: boolean;
    checkpointRef?: string;
    workspaceModified?: boolean;
    /** Whether continuing from the checkpoint is safe — a *separate* judgement the caller makes. */
    continuationSafe?: boolean;
  };
  candidates: FallbackCandidate[];
}

export type FallbackAction =
  | 'retry_same'
  | 'fallback_to_other'
  | 'wait_then_retry'
  | 'park_and_recommend'
  | 'stop_permanent'
  | 'stop_auth'
  | 'stop_policy'
  | 'stop_user_cancelled';

export interface FallbackDecision {
  action: FallbackAction;
  /** The chosen fallback, when the action is `fallback_to_other`. */
  target?: FallbackCandidate;
  /** Candidates considered and why each was refused. Never empty for a fallback (V.23). */
  refused: Array<{ displayName: string; reason: string }>;
  /** True when falling back would have changed billing class and was therefore not done (V.12). */
  billingClassBlockedFallback: boolean;
  /** What the user should do, when the router cannot act alone. */
  recommendation: string;
  notes: string[];
}

/** A resource that has failed this many times for the same task is not tried again. */
export const MAX_ATTEMPTS_PER_RESOURCE = 2;

/**
 * Decide what happens after a failure.
 *
 * Order of consideration is deliberate:
 *   1. terminal classes (policy, user cancellation) — nothing else matters
 *   2. partial work — parks *before* retry logic, because §D.3 outranks convenience (V.17)
 *   3. permanent task-level failures — retrying elsewhere repeats the mistake
 *   4. transient — retry same, or wait when a real reset is known
 *   5. resource exhaustion — fall back, subject to V.12
 */
export function decideFallback(context: FailureContext): FallbackDecision {
  const notes: string[] = [];
  const refused: Array<{ displayName: string; reason: string }> = [];
  const policy = POLICIES[context.policy];
  const pins = policy.pinsBillingClass;

  // 1 — classes where no recovery is appropriate.
  if (context.retryClass === 'cancelled_by_user') {
    return {
      action: 'stop_user_cancelled',
      refused,
      billingClassBlockedFallback: false,
      recommendation: 'the execution was cancelled by the user and will not be resumed automatically',
      notes,
    };
  }
  if (context.retryClass === 'policy') {
    return {
      action: 'stop_policy',
      refused,
      billingClassBlockedFallback: false,
      recommendation: 'a policy refused this request; changing resource will not change the policy decision',
      notes,
    };
  }

  // 2 — §D.3 / V.17. Partial work is checked before any retry, for every retry class.
  if (context.partialWork.present) {
    const where = context.partialWork.checkpointRef ?? 'no checkpoint reference';
    if (context.partialWork.continuationSafe === true) {
      notes.push(`partial work present (${where}); safe continuation is available`);
      // Safe continuation is not a retry of the failed step — it is a resume, which the caller
      // performs. The router's own decision is to stop and say so.
      return {
        action: 'park_and_recommend',
        refused,
        billingClassBlockedFallback: false,
        recommendation:
          `execution paused with recoverable state at ${where}. Continuing is safe; automatic rerun is not performed ` +
          'because it would repeat work that already succeeded (§D.3)',
        notes,
      };
    }
    notes.push(`partial work present (${where}) and continuation safety is not established`);
    return {
      action: 'park_and_recommend',
      refused,
      billingClassBlockedFallback: false,
      recommendation:
        `execution parked with recoverable state at ${where}. Automatic retry is refused: the task was partially ` +
        'completed and rerunning it blind could duplicate or destroy the work already done (§D.3, V.17). ' +
        'Review the workspace and resume explicitly, or discard the checkpoint and start over.',
      notes,
    };
  }

  // 3 — permanent classes where the *task* is the problem.
  if (context.retryClass === 'permanent' || context.retryClass === 'validation') {
    return {
      action: 'stop_permanent',
      refused,
      billingClassBlockedFallback: false,
      recommendation:
        context.retryClass === 'permanent'
          ? 'the request was permanently rejected; another resource would reject it for the same reason'
          : 'the result failed validation; retrying the same request is expected to produce the same invalid result',
      notes,
    };
  }

  // 4 — authentication: another account may genuinely work, so fallback is allowed, but only onto
  // a resource the founder authorised automatic switching to.
  if (context.retryClass === 'authentication') {
    return buildFallback(context, pins, refused, notes, 'authentication failed on the selected resource');
  }

  // 5 — transient: retry the same resource, up to a bound. V.16 — never past its classification.
  if (context.retryClass === 'transient') {
    if (context.attemptsOnFailedResource < MAX_ATTEMPTS_PER_RESOURCE) {
      return {
        action: 'retry_same',
        refused,
        billingClassBlockedFallback: false,
        recommendation: `transient failure; retrying the same resource (attempt ${context.attemptsOnFailedResource + 1} of ${MAX_ATTEMPTS_PER_RESOURCE})`,
        notes,
      };
    }
    if (context.retryAfterMs !== null && context.retryAfterMs > 0) {
      return {
        action: 'wait_then_retry',
        refused,
        billingClassBlockedFallback: false,
        recommendation: `provider stated retry-after of ${context.retryAfterMs}ms; waiting is the correct action, not switching`,
        notes,
      };
    }
    return buildFallback(context, pins, refused, notes, 'transient failures exhausted the retry bound');
  }

  // 6 — resource exhaustion: the flagship case for fallback.
  if (context.retryClass === 'resource_exhausted') {
    if (context.resetAt !== null) {
      notes.push(
        `provider stated a reset at ${context.resetAt}; this is a claim, not a confirmation of restoration (V.15)`,
      );
    }
    return buildFallback(context, pins, refused, notes, 'allowance is exhausted on the selected resource');
  }

  // 7 — unknown: treat conservatively. Retrying an unclassified failure is how a task gets run
  // three times and charged for twice.
  return {
    action: 'park_and_recommend',
    refused,
    billingClassBlockedFallback: false,
    recommendation:
      'the failure could not be classified, so no automatic recovery is attempted; inspect the evidence and choose an action',
    notes,
  };
}

function buildFallback(
  context: FailureContext,
  pinsBillingClass: boolean,
  refused: Array<{ displayName: string; reason: string }>,
  notes: string[],
  cause: string,
): FallbackDecision {
  let billingClassBlockedFallback = false;

  for (const candidate of context.candidates) {
    const keyString = resourceKeyString(candidate.key);
    if (keyString === resourceKeyString(context.failedKey)) {
      refused.push({ displayName: candidate.displayName, reason: 'already failed for this task' });
      continue;
    }
    if (pinsBillingClass && candidate.billingClass !== context.failedBillingClass) {
      billingClassBlockedFallback = true;
      refused.push({
        displayName: candidate.displayName,
        reason:
          `billing class '${candidate.billingClass}' differs from the failed resource's ` +
          `'${context.failedBillingClass}'; the policy pins the billing class and falling back would ` +
          'silently change what the founder authorised (V.12)',
      });
      continue;
    }
    if (!candidate.automaticSwitchPermitted) {
      refused.push({
        displayName: candidate.displayName,
        reason: 'the founder has not authorised automatic switching onto this resource (§C.4)',
      });
      continue;
    }
    if (!candidate.eligible) {
      refused.push({
        displayName: candidate.displayName,
        reason: candidate.ineligibilityReason ?? 'resource is not eligible',
      });
      continue;
    }

    notes.push(`fallback target ${candidate.displayName} preserves billing class '${candidate.billingClass}'`);
    return {
      action: 'fallback_to_other',
      target: candidate,
      refused,
      billingClassBlockedFallback,
      recommendation: `${cause}; switching to ${candidate.displayName} under the same resource policy`,
      notes,
    };
  }

  return {
    action: 'park_and_recommend',
    refused,
    billingClassBlockedFallback,
    recommendation: buildRecommendation(context, cause, billingClassBlockedFallback),
    notes,
  };
}

function buildRecommendation(context: FailureContext, cause: string, billingBlocked: boolean): string {
  if (billingBlocked) {
    return (
      `${cause}, and every remaining candidate has a different billing class. The active policy pins the billing ` +
      'class, so nothing was switched to. Either wait for the resource to recover, or explicitly choose a policy ' +
      'that permits the other billing class.'
    );
  }
  return `${cause}, and no other resource may be switched to automatically. Check user configuration for permitted ' +
    'resources, or select one manually.`;
}
