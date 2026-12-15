import { z } from 'zod';
import type { ResourceKey } from './ResourceIdentity.js';
import { BillingClassSchema, QuotaUnitSchema, resourceKeyString } from './ResourceIdentity.js';

/**
 * EAM-P04 CP-04 (P04-AC §W.2–§W.3, V.3–V.6, V.24, V.25, V.28) — observation and quota model.
 *
 * ## The five distinctions this file exists to keep
 *
 * Each one, collapsed, produces a router that is confidently wrong:
 *
 *  1. **Unknown vs confirmed-absent vs unlimited** (V.4). `unknown` is a first-class variant. It is
 *     not `0`, not `Infinity`, and not a large default. A policy that needs a number and gets
 *     `unknown` must decline, not guess.
 *  2. **Reported vs estimated vs actual** (V.5). What the provider said came back
 *     (`reportedAvailable`) is a different field from what we computed (`estimatedRemaining`) and
 *     from what we spent (`usage`). Nothing sums them.
 *  3. **Estimated reset vs confirmed reset** (V.6). `resetAt` is always tentative unless the
 *     provider stated it; `resetConfirmed` is a separate boolean that only a *later observation*
 *     can set.
 *  4. **Contradiction is recorded, not averaged** (V.24). Two reports that disagree produce a
 *     `contradiction` record and a `null` consensus. Averaging two disagreeing quota reports is how
 *     a router invents an allowance that never existed.
 *  5. **Idempotence** (V.25). Observations carry an id; re-ingesting the same id is a no-op, because
 *     a retried HTTP write or a restarted supervisor must not double-count consumption.
 *
 * ## Clock discipline (§T.4, V.28)
 *
 * Every time-dependent operation takes a `Clock`. There is no `Date.now()` in this file. Tests run
 * months of simulated reset windows in microseconds, and — more importantly — the code cannot
 * accidentally depend on wall-clock ordering to produce a correct answer.
 */

// ---------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------

/** Injectable clock (§T.4). Epoch milliseconds. */
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** Deterministic clock for tests and demonstrations. */
export class ManualClock implements Clock {
  constructor(private current: number = 0) {}
  now(): number {
    return this.current;
  }
  set(epochMs: number): void {
    this.current = epochMs;
  }
  advance(ms: number): void {
    if (ms < 0) throw new RangeError('a clock cannot move backwards');
    this.current += ms;
  }
}

// ---------------------------------------------------------------------------
// Observations
// ---------------------------------------------------------------------------

/**
 * Where an observation came from. Ordered weakest-last; `synthetic_fixture` exists so that
 * controlled test data can never be mistaken for a provider report in a report (§C.1, §AA).
 */
export const ObservationSourceSchema = z.enum([
  'provider_response_header',
  'provider_usage_endpoint',
  'provider_error_body',
  'local_ledger', // we counted what we sent
  'synthetic_fixture', // controlled test data — never evidence of provider behaviour
  'founder_entry',
]);
export type ObservationSource = z.infer<typeof ObservationSourceSchema>;

export const UsageRecordSchema = z.object({
  /** What we believe we consumed. `null` when the provider did not report it. */
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  requests: z.number().int().nonnegative(),
  /** Provider-reported cost in USD, when the provider reported one. */
  costUsd: z.number().nonnegative().nullable(),
});
export type UsageRecord = z.infer<typeof UsageRecordSchema>;

/**
 * One observation of a resource's allowance.
 *
 * `remaining: null` means **the observer could not tell**, which is `unknown`. It does not mean
 * zero. The distinction is the whole point of V.4.
 */
export const AllowanceObservationSchema = z.object({
  observationId: z.string().min(1),
  key: z.string().min(1),
  unit: QuotaUnitSchema,
  /** Provider-stated remaining, or `null` for unknown. */
  remaining: z.number().nonnegative().nullable(),
  /** The limit the provider stated, when the observation carries one. */
  limit: z.number().nonnegative().nullable(),
  observedAt: z.string().datetime(),
  source: ObservationSourceSchema,
  /** What we spent on this request, if we know. */
  usage: UsageRecordSchema.optional(),
  /** A reset the *provider* stated. Absent means we have no provider-stated reset (V.14). */
  resetAt: z.string().datetime().nullable().optional(),
  /** Retry-after the provider demanded, in ms. */
  retryAfterMs: z.number().int().nonnegative().nullable().optional(),
});
export type AllowanceObservation = z.infer<typeof AllowanceObservationSchema>;

