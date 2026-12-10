import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import type { Clock } from './ResourceObservation.js';
import { ResourceObservationStore, type AllowanceObservation } from './ResourceObservation.js';
import type { PolicyId } from './ResourcePolicy.js';
import type { AvailabilityAxes } from './AvailabilityState.js';

/**
 * EAM-P04 CP-13 (P04-AC §W.14, V.26, V.29) — persistence of resource state.
 *
 * ## What is persisted, and what is deliberately not
 *
 * Persisted: **facts and decisions**. Observations (what we saw), the policy in force (what the
 * founder chose), routing decisions (what we decided and why), reservations (what we believe we
 * hold), and waiting state (what we are waiting for).
 *
 * Not persisted: **conclusions that could go stale**. No cached eligibility, no cached status, no
 * "remaining: 900" belief. Those are recomputed from observations on every read, because a cached
 * conclusion and its input can disagree, and the disagreement is always silent (V.26).
 *
 * ## Why the write is atomic
 *
 * A half-written resource state file is worse than no file: the loader would see a truncated list of
 * observations, conclude the resource was never observed, and route — confidently, and wrongly. So
 * writes go to a temporary file in the same directory and are renamed into place, which is atomic on
 * every filesystem this product runs on.
 *
 * ## Stale ownership (P04-AC-176)
 *
 * Two processes may hold the same state file (a CLI and a TUI, or a resumed session). Each write
 * carries the revision it was based on. Writing from a stale revision is **rejected** rather than
 * applied, because silently applying it would discard whatever the other process observed. The
 * caller then reloads and reapplies. This is optimistic concurrency, and it is the minimum needed to
 * stop two processes from double-counting a shared allowance.
 */

export const RESOURCE_STATE_VERSION = 1;

export interface PersistedRoutingDecision {
  decidedAt: string;
  policy: PolicyId;
  /** Resource key the decision selected, or null. */
  resource: string | null;
  outcome: string;
  explanation: string;
  assumptions: string[];
  /** The reasons every rejected candidate was rejected — the evidence, not a summary. */
  rejections: string[];
}

export interface PersistedReservation {
  reservationId: string;
  ledgerKey: string;
  amount: number;
  holder: string;
  createdAt: string;
  expiresAt: string;
  released: boolean;
}

export interface PersistedWait {
  key: string;
  resource: string;
  reason: string;
  wakeAt: string | null;
  confidence: 'provider_stated' | 'window_derived' | 'unknown';
  /** Whether a wait already ran without confirming restoration (V.15). */
  attemptedWithoutConfirmation: boolean;
  createdAt: string;
}

export interface ResourceStateFile {
  version: number;
  /** Monotonic. Used for stale-owner detection (P04-AC-176). */
  revision: number;
  updatedAt: string;
  policies: { active: PolicyId[] };
  observations: AllowanceObservation[];
  decisions: PersistedRoutingDecision[];
  reservations: PersistedReservation[];
  waits: PersistedWait[];
  /** Last known axes per resource, for reporting only — never used as a routing input. */
  axesSnapshot: Record<string, AvailabilityAxes>;
}

export interface LoadResult {
  state: ResourceStateFile | null;
  /** Why the load produced nothing useful. Empty when the state loaded cleanly. */
  problems: string[];
}

export class ResourceStateStore {
  private readonly path: string;

  constructor(
    stateDir: string,
    private readonly clock: Clock,
    fileName = 'resource-state.json',
  ) {
    this.path = join(stateDir, fileName);
  }

  get filePath(): string {
    return this.path;
  }

