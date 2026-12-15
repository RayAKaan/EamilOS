/**
 * Cross-process shared-pool reservation — MD-014 WP-06 / P07-AC-79, -90.
 *
 * ## The gap this closes
 *
 * `ReservationLedger` is correct and **in-memory**: its reservations and capacities are `Map`s inside one
 * Node process. For a single-process run that is exactly right. Across two workers it means each worker
 * holds its own ledger, so each independently believes the pool's last unit is available and both take it.
 * The overcommit guard is real; it simply has nothing to guard, because there is one guard per process.
 *
 * That is the specific thing P07-AC-79 and P07-AC-90 require: *concurrent admission* against a *shared*
 * pool, verified with controlled production execution. Two separate workers each passing their own
 * in-process check is not admission control — it is two independent opinions.
 *
 * ## The mechanism, and why this one
 *
 * One record per ledger key on disk, mutated only while holding an exclusive file lock — the same
 * `withFileLock` primitive `FencedOwnership` uses, so there is one locking mechanism in the product rather
 * than two. The critical section is: read → decide → write. Nothing yields to the event loop inside it, so
 * no other process can observe a half-applied decision.
 *
 * The lock is per ledger key rather than global: two workers reserving against *different* pools must not
 * serialise against each other, or a busy pool would stall an unrelated one.
 *
 * ## What this is not
 *
 * Not a second resource authority. It is the durable backing for the existing one: capacity, consumed
 * amounts and reservation records keep the shapes `ReservationLedger` defines, and a caller that does not
 * opt in behaves exactly as before.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withFileLock } from '../state/FileLock.js';

export interface DurableReservation {
  readonly reservationId: string;
  readonly ledgerKey: string;
  readonly amount: number;
  readonly owner: {
    readonly workerId: string;
    readonly attemptId: string;
    readonly generation: number;
  };
  readonly createdAt: string;
  readonly expiresAt: string;
  /** `active` holds capacity; `released` and `expired` do not. */
  readonly state: 'active' | 'released' | 'expired';
  readonly releasedAt?: string;
}

export interface DurableLedgerState {
  /** Declared capacity. `null` = the provider stated none, which is NOT unlimited (V.4). */
  capacity: number | null;
  consumed: number;
  reservations: DurableReservation[];
  /** Monotonic, so a reservation cannot be forged into an older generation. */
  sequence: number;
}

export type DurableReserveOutcome =
  | { readonly ok: true; readonly reservation: DurableReservation; readonly ledger: DurableLedgerState }
  | {
      readonly ok: false;
      readonly code: 'capacity_unknown' | 'insufficient_capacity' | 'stale_generation' | 'not_owner';
      readonly detail: string;
      readonly ledger: DurableLedgerState;
    };

function ledgerFile(stateDir: string, ledgerKey: string): string {
  const safe = ledgerKey.replace(/[^A-Za-z0-9._-]/g, '_');
  const directory = join(stateDir, 'resource-ledger');
  // The lock file is created next to the record, so the directory must exist before any lock is taken.
  mkdirSync(directory, { recursive: true });
  return join(directory, `${safe}.json`);
}

function emptyState(): DurableLedgerState {
  return { capacity: null, consumed: 0, reservations: [], sequence: 0 };
}

function readState(path: string): DurableLedgerState {
  if (!existsSync(path)) return emptyState();
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as DurableLedgerState;
    return {
      capacity: parsed.capacity ?? null,
      consumed: parsed.consumed ?? 0,
      reservations: Array.isArray(parsed.reservations) ? parsed.reservations : [],
      sequence: parsed.sequence ?? 0,
    };
  } catch {
    // A corrupt ledger is not an empty ledger. Treating corruption as "no reservations yet" would
    // re-open capacity that may already be spent.
    return { capacity: null, consumed: 0, reservations: [], sequence: -1 };
  }
}

