import { describe, expect, it } from 'vitest';
import {
  BILLING_RANK,
  filterEligible,
  rank,
  selectResource,
  explainSelection,
  type ResourceCandidate,
} from './EligibilityAndRanking.js';
import { asAccountId, asHarnessId, asModelId, asProviderId, resourceKeyString } from './ResourceIdentity.js';
import type { AllowanceSnapshot } from './ResourceObservation.js';
import type { AvailabilityAxes } from './AvailabilityState.js';

/**
 * EAM-P04 CP-07 — eligibility and deterministic ranking.
 */

const mkKey = (harness: string, account = 'acct', model = 'm') => ({
  harnessId: asHarnessId(harness),
  providerId: asProviderId('prov'),
  accountId: asAccountId(account),
  modelId: asModelId(model),
});

const snap = (over: Partial<AllowanceSnapshot> = {}): AllowanceSnapshot => ({
  key: 'k',
  unit: 'requests',
  reported: 100,
  limit: 1000,
  estimated: 900,
  lastObservedAt: '2026-12-10T09:00:00.000Z',
  neverObserved: false,
  resetAt: null,
  resetConfirmed: false,
  retryAfterMs: null,
  contradictions: [],
  stale: false,
  sources: [],
  ...over,
});

const ax = (over: Partial<AvailabilityAxes> = {}): AvailabilityAxes => ({
  installation: 'installed',
  authentication: 'authenticated',
  billing: 'eligible',
  allowance: 'ample',
  health: 'healthy',
  permission: 'permitted',
  ...over,
});

const candidate = (over: Partial<ResourceCandidate> & { harness?: string } = {}): ResourceCandidate => {
  const { harness, ...rest } = over;
  return {
    key: mkKey(harness ?? 'h1'),
    displayName: harness ?? 'h1',
    billingClass: 'free',
    billingEvidence: { strength: 'provider_documented', source: 'https://example.com' },
    axes: ax(),
    snapshot: snap(),
    priority: 0,
    spentUsd: null,
    spendingLimitUsd: null,
    manuallySelected: false,
    automaticSwitchPermitted: true,
    capabilities: { codeGeneration: true, execution: true, fileEditing: true },
    ...rest,
  };
};

const freeEvidence = { strength: 'provider_documented' as const, source: 'https://example.com' };

describe('eligibility filtering', () => {
  it('checks capability before policy so the user fixes the right thing', () => {  // P07-AC-061 P07-AC-068
    const result = filterEligible({
      policy: 'free_only',
      requiredCapabilities: ['webResearch'],
      candidates: [candidate({ harness: 'no-research', billingClass: 'metered' })],
    });
    expect(result.rejected[0].stage).toBe('capability');
    expect(result.rejected[0].decision.reasons.join(' ')).toMatch(/missing capabilities/);
  });

  it('records exclusion separately from policy rejection', () => {  // P07-AC-071
    const c = candidate({ harness: 'tried' });
    const result = filterEligible({
      policy: 'best_available',
      requiredCapabilities: [],
      candidates: [c],
      excluded: new Set([resourceKeyString(c.key)]),
    });
    expect(result.rejected[0].stage).toBe('excluded');
  });

  it('produces a non-empty reason for every rejection (V.23)', () => {  // P07-AC-071
    const result = filterEligible({
      policy: 'free_only',
      requiredCapabilities: [],
      candidates: [
        candidate({ harness: 'a', billingClass: 'metered' }),
        candidate({ harness: 'b', billingClass: 'unknown', billingEvidence: undefined }),
        candidate({ harness: 'c', axes: ax({ installation: 'not_installed' }) }),
      ],
    });
    expect(result.eligible).toHaveLength(0);
    expect(result.rejected).toHaveLength(3);
    for (const entry of result.rejected) expect(entry.decision.reasons.length).toBeGreaterThan(0);
    expect(result.summary).toHaveLength(3);
  });
});

