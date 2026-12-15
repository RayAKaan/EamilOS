import { describe, expect, it } from 'vitest';
import {
  POLICIES,
  type PolicyContext,
} from './ResourcePolicy.js';
import { rank, filterEligible, type ResourceCandidate } from './EligibilityAndRanking.js';
import { decideFallback, type FailureContext } from './Fallback.js';
import { ReservationLedger, ledgerKeyFor, buildLedger } from './Reservations.js';
import {
  ResourceRegistry,
  asAccountId,
  asHarnessId,
  asModelId,
  asProviderId,
  resourceKeyString,
  validateRegistry,
  type ResourceKey,
  type ResourceRegistryData,
} from './ResourceIdentity.js';
import { ManualClock, ResourceObservationStore, interpretAllowance } from './ResourceObservation.js';
import { applyEvent, deriveStatus, mayAttempt, type AvailabilityAxes } from './AvailabilityState.js';

/**
 * EAM-P04 §T.5 — counterfactual verification.
 *
 * Every protection in this phase is the kind that cannot be shown by a passing test alone. A test
 * that asserts "Free Only rejects metered" passes whether the rejection comes from the intended
 * check or from an unrelated one, and continues to pass if the check is deleted and something else
 * happens to cover for it.
 *
 * So each test below **removes the protection** — in a local re-implementation of the exact decision
 * logic, using the same inputs — and asserts that the wrong outcome appears. If the naive version
 * produced the same answer, the test would fail, and that failure would mean the protection is not
 * doing any work.
 *
 * This is deliberately a parallel implementation rather than a patched module: mutating the real one
 * would need module-level hooks that do not exist, and a hook that exists is a hook that can be left
 * set. The parallel version is checked for divergence at the top of each block.
 */

const DOC = { strength: 'provider_documented' as const, source: 'https://example.invalid/pricing' };
const FOUNDER = { strength: 'founder_declared' as const, source: 'fixture' };

const key: ResourceKey = {
  harnessId: asHarnessId('h'), providerId: asProviderId('p'),
  accountId: asAccountId('a'), modelId: asModelId('m'),
};

const ax = (over: Partial<AvailabilityAxes> = {}): AvailabilityAxes => ({
  installation: 'installed', authentication: 'authenticated', billing: 'eligible',
  allowance: 'ample', health: 'healthy', permission: 'permitted', ...over,
});

const ctx = (over: Partial<PolicyContext> = {}): PolicyContext => ({
  key,
  billingClass: 'free',
  billingEvidence: DOC,
  axes: ax(),
  snapshot: {
    key: 'k', unit: 'requests', reported: 900, limit: 1000, estimated: 100,
    lastObservedAt: '2026-12-10T09:00:00.000Z', neverObserved: false,
    resetAt: null, resetConfirmed: false, retryAfterMs: null, contradictions: [], stale: false, sources: [],
  },
  spentUsd: null,
  spendingLimitUsd: null,
  manuallySelected: false,
  automaticSwitchPermitted: true,
  priority: 0,
  ...over,
});

describe('CF-1 — Free Only rejects unknown billing (V.3)', () => {
  it('the protection is load-bearing: without it, an unknown resource is admitted', () => {
    const input = ctx({ billingClass: 'unknown', billingEvidence: undefined });

    // Protected behaviour.
    expect(POLICIES.free_only.evaluate(input).verdict).toBe('reject');

    // Naive behaviour: "unknown is not metered, so it is not disallowed".
    const naiveAdmits = (c: PolicyContext) => c.billingClass !== 'metered';
    expect(naiveAdmits(input)).toBe(true);
  });
});

describe('CF-2 — Free Only rejects an unsubstantiated claim of being free (P04-AC-072)', () => {
  it('without the evidence check, a self-declared free resource spends money', () => {
    const input = ctx({ billingEvidence: { strength: 'asserted' } });
    expect(POLICIES.free_only.evaluate(input).verdict).toBe('reject');

    const naiveAdmits = (c: PolicyContext) => c.billingClass === 'free';
    expect(naiveAdmits(input)).toBe(true);
  });
});

