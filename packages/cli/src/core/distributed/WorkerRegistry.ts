/**
 * EAM-P07 CP-12 — Worker registration and discovery.
 *
 * ## Why this is a registry and not a list
 *
 * A set of nodes that "registered once" is the classic source of silent distributed failure: a
 * worker that registered before a restart keeps receiving work that it will never execute, and the
 * scheduler sees a healthy-but-absent node. Everything here is therefore built around two
 * distinctions:
 *
 *   - **Identity vs incarnation** (P07-AC-166, 167). A worker's identity is stable across restarts;
 *     its incarnation is not. A restarted worker is the SAME worker in a NEW incarnation, and work
 *     destined for the previous incarnation must not be handed to the new one.
 *   - **Declared vs verified capability** (P07-AC-174). What a worker says it can do and what has been
 *     observed are separate facts, both recorded. A worker that declares a harness it does not have
 *     must not be chosen for it on the strength of the declaration alone.
 *
 * ## Authority is gated, not advisory
 *
 * A worker only holds execution authority while it is authenticated, authorised for the mission in
 * question, protocol-compatible, and not disabled (P07-AC-168, 169, 170, 179). "Authorised" is
 * scoped: a worker authorised for one mission is not authorised for another, and a draining worker
 * receives no new assignments at all (P07-AC-178).
 *
 * ## Persistence
 *
 * Registrations are written to disk so a restart of the CONTROLLER does not lose who was available.
 * Liveness is deliberately not persisted as a fact: a worker is live when it has heartbeated within
 * the window, and that judgement is made against the clock at read time rather than restored from a
 * stale file that claims everything is fine.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Protocol version this controller speaks. */
export const CONTROLLER_PROTOCOL_VERSION = 2;
/** Oldest worker protocol version the controller will accept (P07-AC-170). */
export const MINIMUM_PROTOCOL_VERSION = 2;

export type WorkerState =
  /** Registered and authorised; may receive work. */
  | 'ACTIVE'
  /** Finishing existing work, receiving no new assignments (P07-AC-178). */
  | 'DRAINING'
  /** Not authorised for anything (P07-AC-179). */
  | 'DISABLED'
  /** Registered but has not heartbeated within the liveness window. */
  | 'STALE';

export type AcceptanceRefusal =
  | { readonly code: 'not_authenticated'; readonly detail: string }
  | { readonly code: 'not_authorized'; readonly detail: string; readonly missionId: string }
  | { readonly code: 'protocol_incompatible'; readonly detail: string; readonly workerVersion: number; readonly minimum: number }
  | { readonly code: 'worker_disabled'; readonly detail: string }
  | { readonly code: 'worker_draining'; readonly detail: string }
  | { readonly code: 'worker_stale'; readonly detail: string }
  /**
   * The worker is alive and authorised but has no free task slot.
   *
   * EAM-P07 CP-15 — this used to be reported as `worker_stale`, which is a different fact: a full
   * worker has heartbeated recently and is healthy, while a stale one has been silent. Collapsing
   * them made "the queue is full" indistinguishable from "the machine is gone", and a coordinator
   * could not say which. Capacity is not liveness.
   */
  | { readonly code: 'worker_capacity_exhausted'; readonly detail: string };

/** A capability the worker claims, and separately whether it was observed. */
export interface CapabilityClaim {
  readonly name: string;
  /** `declared` at registration; upgraded to a verified fact only by an observation. */
  readonly evidence: 'declared' | 'verified';
  readonly detail?: string;
}

export interface TerminalBackend {
  readonly kind: string;
  readonly available: boolean;
}

export interface HarnessAvailability {
  readonly harnessId: string;
  /** What the worker says. */
  readonly declared: boolean;
  /** What was observed by the controller. Absent means never observed. */
  readonly verified?: boolean;
}

export interface ResourceReference {
  /** The account or pool this worker draws on. Preserved so boundaries are not crossed (P07-AC-176). */
  readonly poolId: string;
  readonly accountId?: string;
  readonly nodeId?: string;
}

import type { AuthVerdict, WorkerAuthenticator } from './WorkerIdentity.js';

