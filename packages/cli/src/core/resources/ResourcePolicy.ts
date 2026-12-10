import { z } from 'zod';
import type { BillingClass, ResourceEvidence, ResourceKey } from './ResourceIdentity.js';
import { isAuthoritative } from './ResourceIdentity.js';
import type { AllowanceSnapshot } from './ResourceObservation.js';
import { interpretAllowance } from './ResourceObservation.js';
import type { AvailabilityAxes } from './AvailabilityState.js';
import { mayAttempt } from './AvailabilityState.js';

/**
 * EAM-P04 CP-06 (P04-AC §W.5, V.3, V.4, V.9, V.12, V.13, V.18, V.19) — the six resource policies.
 *
 * ## The design rule every policy obeys
 *
 * **A policy must state what it does when it does not know.** Not "handles unknown gracefully" —
 * a specific, written, testable rule. Each of the six below has one, and the rules differ because
 * the policies exist for different reasons:
 *
 * | Policy | On unknown billing | On unknown allowance |
 * |---|---|---|
 * | Free Only | **reject** — this policy exists to guarantee no spend | reject |
 * | Subscription Included | reject (a subscription is a specific claim) | allow, and record the assumption |
 * | Local Only | allow (no billing exists for local execution) | allow |
 * | Budget Controlled | reject unless a spending limit is configured and spend is observable | allow, decrementing against the limit only when observable |
 * | Best Available | allow, record | allow, record |
 * | Manual | reject unless the user named it | allow |
 *
 * The important case is the first row. Free Only is the one policy whose entire purpose is
 * "guarantee I am not charged", so it must refuse an unknown billing class. If it allowed unknown,
 * then a resource whose billing nobody had established would be routed to by the policy promising
 * no spend — the worst possible failure, and exactly what V.3 forbids.
 *
 * ## Why this is not one function with flags
 *
 * A boolean matrix across six policies would produce 32 impossible combinations and no readable
 * answer to "why was this rejected". Each policy is an object with a name, a stated rationale, and
 * an `evaluate` that returns a *decision with reasons*. Reports quote the reasons; tests assert them.
 */

// ---------------------------------------------------------------------------
// Decision
// ---------------------------------------------------------------------------

export const PolicyIdSchema = z.enum([
  'free_only',
  'subscription_included',
  'local_only',
  'budget_controlled',
  'best_available',
  'manual',
]);
export type PolicyId = z.infer<typeof PolicyIdSchema>;

export interface PolicyContext {
  key: ResourceKey;
  billingClass: BillingClass;
  billingEvidence: ResourceEvidence | undefined;
  axes: AvailabilityAxes;
  snapshot: AllowanceSnapshot;
  /** USD spent against the configured limit so far, when the founder set one. */
  spentUsd: number | null;
  /** The founder's ceiling in USD, when set. `null` = no ceiling configured. */
  spendingLimitUsd: number | null;
  /** Whether the user explicitly named this resource (Manual). */
  manuallySelected: boolean;
  /** Whether the founder authorised automatic switching onto this resource (§C.4). */
  automaticSwitchPermitted: boolean;
  /** This resource's priority weight from user configuration (higher = preferred). */
  priority: number;
  /**
   * The reason billing was found ineligible, when it was.
   *
   * The router computes billing eligibility against the policy before filtering, and the hard gate
   * then refuses the resource. Without this field the refusal would read `billing:
   * ineligible_by_policy`, which is a code rather than a reason — and "subscription-included is not
   * free, because the subscription itself is a cost" is the sentence the user needs (V.23).
   */
  billingIneligibleReason?: string;
}

export type PolicyVerdict = 'allow' | 'reject';

export interface PolicyDecision {
  policy: PolicyId;
  verdict: PolicyVerdict;
  /** Why, in the order the checks ran. Every rejection has at least one. */
  reasons: string[];
  /**
   * Assumptions the *caller* must carry forward — e.g. "allowance unknown, proceeding". These are
   * surfaced in reports so an allowed-anyway decision is never invisible (V.23).
   */
  assumptions: string[];
  /** True when this policy will not let the router fall back onto a different billing class. */
  pinsBillingClass: boolean;
}

/**
 * A resource policy.
 *
 * `pinsBillingClass` is how V.12 is enforced without a special case in the fallback code: a policy
 * that pins declares it here, and the fallback logic refuses any candidate whose billing class
 * differs from the original. Free Only pins; Best Available does not.
 */