  /**
   * Load, tolerating every failure mode a real file has.
   *
   * A corrupt file must not crash the product, and must not be silently treated as empty either —
   * the caller gets `problems` so a report can say "resource state was unreadable and was rebuilt",
   * which is a very different statement from "there was no state".
   */
  load(): LoadResult {
    if (!existsSync(this.path)) return { state: null, problems: [] };

    let raw: string;
    try {
      raw = readFileSync(this.path, 'utf8');
    } catch (error) {
      return { state: null, problems: [`resource state could not be read: ${(error as Error).message}`] };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { state: null, problems: ['resource state is not valid JSON; treating it as absent'] };
    }

    const candidate = parsed as Partial<ResourceStateFile>;
    const problems: string[] = [];

    if (candidate.version !== RESOURCE_STATE_VERSION) {
      problems.push(`resource state version ${String(candidate.version)} is not ${RESOURCE_STATE_VERSION}; ignoring it rather than guessing at its shape`);
      return { state: null, problems };
    }

    if (typeof candidate.revision !== 'number' || !Array.isArray(candidate.observations)) {
      problems.push('resource state is structurally invalid; ignoring it');
      return { state: null, problems };
    }

    return {
      state: {
        version: RESOURCE_STATE_VERSION,
        revision: candidate.revision,
        updatedAt: candidate.updatedAt ?? new Date(this.clock.now()).toISOString(),
        policies: { active: candidate.policies?.active ?? [] },
        observations: candidate.observations,
        decisions: candidate.decisions ?? [],
        reservations: candidate.reservations ?? [],
        waits: candidate.waits ?? [],
        axesSnapshot: candidate.axesSnapshot ?? {},
      },
      problems,
    };
  }

  /**
   * Write atomically, refusing to overwrite a newer revision.
   *
   * `expectedRevision` is what the caller loaded. `null` means "I believe there is no file".
   */
  save(state: Omit<ResourceStateFile, 'version' | 'revision' | 'updatedAt'>, expectedRevision: number | null): {
    ok: boolean;
    revision: number;
    reason?: string;
  } {
    const current = this.load();
    const currentRevision = current.state?.revision ?? null;

    if (currentRevision !== expectedRevision) {
      return {
        ok: false,
        revision: currentRevision ?? 0,
        reason:
          `stale ownership: this state was based on revision ${String(expectedRevision)} but the store is at ` +
          `${String(currentRevision)}. Another process has written since; reload and reapply (P04-AC-176)`,
      };
    }

    const next: ResourceStateFile = {
      ...state,
      version: RESOURCE_STATE_VERSION,
      revision: (currentRevision ?? 0) + 1,
      updatedAt: new Date(this.clock.now()).toISOString(),
    };

    mkdirSync(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp-${process.pid}`;
    writeFileSync(temporary, JSON.stringify(next, null, 2), 'utf8');
    renameSync(temporary, this.path);

    return { ok: true, revision: next.revision };
  }

  /**
   * A fingerprint of the persisted content.
   *
   * Used by tests and reports to assert that what was written is what comes back — and, more
   * usefully, to assert that derived state was *not* written, because a fingerprint over pure facts
   * does not change when the clock advances.
   */
  fingerprint(): string {
    const loaded = this.load();
    if (loaded.state === null) return 'absent';
    const content = JSON.stringify({
      observations: loaded.state.observations,
      policies: loaded.state.policies,
      decisions: loaded.state.decisions,
      reservations: loaded.state.reservations,
      waits: loaded.state.waits,
    });
    return createHash('sha256').update(content).digest('hex').slice(0, 16);
  }
}

/**
 * Rebuild an observation store from persisted facts.
 *
 * Separate function, and deliberately so: it is the only place that knows persistence is a
 * serialisation of observations rather than of state, which is what makes V.26 enforceable by
 * inspection.
 */
export function restoreObservations(
  state: ResourceStateFile,
  clock: Clock,
  maxAgeMs?: number,
): { store: ResourceObservationStore; dropped: number } {
  const store = ResourceObservationStore.fromJSON({ observations: state.observations }, clock, {
    maxAgeMs,
  });
  const kept = store.knownBuckets().length;
  const dropped = state.observations.length - kept;
  return { store, dropped: Math.max(0, dropped) };
}

/**
 * V.29 — redaction for anything that leaves the process.
 *
 * Resource state should never contain a credential, because the registry refuses to load one. This
 * function exists for the case where a *label* or a *note* came from an unvalidated source and is
 * about to be printed. It is a defence in depth, not the primary control.
 */
export function redactForDisplay(value: string): string {
  return value
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[redacted-api-key]')
    .replace(/\bAIza[A-Za-z0-9_-]{16,}/g, '[redacted-api-key]')
    .replace(/\bghp_[A-Za-z0-9]{16,}/g, '[redacted-token]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer [redacted]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted-private-key]');
}