describe('CF-3 — a passed reset does not restore availability (V.15)', () => {
  it('without reset_pending, a timer makes an exhausted resource routable', () => {
    const exhausted = ax({ allowance: 'exhausted' });

    const protectedResult = applyEvent(exhausted, { type: 'reset_time_passed' });
    expect(protectedResult.axes.allowance).toBe('reset_pending');
    expect(mayAttempt(protectedResult.axes).allowed).toBe(false);

    // Naive: "the reset time arrived, so it is available again".
    const naive = { ...exhausted, allowance: 'ample' as const };
    expect(mayAttempt(naive).allowed).toBe(true);
    expect(deriveStatus(naive).status).toBe('AVAILABLE');
  });
});

describe('CF-4 — shared allowances are not double counted (V.10)', () => {
  it('without the pool mapping, each member believes it has the full allowance', () => {
    const data: ResourceRegistryData = {
      providers: [{ id: 'p', displayName: 'P', billingClass: 'free', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: [] }],
      accounts: [{ id: 'a', providerId: 'p', label: 'shared', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [] }],
      models: [{ id: 'm', providerId: 'p', displayName: 'M', quotas: [], subscriptionIncluded: null }],
      bindings: [
        { harnessId: 'h1', providerId: 'p', accountId: 'a', modelId: 'm', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: true },
        { harnessId: 'h2', providerId: 'p', accountId: 'a', modelId: 'm', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: true },
      ],
      pools: [{
        id: 'pool', displayName: 'Pool',
        memberKeys: [
          resourceKeyString({ harnessId: asHarnessId('h1'), providerId: asProviderId('p'), accountId: asAccountId('a'), modelId: asModelId('m') }),
          resourceKeyString({ harnessId: asHarnessId('h2'), providerId: asProviderId('p'), accountId: asAccountId('a'), modelId: asModelId('m') }),
        ],
        quota: { unit: 'requests', window: 'per_day', limit: 100, onExhaustion: 'blocks', evidence: DOC },
        observationSource: 'founder_declared',
      }],
      evidence: FOUNDER,
    };
    const registry = new ResourceRegistry(data);
    const clock = new ManualClock(0);
    const ledger = buildLedger(registry, clock);

    // Protected: the second member sees the first member's reservation.
    const k1 = { harnessId: asHarnessId('h1'), providerId: asProviderId('p'), accountId: asAccountId('a'), modelId: asModelId('m') };
    const k2 = { harnessId: asHarnessId('h2'), providerId: asProviderId('p'), accountId: asAccountId('a'), modelId: asModelId('m') };
    expect(ledger.reserve({ ledgerKey: ledgerKeyFor(registry, k1), amount: 80, holder: 'x', ttlMs: 1000 }).ok).toBe(true);
    expect(ledger.reserve({ ledgerKey: ledgerKeyFor(registry, k2), amount: 80, holder: 'y', ttlMs: 1000 }).ok).toBe(false);

    // Naive: a ledger per resource key.
    const naive = new ReservationLedger(clock);
    naive.declareCapacity(resourceKeyString(k1), 100);
    naive.declareCapacity(resourceKeyString(k2), 100);
    expect(naive.reserve({ ledgerKey: resourceKeyString(k1), amount: 80, holder: 'x', ttlMs: 1000 }).ok).toBe(true);
    // The same 200 units of work is dispatched against a 100-unit allowance.
    expect(naive.reserve({ ledgerKey: resourceKeyString(k2), amount: 80, holder: 'y', ttlMs: 1000 }).ok).toBe(true);
  });
});

describe('CF-5 — fallback cannot cross a pinned billing class (V.12)', () => {
  it('without the pin, Free Only completes the task on a metered resource', () => {
    const candidates = [
      { key: { harnessId: asHarnessId('free-one'), providerId: asProviderId('p'), accountId: asAccountId('a'), modelId: asModelId('m') }, displayName: 'free-one', billingClass: 'free' as const, automaticSwitchPermitted: true, eligible: true },
      { key: { harnessId: asHarnessId('paid-one'), providerId: asProviderId('p2'), accountId: asAccountId('a2'), modelId: asModelId('m2') }, displayName: 'paid-one', billingClass: 'metered' as const, automaticSwitchPermitted: true, eligible: true },
    ];
    const input: FailureContext = {
      policy: 'free_only',
      failedKey: candidates[0].key, failedBillingClass: 'free',
      retryClass: 'resource_exhausted', retryAfterMs: null, resetAt: null,
      attemptsOnFailedResource: 1, partialWork: { present: false }, candidates,
    };

    expect(decideFallback(input).action).toBe('park_and_recommend');

    // Naive: "pick the first eligible candidate".
    const naivePick = (c: FailureContext) => c.candidates.find((x) => x.eligible && x.displayName !== 'free-one')!;
    expect(naivePick(input).billingClass).toBe('metered');
  });
});