export interface ResourcePolicy {
  id: PolicyId;
  displayName: string;
  /** One sentence a user could read. */
  description: string;
  /** What this policy does when a fact is unknown — stated, not implied. */
  uncertaintyRule: string;
  pinsBillingClass: boolean;
  evaluate(context: PolicyContext): PolicyDecision;
}

const decision = (
  policy: PolicyId,
  verdict: PolicyVerdict,
  reasons: string[],
  assumptions: string[] = [],
  pinsBillingClass = false,
): PolicyDecision => ({ policy, verdict, reasons, assumptions, pinsBillingClass });

/** Shared hard gate: a resource that cannot be attempted is not eligible under any policy. */
function hardGate(context: PolicyContext, policy: PolicyId, pins: boolean): PolicyDecision | null {
  const attempt = mayAttempt(context.axes);
  if (!attempt.allowed) {
    const reasons = [`availability gate: ${attempt.reason}`];
    if (attempt.reason.startsWith('billing:') && context.billingIneligibleReason !== undefined) {
      reasons.push(context.billingIneligibleReason);
    }
    return decision(policy, 'reject', reasons, [], pins);
  }
  return null;
}

// ---------------------------------------------------------------------------
// 1. Free Only
// ---------------------------------------------------------------------------

export const freeOnlyPolicy: ResourcePolicy = {
  id: 'free_only',
  displayName: 'Free Only',
  description: 'Use only resources whose usage cannot result in a charge. If that cannot be established, use nothing.',
  uncertaintyRule:
    'Unknown billing is rejected, and so is an unsubstantiated claim of being free. This policy exists to guarantee '
    + 'no spend, so it may not act on a guess (V.3).',
  pinsBillingClass: true,
  evaluate(context) {
    const gate = hardGate(context, 'free_only', true);
    if (gate !== null) return gate;

    const reasons: string[] = [];
    const assumptions: string[] = [];

    if (context.billingClass === 'unknown') {
      return decision('free_only', 'reject', [
        'billing class is unknown; Free Only rejects unknown billing because unknown is not free (V.3)',
      ], [], true);
    }

    if (context.billingClass === 'metered') {
      return decision('free_only', 'reject', [
        'resource is metered; Free Only never routes to a metered resource',
      ], [], true);
    }

    if (context.billingClass === 'subscription_included') {
      return decision('free_only', 'reject', [
        'resource is subscription-included, which is not free: the subscription itself is a cost, '
        + 'and using it consumes an allowance the founder paid for. Use Subscription Included instead',
      ], [], true);
    }

    // free or local from here.
    if (!isAuthoritative(context.billingEvidence)) {
      return decision('free_only', 'reject', [
        `billing is declared '${context.billingClass}' but the evidence is not authoritative `
        + '(an assertion by a definition or catalog entry is not evidence of a billing arrangement)',
      ], [], true);
    }
    reasons.push(`billing is '${context.billingClass}' with authoritative evidence`);

    const allowance = interpretAllowance(context.snapshot);
    if (allowance.kind === 'exhausted') {
      return decision('free_only', 'reject', [
        'allowance is exhausted',
        allowance.resetAt === null
          ? 'no provider-stated reset is known'
          : `provider-stated reset at ${allowance.resetAt}, restoration not yet confirmed`,
      ], [], true);
    }
    if (allowance.kind === 'unknown') {
      return decision('free_only', 'reject', [
        `allowance is unknown (${allowance.reason}); Free Only does not spend against an unobserved allowance`,
      ], [], true);
    }

    reasons.push(`allowance ${allowance.remaining} ${allowance.unit} reported available`);
    if (context.snapshot.stale) assumptions.push('allowance observation is stale but within policy tolerance');
    return decision('free_only', 'allow', reasons, assumptions, true);
  },
};

// ---------------------------------------------------------------------------
// 2. Subscription Included
// ---------------------------------------------------------------------------

