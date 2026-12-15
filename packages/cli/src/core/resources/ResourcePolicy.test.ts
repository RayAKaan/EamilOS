import { describe, expect, it } from 'vitest';
import {
  ALL_POLICY_IDS,
  POLICIES,
  resolvePolicy,
  revalidate,
  type PolicyContext,
} from './ResourcePolicy.js';
import { asAccountId, asHarnessId, asModelId, asProviderId } from './ResourceIdentity.js';
import type { AllowanceSnapshot } from './ResourceObservation.js';
import type { AvailabilityAxes } from './AvailabilityState.js';

/**
 * EAM-P04 CP-06 — the six policies, and specifically their stated behaviour under uncertainty.
 */

const key = {
  harnessId: asHarnessId('claude-code'),
  providerId: asProviderId('anthropic'),
  accountId: asAccountId('acct'),
  modelId: asModelId('sonnet'),
};

const snapshot = (over: Partial<AllowanceSnapshot> = {}): AllowanceSnapshot => ({
  key: 'k',
  unit: 'requests',
  reported: 500,
  limit: 1000,
  estimated: 500,
  lastObservedAt: '2026-12-10T09:00:00.000Z',
  neverObserved: false,
  resetAt: null,
  resetConfirmed: false,
  retryAfterMs: null,
  contradictions: [],
  stale: false,
  sources: ['provider_usage_endpoint'],
  ...over,
});

const axes = (over: Partial<AvailabilityAxes> = {}): AvailabilityAxes => ({
  installation: 'installed',
  authentication: 'authenticated',
  billing: 'eligible',
  allowance: 'ample',
  health: 'healthy',
  permission: 'permitted',
  ...over,
});

const ctx = (over: Partial<PolicyContext> = {}): PolicyContext => ({
  key,
  billingClass: 'free',
  billingEvidence: { strength: 'provider_documented', source: 'https://example.com/pricing' },
  axes: axes(),
  snapshot: snapshot(),
  spentUsd: null,
  spendingLimitUsd: null,
  manuallySelected: false,
  automaticSwitchPermitted: true,
  priority: 0,
  ...over,
});

describe('Free Only — unknown is not free (V.3)', () => {
  const policy = POLICIES.free_only;

  it('allows a documented free resource with observed allowance', () => {
    const decision = policy.evaluate(ctx());
    expect(decision.verdict).toBe('allow');
    expect(decision.pinsBillingClass).toBe(true);
  });

  it('rejects an unknown billing class', () => {
    const decision = policy.evaluate(ctx({ billingClass: 'unknown', billingEvidence: undefined }));
    expect(decision.verdict).toBe('reject');
    expect(decision.reasons.join(' ')).toMatch(/unknown is not free/);
  });

  it('rejects a resource that merely claims to be free', () => {
    // The counterfactual case: without the evidence check, a catalog entry could declare itself
    // free and Free Only would spend money through the policy that promises no spend.
    const decision = policy.evaluate(ctx({ billingEvidence: { strength: 'asserted' } }));
    expect(decision.verdict).toBe('reject');
    expect(decision.reasons.join(' ')).toMatch(/not authoritative/);
  });

  it('rejects metered and subscription-included resources', () => {
    expect(policy.evaluate(ctx({ billingClass: 'metered' })).verdict).toBe('reject');
    expect(policy.evaluate(ctx({ billingClass: 'subscription_included' })).verdict).toBe('reject');
  });

  it('rejects an unobserved allowance', () => {
    const decision = policy.evaluate(ctx({ snapshot: snapshot({ neverObserved: true, reported: null, limit: null, estimated: null }) }));
    expect(decision.verdict).toBe('reject');
    expect(decision.reasons.join(' ')).toMatch(/unknown/);
  });

  it('rejects an exhausted allowance', () => {
    expect(policy.evaluate(ctx({ snapshot: snapshot({ reported: 0 }) })).verdict).toBe('reject');
  });
});

describe('Subscription Included — the one policy that proceeds on an unobserved allowance', () => {
  const policy = POLICIES.subscription_included;

  it('allows an unobserved allowance but records the assumption', () => {
    const decision = policy.evaluate(ctx({
      billingClass: 'subscription_included',
      snapshot: snapshot({ neverObserved: true, reported: null, limit: null, estimated: null }),
    }));
    expect(decision.verdict).toBe('allow');
    expect(decision.assumptions.join(' ')).toMatch(/allowance is unknown/);
  });

  it('still rejects unknown billing', () => {
    expect(policy.evaluate(ctx({ billingClass: 'unknown' })).verdict).toBe('reject');
  });

  it('rejects an exhausted subscription', () => {
    expect(policy.evaluate(ctx({ billingClass: 'subscription_included', snapshot: snapshot({ reported: 0 }) })).verdict).toBe('reject');
  });
});

describe('Local Only', () => {
  const policy = POLICIES.local_only;

  it('allows a local resource with nothing to observe', () => {
    const decision = policy.evaluate(ctx({
      billingClass: 'local',
      snapshot: snapshot({ neverObserved: true, reported: null, limit: null, estimated: null }),
    }));
    expect(decision.verdict).toBe('allow');
  });

  it('treats unknown billing as not local', () => {
    const decision = policy.evaluate(ctx({ billingClass: 'unknown' }));
    expect(decision.verdict).toBe('reject');
    expect(decision.reasons.join(' ')).toMatch(/not local/);
  });
});