function writeState(path: string, state: DurableLedgerState): void {
  mkdirSync(join(path, '..'), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 1)}\n`, { encoding: 'utf8', mode: 0o600 });
  // Rename is atomic within a directory: a reader sees the old state or the new one, never a partial write.
  renameSync(temporary, path);
}

/** How much of the pool is currently spoken for. */
function outstanding(state: DurableLedgerState, nowMs: number): number {
  return state.reservations
    .filter((reservation) => reservation.state === 'active' && Date.parse(reservation.expiresAt) > nowMs)
    .reduce((sum, reservation) => sum + reservation.amount, 0);
}

export class DurableReservationLedger {
  constructor(
    private readonly stateDir: string,
    private readonly options: { readonly now?: () => number; readonly lockTimeoutMs?: number } = {},
  ) {}

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Declare capacity once. A later declaration may only narrow, never widen, an already-recorded value. */
  declareCapacity(ledgerKey: string, capacity: number | null): void {
    const path = ledgerFile(this.stateDir, ledgerKey);
    withFileLock(`${path}.lock`, 'declare capacity', () => {
      const state = readState(path);
      if (state.capacity !== null && capacity !== null && capacity > state.capacity) {
        // Widening a pool mid-flight would silently un-block work that was correctly refused.
        throw new Error(
          `refusing to widen capacity for '${ledgerKey}' from ${state.capacity} to ${capacity}; ` +
            'capacity may only be narrowed at runtime',
        );
      }
      state.capacity = capacity;
      writeState(path, state);
      return null;
    }, this.lockOptions());
  }

  /**
   * Reserve against the shared pool.
   *
   * The whole read-decide-write runs under the lock, so two processes cannot both observe the last unit as
   * free. Expired reservations are swept inside the same critical section, so a sweep cannot race a reserve.
   */
  reserve(input: {
    readonly ledgerKey: string;
    readonly amount: number;
    readonly owner: { workerId: string; attemptId: string; generation: number };
    readonly ttlMs: number;
  }): DurableReserveOutcome {
    const path = ledgerFile(this.stateDir, input.ledgerKey);
    return withFileLock(`${path}.lock`, 'reserve', () => {
      const state = readState(path);
      const nowMs = this.now();

      // An unreadable ledger has sequence -1, which no caller can have. Refuse rather than re-open capacity.
      if (state.sequence < 0) {
        return {
          ok: false,
          code: 'capacity_unknown',
          detail: `ledger for '${input.ledgerKey}' is unreadable; refusing to reserve against a store whose contents are unknown`,
          ledger: state,
        } as const;
      }

      // Sweep expired reservations so a leaked one cannot permanently reduce capacity (V.11).
      for (const reservation of state.reservations) {
        if (reservation.state === 'active' && Date.parse(reservation.expiresAt) <= nowMs) {
          (reservation as { state: string }).state = 'expired';
        }
      }

      if (state.capacity === null) {
        return {
          ok: false,
          code: 'capacity_unknown',
          detail: `capacity for '${input.ledgerKey}' is unknown; an unknown capacity is not unlimited capacity (V.4)`,
          ledger: state,
        } as const;
      }

      const taken = outstanding(state, nowMs);
      if (taken + state.consumed + input.amount > state.capacity) {
        return {
          ok: false,
          code: 'insufficient_capacity',
          detail:
            `insufficient capacity on '${input.ledgerKey}': ${taken} reserved + ${state.consumed} consumed + ` +
            `${input.amount} requested exceeds ${state.capacity}`,
          ledger: state,
        } as const;
      }

      state.sequence += 1;
      const reservation: DurableReservation = {
        reservationId: `res-${state.sequence}-${input.owner.attemptId}`,
        ledgerKey: input.ledgerKey,
        amount: input.amount,
        owner: input.owner,
        createdAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + input.ttlMs).toISOString(),
        state: 'active',
      };
      state.reservations.push(reservation);
      writeState(path, state);
      return { ok: true, reservation, ledger: state } as const;
    }, this.lockOptions());
  }

  /**
   * Release a reservation, but only for its owner.
   *
   * An obsolete generation releasing another attempt's reservation would free capacity that is still in
   * use — the exact overcommit the ledger exists to prevent (P07-AC-… obsolete-generation release).
   */
  release(input: {
    readonly ledgerKey: string;
    readonly reservationId: string;
    readonly owner: { workerId: string; attemptId: string; generation: number };
  }): { ok: boolean; code?: 'not_owner' | 'unknown_reservation'; detail: string } {
    const path = ledgerFile(this.stateDir, input.ledgerKey);
    return withFileLock(`${path}.lock`, 'release', () => {
      const state = readState(path);
      const reservation = state.reservations.find((item) => item.reservationId === input.reservationId);
      if (reservation === undefined) {
        return { ok: false, code: 'unknown_reservation', detail: `no reservation '${input.reservationId}' on '${input.ledgerKey}'` };
      }
      if (
        reservation.owner.workerId !== input.owner.workerId ||
        reservation.owner.attemptId !== input.owner.attemptId ||
        reservation.owner.generation !== input.owner.generation
      ) {
        return {
          ok: false,
          code: 'not_owner',
          detail:
            `reservation '${input.reservationId}' belongs to ${reservation.owner.workerId}/` +
            `${reservation.owner.attemptId} generation ${reservation.owner.generation}, not ` +
            `${input.owner.workerId}/${input.owner.attemptId} generation ${input.owner.generation}`,
        };
      }
      if (reservation.state === 'active') (reservation as { state: string }).state = 'released';
      (reservation as { releasedAt?: string }).releasedAt = new Date(this.now()).toISOString();
      writeState(path, state);
      return { ok: true, detail: `reservation '${input.reservationId}' released` };
    }, this.lockOptions());
  }

  /**
   * Convert a reservation's capacity into consumption.
   *
   * Only after the work actually happened: consuming on reservation would charge for work that never ran.
   */
  consume(input: {
    readonly ledgerKey: string;
    readonly reservationId: string;
    readonly owner: { workerId: string; attemptId: string; generation: number };
  }): { ok: boolean; detail: string } {
    const path = ledgerFile(this.stateDir, input.ledgerKey);
    return withFileLock(`${path}.lock`, 'consume', () => {
      const state = readState(path);
      const reservation = state.reservations.find((item) => item.reservationId === input.reservationId);
      if (reservation === undefined) return { ok: false, detail: `no reservation '${input.reservationId}'` };
      if (reservation.owner.attemptId !== input.owner.attemptId) {
        return { ok: false, detail: `reservation '${input.reservationId}' is not owned by '${input.owner.attemptId}'` };
      }
      if (reservation.state === 'active') {
        state.consumed += reservation.amount;
        (reservation as { state: string }).state = 'released';
        (reservation as { releasedAt?: string }).releasedAt = new Date(this.now()).toISOString();
        writeState(path, state);
      }
      return { ok: true, detail: `consumed ${reservation.amount} on '${input.ledgerKey}'` };
    }, this.lockOptions());
  }

  /** The durable state, for reporting and for tests that must not depend on internal Maps. */
  inspect(ledgerKey: string): DurableLedgerState {
    return readState(ledgerFile(this.stateDir, ledgerKey));
  }

  private lockOptions(): { timeoutMs?: number } {
    return this.options.lockTimeoutMs === undefined ? {} : { timeoutMs: this.options.lockTimeoutMs };
  }
}