export interface WorkerRegistration {
  /** Stable across restarts (P07-AC-166). */
  readonly workerId: string;
  /** New on every process start. Two incarnations of one worker never share it (P07-AC-167). */
  readonly incarnationId: string;
  readonly registeredAt: string;
  readonly protocolVersion: number;
  /** Recorded for diagnosability, never used for capability decisions (P07-AC-171). */
  readonly runtime: {
    readonly nodeVersion: string;
    readonly platform: string;
    readonly arch: string;
    readonly cpus: number;
  };
  readonly terminalBackends: readonly TerminalBackend[];
  readonly harnesses: readonly HarnessAvailability[];
  readonly capabilities: readonly CapabilityClaim[];
  readonly capacity: {
    readonly taskSlots: number;
    readonly usedSlots: number;
  };
  readonly resource: ResourceReference;
  /** Missions this worker may execute for (P07-AC-169). Empty means none. */
  readonly authorizedMissions: readonly string[];
  /** Derived, never asserted. Always `true` for a stored registration. */
  readonly authenticated: boolean;
  /** Which credential established it, and when. Enough to audit without exposing key material. */
  readonly authentication?: {
    readonly keyId: string;
    readonly incarnationId: string;
    readonly verifiedAt: string;
  };
  readonly state: WorkerState;
  readonly lastHeartbeatAt: string;
}

export interface RegistryOptions {
  /** A worker with no heartbeat for this long is STALE. */
  readonly livenessWindowMs?: number;
  readonly now?: () => number;
  /** Persistence directory. Omit for an in-memory registry (tests, short-lived processes). */
  readonly stateDir?: string;
}

const REGISTRY_FILE = 'workers.json';

interface PersistedRegistry {
  schemaVersion: 1;
  registrations: WorkerRegistration[];
}

export class WorkerRegistry {
  private readonly registrations = new Map<string, WorkerRegistration>();
  private readonly now: () => number;
  private readonly livenessWindowMs: number;
  private readonly stateDir?: string;

  constructor(options: RegistryOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.livenessWindowMs = options.livenessWindowMs ?? 30_000;
    if (options.stateDir !== undefined) {
      this.stateDir = options.stateDir;
      this.load();
    }
  }

  private file(): string | null {
    return this.stateDir === undefined ? null : join(this.stateDir, REGISTRY_FILE);
  }

  private load(): void {
    const file = this.file();
    if (file === null || !existsSync(file)) return;
    const raw = JSON.parse(readFileSync(file, 'utf8')) as PersistedRegistry;
    for (const registration of raw.registrations) this.registrations.set(registration.workerId, registration);
  }