describe('deterministic ranking (V.21)', () => {
  it('produces an identical order across repeated runs and input permutations', () => {  // P07-AC-069 P07-AC-070
    const candidates = [
      candidate({ harness: 'zulu' }),
      candidate({ harness: 'alpha' }),
      candidate({ harness: 'mike', priority: 5 }),
    ];
    const first = rank(candidates).map((r) => r.candidate.displayName);
    const second = rank([...candidates].reverse()).map((r) => r.candidate.displayName);
    const third = rank([candidates[1], candidates[2], candidates[0]]).map((r) => r.candidate.displayName);

    expect(first).toEqual(second);
    expect(first).toEqual(third);
    // priority 5 wins the tie at equal billing and allowance; the rest break alphabetically.
    expect(first).toEqual(['mike', 'alpha', 'zulu']);
  });

  it('orders by billing class before preference (V.20)', () => {
    // A user who marks a metered resource "priority 100" still gets the free resource first.
    const result = rank([
      candidate({ harness: 'metered-favourite', billingClass: 'metered', priority: 100 }),
      candidate({ harness: 'free-unloved', billingClass: 'free', priority: 0 }),
    ]);
    expect(result[0].candidate.displayName).toBe('free-unloved');
    expect(result[0].tuple.billingRank).toBeLessThan(result[1].tuple.billingRank);
  });

  it('prefers fresher allowance knowledge over a larger unverified number', () => {
    const result = rank([
      candidate({ harness: 'stale-big', snapshot: snap({ stale: true, reported: 900 }) }),
      candidate({ harness: 'fresh-small', snapshot: snap({ stale: false, reported: 10 }) }),
    ]);
    expect(result[0].candidate.displayName).toBe('fresh-small');
  });

  it('prefers a known allowance over one never observed', () => {
    const result = rank([
      candidate({ harness: 'never', snapshot: snap({ neverObserved: true, reported: null }) }),
      candidate({ harness: 'known', snapshot: snap({ reported: 5 }) }),
    ]);
    expect(result[0].candidate.displayName).toBe('known');
  });

  it('ranks a contradicted allowance as untrustworthy', () => {
    const contradicted = snapshotWithContradiction();
    const result = rank([
      candidate({ harness: 'contradicted', snapshot: contradicted }),
      candidate({ harness: 'clean' }),
    ]);
    expect(result[0].candidate.displayName).toBe('clean');
  });

  it('ranks a healthy resource above a degraded one at equal economics', () => {
    const result = rank([
      candidate({ harness: 'degraded', axes: ax({ health: 'degraded' }) }),
      candidate({ harness: 'healthy' }),
    ]);
    expect(result[0].candidate.displayName).toBe('healthy');
  });

  it('exposes the comparison tuple so a report can explain itself', () => {  // P07-AC-072
    const [first] = rank([candidate()]);
    expect(first.tuple).toEqual({
      billingRank: BILLING_RANK.free,
      allowanceRank: 0,
      priority: 0,
      healthRank: 0,
      key: resourceKeyString(mkKey('h1')),
    });
    expect(first.explanation).toMatch(/rank 1/);
  });

  it('does not require an external model — the ranking is pure (V.22)', () => {
    // The strongest available evidence for V.22 is that ranking is a synchronous pure function of
    // its arguments: there is no await, no client, no network. The signature is the proof.
    expect(rank.length).toBe(1);
    const result = rank([candidate()]);
    expect(result).toHaveLength(1);
  });
});

describe('selection', () => {
  it('returns null with an explanation when nothing is eligible', () => {  // P07-AC-074
    const result = selectResource({
      policy: 'free_only',
      requiredCapabilities: [],
      candidates: [candidate({ harness: 'metered', billingClass: 'metered' })],
    });
    expect(result.selected).toBeNull();
    const text = explainSelection(result);
    expect(text).toMatch(/No resource is eligible/);
    expect(text).toMatch(/metered/);
  });

  it('surfaces allowed-with-assumption decisions in the record (V.23)', () => {
    const result = selectResource({
      policy: 'best_available',
      requiredCapabilities: [],
      candidates: [candidate({ harness: 'mystery', billingClass: 'unknown', billingEvidence: undefined, snapshot: snap({ neverObserved: true, reported: null }) })],
    });
    expect(result.selected).not.toBeNull();
    expect(result.summary.join('\n')).toMatch(/allowed-with-assumption/);
  });
});

function snapshotWithContradiction(): AllowanceSnapshot {
  const earlier = {
    observationId: 'a', key: 'k', unit: 'requests' as const, remaining: 900, limit: 1000,
    observedAt: '2026-12-10T09:00:00.000Z', source: 'provider_usage_endpoint' as const,
  };
  const later = { ...earlier, observationId: 'b', remaining: 10, observedAt: '2026-12-10T09:01:00.000Z' };
  return snap({ contradictions: [{ key: 'k', unit: 'requests', earlier, later, delta: 890, detail: 'disagree' }] });
}