/**
 * A contradiction between two observations of the same key and unit.
 *
 * Kept as a record rather than resolved silently. A report that says "remaining is 500" while the
 * prior report said "remaining is 900, limit 1000, unit tokens" may be two different things
 * (a second account, a per-model quota) — silently picking one hides a modelling error.
 */
export interface Contradiction {
  key: string;
  unit: z.infer<typeof QuotaUnitSchema>;
  earlier: AllowanceObservation;
  later: AllowanceObservation;
  /** Absolute difference, when both sides had a number. `null` when one side was unknown. */
  delta: number | null;
  detail: string;
}

/**
 * How far apart two reports may be before we call it a contradiction, relative to the limit.
 *
 * A provider's own counters lag; treating a 1-token drift as contradictory would make the store
 * useless. 10 % is a judgement, stated openly here rather than buried.
 */
export const CONTRADICTION_TOLERANCE_RATIO = 0.1;

// ---------------------------------------------------------------------------
// Snapshot: the merged view a policy reads
// ---------------------------------------------------------------------------

/**
 * What is known about the allowance, with the epistemic status intact.
 *
 * `reported` and `estimated` are siblings, never summed and never collapsed into `remaining`.
 * A consumer wanting a single number must choose a field and thereby state its assumption.
 */
export interface AllowanceSnapshot {
  key: string;
  unit: z.infer<typeof QuotaUnitSchema>;
  /** Provider-stated remaining, or `null` when never observed or observation said unknown. */
  reported: number | null;
  /** Documented limit, or `null`. */
  limit: number | null;
  /** Our subtraction from a limit — clearly a different quantity from `reported`. */
  estimated: number | null;
  /** When the freshest observation landed. `null` when nothing has ever been observed. */
  lastObservedAt: string | null;
  /** True when no observation exists at all — as opposed to an observation that said unknown. */
  neverObserved: boolean;
  /** Provider-stated reset, if any. Never synthesised (V.14). */
  resetAt: string | null;
  resetConfirmed: boolean;
  retryAfterMs: number | null;
  contradictions: Contradiction[];
  /** True when the freshest data is older than the caller's freshness bound. */
  stale: boolean;
  sources: ObservationSource[];
}

/** A number that a policy may use only if it explicitly accepts uncertainty. */
export interface UsageAggregate {
  inputTokens: number;
  outputTokens: number;
  requests: number;
  costUsd: number;
  /** Number of observations that reported no token counts — so the total is a lower bound. */
  incompleteObservations: number;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export interface ObservationStoreOptions {
  /** How long a snapshot stays fresh. Default 15 minutes — shorter than any documented window. */
  freshnessMs?: number;
  /** How many observations to retain per key+unit. */
  retainPerKey?: number;
}

export interface IngestResult {
  accepted: boolean;
  /** `duplicate` means the id was already present and nothing changed (V.25). */
  reason: 'recorded' | 'duplicate';
  contradictions: Contradiction[];
}

/**
 * In-memory, clock-driven observation store.
 *
 * Deliberately not a database. Persistence is a separate concern (CP-13) and is implemented by
 * serialising this store's observations — so the store itself must be pure data plus a clock.
 */
export class ResourceObservationStore {
  private readonly buckets = new Map<string, AllowanceObservation[]>();
  private readonly seenIds = new Set<string>();
  private readonly freshnessMs: number;
  private readonly retainPerKey: number;

  constructor(
    private readonly clock: Clock,
    options: ObservationStoreOptions = {},
  ) {
    this.freshnessMs = options.freshnessMs ?? 15 * 60 * 1000;
    this.retainPerKey = options.retainPerKey ?? 50;
  }