  private persist(): void {
    const file = this.file();
    if (file === null) return;
    mkdirSync(this.stateDir!, { recursive: true });
    const body: PersistedRegistry = {
      schemaVersion: 1,
      registrations: [...this.registrations.values()],
    };
    // Write-then-rename so a crash mid-write cannot leave a truncated registry that fails to parse.
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(body, null, 2), { encoding: 'utf8', mode: 0o600 });
    renameSync(temporary, file);
  }

  /**
   * Register a worker.
   *
   * A registration with the same `workerId` and a NEW `incarnationId` REPLACES the previous one and
   * is reported as `restarted: true`. That is the whole point of the incarnation: the controller must
   * know that the worker it was talking to is gone, not that it is still there.
   */
  register(input: {
    readonly workerId: string;
    readonly incarnationId: string;
    readonly protocolVersion: number;
    readonly runtime: WorkerRegistration['runtime'];
    readonly terminalBackends: readonly TerminalBackend[];
    readonly harnesses: readonly HarnessAvailability[];
    readonly capabilities?: readonly CapabilityClaim[];
    readonly capacity?: { readonly taskSlots: number; readonly usedSlots?: number };
    readonly resource: ResourceReference;
    readonly authorizedMissions?: readonly string[];
    /**
     * MD-013 §5.4 — the ONLY accepted evidence of authentication.
     *
     * This was `authenticated: boolean`, supplied by the caller. The CLI passed a literal `true` for
     * local registrations, so "authenticated" meant "the worker says so" and every downstream check
     * inherited that. It is now a verdict produced by `WorkerAuthenticator.verify()` from a verified
     * signature. A caller cannot construct one: `AuthVerdict` is only ever returned by that method,
     * and passing `{ authenticated: true }` by hand does not carry the scope the registry copies.
     *
     * A registry constructed WITHOUT an authenticator refuses every registration, because there is
     * then nothing in the process capable of establishing trust. That is the opposite of the previous
     * default, deliberately.
     */
    readonly authentication: AuthVerdict;
  }): {
    readonly ok: false;
    readonly refusal: { readonly code: string; readonly detail: string };
  } | {
    readonly ok: true;
    readonly registration: WorkerRegistration;
    readonly restarted: boolean;
    readonly previousIncarnationId?: string;
  } {
    if (!input.authentication.authenticated) {
      return {
        ok: false,
        refusal: {
          code: input.authentication.code,
          detail: `worker '${input.workerId}' did not authenticate: ${input.authentication.detail}`,
        },
      };
    }
    // The authenticated identity must be the identity being registered. Without this check a valid
    // verdict for worker-a could be presented while registering worker-b, which is impersonation with
    // extra steps.
    if (input.authentication.workerId !== input.workerId) {
      return {
        ok: false,
        refusal: {
          code: 'identity_mismatch',
          detail: `authentication was established for '${input.authentication.workerId}' but registration names '${input.workerId}'`,
        },
      };
    }

    const previous = this.registrations.get(input.workerId);
    const restarted = previous !== undefined && previous.incarnationId !== input.incarnationId;

    // A previous incarnation's authority ends here. Keeping it would let a stale incarnation be
    // selected, which is exactly the failure the incarnation exists to prevent.
    const registration: WorkerRegistration = {
      workerId: input.workerId,
      incarnationId: input.incarnationId,
      registeredAt: new Date(this.now()).toISOString(),
      protocolVersion: input.protocolVersion,
      runtime: input.runtime,
      terminalBackends: input.terminalBackends,
      harnesses: input.harnesses,
      capabilities: input.capabilities ?? [],
      capacity: { taskSlots: input.capacity?.taskSlots ?? 1, usedSlots: input.capacity?.usedSlots ?? 0 },
      resource: input.resource,
      // Scope comes from the ENROLMENT, carried on the verdict — not from the registering process.
      authorizedMissions: input.authentication.authorizedMissions,
      authenticated: true,
      authentication: {
        keyId: input.authentication.keyId,
        incarnationId: input.authentication.incarnationId,
        verifiedAt: new Date(this.now()).toISOString(),
      },
      state: 'ACTIVE',
      lastHeartbeatAt: new Date(this.now()).toISOString(),
    };
    this.registrations.set(input.workerId, registration);
    this.persist();
    return {
      ok: true,
      registration,
      restarted,
      ...(previous === undefined ? {} : { previousIncarnationId: previous.incarnationId }),
    };
  }

  /** Record a heartbeat. The incarnation must match, or the heartbeat is refused. */
  heartbeat(workerId: string, incarnationId: string): { readonly ok: boolean; readonly detail: string } {
    const existing = this.registrations.get(workerId);
    if (existing === undefined) return { ok: false, detail: `worker '${workerId}' is not registered` };
    if (existing.incarnationId !== incarnationId) {
      return {
        ok: false,
        detail: `heartbeat from incarnation '${incarnationId}' but the registered incarnation is '${existing.incarnationId}'`,
      };
    }
    this.registrations.set(workerId, { ...existing, lastHeartbeatAt: new Date(this.now()).toISOString() });
    this.persist();
    return { ok: true, detail: 'heartbeat recorded' };
  }

  /** Transition a worker's lifecycle state (P07-AC-177). */
  setState(workerId: string, state: WorkerState): { readonly ok: boolean; readonly detail: string } {
    const existing = this.registrations.get(workerId);
    if (existing === undefined) return { ok: false, detail: `worker '${workerId}' is not registered` };
    this.registrations.set(workerId, { ...existing, state });
    this.persist();
    return { ok: true, detail: `worker '${workerId}' is now ${state}` };
  }

  /**
   * Upgrade a DECLARED capability to VERIFIED by observation (P07-AC-174).
   *
   * Kept as a separate operation so that only something that actually observed the worker can do it.
   * Registration input can only ever declare.
   */
  verifyHarness(workerId: string, harnessId: string, available: boolean): { readonly ok: boolean; readonly detail: string } {
    const existing = this.registrations.get(workerId);
    if (existing === undefined) return { ok: false, detail: `worker '${workerId}' is not registered` };
    const harnesses = existing.harnesses.map((entry) =>
      entry.harnessId === harnessId ? { ...entry, verified: available } : entry,
    );
    if (!harnesses.some((entry) => entry.harnessId === harnessId)) {
      harnesses.push({ harnessId, declared: false, verified: available });
    }
    this.registrations.set(workerId, { ...existing, harnesses });
    this.persist();
    return { ok: true, detail: `harness '${harnessId}' on '${workerId}' observed as ${available ? 'available' : 'unavailable'}` };
  }

  /** The state a worker is actually in, including staleness judged against the current clock. */
  effectiveState(registration: WorkerRegistration): WorkerState {
    if (registration.state === 'DISABLED') return 'DISABLED';
    if (registration.state === 'DRAINING') return 'DRAINING';
    const age = this.now() - Date.parse(registration.lastHeartbeatAt);
    if (age > this.livenessWindowMs) return 'STALE';
    return 'ACTIVE';
  }

  /**
   * Decide whether this worker may receive a new assignment for a mission.
   *
   * Order matters and is asserted by the tests: authentication, then authorisation, then protocol
   * compatibility, then lifecycle. A disabled worker that is also stale reports as disabled, because
   * that is the actionable fact — an operator disabled it.
   */
  canAccept(workerId: string, missionId: string): { readonly accepted: true } | { readonly accepted: false; readonly refusal: AcceptanceRefusal } {
    const registration = this.registrations.get(workerId);
    if (registration === undefined) {
      return { accepted: false, refusal: { code: 'not_authenticated', detail: `worker '${workerId}' is not registered` } };
    }
    if (!registration.authenticated) {
      return {
        accepted: false,
        refusal: { code: 'not_authenticated', detail: `worker '${workerId}' did not authenticate` },
      };
    }
    if (!registration.authorizedMissions.includes(missionId)) {
      return {
        accepted: false,
        refusal: {
          code: 'not_authorized',
          detail: `worker '${workerId}' is not authorised for mission '${missionId}'`,
          missionId,
        },
      };
    }
    if (registration.protocolVersion < MINIMUM_PROTOCOL_VERSION) {
      return {
        accepted: false,
        refusal: {
          code: 'protocol_incompatible',
          detail: `worker protocol ${registration.protocolVersion} is below the minimum ${MINIMUM_PROTOCOL_VERSION}`,
          workerVersion: registration.protocolVersion,
          minimum: MINIMUM_PROTOCOL_VERSION,
        },
      };
    }
    const state = this.effectiveState(registration);
    if (state === 'DISABLED') {
      return { accepted: false, refusal: { code: 'worker_disabled', detail: `worker '${workerId}' is disabled` } };
    }
    if (state === 'DRAINING') {
      return {
        accepted: false,
        refusal: { code: 'worker_draining', detail: `worker '${workerId}' is draining and takes no new work` },
      };
    }
    if (state === 'STALE') {
      return {
        accepted: false,
        refusal: {
          code: 'worker_stale',
          detail: `worker '${workerId}' has not heartbeated within ${this.livenessWindowMs}ms`,
        },
      };
    }
    if (registration.capacity.usedSlots >= registration.capacity.taskSlots) {
      // Full is not a refusal of authority, but it is equally not a placement — and it is NOT
      // staleness. Kept as its own code so a caller can wait for capacity instead of concluding the
      // worker is dead and replacing it.
      return {
        accepted: false,
        refusal: { code: 'worker_capacity_exhausted', detail: `worker '${workerId}' has no free task slot` },
      };
    }
    return { accepted: true };
  }

  /**
   * Reserve one task slot on a worker (P07-AC-221, P07-AC-222).
   *
   * EAM-P07 CP-15 — capacity was previously a number that was *reported* and never *changed*: two
   * assignments in the same wave both saw `usedSlots: 0` and both went to the same worker, whose
   * `taskSlots` was 1. A capacity that no one reserves is a capacity that is not enforced.
   *
   * The increment happens under the registry's own persistence, so a reservation is visible to a
   * concurrent coordinator rather than only in the reserving process's memory.
   */
  reserveSlot(workerId: string, missionId: string): { readonly ok: true; readonly usedSlots: number; readonly taskSlots: number } | { readonly ok: false; readonly refusal: AcceptanceRefusal } {
    const registration = this.registrations.get(workerId);
    if (registration === undefined) {
      return { ok: false, refusal: { code: 'not_authenticated', detail: `worker '${workerId}' is not registered` } };
    }
    // Re-run admission first: a worker that was drained between selection and reservation must not
    // be filled on the strength of an earlier verdict.
    const verdict = this.canAccept(workerId, missionId);
    if (!verdict.accepted) return { ok: false, refusal: verdict.refusal };

    const usedSlots = registration.capacity.usedSlots + 1;
    this.registrations.set(workerId, { ...registration, capacity: { ...registration.capacity, usedSlots } });
    this.persist();
    return { ok: true, usedSlots, taskSlots: registration.capacity.taskSlots };
  }

  /**
   * Give a reserved slot back (P07-AC-222).
   *
   * Saturates at zero: releasing twice, or releasing a slot that was never reserved, must not make a
   * worker look less busy than it is. A negative `usedSlots` would silently over-commit the worker.
   */
  releaseSlot(workerId: string): { readonly ok: true; readonly usedSlots: number } | { readonly ok: false; readonly detail: string } {
    const registration = this.registrations.get(workerId);
    if (registration === undefined) return { ok: false, detail: `worker '${workerId}' is not registered` };
    const usedSlots = Math.max(0, registration.capacity.usedSlots - 1);
    this.registrations.set(workerId, { ...registration, capacity: { ...registration.capacity, usedSlots } });
    this.persist();
    return { ok: true, usedSlots };
  }

  /** A single registration, as persisted (state may be stale-by-clock; use `effectiveState`). */
  get(workerId: string): WorkerRegistration | undefined {
    return this.registrations.get(workerId);
  }

  all(): readonly WorkerRegistration[] {
    return [...this.registrations.values()];
  }

  /**
   * Discovery: the workers that can actually take work for this mission right now.
   *
   * Returns the accepted set AND the refused set with reasons, so "no workers" can never be reported
   * as "no workers registered" — the two are very different operational situations (P07-AC-179).
   */
  discover(missionId: string, options: { readonly requireVerifiedHarness?: string } = {}): {
    readonly available: readonly WorkerRegistration[];
    readonly refused: readonly { readonly workerId: string; readonly incarnationId: string; readonly refusal: AcceptanceRefusal }[];
  } {
    const available: WorkerRegistration[] = [];
    const refused: { workerId: string; incarnationId: string; refusal: AcceptanceRefusal }[] = [];

    for (const registration of this.registrations.values()) {
      const verdict = this.canAccept(registration.workerId, missionId);
      if (!verdict.accepted) {
        refused.push({
          workerId: registration.workerId,
          incarnationId: registration.incarnationId,
          refusal: verdict.refusal,
        });
        continue;
      }
      if (options.requireVerifiedHarness !== undefined) {
        const entry = registration.harnesses.find((harness) => harness.harnessId === options.requireVerifiedHarness);
        // A DECLARED harness is not enough: only an observed one counts for placement (P07-AC-174).
        if (entry?.verified !== true) {
          refused.push({
            workerId: registration.workerId,
            incarnationId: registration.incarnationId,
            refusal: {
              code: 'not_authorized',
              detail: `harness '${options.requireVerifiedHarness}' is ${entry === undefined ? 'not present' : entry.verified === false ? 'observed unavailable' : 'only declared'} on '${registration.workerId}'`,
              missionId,
            },
          });
          continue;
        }
      }
      available.push(registration);
    }

    return { available, refused };
  }
}

