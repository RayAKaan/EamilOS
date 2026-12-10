import { describe, expect, it } from 'vitest';
import { ManualClock } from './ResourceObservation.js';
import {
  ReservationLedger,
  buildLedger,
  ledgerKeyFor,
  describePoolUsage,
} from './Reservations.js';
import {
  ResourceRegistry,
  asAccountId,
  asHarnessId,
  asModelId,
  asProviderId,
  resourceKeyString,
  type ResourceRegistryData,
  type ResourceKey,
} from './ResourceIdentity.js';

/**
 * EAM-P04 CP-08 — shared pools and reservations.
 */

const evidence = { strength: 'founder_declared' as const, source: 'founder decision' };

const keyA: ResourceKey = {
  harnessId: asHarnessId('claude-code'), providerId: asProviderId('anthropic'),
  accountId: asAccountId('acct-shared'), modelId: asModelId('sonnet'),
};
const keyB: ResourceKey = {
  harnessId: asHarnessId('other-harness'), providerId: asProviderId('anthropic'),
  accountId: asAccountId('acct-shared'), modelId: asModelId('sonnet'),
};

const pooledRegistry = (): ResourceRegistry => {
  const data: ResourceRegistryData = {
    providers: [{ id: 'anthropic', displayName: 'Anthropic', billingClass: 'subscription_included', billingEvidence: evidence, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] }],
    accounts: [{ id: 'acct-shared', providerId: 'anthropic', label: 'shared', authorised: true, billingClass: 'subscription_included', quotas: [], spendingLimitUsd: null }],
    models: [{ id: 'sonnet', providerId: 'anthropic', displayName: 'Sonnet', quotas: [], subscriptionIncluded: true }],
    bindings: [
      { ...keyA, harnessId: 'claude-code', providerId: 'anthropic', accountId: 'acct-shared', modelId: 'sonnet', evidence, authorised: true, automaticSwitchPermitted: true },
      { ...keyB, harnessId: 'other-harness', providerId: 'anthropic', accountId: 'acct-shared', modelId: 'sonnet', evidence, authorised: true, automaticSwitchPermitted: true },
    ],
    pools: [{
      id: 'shared-daily',
      displayName: 'Shared daily allowance',
      memberKeys: [resourceKeyString(keyA), resourceKeyString(keyB)],
      quota: { unit: 'requests', window: 'per_day', limit: 100, onExhaustion: 'blocks', evidence },
      observationSource: 'aggregate_of_members',
    }],
    evidence,
  };
  return new ResourceRegistry(data);
};

describe('one allowance, two members (V.10)', () => {
  it('maps both members to the same ledger key', () => {
    const registry = pooledRegistry();
    expect(ledgerKeyFor(registry, keyA)).toBe('pool:shared-daily');
    expect(ledgerKeyFor(registry, keyB)).toBe('pool:shared-daily');
    expect(ledgerKeyFor(registry, keyA)).toBe(ledgerKeyFor(registry, keyB));
  });

  it('does not let two members each claim the full allowance — the double-count bug', () => {
    const registry = pooledRegistry();
    const clock = new ManualClock(1_000);
    const ledger = buildLedger(registry, clock);

    // Member A reserves 60 of 100 against the pool.
    const a = ledger.reserve({ ledgerKey: ledgerKeyFor(registry, keyA), amount: 60, holder: 'exec-1', ttlMs: 60_000 });
    expect(a.ok).toBe(true);

    // Member B must now see only 40 left, because it is the same allowance.
    const b = ledger.reserve({ ledgerKey: ledgerKeyFor(registry, keyB), amount: 60, holder: 'exec-2', ttlMs: 60_000 });
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.reason).toMatch(/insufficient capacity/);

    const fits = ledger.reserve({ ledgerKey: ledgerKeyFor(registry, keyB), amount: 40, holder: 'exec-3', ttlMs: 60_000 });
    expect(fits.ok).toBe(true);
  });

  it('reports which resources share an allowance', () => {
    const usage = describePoolUsage(pooledRegistry(), [keyA]);
    expect(usage[0].sharedWith).toHaveLength(1);
    expect(usage[0].sharedWith[0]).toContain('other-harness');
  });
});