export const subscriptionIncludedPolicy: ResourcePolicy = {
  id: 'subscription_included',
  displayName: 'Subscription Included',
  description: "Use only resources whose usage is covered by a subscription the founder already pays for.",
  uncertaintyRule:
    'Unknown billing is rejected — a subscription is a specific claim, and "probably included" is not one. '
    + 'Unknown *allowance* is allowed, because a subscription with no visible counter is the normal case; the '
    + 'assumption is recorded (V.4).',
  pinsBillingClass: true,
  evaluate(context) {
    const gate = hardGate(context, 'subscription_included', true);
    if (gate !== null) return gate;

    const reasons: string[] = [];
    const assumptions: string[] = [];

    if (context.billingClass === 'unknown') {
      return decision('subscription_included', 'reject', [
        'billing class is unknown; a subscription cannot be assumed',
      ], [], true);
    }
    if (context.billingClass === 'metered') {
      return decision('subscription_included', 'reject', [
        'resource is metered per use, so it is not included in a subscription',
      ], [], true);
    }
    if (context.billingClass === 'local') {
      return decision('subscription_included', 'reject', [
        'resource is local; there is no subscription to be included in. Use Local Only',
      ], [], true);
    }
    if (!isAuthoritative(context.billingEvidence)) {
      return decision('subscription_included', 'reject', [
        'subscription inclusion is declared but not supported by authoritative evidence',
      ], [], true);
    }
    reasons.push('billing is subscription-included with authoritative evidence');

    const allowance = interpretAllowance(context.snapshot);
    if (allowance.kind === 'exhausted') {
      return decision('subscription_included', 'reject', [
        'subscription allowance is exhausted; included usage has a ceiling and it has been reached',
      ], [], true);
    }
    if (allowance.kind === 'unknown') {
      // Deliberate: this is the one policy where proceeding on an unobserved allowance is right.
      assumptions.push(
        `allowance is unknown (${allowance.reason}); proceeding because the founder's subscription bears the cost, not a per-use charge`,
      );
      return decision('subscription_included', 'allow', reasons, assumptions, true);
    }

    reasons.push(`allowance ${allowance.remaining} ${allowance.unit} reported available`);
    return decision('subscription_included', 'allow', reasons, assumptions, true);
  },
};

// ---------------------------------------------------------------------------
// 3. Local Only
// ---------------------------------------------------------------------------

export const localOnlyPolicy: ResourcePolicy = {
  id: 'local_only',
  displayName: 'Local Only',
  description: 'Use only resources executing on this machine, with no network inference provider.',
  uncertaintyRule:
    'Billing is not consulted, because local execution has no per-use charge — but the resource must be '
    + 'positively classified local. `unknown` is not local (V.3 applied to a different axis).',
  pinsBillingClass: true,
  evaluate(context) {
    const gate = hardGate(context, 'local_only', true);
    if (gate !== null) return gate;

    if (context.billingClass !== 'local') {
      return decision('local_only', 'reject', [
        `billing class is '${context.billingClass}', not local; Local Only permits only local execution`,
      ], [], true);
    }
    if (context.snapshot.neverObserved) {
      // Local execution has no provider quota; nothing to observe is the expected state, not a gap.
      return decision('local_only', 'allow', ['resource is local; no provider allowance exists to observe'], [], true);
    }
    const allowance = interpretAllowance(context.snapshot);
    if (allowance.kind === 'exhausted') {
      return decision('local_only', 'reject', [
        'local resource reports exhaustion — this is a self-imposed or machine limit, not a provider quota',
      ], [], true);
    }
    return decision('local_only', 'allow', ['resource is local and not self-limited'], [], true);
  },
};

// ---------------------------------------------------------------------------
// 4. Budget Controlled
// ---------------------------------------------------------------------------

