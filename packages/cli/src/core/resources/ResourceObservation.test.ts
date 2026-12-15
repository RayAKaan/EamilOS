import { describe, expect, it } from 'vitest';
import { ManualClock, ResourceObservationStore, interpretAllowance, type AllowanceObservation } from './ResourceObservation.js';

/**
 * EAM-P04 CP-04 — observation and quota model.
 *
 * Every test drives a `ManualClock`, so the "stale after 15 minutes" and "reset confirmed a day
 * later" behaviours are exercised in microseconds and assert on state, not on elapsed time (§T.4).
 */

const T0 = Date.parse('2026-12-10T09:00:00.000Z');
const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

const obs = (over: Partial<AllowanceObservation> = {}): AllowanceObservation => ({
  observationId: 'obs-1',
  key: 'claude-code|anthropic|acct|sonnet',
  unit: 'requests',
  remaining: 500,
  limit: 1000,
  observedAt: iso(0),
  source: 'provider_usage_endpoint',
  ...over,
});

describe('observation store', () => {
  it('distinguishes never-observed from observed-as-unknown (V.4)', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);

    const never = store.snapshot('k', 'requests');
    expect(never.neverObserved).toBe(true);
    expect(never.reported).toBeNull();
    expect(interpretAllowance(never)).toEqual({ kind: 'unknown', reason: 'never_observed' });

    store.ingest(obs({ observationId: 'a', key: 'k', remaining: null, limit: null }));
    const looked = store.snapshot('k', 'requests');
    expect(looked.neverObserved).toBe(false);
    expect(looked.reported).toBeNull();
    // We looked and the observer could not tell — materially different from never having looked.
    expect(interpretAllowance(looked)).toEqual({ kind: 'unknown', reason: 'observer_could_not_tell' });
  });

  it('never treats an unknown limit as unlimited (V.4)', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', remaining: 10, limit: null }));
    const snapshot = store.snapshot('k', 'requests');
    expect(snapshot.limit).toBeNull();
    // No limit means no estimate can be formed. It does not mean 10 of Infinity.
    expect(snapshot.estimated).toBeNull();
  });

  it('keeps reported usage and estimated remaining as separate quantities (V.5)', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', remaining: 400, limit: 1000, usage: { inputTokens: 100, outputTokens: 50, requests: 1, costUsd: 0.01 } }));
    const snapshot = store.snapshot('k', 'requests');
    expect(snapshot.reported).toBe(400);
    expect(snapshot.estimated).toBe(600);
    // The usage aggregate is a third, separate number and is not summed with either.
    const usage = store.usage('k', 'requests');
    expect(usage.requests).toBe(1);
    expect(usage.inputTokens).toBe(100);
  });

  it('records a contradiction instead of averaging two disagreeing reports (V.24)', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', remaining: 900, limit: 1000, observedAt: iso(0) }));
    clock.advance(60_000);
    const result = store.ingest(obs({ observationId: 'b', key: 'k', remaining: 100, limit: 1000, observedAt: iso(60_000) }));

    // 800 apart on a 1000 limit — far beyond the 10% tolerance.
    expect(result.contradictions).toHaveLength(1);
    expect(result.contradictions[0].delta).toBe(800);

    const snapshot = store.snapshot('k', 'requests');
    expect(snapshot.contradictions).toHaveLength(1);
    // The freshest report is what is reported — but the verdict refuses to act on it.
    expect(snapshot.reported).toBe(100);
    expect(interpretAllowance(snapshot).kind).toBe('unknown');
  });

  it('does not call a small drift within tolerance a contradiction', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', remaining: 900, limit: 1000, observedAt: iso(0) }));
    clock.advance(30_000);
    const result = store.ingest(obs({ observationId: 'b', key: 'k', remaining: 890, limit: 1000, observedAt: iso(30_000) }));
    expect(result.contradictions).toHaveLength(0);
  });

  it('does not treat replenishment as a contradiction (a rising allowance is normal)', () => {
    // Anthropic documents a continuously replenished token bucket, so remaining going up is the
    // expected behaviour of a real provider, not a dispute between two reports.
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', remaining: 0, limit: 1000, observedAt: iso(0) }));
    clock.advance(60_000);
    const result = store.ingest(obs({ observationId: 'b', key: 'k', remaining: 1000, limit: 1000, observedAt: iso(60_000) }));
    expect(result.contradictions).toHaveLength(0);
    const snapshot = store.snapshot('k', 'requests');
    expect(snapshot.contradictions).toHaveLength(0);
    expect(interpretAllowance(snapshot).kind).toBe('known');
  });

  it('still treats a sharp decrease as a contradiction', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', remaining: 900, limit: 1000, observedAt: iso(0) }));
    clock.advance(30_000);
    const result = store.ingest(obs({ observationId: 'b', key: 'k', remaining: 50, limit: 1000, observedAt: iso(30_000) }));
    expect(result.contradictions).toHaveLength(1);
  });

  it('is idempotent on observation id (V.25)', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    const first = store.ingest(obs({ observationId: 'same', remaining: 500, usage: { inputTokens: 10, outputTokens: 5, requests: 1, costUsd: 0 } }));
    const second = store.ingest(obs({ observationId: 'same', remaining: 500, usage: { inputTokens: 10, outputTokens: 5, requests: 1, costUsd: 0 } }));
    expect(first.accepted).toBe(true);
    expect(second.accepted).toBe(false);
    expect(second.reason).toBe('duplicate');
    // The usage was counted once, not twice.
    expect(store.usage('claude-code|anthropic|acct|sonnet', 'requests').requests).toBe(1);
    expect(store.observations('claude-code|anthropic|acct|sonnet', 'requests')).toHaveLength(1);
  });

  it('rejects an observation from the future rather than making everything else stale', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    expect(() => store.ingest(obs({ observedAt: iso(60_000) }))).toThrow(/future/);
  });

  it('marks data stale once the clock passes the freshness bound', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock, { freshnessMs: 60_000 });
    store.ingest(obs({ key: 'k' }));

    expect(store.snapshot('k', 'requests').stale).toBe(false);
    clock.advance(61_000);
    const snapshot = store.snapshot('k', 'requests');
    expect(snapshot.stale).toBe(true);
    expect(interpretAllowance(snapshot)).toEqual({ kind: 'unknown', reason: 'stale' });
  });

  it('does not let a stale zero stop being an exhaustion', () => {
    // Exhaustion outranks staleness: a stale *zero* is still a zero we observed, and routing to it
    // would spend a request on a resource we know was empty.
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock, { freshnessMs: 1_000 });
    store.ingest(obs({ key: 'k', remaining: 0, limit: 1000 }));
    clock.advance(60_000);
    expect(interpretAllowance(store.snapshot('k', 'requests')).kind).toBe('exhausted');
  });
});