  /**
   * Ingest an observation.
   *
   * Idempotent on `observationId` (V.25). Validates the timestamp against the clock: an observation
   * from the future is rejected, because accepting one would let a corrupt record make every other
   * observation look stale forever.
   */
  ingest(observation: AllowanceObservation): IngestResult {
    const parsed = AllowanceObservationSchema.safeParse(observation);
    if (!parsed.success) {
      throw new Error(`invalid observation: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
    }
    const obs = parsed.data;

    const observedAtMs = Date.parse(obs.observedAt);
    if (!Number.isFinite(observedAtMs)) throw new Error(`invalid observedAt: ${obs.observedAt}`);
    if (observedAtMs > this.clock.now()) {
      throw new Error(
        `observation ${obs.observationId} claims to be from the future (${obs.observedAt}); refusing it`,
      );
    }

    if (this.seenIds.has(obs.observationId)) {
      return { accepted: false, reason: 'duplicate', contradictions: [] };
    }

    const bucketKey = `${obs.key}#${obs.unit}`;
    const bucket = this.buckets.get(bucketKey) ?? [];

    const contradictions = this.detectContradictions(bucket, obs);

    bucket.push(obs);
    // Keep the newest N by observedAt, tie-broken by insertion order (deterministic — V.21).
    bucket.sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
    while (bucket.length > this.retainPerKey) bucket.shift();
    this.buckets.set(bucketKey, bucket);
    this.seenIds.add(obs.observationId);

    return { accepted: true, reason: 'recorded', contradictions };
  }

  /** All observations for a key+unit, oldest first. */
  observations(key: string, unit: z.infer<typeof QuotaUnitSchema>): AllowanceObservation[] {
    return [...(this.buckets.get(`${key}#${unit}`) ?? [])];
  }

  /**
   * Snapshot for a key under a given unit.
   *
   * Returns `neverObserved: true` when the store has nothing, which is materially different from a
   * snapshot whose freshest observation said `remaining: null`.
   */
  snapshot(key: string, unit: z.infer<typeof QuotaUnitSchema>): AllowanceSnapshot {
    const observations = this.buckets.get(`${key}#${unit}`) ?? [];
    const latest = observations[observations.length - 1];

    if (latest === undefined) {
      return {
        key,
        unit,
        reported: null,
        limit: null,
        estimated: null,
        lastObservedAt: null,
        neverObserved: true,
        resetAt: null,
        resetConfirmed: false,
        retryAfterMs: null,
        contradictions: [],
        stale: true,
        sources: [],
      };
    }

    // V.24 — never average. The freshest *numeric* report wins, and every disagreement is surfaced.
    const numeric = [...observations].reverse().find((o) => o.remaining !== null);
    const withLimit = [...observations].reverse().find((o) => o.limit !== null);

    const reported = numeric?.remaining ?? null;
    const limit = latest.limit ?? withLimit?.limit ?? null;
    // An estimate requires both a stated limit and a stated remaining. Two unknowns do not produce
    // a number — they produce `null`.
    const estimated =
      limit !== null && reported !== null && limit >= reported ? limit - reported : null;

    // A reset is only "confirmed" if a later observation shows the allowance back above the low
    // water mark that followed the reset. Until then it is a claim (V.6, V.15).
    //
    // The reset time is taken from the most recent observation that *stated* one, not only from the
    // latest observation. A probe taken after the reset has no reason to restate it, and reading
    // `resetAt` off only the latest row would erase the very claim we are trying to confirm —
    // which would make a confirmed reset permanently unconfirmable.
    const resetAt = this.liveStatedReset(observations);
    const resetConfirmed = this.resetObservedTrue(observations, resetAt);

    const latestMs = Date.parse(latest.observedAt);
    const stale = this.clock.now() - latestMs > this.freshnessMs;

    return {
      key,
      unit,
      reported,
      limit,
      estimated,
      lastObservedAt: latest.observedAt,
      neverObserved: false,
      resetAt,
      resetConfirmed,
      retryAfterMs: latest.retryAfterMs ?? null,
      contradictions: this.allContradictions(observations),
      stale,
      sources: [...new Set(observations.map((o) => o.source))],
    };
  }

  /** Sum of what we believe we spent. Always a *lower bound* when any observation was silent. */
  usage(key: string, unit: z.infer<typeof QuotaUnitSchema>): UsageAggregate {
    const observations = this.buckets.get(`${key}#${unit}`) ?? [];
    let inputTokens = 0;
    let outputTokens = 0;
    let requests = 0;
    let costUsd = 0;
    let incomplete = 0;

    for (const observation of observations) {
      const usage = observation.usage;
      if (usage === undefined) continue;
      requests += usage.requests;
      inputTokens += usage.inputTokens ?? 0;
      outputTokens += usage.outputTokens ?? 0;
      costUsd += usage.costUsd ?? 0;
      if (usage.inputTokens === null || usage.outputTokens === null) incomplete += 1;
    }

    return { inputTokens, outputTokens, requests, costUsd, incompleteObservations: incomplete };
  }

  /** Every key+unit the store has seen, sorted (deterministic — V.30 inspection). */
  knownBuckets(): Array<{ key: string; unit: z.infer<typeof QuotaUnitSchema> }> {
    return [...this.buckets.keys()]
      .map((bucketKey) => {
        const index = bucketKey.lastIndexOf('#');
        return { key: bucketKey.slice(0, index), unit: bucketKey.slice(index + 1) as z.infer<typeof QuotaUnitSchema> };
      })
      .sort((a, b) => (a.key === b.key ? a.unit.localeCompare(b.unit) : a.key.localeCompare(b.key)));
  }

  /**
   * Serialise for persistence (CP-13).
   *
   * Only observations and their timestamps are stored — no derived state. Derived state recomputed
   * from observations after reload cannot disagree with itself, whereas a persisted `remaining`
   * could (V.26).
   */
  toJSON(): { observations: AllowanceObservation[] } {
    return {
      observations: [...this.buckets.values()].flat().sort((a, b) => {
        const delta = Date.parse(a.observedAt) - Date.parse(b.observedAt);
        return delta !== 0 ? delta : a.observationId.localeCompare(b.observationId);
      }),
    };
  }

  /**
   * Restore from persisted observations.
   *
   * Observations that are entirely older than `maxAgeMs` are **dropped**, not trusted. Reloading a
   * day-old "remaining: 900" after the window rolled over would resurrect expired state (V.26);
   * the resource becomes `neverObserved` for that unit, which is honest.
   */
  static fromJSON(
    raw: { observations: AllowanceObservation[] },
    clock: Clock,
    options: ObservationStoreOptions & { maxAgeMs?: number } = {},
  ): ResourceObservationStore {
    const store = new ResourceObservationStore(clock, options);
    const maxAge = options.maxAgeMs ?? 24 * 60 * 60 * 1000;
    const now = clock.now();
    for (const observation of [...raw.observations].sort((a, b) => a.observationId.localeCompare(b.observationId))) {
      const age = now - Date.parse(observation.observedAt);
      if (!Number.isFinite(age) || age > maxAge) continue;
      if (age < 0) continue; // future-dated: discard, do not throw on load
      try {
        store.ingest(observation);
      } catch {
        // A single corrupt record must not prevent recovery of the rest.
      }
    }
    return store;
  }

  // -------------------------------------------------------------------------

  private detectContradictions(bucket: AllowanceObservation[], incoming: AllowanceObservation): Contradiction[] {
    if (incoming.remaining === null) return [];
    const previous = [...bucket].reverse().find((o) => o.remaining !== null);
    if (previous === undefined || previous.remaining === null) return [];

    // Only observations close together in time can meaningfully contradict.
    const gap = Math.abs(Date.parse(incoming.observedAt) - Date.parse(previous.observedAt));
    if (gap > this.freshnessMs) return [];

    // **An increase is never a contradiction.** Allowance going UP is replenishment, and Anthropic
    // documents its limits as a token bucket "continuously replenished ... rather than being reset at
    // fixed intervals" — so for at least one real provider, rising remaining is the normal case.
    // Treating it as a dispute would make the resource permanently unroutable: this was found by a
    // demonstration fixture where an exhausted resource was restored and the router refused to
    // believe it. A DECREASE larger than tolerance is the only shape that contradicts.
    if (incoming.remaining > previous.remaining) return [];

    const reference = incoming.limit ?? previous.limit;
    const tolerance = reference === null ? 0 : reference * CONTRADICTION_TOLERANCE_RATIO;
    const delta = Math.abs(incoming.remaining - previous.remaining);
    if (delta <= tolerance) return [];

    return [
      {
        key: incoming.key,
        unit: incoming.unit,
        earlier: previous,
        later: incoming,
        delta,
        detail:
          `remaining went ${previous.remaining} → ${incoming.remaining} within ${Math.round(gap / 1000)}s ` +
          `(tolerance ${Math.round(tolerance)}); recorded as a contradiction rather than averaged (V.24)`,
      },
    ];
  }

  private allContradictions(observations: AllowanceObservation[]): Contradiction[] {
    const result: Contradiction[] = [];
    for (let i = 1; i < observations.length; i += 1) {
      result.push(...this.detectContradictions(observations.slice(0, i), observations[i]));
    }
    return result;
  }

  /**
   * V.15 — a reset timer is not proof the allowance came back.
   *
   * The rule: look for an observation strictly after the stated `resetAt` whose remaining is
   * *higher* than the remaining at the low point. Only then is the reset confirmed. If the provider
   * stated a reset and time merely passed, that is `false`.
   */
  /**
   * The most recent provider-stated reset, while it is still relevant.
   *
   * A reset claim is not immortal: once it is four freshness windows old it is history, not context,
   * and reporting it would suggest knowledge we no longer have.
   */
  private liveStatedReset(observations: AllowanceObservation[]): string | null {
    for (let i = observations.length - 1; i >= 0; i -= 1) {
      const stated = observations[i].resetAt;
      if (stated === null || stated === undefined) continue;
      const statedMs = Date.parse(stated);
      if (!Number.isFinite(statedMs)) continue;
      if (this.clock.now() - statedMs > this.freshnessMs * 4) return null;
      return stated;
    }
    return null;
  }

  private resetObservedTrue(observations: AllowanceObservation[], resetAt: string | null): boolean {
    if (resetAt === null) return false;
    const resetMs = Date.parse(resetAt);
    if (!Number.isFinite(resetMs)) return false;
    if (this.clock.now() < resetMs) return false;
    const after = observations.filter((o) => Date.parse(o.observedAt) > resetMs && o.remaining !== null);
    if (after.length === 0) return false;
    const before = observations.filter((o) => Date.parse(o.observedAt) <= resetMs && o.remaining !== null);
    const low = before.length > 0 ? Math.min(...before.map((o) => o.remaining ?? 0)) : 0;
    return after.some((o) => (o.remaining ?? 0) > low);
  }
}

// ---------------------------------------------------------------------------
// Helpers used by the policy layer
// ---------------------------------------------------------------------------

/**
 * The single question the policy layer asks: may I spend against this, and under what assumption?
 *
 * `unknown` is a *decision*, not an error. The caller is told explicitly that no number exists and
 * must apply its own rule (Free Only declines; Best Available may proceed with a note).
 */
export type AllowanceVerdict =
  | { kind: 'known'; remaining: number; unit: z.infer<typeof QuotaUnitSchema>; basedOn: 'reported' | 'estimated' }
  | { kind: 'unknown'; reason: 'never_observed' | 'observer_could_not_tell' | 'stale' | 'contradicted' }
  | { kind: 'exhausted'; resetAt: string | null; resetConfirmed: boolean };

/**
 * Interpret a snapshot.
 *
 * Order matters and is deliberate: exhaustion beats staleness (a stale *zero* is still a zero we
 * observed), and contradiction beats a number (V.24 — we refuse to act on a value we know is
 * disputed when a fresher dispute exists).
 */
export function interpretAllowance(snapshot: AllowanceSnapshot): AllowanceVerdict {
  const activeContradictions = snapshot.contradictions.filter((c) => c.later.observationId === snapshot.contradictions.at(-1)?.later.observationId);
  if (snapshot.reported === 0) {
    return { kind: 'exhausted', resetAt: snapshot.resetAt, resetConfirmed: snapshot.resetConfirmed };
  }
  if (snapshot.neverObserved) {
    return { kind: 'unknown', reason: 'never_observed' };
  }
  if (snapshot.reported === null) {
    return { kind: 'unknown', reason: 'observer_could_not_tell' };
  }
  if (activeContradictions.length > 0) {
    return { kind: 'unknown', reason: 'contradicted' };
  }
  if (snapshot.stale) {
    return { kind: 'unknown', reason: 'stale' };
  }
  return {
    kind: 'known',
    remaining: snapshot.reported,
    unit: snapshot.unit,
    basedOn: 'reported',
  };
}

/** A key plus its unit, for logs and reports. Never a credential (V.29). */
export const describeKey = (key: ResourceKey, unit?: string): string =>
  unit === undefined ? resourceKeyString(key) : `${resourceKeyString(key)} [${unit}]`;

export { BillingClassSchema };