describe('reservation lifecycle (V.11)', () => {
  it('refuses to reserve against an unknown capacity (V.4)', () => {
    const clock = new ManualClock(0);
    const ledger = new ReservationLedger(clock);
    ledger.declareCapacity('k', null);
    const result = ledger.reserve({ ledgerKey: 'k', amount: 1, holder: 'h', ttlMs: 1_000 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/unknown capacity is not unlimited/);
  });

  it('refuses to reserve against an undeclared ledger', () => {
    const ledger = new ReservationLedger(new ManualClock(0));
    const result = ledger.reserve({ ledgerKey: 'never-declared', amount: 1, holder: 'h', ttlMs: 1_000 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/refusing to reserve blind/);
  });

  it('expires a leaked reservation so capacity comes back (V.11)', () => {
    const clock = new ManualClock(0);
    const ledger = new ReservationLedger(clock);
    ledger.declareCapacity('k', 10);

    expect(ledger.reserve({ ledgerKey: 'k', amount: 10, holder: 'crashed', ttlMs: 5_000 }).ok).toBe(true);
    expect(ledger.reserve({ ledgerKey: 'k', amount: 1, holder: 'next', ttlMs: 5_000 }).ok).toBe(false);

    // The holder died and never released. Time moves; capacity returns.
    clock.advance(5_001);
    const after = ledger.reserve({ ledgerKey: 'k', amount: 1, holder: 'next', ttlMs: 5_000 });
    expect(after.ok).toBe(true);
    expect(ledger.entry('k').expiredReservations).toBeGreaterThanOrEqual(0);
  });

  it('counts consumed usage against capacity, not just live reservations', () => {
    const clock = new ManualClock(0);
    const ledger = new ReservationLedger(clock);
    ledger.declareCapacity('k', 10);

    const r = ledger.reserve({ ledgerKey: 'k', amount: 10, holder: 'h', ttlMs: 1_000 });
    expect(r.ok).toBe(true);
    if (r.ok) ledger.release(r.reservation.reservationId, 10);

    // Reservation released, but 10 was actually consumed — no capacity may come back.
    const second = ledger.reserve({ ledgerKey: 'k', amount: 1, holder: 'h2', ttlMs: 1_000 });
    expect(second.ok).toBe(false);
  });

  it('applies consumption once even if release is retried', () => {
    const clock = new ManualClock(0);
    const ledger = new ReservationLedger(clock);
    ledger.declareCapacity('k', 100);
    const r = ledger.reserve({ ledgerKey: 'k', amount: 10, holder: 'h', ttlMs: 1_000 });
    if (!r.ok) throw new Error('reservation failed');
    ledger.release(r.reservation.reservationId, 10);
    ledger.release(r.reservation.reservationId, 10);
    expect(ledger.entry('k').consumed).toBe(10);
  });

  it('rejects a nonsensical reservation amount', () => {
    const ledger = new ReservationLedger(new ManualClock(0));
    ledger.declareCapacity('k', 10);
    expect(ledger.reserve({ ledgerKey: 'k', amount: 0, holder: 'h', ttlMs: 1_000 }).ok).toBe(false);
    expect(ledger.reserve({ ledgerKey: 'k', amount: -5, holder: 'h', ttlMs: 1_000 }).ok).toBe(false);
    expect(ledger.reserve({ ledgerKey: 'k', amount: Number.NaN, holder: 'h', ttlMs: 1_000 }).ok).toBe(false);
  });

  it('lists active reservations for the leak report', () => {
    const clock = new ManualClock(0);
    const ledger = new ReservationLedger(clock);
    ledger.declareCapacity('k', 10);
    ledger.reserve({ ledgerKey: 'k', amount: 1, holder: 'a', ttlMs: 1_000 });
    ledger.reserve({ ledgerKey: 'k', amount: 1, holder: 'b', ttlMs: 1_000 });
    expect(ledger.activeReservations()).toHaveLength(2);
    clock.advance(2_000);
    expect(ledger.activeReservations()).toHaveLength(0);
  });
});

describe('ledger construction from a registry', () => {
  it('uses the tightest documented limit for an unpooled resource', () => {
    const data: ResourceRegistryData = {
      providers: [{ id: 'p', displayName: 'P', billingClass: 'free', billingEvidence: evidence, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] }],
      accounts: [{ id: 'a', providerId: 'p', label: 'a', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [
        { unit: 'requests', window: 'per_minute', limit: 60, onExhaustion: 'throttles', evidence },
        { unit: 'requests', window: 'per_day', limit: 1000, onExhaustion: 'blocks', evidence },
      ] }],
      models: [{ id: 'm', providerId: 'p', displayName: 'M', quotas: [], subscriptionIncluded: null }],
      bindings: [{ harnessId: 'h', providerId: 'p', accountId: 'a', modelId: 'm', evidence, authorised: true, automaticSwitchPermitted: true }],
      pools: [],
      evidence,
    };
    const registry = new ResourceRegistry(data);
    const ledger = buildLedger(registry, new ManualClock(0));
    const k: ResourceKey = { harnessId: asHarnessId('h'), providerId: asProviderId('p'), accountId: asAccountId('a'), modelId: asModelId('m') };
    // The per-minute limit (60) is tighter than the daily (1000). Reserving 61 must fail.
    expect(ledger.reserve({ ledgerKey: resourceKeyString(k), amount: 61, holder: 'x', ttlMs: 1_000 }).ok).toBe(false);
    expect(ledger.reserve({ ledgerKey: resourceKeyString(k), amount: 60, holder: 'x', ttlMs: 1_000 }).ok).toBe(true);
  });
});
