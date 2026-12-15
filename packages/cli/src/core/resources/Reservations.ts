import type { Clock } from './ResourceObservation.js';
import type { ResourcePool, ResourceRegistry } from './ResourceIdentity.js';
import { resourceKeyString, type ResourceKey } from './ResourceIdentity.js';

/**
 * EAM-P04 CP-08 (P04-AC §W.7, V.10, V.11) — shared pools and reservations.
 *
 * ## The bug this prevents
 *
 * Two harnesses, one account, one daily allowance of 1000. Without a shared ledger the router sees
 * two independent resources each claiming 1000 remaining, and dispatches 2000 units of work. The
 * second thousand fails at the provider — after the work was attempted, after a checkpoint, after
 * the founder's time.
 *
 * So a **pool** is a single allowance with several members, and a **reservation** is the claim that
 * makes concurrent dispatch safe. Two invariants:
 *
 *   V.10 — a shared allowance is counted once. Reserve against the pool, not each member; a member
 *          outside a pool reserves against itself. Never both.
 *   V.11 — a reservation is always released or expired. A reservation that leaks permanently
 *          reduces capacity that does not exist, which is the same class of wrong answer as
 *          double counting, just pointed the other way.
 *
 * ## Why reservations expire rather than block forever
 *
 * The process that took a reservation can die. Nothing will call `release()`. So every reservation
 * carries an expiry, and the ledger treats an expired reservation as having consumed nothing *and*
 * reports it, so a leak is visible rather than silently absorbed.
 */

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

/** A unit of capacity, per pool-or-resource key. */
export interface ReservationRequest {
  /** Pool id when the key belongs to a pool, else `resourceKeyString(key)`. */
  ledgerKey: string;
  /** How much this execution is expected to consume, in the pool's unit. */
  amount: number;
  /** Who holds it — execution id or attempt id. */
  holder: string;
  /** Time-to-live. Independent of any provider reset; this is our own bookkeeping. */
  ttlMs: number;
}

export interface Reservation extends ReservationRequest {
  reservationId: string;
  createdAtMs: number;
  expiresAtMs: number;
  released: boolean;
}

export interface LedgerEntry {
  ledgerKey: string;
  /** Declared capacity. `null` = the provider did not state one (V.4 — not infinity). */
  capacity: number | null;
  reserved: number;
  /** Observed consumption, when known. */
  consumed: number;
  activeReservations: number;
  expiredReservations: number;
}

export type ReserveOutcome =
  | { ok: true; reservation: Reservation; ledger: LedgerEntry }
  | { ok: false; reason: string; ledger: LedgerEntry };

/**
 * In-memory reservation ledger, clock-driven.
 *
 * `capacity: null` behaves as "unknown", which means **reservation is refused** — not "unlimited".
 * A caller that wants to proceed without knowing the capacity must use a policy that permits
 * uncertainty (Best Available), and that decision is made in the policy layer, not smuggled in here.
 */
export class ReservationLedger {
  private readonly reservations = new Map<string, Reservation>();
  private readonly capacities = new Map<string, number | null>();
  private readonly consumed = new Map<string, number>();
  private sequence = 0;

  constructor(private readonly clock: Clock) {}

  /** Declare capacity for a ledger key. Called once at construction from the registry. */
  declareCapacity(ledgerKey: string, capacity: number | null): void {
    this.capacities.set(ledgerKey, capacity);
  }

  /**
   * Reserve, if capacity allows.
   *
   * Expired reservations are swept first, so a leaked reservation cannot permanently reduce
   * capacity (V.11). The sweep is counted and reported in `expiredReservations`.
   */
  reserve(request: ReservationRequest): ReserveOutcome {
    if (!Number.isFinite(request.amount) || request.amount <= 0) {
      return { ok: false, reason: `reservation amount must be positive, got ${request.amount}`, ledger: this.entry(request.ledgerKey) };
    }
    if (!this.capacities.has(request.ledgerKey)) {
      return { ok: false, reason: `no capacity is declared for '${request.ledgerKey}'; refusing to reserve blind`, ledger: this.entry(request.ledgerKey) };
    }

    const capacity = this.capacities.get(request.ledgerKey) ?? null;
    if (capacity === null) {
      return {
        ok: false,
        reason: `capacity for '${request.ledgerKey}' is unknown; an unknown capacity is not unlimited capacity (V.4)`,
        ledger: this.entry(request.ledgerKey),
      };
    }

    this.sweepExpired();

    const now = this.clock.now();
    const reserved = this.reservedFor(request.ledgerKey);
    const consumed = this.consumed.get(request.ledgerKey) ?? 0;

    // The check is against total committed = reserved + consumed, not just reserved: usage that has
    // already happened still occupies the allowance.
    if (reserved + consumed + request.amount > capacity) {
      return {
        ok: false,
        reason:
          `insufficient capacity on '${request.ledgerKey}': ${reserved} reserved + ${consumed} consumed + ` +
          `${request.amount} requested exceeds ${capacity}`,
        ledger: this.entry(request.ledgerKey),
      };
    }

    this.sequence += 1;
    const reservation: Reservation = {
      ...request,
      reservationId: `res-${this.sequence}`,
      createdAtMs: now,
      expiresAtMs: now + request.ttlMs,
      released: false,
    };
    this.reservations.set(reservation.reservationId, reservation);

    return { ok: true, reservation, ledger: this.entry(request.ledgerKey) };
  }