export const budgetControlledPolicy: ResourcePolicy = {
  id: 'budget_controlled',
  displayName: 'Budget Controlled',
  description: 'Permit spend, but never beyond a ceiling the founder has configured and EamilOS can observe.',
  uncertaintyRule:
    'Rejects when no spending limit is configured — "unlimited budget" is not a founder statement this product may '
    + 'assume. Allows unknown per-request cost only when spend is observable at all, because an unobservable budget '
    + 'is not a budget (V.4).',
  pinsBillingClass: false,
  evaluate(context) {
    const gate = hardGate(context, 'budget_controlled', false);
    if (gate !== null) return gate;

    if (context.spendingLimitUsd === null) {
      return decision('budget_controlled', 'reject', [
        'no spending limit is configured; Budget Controlled will not operate without a ceiling because an '
        + 'unbounded budget is not a budget',
      ]);
    }

    if (context.spentUsd === null) {
      return decision('budget_controlled', 'reject', [
        'spend cannot be observed for this resource, so the configured ceiling cannot be enforced',
      ]);
    }

    if (context.spentUsd >= context.spendingLimitUsd) {
      return decision('budget_controlled', 'reject', [
        `spent ${context.spentUsd.toFixed(2)} USD of a ${context.spendingLimitUsd.toFixed(2)} USD limit`,
      ]);
    }

    const reasons = [
      `spent ${context.spentUsd.toFixed(2)} of ${context.spendingLimitUsd.toFixed(2)} USD`,
    ];
    const assumptions: string[] = [];

    if (context.billingClass === 'unknown') {
      assumptions.push('billing class is unknown; permitted under Budget Controlled because spend is observable and bounded');
    }
    if (context.billingClass === 'metered') {
      reasons.push('resource is metered and within the configured ceiling');
    }

    const allowance = interpretAllowance(context.snapshot);
    if (allowance.kind === 'exhausted') {
      return decision('budget_controlled', 'reject', ['allowance is exhausted']);
    }
    if (allowance.kind === 'unknown') {
      assumptions.push(`allowance is unknown (${allowance.reason}); the spending ceiling is the operative control`);
    }

    return decision('budget_controlled', 'allow', reasons, assumptions, false);
  },
};

// ---------------------------------------------------------------------------
// 5. Best Available
// ---------------------------------------------------------------------------

export const bestAvailablePolicy: ResourcePolicy = {
  id: 'best_available',
  displayName: 'Best Available',
  description: 'Use whatever is available, honouring the ranked order, without a billing constraint.',
  uncertaintyRule:
    'Allows unknown billing and unknown allowance, recording both as assumptions. This policy is the only one that '
    + 'does, and the record is what makes that safe (V.23).',
  pinsBillingClass: false,
  evaluate(context) {
    const gate = hardGate(context, 'best_available', false);
    if (gate !== null) return gate;

    const reasons = ['policy places no billing constraint on the resource'];
    const assumptions: string[] = [];

    if (context.billingClass === 'unknown') {
      assumptions.push('billing class is unknown; Best Available may incur spend the founder has not classified');
    }
    if (context.billingClass === 'metered' && context.spendingLimitUsd === null) {
      assumptions.push('resource is metered and no spending limit is configured');
    }

    const allowance = interpretAllowance(context.snapshot);
    if (allowance.kind === 'exhausted') {
      return decision('best_available', 'reject', [
        'allowance is exhausted',
        allowance.resetConfirmed ? 'restoration is confirmed for a later window' : 'restoration is not confirmed',
      ]);
    }
    if (allowance.kind === 'unknown') {
      assumptions.push(`allowance is unknown (${allowance.reason}); proceeding under Best Available`);
    } else {
      reasons.push(`allowance ${allowance.remaining} ${allowance.unit} reported available`);
    }

    return decision('best_available', 'allow', reasons, assumptions, false);
  },
};

// ---------------------------------------------------------------------------
// 6. Manual
// ---------------------------------------------------------------------------

export const manualPolicy: ResourcePolicy = {
  id: 'manual',
  displayName: 'Manual',
  description: "Use only the resource the user explicitly named, and only if that resource is safe to use.",
  uncertaintyRule:
    'Rejects anything the user did not name. Being named does not waive the availability gate or the spending '
    + 'ceiling — manual selection is permission to prefer, not permission to violate (V.19).',
  pinsBillingClass: false,
  evaluate(context) {
    if (!context.manuallySelected) {
      return decision('manual', 'reject', ['user did not select this resource for the current execution']);
    }

    // Manual still runs the hard gate, and still cannot exceed a configured ceiling.
    const gate = hardGate(context, 'manual', false);
    if (gate !== null) return decision('manual', 'reject', [...gate.reasons, 'manual selection does not bypass availability']);

    if (context.spendingLimitUsd !== null && context.spentUsd !== null && context.spentUsd >= context.spendingLimitUsd) {
      return decision('manual', 'reject', [
        "configured spending limit is reached; manual selection does not override the founder's ceiling (V.19)",
      ]);
    }

    const assumptions: string[] = [];
    if (context.billingClass === 'unknown') {
      assumptions.push('user-selected resource has an unknown billing class; the selection is treated as the user bearing that risk');
    }
    const allowance = interpretAllowance(context.snapshot);
    if (allowance.kind === 'exhausted') {
      return decision('manual', 'reject', ['allowance is exhausted; you selected this resource but it cannot accept a request']);
    }
    if (allowance.kind === 'unknown') {
      assumptions.push(`allowance is unknown (${allowance.reason})`);
    }

    return decision('manual', 'allow', ['user explicitly selected this resource'], assumptions, false);
  },
};