describe('Budget Controlled — an unobservable budget is not a budget', () => {
  const policy = POLICIES.budget_controlled;

  it('rejects when no spending limit is configured', () => {
    const decision = policy.evaluate(ctx({ spendingLimitUsd: null }));
    expect(decision.verdict).toBe('reject');
    expect(decision.reasons.join(' ')).toMatch(/unbounded budget is not a budget/);
  });

  it('rejects when spend cannot be observed', () => {
    const decision = policy.evaluate(ctx({ spendingLimitUsd: 10, spentUsd: null }));
    expect(decision.verdict).toBe('reject');
    expect(decision.reasons.join(' ')).toMatch(/cannot be enforced/);
  });

  it('rejects at or over the ceiling', () => {
    expect(policy.evaluate(ctx({ spendingLimitUsd: 10, spentUsd: 10 })).verdict).toBe('reject');
    expect(policy.evaluate(ctx({ spendingLimitUsd: 10, spentUsd: 9.99 })).verdict).toBe('allow');
  });

  it('permits a metered resource within the ceiling', () => {
    const decision = policy.evaluate(ctx({ billingClass: 'metered', spendingLimitUsd: 10, spentUsd: 1 }));
    expect(decision.verdict).toBe('allow');
    expect(decision.pinsBillingClass).toBe(false);
  });
});

describe('Best Available — the only policy that allows without knowing', () => {
  const policy = POLICIES.best_available;

  it('allows and records both unknowns', () => {
    const decision = policy.evaluate(ctx({
      billingClass: 'unknown',
      billingEvidence: undefined,
      snapshot: snapshot({ neverObserved: true, reported: null, limit: null, estimated: null }),
    }));
    expect(decision.verdict).toBe('allow');
    expect(decision.assumptions.length).toBeGreaterThanOrEqual(2);
    expect(decision.assumptions.join(' ')).toMatch(/may incur spend/);
    expect(decision.assumptions.join(' ')).toMatch(/allowance is unknown/);
  });

  it('still refuses an exhausted resource', () => {
    expect(policy.evaluate(ctx({ billingClass: 'metered', snapshot: snapshot({ reported: 0 }) })).verdict).toBe('reject');
  });

  it('does not pin the billing class, so fallback may cross classes under it', () => {
    expect(policy.pinsBillingClass).toBe(false);
  });
});

describe('Manual — selection is not a bypass (V.19)', () => {
  const policy = POLICIES.manual;

  it('rejects a resource the user did not name', () => {
    expect(policy.evaluate(ctx({ manuallySelected: false })).verdict).toBe('reject');
  });

  it('allows a named, available resource', () => {
    expect(policy.evaluate(ctx({ manuallySelected: true })).verdict).toBe('allow');
  });

  it('does not let a name override the spending ceiling', () => {
    const decision = policy.evaluate(ctx({ manuallySelected: true, spendingLimitUsd: 5, spentUsd: 5 }));
    expect(decision.verdict).toBe('reject');
    expect(decision.reasons.join(' ')).toMatch(/does not override/);
  });

  it('does not let a name override availability', () => {
    const decision = policy.evaluate(ctx({ manuallySelected: true, axes: axes({ installation: 'not_installed' }) }));
    expect(decision.verdict).toBe('reject');
    expect(decision.reasons.join(' ')).toMatch(/does not bypass availability/);
  });
});

describe('precedence and revalidation', () => {
  it('uses the most restrictive policy in force', () => {
    const resolved = resolvePolicy(['best_available', 'free_only']);
    expect(resolved.effective).toBe('free_only');
    expect(resolved.overridden).toEqual(['best_available']);
    expect(resolved.rationale).toMatch(/more restrictive/);
  });

  it('lets an explicit manual selection outrank the ordering', () => {
    expect(resolvePolicy(['free_only', 'manual']).effective).toBe('manual');
  });

  it('defaults to routing nothing when no policy is configured', () => {
    const resolved = resolvePolicy([]);
    expect(resolved.rationale).toMatch(/nothing is eligible/);
  });

  it('declares its uncertainty rule for every policy', () => {
    for (const id of ALL_POLICY_IDS) {
      expect(POLICIES[id].uncertaintyRule.length).toBeGreaterThan(20);
      expect(POLICIES[id].description.length).toBeGreaterThan(10);
    }
  });

  it('rejects a stale proposal (V.13)', () => {
    const proposal = {
      decision: POLICIES.free_only.evaluate(ctx()),
      key,
      decidedAtMs: 1_000,
      validForMs: 30_000,
    };
    const result = revalidate(proposal, ctx(), 40_000);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/validity window/);
  });

  it('rejects a proposal whose facts changed while it waited (V.13)', () => {
    const proposal = {
      decision: POLICIES.free_only.evaluate(ctx()),
      key,
      decidedAtMs: 1_000,
      validForMs: 60_000,
    };
    const result = revalidate(proposal, ctx({ snapshot: snapshot({ reported: 0 }) }), 2_000);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/revalidation rejected/);
  });
});