describe('reset handling (V.14, V.15)', () => {
  it('does not confirm a reset just because the stated time passed', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', remaining: 0, limit: 1000, resetAt: iso(3_600_000), observedAt: iso(0) }));

    // An hour later, past the stated reset, with no new observation.
    clock.advance(3_600_001);
    const snapshot = store.snapshot('k', 'requests');
    expect(snapshot.resetAt).toBe(iso(3_600_000));
    expect(snapshot.resetConfirmed).toBe(false);
    // Still exhausted — the timer is a claim, not a restoration.
    expect(interpretAllowance(snapshot).kind).toBe('exhausted');
  });

  it('confirms a reset only when a later observation shows the allowance back', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', remaining: 0, limit: 1000, resetAt: iso(3_600_000), observedAt: iso(0) }));
    clock.advance(3_600_500);
    store.ingest(obs({ observationId: 'b', key: 'k', remaining: 1000, limit: 1000, observedAt: iso(3_600_500) }));

    const snapshot = store.snapshot('k', 'requests');
    expect(snapshot.resetConfirmed).toBe(true);
    expect(interpretAllowance(snapshot).kind).toBe('known');
  });

  it('does not confirm a reset when the post-reset observation is still zero', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', remaining: 0, limit: 1000, resetAt: iso(3_600_000), observedAt: iso(0) }));
    clock.advance(3_600_500);
    store.ingest(obs({ observationId: 'b', key: 'k', remaining: 0, limit: 1000, observedAt: iso(3_600_500) }));

    const snapshot = store.snapshot('k', 'requests');
    expect(snapshot.resetConfirmed).toBe(false);
    expect(interpretAllowance(snapshot).kind).toBe('exhausted');
  });
});

describe('persistence does not resurrect expired state (V.26)', () => {
  it('drops observations older than the maximum age on reload', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'old', key: 'k', remaining: 900, observedAt: iso(0) }));

    const raw = JSON.parse(JSON.stringify(store.toJSON()));

    // Reload a day later: the day-window has rolled over and the old number means nothing.
    const later = new ManualClock(T0 + 24 * 60 * 60 * 1000);
    const restored = ResourceObservationStore.fromJSON(raw, later, { maxAgeMs: 60 * 60 * 1000 });
    const snapshot = restored.snapshot('k', 'requests');
    expect(snapshot.neverObserved).toBe(true);
  });

  it('keeps recent observations and recomputes derived state rather than trusting it', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', remaining: 400, limit: 1000, observedAt: iso(0) }));

    const raw = JSON.parse(JSON.stringify(store.toJSON()));
    expect(Object.keys(raw)).toEqual(['observations']);

    const later = new ManualClock(T0 + 60_000);
    const restored = ResourceObservationStore.fromJSON(raw, later, { maxAgeMs: 60 * 60 * 1000 });
    const snapshot = restored.snapshot('k', 'requests');
    expect(snapshot.reported).toBe(400);
    expect(snapshot.estimated).toBe(600);
  });

  it('survives a corrupt record without losing the good ones', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'good', key: 'k', remaining: 100, limit: 1000, observedAt: iso(0) }));

    const raw = JSON.parse(JSON.stringify(store.toJSON()));
    raw.observations.push({ observationId: 'bad', key: 'k', unit: 'requests', remaining: 1, limit: 1, observedAt: 'not-a-date', source: 'nope' });

    const restored = ResourceObservationStore.fromJSON(raw, new ManualClock(T0), { maxAgeMs: 60 * 60 * 1000 });
    expect(restored.observations('k', 'requests')).toHaveLength(1);
  });
});

describe('usage aggregation is a lower bound', () => {
  it('counts silent observations as incomplete rather than as zero-cost', () => {
    const clock = new ManualClock(T0);
    const store = new ResourceObservationStore(clock);
    store.ingest(obs({ observationId: 'a', key: 'k', usage: { inputTokens: 10, outputTokens: null, requests: 1, costUsd: null }, observedAt: iso(0) }));
    const usage = store.usage('k', 'requests');
    expect(usage.inputTokens).toBe(10);
    expect(usage.incompleteObservations).toBe(1);
  });
});