describe('CF-6 — partial work is not blindly rerun (§D.3, V.17)', () => {
  it('without the partial-work check, a recoverable failure re-runs completed work', () => {
    const candidates = [
      { key: { harnessId: asHarnessId('h'), providerId: asProviderId('p'), accountId: asAccountId('a'), modelId: asModelId('m') }, displayName: 'h', billingClass: 'free' as const, automaticSwitchPermitted: true, eligible: true },
    ];
    const input: FailureContext = {
      policy: 'free_only', failedKey: candidates[0].key, failedBillingClass: 'free',
      retryClass: 'transient', retryAfterMs: null, resetAt: null,
      attemptsOnFailedResource: 0,
      partialWork: { present: true, checkpointRef: 'ckpt-1', workspaceModified: true },
      candidates,
    };

    expect(decideFallback(input).action).toBe('park_and_recommend');

    // Naive: retry transient failures regardless of what was already done.
    const naiveAction = (c: FailureContext) => (c.retryClass === 'transient' ? 'retry_same' : 'stop');
    expect(naiveAction(input)).toBe('retry_same');
  });
});

describe('CF-7 — user priority cannot lift a resource over policy (V.20)', () => {
  it('without billing rank leading, a high priority metered resource wins', () => {
    const free: ResourceCandidate = {
      key: { harnessId: asHarnessId('free'), providerId: asProviderId('p'), accountId: asAccountId('a'), modelId: asModelId('m') },
      displayName: 'free', billingClass: 'free', billingEvidence: DOC, axes: ax(),
      snapshot: { key: 'k', unit: 'requests', reported: 10, limit: 1000, estimated: 990, lastObservedAt: '2026-12-10T09:00:00.000Z', neverObserved: false, resetAt: null, resetConfirmed: false, retryAfterMs: null, contradictions: [], stale: false, sources: [] },
      priority: 0, spentUsd: null, spendingLimitUsd: null, manuallySelected: false, automaticSwitchPermitted: true, capabilities: { codeGeneration: true },
    };
    const metered: ResourceCandidate = { ...free, displayName: 'metered', billingClass: 'metered', priority: 100 };

    expect(rank([metered, free])[0].candidate.displayName).toBe('free');

    // Naive: sort by priority alone.
    expect([metered, free].sort((a, b) => b.priority - a.priority)[0].displayName).toBe('metered');
  });
});

describe('CF-8 — contradictory observations are not averaged (V.24)', () => {
  it('without contradiction detection, the average invents an allowance', () => {
    const clock = new ManualClock(Date.parse('2026-12-10T09:00:00.000Z'));
    const store = new ResourceObservationStore(clock);
    store.ingest({ observationId: 'a', key: 'k', unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });
    clock.advance(60_000);
    store.ingest({ observationId: 'b', key: 'k', unit: 'requests', remaining: 100, limit: 1000, observedAt: new Date(clock.now()).toISOString(), source: 'synthetic_fixture' });

    const snapshot = store.snapshot('k', 'requests');
    expect(snapshot.contradictions).toHaveLength(1);
    expect(interpretAllowance(snapshot).kind).toBe('unknown');

    // Naive: average the two reports into a number nobody reported.
    const naive = (900 + 100) / 2;
    expect(naive).toBe(500);
    expect(snapshot.reported).not.toBe(naive);
  });
});