// ---------------------------------------------------------------------------
// Registry and precedence
// ---------------------------------------------------------------------------

export const POLICIES: Record<PolicyId, ResourcePolicy> = {
  free_only: freeOnlyPolicy,
  subscription_included: subscriptionIncludedPolicy,
  local_only: localOnlyPolicy,
  budget_controlled: budgetControlledPolicy,
  best_available: bestAvailablePolicy,
  manual: manualPolicy,
};

export const ALL_POLICY_IDS: PolicyId[] = [
  'free_only',
  'subscription_included',
  'local_only',
  'budget_controlled',
  'best_available',
  'manual',
];

/**
 * Precedence across the policies (`P04-AC` §W.5).
 *
 * The question this answers: the founder may hold more than one policy (e.g. a project allows
 * Budget Controlled, the user profile says Free Only). Which binds?
 *
 * **The most restrictive wins**, with one exception: an explicit Manual selection outranks the
 * ordering entirely, because the user pressed a button and the router's job is then to *check* it,
 * not to overrule it. Manual still cannot bypass the hard gate or a spending ceiling (V.19), so
 * this is safe — and it means a user is never told "you cannot run this" by a policy they cannot see.
 *
 * `best_available` sits below everything because it constrains nothing.
 */
export const POLICY_PRECEDENCE: PolicyId[] = [
  'manual',
  'free_only',
  'local_only',
  'subscription_included',
  'budget_controlled',
  'best_available',
];

/**
 * Resolve the effective policy from everything that is in force.
 *
 * Returns the winner **and** the reasoning, because a user who set Free Only and sees the router
 * using Budget Controlled deserves to know which setting won and why.
 */
export function resolvePolicy(inForce: PolicyId[]): {
  effective: PolicyId;
  overridden: PolicyId[];
  rationale: string;
} {
  if (inForce.length === 0) {
    // Default-deny: no policy configured means nothing may be routed.
    return {
      effective: 'manual',
      overridden: [],
      rationale: 'no resource policy is configured; nothing is eligible until the user selects a policy',
    };
  }

  const sorted = [...inForce].sort(
    (a, b) => POLICY_PRECEDENCE.indexOf(a) - POLICY_PRECEDENCE.indexOf(b),
  );
  const effective = sorted[0];
  const overridden = sorted.slice(1);

  const rationale =
    overridden.length === 0
      ? `${effective} is the only policy in force`
      : `${effective} wins over ${overridden.join(', ')} because the more restrictive applicable policy governs`;

  return { effective, overridden, rationale };
}

/**
 * V.13 — policy must be revalidated at execution time, not only at selection time.
 *
 * Selection and launch are separated by real time: a probe, a checkpoint, a queue. In that window
 * an allowance can be exhausted, a user can disable a harness, a spending limit can be reached.
 * A decision is therefore a *proposal* with an expiry, and this function is what the launch path
 * calls immediately before invoking.
 */
export interface PolicyDecisionProposal {
  decision: PolicyDecision;
  key: ResourceKey;
  decidedAtMs: number;
  /** A proposal older than this must not be acted on. */
  validForMs: number;
}

export const DEFAULT_PROPOSAL_TTL_MS = 30_000;

export function revalidate(
  proposal: PolicyDecisionProposal,
  freshContext: PolicyContext,
  clockNowMs: number,
): { valid: boolean; reason: string; decision?: PolicyDecision } {
  const age = clockNowMs - proposal.decidedAtMs;
  if (age > proposal.validForMs) {
    return { valid: false, reason: `decision is ${age}ms old; exceeds its ${proposal.validForMs}ms validity window` };
  }
  const policy = POLICIES[proposal.decision.policy];
  const fresh = policy.evaluate(freshContext);
  if (fresh.verdict === 'reject') {
    return { valid: false, reason: `revalidation rejected: ${fresh.reasons.join('; ')}`, decision: fresh };
  }
  return { valid: true, reason: 'revalidation passed', decision: fresh };
}

export { BillingClassSchema as _BillingClassSchema } from './ResourceIdentity.js';
