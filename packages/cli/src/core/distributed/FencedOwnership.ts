/**
 * EAM-P07 CP-14 — Leases, fencing and durable ownership.
 *
 * ## The problem this exists for
 *
 * A lease tells you who *should* be working on a task. It does not tell you who *is*. The dangerous
 * case in every lease-based system is the paused holder: a worker whose lease expired while its
 * process was stopped, which then wakes up and writes to state that has since been reassigned. A
 * lease check alone cannot stop it, because from the worker's point of view its lease was valid when
 * it started.
 *
 * The only reliable answer is a **fencing generation**: a monotonically increasing number attached to
 * every acquisition, carried on every mutation, and compared against the authoritative generation at
 * the moment of the write. A stale holder's write is rejected because its generation is behind — not
 * because the system managed to notice it was dead, which it cannot do reliably.
 *
 * ## Two distinctions that are easy to get wrong, and are enforced here
 *
 *   - **Unreachable is not dead** (P07-AC-207). Losing contact with a worker establishes exactly one
 *     thing: that you cannot reach it. Treating that as death is how a network partition becomes
 *     duplicate execution of the same task by two live workers. Expiry is therefore a statement about
 *     the LEASE, not about the process.
 *   - **Expiry is not termination** (P07-AC-200). An expired lease is reported as `EXPIRED` and is
 *     distinct from a released one, because "the holder gave it back" and "we stopped hearing from
 *     the holder" call for different operator responses.
 *
 * ## Durability and atomicity
 *
 * Every mutation is a read-modify-write of a file, done under an OS-level exclusive lock
 * (`withFileLock`) so two real processes cannot both win a claim. Without the lock, two workers
 * racing for one task both read "free", both write "mine", and one silently overwrites the other —
 * which is precisely the duplicate execution the lease exists to prevent. This is verified with two
 * actual processes, not simulated interleaving.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withFileLock } from '../state/FileLock.js';

export type LeaseState = 'ACTIVE' | 'EXPIRED' | 'RELEASED';

/** What a fencing check concluded. Every refusal names which generation it saw. */
export type FenceRefusal =
  | { readonly code: 'no_lease'; readonly detail: string }
  | { readonly code: 'lease_expired'; readonly detail: string; readonly expiredAt: string }
  | { readonly code: 'lease_released'; readonly detail: string }
  | { readonly code: 'owner_mismatch'; readonly detail: string; readonly expectedOwner: string; readonly actualOwner: string }
  | {
      readonly code: 'stale_generation';
      readonly detail: string;
      readonly presentedGeneration: number;
      readonly authoritativeGeneration: number;
    }
  | { readonly code: 'ownership_unknown'; readonly detail: string };

export interface Lease {
  readonly leaseId: string;
  readonly taskId: string;
  readonly ownerId: string;
  /** The worker's incarnation: a restart is a different holder of the same identity. */
  readonly ownerIncarnationId: string;
  /**
   * Fencing token (P07-AC-201).
   *
   * Strictly increasing per task, never reused. A generation may only advance when the authoritative
   * record says so, which is why it lives in the same locked record as the lease.
   */
  readonly generation: number;
  readonly acquiredAt: string;
  readonly expiresAt: string;
  readonly state: LeaseState;
  readonly releasedAt?: string;
  readonly releaseReason?: 'released' | 'expired' | 'superseded';
  /** Who performed the acquisition, for attribution (P07-AC-198). */
  readonly acquiredBy: string;
}

interface OwnershipRecord {
  schemaVersion: 1;
  taskId: string;
  /** The highest fencing generation ever issued for this task. Never decreases. */
  highestGeneration: number;
  lease?: Lease;
}

export type AcquireOutcome =
  | { readonly ok: true; readonly lease: Lease }
  | { readonly ok: false; readonly refusal: FenceRefusal };

export type MutationOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: FenceRefusal };

export interface OwnershipOptions {
  readonly stateDir: string;
  /**
   * How long a lock is waited for. Long enough for a real contender to finish a short critical
   * section, short enough that a stuck holder surfaces as an error rather than a hang.
   */
  readonly lockTimeoutMs?: number;
  readonly now?: () => number;
}

/**
 * Durable, fenced ownership of tasks.
 *
 * One record per task, written under an exclusive file lock so that concurrent claims from separate
 * processes are serialised by the operating system rather than by convention.
 */
export class OwnershipRegistry {
  private readonly stateDir: string;
  private readonly lockTimeoutMs: number;
  private readonly now: () => number;

  constructor(options: OwnershipOptions) {
    this.stateDir = options.stateDir;
    this.lockTimeoutMs = options.lockTimeoutMs ?? 10_000;
    this.now = options.now ?? (() => Date.now());
    mkdirSync(this.stateDir, { recursive: true });
  }

  private recordPath(taskId: string): string {
    return join(this.stateDir, `${sanitise(taskId)}.ownership.json`);
  }

  private lockPath(taskId: string): string {
    return join(this.stateDir, `${sanitise(taskId)}.lock`);
  }