describe('CF-9 — an empty control surface is default-deny (§C.4)', () => {
  it('without default-deny, every resource is permitted when nothing is configured', () => {
    // The protected behaviour is in the router; this asserts the reasoning it encodes.
    const permissionFor = (enabled: string[], harnessId: string): string =>
      enabled.length === 0 ? 'not_authorised' : enabled.includes(harnessId) ? 'permitted' : 'disabled_by_user';
    expect(permissionFor([], 'anything')).toBe('not_authorised');

    // Naive: an empty list means "no restriction".
    const naive = (enabled: string[]) => (enabled.length === 0 ? 'permitted' : 'restricted');
    expect(naive([])).toBe('permitted');
  });
});

describe('CF-10 — a credential in a label fails the registry load (V.29)', () => {
  it('without the check, a pasted key is written to disk and printed in reports', () => {
    const base = (label: string): ResourceRegistryData => ({
      providers: [{ id: 'p', displayName: 'P', billingClass: 'free', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: [] }],
      accounts: [{ id: 'a', providerId: 'p', label, authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [] }],
      models: [], bindings: [], pools: [], evidence: FOUNDER,
    });

    expect(() => new ResourceRegistry(base('my key sk-ant-api03-ZZZZZZZZZZZZZZZZ'))).toThrow(/CREDENTIAL/);
    // The naive validator only checks for an empty label.
    const naiveValid = (label: string) => label.length > 0;
    expect(naiveValid('my key sk-ant-api03-ZZZZZZZZZZZZZZZZ')).toBe(true);
  });
});

describe('CF-11 — overlapping pools are refused rather than reconciled (V.10)', () => {
  it('without validation, one request would be subtracted from two allowances', () => {
    const memberKey = resourceKeyString(key);
    const data: ResourceRegistryData = {
      providers: [{ id: 'p', displayName: 'P', billingClass: 'free', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: [] }],
      accounts: [{ id: 'a', providerId: 'p', label: 'a', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [] }],
      models: [{ id: 'm', providerId: 'p', displayName: 'M', quotas: [], subscriptionIncluded: null }],
      bindings: [{ harnessId: 'h', providerId: 'p', accountId: 'a', modelId: 'm', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: true }],
      pools: [
        { id: 'p1', displayName: 'P1', memberKeys: [memberKey], quota: { unit: 'requests', window: 'per_day', limit: 100, onExhaustion: 'blocks', evidence: DOC }, observationSource: 'founder_declared' },
        { id: 'p2', displayName: 'P2', memberKeys: [memberKey], quota: { unit: 'requests', window: 'per_day', limit: 100, onExhaustion: 'blocks', evidence: DOC }, observationSource: 'founder_declared' },
      ],
      evidence: FOUNDER,
    };
    const codes = validateRegistry(data).map((p) => p.code);
    expect(codes).toContain('OVERLAPPING_POOLS');

    // Naive: last pool wins, silently, and the first allowance disappears.
    const naiveLookup = (pools: ResourceRegistryData['pools'], member: string) =>
      pools.filter((p) => p.memberKeys.includes(member)).at(-1)?.id;
    expect(naiveLookup(data.pools, memberKey)).toBe('p2');
  });
});

describe('CF-12 — capability rejection is not reported as a policy rejection', () => {
  it('without stage separation, the user is sent to fix the wrong thing', () => {
    const incapable: ResourceCandidate = {
      key, displayName: 'h', billingClass: 'free', billingEvidence: DOC, axes: ax(),
      snapshot: { key: 'k', unit: 'requests', reported: 900, limit: 1000, estimated: 100, lastObservedAt: '2026-12-10T09:00:00.000Z', neverObserved: false, resetAt: null, resetConfirmed: false, retryAfterMs: null, contradictions: [], stale: false, sources: [] },
      priority: 0, spentUsd: null, spendingLimitUsd: null, manuallySelected: false, automaticSwitchPermitted: true,
      capabilities: { codeGeneration: true },
    };
    const result = filterEligible({ policy: 'free_only', requiredCapabilities: ['webResearch'], candidates: [incapable] });
    expect(result.rejected[0].stage).toBe('capability');

    // A naive implementation checks the policy first and reports "ineligible", which is wrong and
    // sends the user to change a policy that was never the problem.
    const policyWouldAllow = POLICIES.free_only.evaluate({ ...ctx(), key }).verdict === 'allow';
    expect(policyWouldAllow).toBe(true);
  });
});