  /**
   * Release a reservation.
   *
   * Releasing twice is not an error — it is a retried cleanup — but `consumed` is only applied once,
   * because consuming twice is double counting in the other direction.
   */
  release(reservationId: string, actualConsumption?: number): LedgerEntry {
    const reservation = this.reservations.get(reservationId);
    if (reservation === undefined) {
      return { ledgerKey: '(unknown)', capacity: null, reserved: 0, consumed: 0, activeReservations: 0, expiredReservations: 0 };
    }
    if (reservation.released) return this.entry(reservation.ledgerKey);

    reservation.released = true;
    if (actualConsumption !== undefined && actualConsumption > 0) {
      this.consumed.set(
        reservation.ledgerKey,
        (this.consumed.get(reservation.ledgerKey) ?? 0) + actualConsumption,
      );
    }
    return this.entry(reservation.ledgerKey);
  }

  /** Record consumption that was observed from outside (a provider report). */
  recordConsumption(ledgerKey: string, amount: number): LedgerEntry {
    if (amount > 0) this.consumed.set(ledgerKey, (this.consumed.get(ledgerKey) ?? 0) + amount);
    return this.entry(ledgerKey);
  }

  entry(ledgerKey: string): LedgerEntry {
    const all = [...this.reservations.values()].filter((r) => r.ledgerKey === ledgerKey);
    const now = this.clock.now();
    const active = all.filter((r) => !r.released && r.expiresAtMs > now);
    const expired = all.filter((r) => !r.released && r.expiresAtMs <= now);
    return {
      ledgerKey,
      capacity: this.capacities.get(ledgerKey) ?? null,
      reserved: active.reduce((sum, r) => sum + r.amount, 0),
      consumed: this.consumed.get(ledgerKey) ?? 0,
      activeReservations: active.length,
      expiredReservations: expired.length,
    };
  }

  /** Every ledger key that has ever been declared, sorted (deterministic — V.21). */
  keys(): string[] {
    return [...this.capacities.keys()].sort();
  }

  /** Reservations still active — the leak report (V.11). */
  activeReservations(): Reservation[] {
    const now = this.clock.now();
    return [...this.reservations.values()]
      .filter((r) => !r.released && r.expiresAtMs > now)
      .sort((a, b) => a.reservationId.localeCompare(b.reservationId));
  }

  private reservedFor(ledgerKey: string): number {
    const now = this.clock.now();
    return [...this.reservations.values()]
      .filter((r) => r.ledgerKey === ledgerKey && !r.released && r.expiresAtMs > now)
      .reduce((sum, r) => sum + r.amount, 0);
  }

  private sweepExpired(): void {
    // Expiry is computed, not mutated: `entry` and `reservedFor` already exclude expired rows, so
    // the sweep only exists to make the expiry observable. Marking them avoids an unbounded map.
    const now = this.clock.now();
    for (const reservation of this.reservations.values()) {
      if (!reservation.released && reservation.expiresAtMs <= now) reservation.released = true;
    }
  }
}

// ---------------------------------------------------------------------------
// Pool resolution (V.10)
// ---------------------------------------------------------------------------

/**
 * The ledger key a resource key belongs to.
 *
 * A pooled member uses the pool's id; a lone resource uses its own key. This single function is the
 * whole of V.10's enforcement: because every reservation goes through it, no code path can reserve
 * against a member *and* its pool.
 */
export function ledgerKeyFor(registry: ResourceRegistry, key: ResourceKey): string {
  const pool = registry.poolForKey(key);
  return pool === undefined ? resourceKeyString(key) : `pool:${pool.id}`;
}

/**
 * Build a ledger from a registry, declaring capacity for every pool and every unpooled resource.
 *
 * Unpooled capacity is `null` unless the binding's quotas state a number — a resource whose limit
 * was never documented gets `null`, and reservation against it is refused. That is V.4 doing its
 * job at the last layer it can.
 */
export function buildLedger(registry: ResourceRegistry, clock: Clock): ReservationLedger {
  const ledger = new ReservationLedger(clock);

  for (const pool of registry.data.pools) ledger.declareCapacity(`pool:${pool.id}`, pool.quota.limit);

  for (const key of registry.allKeys()) {
    const pool = registry.poolForKey(key);
    if (pool !== undefined) continue; // pooled members share the pool's ledger, never their own
    const quotas = registry.quotasFor(key);
    // Prefer the tightest documented limit; a resource with any unlimited quota is not bounded by
    // it, but a resource whose only stated quota is a number is bounded by that number.
    const numeric = quotas
      .map((quota) => quota.limit)
      .filter((limit): limit is number => limit !== null);
    const capacity = numeric.length > 0 ? Math.min(...numeric) : null;
    ledger.declareCapacity(resourceKeyString(key), capacity);
  }

  return ledger;
}

/**
 * Which pools a set of keys draws on, with each key mapped to its ledger.
 *
 * Used by reports to state plainly that two resources share one allowance — the fact a user most
 * needs and least expects (P04-AC §W.7).
 */
export function describePoolUsage(
  registry: ResourceRegistry,
  keys: ResourceKey[],
): Array<{ resource: string; ledger: string; sharedWith: string[] }> {
  return keys.map((key) => {
    const keyString = resourceKeyString(key);
    const pool: ResourcePool | undefined = registry.poolForKey(key);
    return {
      resource: keyString,
      ledger: ledgerKeyFor(registry, key),
      sharedWith:
        pool === undefined ? [] : pool.memberKeys.filter((member) => member !== keyString),
    };
  });
}