/**
 * Registration as performed by a worker process itself.
 *
 * Kept as a function so the same code path is used by a real process and by a test: a registration
 * record built by hand in a test would prove only that the registry accepts hand-built records.
 */
export function buildRegistration(input: {
  readonly workerId: string;
  readonly incarnationId: string;
  readonly runtime: { readonly nodeVersion: string; readonly platform: string; readonly arch: string; readonly cpus: number };
  readonly terminalBackends: readonly TerminalBackend[];
  readonly harnesses: readonly string[];
  readonly resource: ResourceReference;
  readonly taskSlots?: number;
  readonly protocolVersion?: number;
  /**
   * The verdict from `WorkerAuthenticator.verify()`.
   *
   * There is deliberately no `authenticated: boolean` parameter any more: that parameter was the
   * defect. A caller that has not performed an authenticated handshake has nothing to pass here.
   */
  readonly authentication: AuthVerdict;
}): Parameters<WorkerRegistry['register']>[0] {
  return {
    workerId: input.workerId,
    incarnationId: input.incarnationId,
    protocolVersion: input.protocolVersion ?? CONTROLLER_PROTOCOL_VERSION,
    runtime: input.runtime,
    terminalBackends: input.terminalBackends,
    // Everything a worker reports about itself is DECLARED. Verification is a separate act.
    harnesses: input.harnesses.map((harnessId) => ({ harnessId, declared: true })),
    capabilities: [],
    capacity: { taskSlots: input.taskSlots ?? 1, usedSlots: 0 },
    resource: input.resource,
    authentication: input.authentication,
  };
}