  private read(taskId: string): OwnershipRecord {
    const path = this.recordPath(taskId);
    if (!existsSync(path)) return { schemaVersion: 1, taskId, highestGeneration: 0 };
    const raw = JSON.parse(readFileSync(path, 'utf8')) as OwnershipRecord;
    // A corrupt or truncated record must not be silently treated as "no owner": that would make an
    // unreadable file indistinguishable from a free task and let a second worker claim it.
    if (raw.schemaVersion !== 1) throw new Error(`unsupported ownership record version for '${taskId}'`);
    return raw;
  }

  private write(record: OwnershipRecord): void {
    const path = this.recordPath(record.taskId);
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 });
    // Atomic replace: a crash mid-write leaves the old record intact rather than a truncated one.
    renameSync(temporary, path);
  }

  /** Run `fn` against the record while holding the exclusive lock for this task. */
  private mutate<T>(taskId: string, purpose: string, fn: (record: OwnershipRecord) => T): T {
    return withFileLock(
      this.lockPath(taskId),
      purpose,
      () => {
        const record = this.read(taskId);
        const result = fn(record);
        this.write(record);
        return result;
      },
      { timeoutMs: this.lockTimeoutMs },
    );
  }

  /** The current record, without locking: a read of state that may be about to change. */
  inspect(taskId: string): { readonly highestGeneration: number; readonly lease?: Lease; readonly effectiveState?: LeaseState } {
    const record = this.read(taskId);
    if (record.lease === undefined) return { highestGeneration: record.highestGeneration };
    return {
      highestGeneration: record.highestGeneration,
      lease: record.lease,
      effectiveState: this.effectiveState(record.lease),
    };
  }

  /**
   * The lease's state judged against the clock.
   *
   * Stored `state` is what happened; this is what is true NOW. They differ exactly when a lease has
   * run out and nobody has touched it since, which is the common case and the one that must not be
   * reported as active (P07-AC-200).
   */
  effectiveState(lease: Lease): LeaseState {
    if (lease.state === 'RELEASED') return 'RELEASED';
    if (this.now() >= Date.parse(lease.expiresAt)) return 'EXPIRED';
    return 'ACTIVE';
  }

  /**
   * Claim a task.
   *
   * Under the lock, so two processes claiming simultaneously produce one winner and one refusal.
   * A claim on a task whose owner is merely UNREACHABLE is refused: unreachability is not death
   * (P07-AC-207), and the correct response is to wait for expiry, not to take the work.
   */
  acquire(input: {
    readonly taskId: string;
    readonly ownerId: string;
    readonly ownerIncarnationId: string;
    readonly ttlMs?: number;
    readonly acquiredBy?: string;
  }): AcquireOutcome {
    const ttlMs = input.ttlMs ?? 120_000;
    if (ttlMs <= 0) {
      return { ok: false, refusal: { code: 'ownership_unknown', detail: 'lease TTL must be positive' } };
    }

    return this.mutate<AcquireOutcome>(input.taskId, 'acquire-ownership', (record) => {
      const existing = record.lease;
      if (existing !== undefined) {
        const state = this.effectiveState(existing);
        if (state === 'ACTIVE') {
          // Someone holds it. The same owner re-acquiring is a renewal question, not an acquisition:
          // issuing a new generation would advance the fence past its own in-flight work.
          return {
            ok: false,
            refusal: {
              code: 'owner_mismatch',
              detail: `task '${input.taskId}' is already leased by '${existing.ownerId}' (generation ${existing.generation})`,
              expectedOwner: input.ownerId,
              actualOwner: existing.ownerId,
            },
          };
        }
        if (state === 'EXPIRED') {
          // Record the expiry rather than just overwriting it, so the transition is visible
          // (P07-AC-200). The generation still advances: the previous holder may be alive and
          // paused, and its next write must be fenced off.
          record.lease = {
            ...existing,
            state: 'EXPIRED',
            releaseReason: 'expired',
            releasedAt: new Date(this.now()).toISOString(),
          };
        }
      }

      // The fence advances on every acquisition, expired-then-reclaimed included (P07-AC-201).
      record.highestGeneration += 1;
      const acquiredAt = new Date(this.now());
      const lease: Lease = {
        leaseId: `lease-${input.taskId}-${record.highestGeneration}-${process.pid}`,
        taskId: input.taskId,
        ownerId: input.ownerId,
        ownerIncarnationId: input.ownerIncarnationId,
        generation: record.highestGeneration,
        acquiredAt: acquiredAt.toISOString(),
        expiresAt: new Date(this.now() + ttlMs).toISOString(),
        state: 'ACTIVE',
        acquiredBy: input.acquiredBy ?? `${input.ownerId}/${input.ownerIncarnationId}`,
      };
      record.lease = lease;
      return { ok: true, lease };
    });
  }

  /**
   * Renew a lease.
   *
   * Requires CURRENT ownership (P07-AC-199): the generation must still be the authoritative one and
   * the lease must not have expired. A holder whose lease lapsed cannot renew it back into existence,
   * because doing so would silently un-fence whatever the next owner has already started.
   */
  renew(input: {
    readonly taskId: string;
    readonly leaseId: string;
    readonly generation: number;
    readonly ttlMs?: number;
  }): MutationOutcome<Lease> {
    const ttlMs = input.ttlMs ?? 120_000;
    return this.mutate<MutationOutcome<Lease>>(input.taskId, 'renew-ownership', (record) => {
      const fence = this.fence(record, input);
      if (fence !== null) return { ok: false, refusal: fence };

      const lease = record.lease!;
      const renewed: Lease = {
        ...lease,
        expiresAt: new Date(this.now() + ttlMs).toISOString(),
      };
      record.lease = renewed;
      return { ok: true, value: renewed };
    });
  }

  /** Release a lease. Requires current ownership, for the same reason renewal does. */
  release(input: { readonly taskId: string; readonly leaseId: string; readonly generation: number }): MutationOutcome<Lease> {
    return this.mutate<MutationOutcome<Lease>>(input.taskId, 'release-ownership', (record) => {
      const fence = this.fence(record, input);
      if (fence !== null) return { ok: false, refusal: fence };

      const released: Lease = {
        ...record.lease!,
        state: 'RELEASED',
        releasedAt: new Date(this.now()).toISOString(),
        releaseReason: 'released',
      };
      record.lease = released;
      return { ok: true, value: released };
    });
  }

  /**
   * Perform a mutation on behalf of a lease holder, fenced by generation.
   *
   * This is the single gate every holder-side write goes through. `apply` runs ONLY when the fence
   * holds, and it runs inside the same lock as the check, so the state cannot change between the
   * validation and the write.
   */
  mutateAsHolder<T>(input: {
    readonly taskId: string;
    readonly leaseId: string;
    readonly generation: number;
    readonly ownerId: string;
    readonly intent: string;
  }, apply: (lease: Lease) => T): MutationOutcome<T> {
    return this.mutate<MutationOutcome<T>>(input.taskId, `fenced-${sanitise(input.intent) || 'mutation'}`, (record) => {
      const fence = this.fence(record, input);
      if (fence !== null) return { ok: false, refusal: fence };
      const lease = record.lease!;
      if (lease.ownerId !== input.ownerId) {
        return {
          ok: false,
          refusal: {
            code: 'owner_mismatch',
            detail: `mutation presented as '${input.ownerId}' but the lease is held by '${lease.ownerId}'`,
            expectedOwner: input.ownerId,
            actualOwner: lease.ownerId,
          },
        };
      }
      return { ok: true, value: apply(lease) };
    });
  }

  /**
   * The fencing check shared by every holder-side operation.
   *
   * Order is deliberate: an unknown or absent lease first (there is nothing to fence against), then
   * release, then expiry, then the generation. Reporting a stale generation for an expired lease
   * would be technically true and operationally wrong — the holder needs to know its lease lapsed,
   * not that some number was small.
   */
  private fence(record: OwnershipRecord, presented: { readonly leaseId: string; readonly generation: number }): FenceRefusal | null {
    const lease = record.lease;
    if (lease === undefined) {
      // Unknown ownership blocks an incompatible replacement (P07-AC-208): if we have no record of
      // who owns this task, we cannot say a claimant is wrong, so we refuse rather than guess.
      return {
        code: 'no_lease',
        detail: `no lease is recorded for task '${record.taskId}'; ownership is unknown`,
      };
    }
    if (lease.leaseId !== presented.leaseId) {
      return {
        code: 'stale_generation',
        detail: `lease '${presented.leaseId}' is not the lease recorded for task '${record.taskId}' ('${lease.leaseId}')`,
        presentedGeneration: presented.generation,
        authoritativeGeneration: lease.generation,
      };
    }
    const state = this.effectiveState(lease);
    if (state === 'RELEASED') {
      return { code: 'lease_released', detail: `lease '${lease.leaseId}' was released at ${lease.releasedAt}` };
    }
    if (state === 'EXPIRED') {
      return {
        code: 'lease_expired',
        detail: `lease '${lease.leaseId}' expired at ${lease.expiresAt}`,
        expiredAt: lease.expiresAt,
      };
    }
    if (presented.generation !== lease.generation) {
      return {
        code: 'stale_generation',
        detail: `presented generation ${presented.generation} but task '${record.taskId}' is at generation ${lease.generation}`,
        presentedGeneration: presented.generation,
        authoritativeGeneration: lease.generation,
      };
    }
    return null;
  }
}

function sanitise(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Whether a worker's silence means it is dead.
 *
 * The answer is no (P07-AC-207), and it is encoded as a function so that no caller has to reason
 * about it again: unreachability tells you about the NETWORK, and treating it as evidence of death is
 * how one task gets executed twice by two live processes.
 */
export function deathFromUnreachability(): {
  readonly established: false;
  readonly detail: string;
} {
  return {
    established: false,
    detail:
      'unreachability establishes that the worker cannot be contacted, not that its process has ended; the lease must expire before the work is reissued',
  };
}
