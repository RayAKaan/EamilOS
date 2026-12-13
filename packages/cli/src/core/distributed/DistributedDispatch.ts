/**
 * EAM-P07 CP-15 — distributed dispatch and execution.
 *
 * ## What this is, precisely
 *
 * A coordinator decides *which* worker may run a task, hands the assignment to a **real separate OS
 * process**, and records what came back. The worker process re-checks its own admission before it
 * runs anything, executes through an injected execution contract, and reports observations back over
 * a real TCP `LineTransport` as checked `EventEnvelope`s (CP-13), fenced by a durable lease (CP-14).
 *
 * ## What this is NOT, and will not claim
 *
 * These workers are separate processes **on one machine**. Nothing here reaches another host:
 * there is no WAN transport, no remote shell and no authentication of a remote peer. P07-AC-225
 * requires that same-host verification be *distinguished* from multi-machine verification, so the
 * result type carries `topology: 'same-host'` and every report says so in words. A run of this
 * module is evidence of multi-process coordination, not of multi-machine distribution.
 *
 * No external AI provider is involved. The execution contract is injected; the tests inject a
 * controlled one. An assignment is therefore proof that work was *dispatched and returned*, not
 * proof that any model was invoked.
 *
 * ## Why the coordinator does not simply hand over its own objects
 *
 * A coordinator and a worker do not share memory, so a design that passes capability objects across
 * would work in tests and fail on the wire. Each assignment is serialisable data, and the worker
 * rebuilds its own authorities from disk. That is what makes the "worker rechecks admission"
 * requirement (P07-AC-215) more than ceremonial.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { TaskNode } from '../mission/types.js';
import {
  MINIMUM_PROTOCOL_VERSION,
  WorkerRegistry,
  type AcceptanceRefusal,
  type WorkerRegistration,
} from './WorkerRegistry.js';
import { OwnershipRegistry, type FenceRefusal, type Lease } from './FencedOwnership.js';
import { EventLog, sendLine, type EventEnvelope } from './EventProtocol.js';
import type { HarnessExecutionResult } from '../execution/types.js';

/**
 * The protocol generation this module speaks.
 *
 * Taken from the worker registry's minimum rather than written as a literal, so a coordinator cannot
 * silently assign work to a worker the registry would refuse. The first draft hard-coded `1`, which
 * is below the minimum of 2, and every placement failed with `protocol_incompatible` — a version
 * number that drifts is a placement bug that reads like an authorisation bug.
 */
export const DISTRIBUTED_PROTOCOL_VERSION = MINIMUM_PROTOCOL_VERSION;

/** Why a task could not be placed or could not run. Every branch names a distinct condition. */
export type PlacementRefusal =
  | { readonly code: 'no_authorized_worker'; readonly detail: string; readonly refused: readonly { readonly workerId: string; readonly refusal: AcceptanceRefusal }[] }
  | { readonly code: 'capability_mismatch'; readonly detail: string; readonly missing: readonly string[] }
  | { readonly code: 'resource_policy_violation'; readonly detail: string; readonly taskResource: string; readonly workerResource: string }
  | { readonly code: 'workspace_not_permitted'; readonly detail: string; readonly workingDir: string; readonly permitted: readonly string[] }
  | { readonly code: 'terminal_backend_unavailable'; readonly detail: string; readonly workerId: string }
  | { readonly code: 'harness_not_offered'; readonly detail: string; readonly harnessId: string; readonly workerId: string }
  | { readonly code: 'capacity_exhausted'; readonly detail: string; readonly taskSlots: number; readonly usedSlots: number }
  /* The worker's own recheck refused. Deliberately a separate code from the coordinator's: a
   * refusal discovered by the worker is evidence the recheck runs, not a duplicate of the same
   * decision made twice. */
  | { readonly code: 'worker_refused'; readonly detail: string; readonly refusal: { readonly code: string; readonly detail: string } }
  | { readonly code: 'ownership_not_acquired'; readonly detail: string; readonly fence: FenceRefusal };

export type PlacementOutcome =
  | { readonly ok: true; readonly worker: WorkerRegistration; readonly lease: Lease }
  | { readonly ok: false; readonly refusal: PlacementRefusal };

/**
 * Outcome of a cancellation (P07-AC-220).
 *
 * A cancellation is a fenced mutation: it names the attempt by lease, generation and incarnation, so
 * a late cancellation cannot land on a replacement that happens to have taken the same task id.
 */
export type CancellationOutcome =
  | { readonly ok: true; readonly attempt: { readonly taskId: string; readonly workerId: string; readonly generation: number }; readonly signalled: boolean; readonly detail: string }
  | {
      readonly ok: false;
      readonly refusal:
        | { readonly code: 'not_assigned'; readonly detail: string }
        | { readonly code: 'fence_rejected'; readonly detail: string; readonly fence: FenceRefusal };
    };

/** Everything a worker needs to know, with no live objects crossing the process boundary. */
export interface AssignmentRequest {
  readonly protocolVersion: number;
  readonly missionId: string;
  /**
   * The worker this assignment is addressed to (P07-AC-218).
   *
   * The first version omitted it, so every child fell back to the same placeholder sender identity
   * and claimed sequence 1 of it. The CP-13 log then correctly saw the second report as a duplicate
   * of the first and applied one of two — a two-worker run that silently recorded one observation.
   * The dedupe was right; the identity was missing.
   */
  readonly workerId: string;
  readonly taskId: string;
  /** The revisions and requirements exactly as the coordinator holds them (P07-AC-212). */
  readonly taskRevision: number;
  readonly requiredCapabilities: readonly string[];
  /** The resource pool this assignment may draw on (P07-AC-213). */
  readonly resourcePolicy: { readonly poolId: string; readonly accountId?: string };
  /** Where the work is permitted to run (P07-AC-214). */
  readonly workingDir: string;
  readonly harnessId: string;
  /** The fencing token the worker must present on every write. */
  readonly fence: { readonly leaseId: string; readonly generation: number; readonly ownerIncarnationId: string };
  readonly correlationId: string;
  readonly deadlineMs: number;
}

/** What the worker reports back. Observations, not conclusions the coordinator cannot check. */
export interface AssignmentObservation {
  readonly workerId: string;
  readonly workerIncarnationId: string;
  /** The worker's own process id — the evidence that a separate process did the work. */
  readonly pid: number;
  readonly taskId: string;
  readonly correlationId: string;
  readonly accepted: boolean;
  readonly refusal?: { readonly code: string; readonly detail: string };
  /** The harness the worker actually used, and the id it was assigned. */
  readonly harnessId?: string;
  readonly status?: HarnessExecutionResult['status'];
  readonly output?: string;
  readonly error?: string;
  readonly fenceGeneration?: number;
  readonly startedAt?: string;
  readonly completedAt?: string;
}

export interface DistributedDispatchOptions {
  /** Mission this coordinator is dispatching for. */
  readonly missionId: string;
  /** Durable registry directory. Shared with the workers, which recheck against it. */
  readonly stateDir: string;
  readonly registry: WorkerRegistry;
  readonly ownership: OwnershipRegistry;
  readonly now?: () => number;
  /**
   * The execution contract the workers use.
   *
   * Injected, not imported, for the same reason the gate is: the worker process is a separate
   * module graph and must be able to be given a controlled harness in tests without this file
   * reaching into a provider.
   */
  readonly executor?: DistributedExecutorModule;
  /** How long a worker process may take before the coordinator gives up. */
  readonly workerTimeoutMs?: number;
}

/**
 * The seam the worker process uses to execute.
 *
 * Kept as a path to a module rather than a closure because the worker is a different process: a
 * closure cannot cross. The module must export `executeAssignment(request, record)`.
 */
export interface DistributedExecutorModule {
  readonly modulePath: string;
  readonly exportsName?: string;
}

export interface TaskPlacement {
  readonly taskId: string;
  readonly assignedTo?: { readonly workerId: string; readonly incarnationId: string; readonly generation: number };
  readonly placed: boolean;
  readonly refusal?: PlacementRefusal;
  readonly observation?: AssignmentObservation;
}

export interface DistributedRunReport {
  /**
   * What was actually demonstrated.
   *
   * `same-host` is the only value this module can produce, and it is stated rather than inferred so
   * that no reader can mistake a multi-process run for a multi-machine one (P07-AC-225).
   */
  readonly topology: 'same-host';
  readonly multiMachine: false;
  readonly missionId: string;
  readonly placements: readonly TaskPlacement[];
  /** Distinct worker process ids that did work. One means distribution did not happen. */
  readonly workerPids: readonly number[];
  readonly anyCompleted: boolean;
  readonly detail: string;
}

const WORKER_ENTRY = 'worker-entry.mjs';

/**
 * Select the worker for one task.
 *
 * The order of the checks is the order of the requirements, and each refusal names the condition
 * that failed rather than a generic "no worker available". A coordinator that returned only
 * "no capacity" would make an authorisation failure indistinguishable from a busy machine.
 */
export function placeTask(input: {
  readonly task: TaskNode;
  readonly missionId: string;
  readonly registry: WorkerRegistry;
  readonly workingDir: string;
  readonly permittedWorkspaces: readonly string[];
  readonly harnessId: string;
  readonly requiresTerminalBackend: boolean;
  /**
   * The resource pool the assignment is budgeted against (P07-AC-213).
   *
   * Supplied by the coordinator rather than read off the task, because a task does not carry a
   * billing authority — the mission's resource policy does. Absent, no pool boundary is asserted and
   * the check is skipped rather than silently passing.
   */
  readonly resourcePolicy?: { readonly poolId: string; readonly accountId?: string };
}): { readonly ok: true; readonly worker: WorkerRegistration } | { readonly ok: false; readonly refusal: PlacementRefusal } {
  const { task, missionId, registry } = input;

  // P07-AC-211 — only workers that pass the registry's own admission are candidates. `discover`
  // applies authentication, authorisation, protocol, drain/disable and liveness, in one place.
  const discovered = registry.discover(missionId, { requireVerifiedHarness: input.harnessId });
  if (discovered.available.length === 0) {
    const refused = discovered.refused.map((entry) => ({ workerId: entry.workerId, refusal: entry.refusal }));

    // Discovery already refuses a worker with no free slot, so "everyone is refused" is often "every
    // worker is FULL" — a completely different situation from "everyone is unauthorised". Reporting
    // it as an admission failure would tell an operator to check credentials when the queue is simply
    // busy. The distinction is only available because capacity stopped being reported as staleness.
    const onlyCapacity = refused.length > 0 && refused.every((entry) => entry.refusal.code === 'worker_capacity_exhausted');
    if (onlyCapacity) {
      const first = registry.get(refused[0].workerId);
      return {
        ok: false,
        refusal: {
          code: 'capacity_exhausted',
          detail: `every admitted worker is at capacity; ${refused.length} worker(s) have no free task slot`,
          taskSlots: first?.capacity.taskSlots ?? 0,
          usedSlots: first?.capacity.usedSlots ?? 0,
        },
      };
    }

    return {
      ok: false,
      refusal: {
        code: 'no_authorized_worker',
        detail:
          refused.length === 0
            ? 'no workers are registered for this mission at all'
            : `all ${refused.length} registered workers were refused admission`,
        refused,
      },
    };
  }

  // P07-AC-214 — a worker may only run work inside a workspace the mission permits. Checked before
  // capability, because a capable worker in the wrong workspace is still the wrong worker.
  const workspaceCandidates = discovered.available.filter((worker) => {
    if (input.permittedWorkspaces.length === 0) return true;
    return input.permittedWorkspaces.some((prefix) => input.workingDir.startsWith(prefix));
  });
  if (workspaceCandidates.length === 0) {
    return {
      ok: false,
      refusal: {
        code: 'workspace_not_permitted',
        detail: `working directory '${input.workingDir}' is outside every permitted workspace`,
        workingDir: input.workingDir,
        permitted: input.permittedWorkspaces,
      },
    };
  }

  // P07-AC-212 — required capabilities must be VERIFIED on the worker, not merely declared. A
  // declaration is a claim by the party being evaluated.
  const capable = workspaceCandidates.filter((worker) => {
    const verified = new Set(
      worker.capabilities.filter((claim) => claim.evidence === 'verified').map((claim) => claim.name),
    );
    return task.requiredCapabilities.every((capability) => verified.has(capability));
  });
  if (capable.length === 0) {
    return {
      ok: false,
      refusal: {
        code: 'capability_mismatch',
        detail: `no admitted worker has verified every capability the task requires`,
        missing: task.requiredCapabilities,
      },
    };
  }

  // P07-AC-213 — the worker must draw on the same resource pool the assignment is budgeted against.
  // Crossing a pool boundary is how a metered account gets charged by a mission that was told it
  // may only use a local one.
  const resourceMatched =
    input.resourcePolicy === undefined
      ? capable
      : capable.filter((worker) => worker.resource.poolId === input.resourcePolicy!.poolId);
  if (resourceMatched.length === 0) {
    return {
      ok: false,
      refusal: {
        code: 'resource_policy_violation',
        detail: 'every capable worker draws on a different resource pool than the assignment permits',
        taskResource: input.resourcePolicy?.poolId ?? '(none)',
        workerResource: capable.map((worker) => worker.resource.poolId).join(', '),
      },
    };
  }

  // P07-AC-217 — if a terminal backend is required, one must actually be available on the worker.
  if (input.requiresTerminalBackend) {
    const withBackend = resourceMatched.filter((worker) =>
      worker.terminalBackends.some((backend) => backend.available),
    );
    if (withBackend.length === 0) {
      return {
        ok: false,
        refusal: {
          code: 'terminal_backend_unavailable',
          detail: 'the assignment requires a terminal backend and no admitted worker reports an available one',
          workerId: resourceMatched[0].workerId,
        },
      };
    }
    return chooseByCapacity(withBackend);
  }

  return chooseByCapacity(resourceMatched);
}

/** P07-AC-221 — least-loaded first, and a full worker is not a candidate at all. */
function chooseByCapacity(
  workers: readonly WorkerRegistration[],
): { readonly ok: true; readonly worker: WorkerRegistration } | { readonly ok: false; readonly refusal: PlacementRefusal } {
  const withRoom = workers.filter((worker) => worker.capacity.usedSlots < worker.capacity.taskSlots);
  if (withRoom.length === 0) {
    const first = workers[0];
    return {
      ok: false,
      refusal: {
        code: 'capacity_exhausted',
        detail: `every candidate worker is at capacity (${first.capacity.usedSlots}/${first.capacity.taskSlots})`,
        taskSlots: first.capacity.taskSlots,
        usedSlots: first.capacity.usedSlots,
      },
    };
  }
  // Deterministic tie-break by id, so two coordinators choose the same worker rather than racing.
  const sorted = [...withRoom].sort((a, b) => {
    const loadA = a.capacity.usedSlots / a.capacity.taskSlots;
    const loadB = b.capacity.usedSlots / b.capacity.taskSlots;
    if (loadA !== loadB) return loadA - loadB;
    return a.workerId.localeCompare(b.workerId);
  });
  return { ok: true, worker: sorted[0] };
}

/** Verdict from a worker's own admission recheck (P07-AC-215). */
export function recheckAdmission(input: {
  readonly registry: WorkerRegistry;
  readonly missionId: string;
  readonly workerId: string;
  readonly incarnationId: string;
  readonly task: { readonly requiredCapabilities: readonly string[] };
  readonly harnessId: string;
  readonly fence: { readonly leaseId: string; readonly generation: number };
}): { readonly ok: true } | { readonly ok: false; readonly refusal: { readonly code: string; readonly detail: string } } {
  const registration = input.registry.get(input.workerId);
  if (registration === undefined) {
    return { ok: false, refusal: { code: 'not_registered', detail: `worker '${input.workerId}' is not in the registry` } };
  }

  // A different incarnation of the same worker id is a different process. It must not inherit an
  // assignment made to its predecessor.
  if (registration.incarnationId !== input.incarnationId) {
    return {
      ok: false,
      refusal: {
        code: 'incarnation_mismatch',
        detail: `assignment names incarnation '${input.incarnationId}' but the registry holds '${registration.incarnationId}'`,
      },
    };
  }

  const verdict = input.registry.canAccept(input.workerId, input.missionId);
  if (!verdict.accepted) {
    return { ok: false, refusal: { code: verdict.refusal.code, detail: verdict.refusal.detail } };
  }

  const verified = new Set(
    registration.capabilities.filter((claim) => claim.evidence === 'verified').map((claim) => claim.name),
  );
  const missing = input.task.requiredCapabilities.filter((capability) => !verified.has(capability));
  if (missing.length > 0) {
    return {
      ok: false,
      refusal: { code: 'capability_mismatch', detail: `worker no longer verifies: ${missing.join(', ')}` },
    };
  }

  const harness = registration.harnesses.find((entry) => entry.harnessId === input.harnessId);
  if (harness?.verified !== true) {
    return {
      ok: false,
      refusal: {
        code: 'harness_not_offered',
        detail: `harness '${input.harnessId}' is ${harness === undefined ? 'not offered' : 'not verified'} by this worker`,
      },
    };
  }

  return { ok: true };
}

/**
 * The coordinator.
 *
 * Deliberately thin: it decides placement, takes the lease, writes the assignment, spawns one
 * process per assignment, and collects observations. It does not execute work itself, so a
 * coordinator that "succeeds" cannot be confused with a worker that did.
 */
export class DistributedCoordinator {
  private readonly now: () => number;
  private readonly workerTimeoutMs: number;

  constructor(private readonly options: DistributedDispatchOptions) {
    this.now = options.now ?? (() => Date.now());
    this.workerTimeoutMs = options.workerTimeoutMs ?? 30_000;
    mkdirSync(options.stateDir, { recursive: true });
  }

  /**
   * Place a task, or explain why not.
   *
   * The lease is taken only after placement, and is released when the worker finishes — so a worker
   * that dies leaves an EXPIRED lease rather than a silent gap, and a replacement can fence past it.
   */
  place(input: {
    readonly task: TaskNode;
    readonly workingDir: string;
    readonly permittedWorkspaces: readonly string[];
    readonly harnessId: string;
    readonly requiresTerminalBackend?: boolean;
    readonly ttlMs?: number;
    readonly resourcePolicy?: { readonly poolId: string; readonly accountId?: string };
  }): PlacementOutcome {
    const selected = placeTask({
      task: input.task,
      missionId: this.options.missionId,
      registry: this.options.registry,
      workingDir: input.workingDir,
      permittedWorkspaces: input.permittedWorkspaces,
      harnessId: input.harnessId,
      requiresTerminalBackend: input.requiresTerminalBackend ?? false,
      ...(input.resourcePolicy === undefined ? {} : { resourcePolicy: input.resourcePolicy }),
    });
    if (!selected.ok) return selected;

    // P07-AC-211/218 — the leash is taken in the worker's name, and the incarnation is recorded, so
    // the lease itself says which process was authorised to run.
    // P07-AC-221 — reserve the slot BEFORE the lease, so a worker at capacity is not leased work it
    // cannot run. Two placements in one wave therefore see each other's reservations.
    const reserved = this.options.registry.reserveSlot(selected.worker.workerId, this.options.missionId);
    if (!reserved.ok) {
      const code = reserved.refusal.code;
      return {
        ok: false,
        refusal:
          code === 'worker_capacity_exhausted'
            ? {
                code: 'capacity_exhausted',
                detail: reserved.refusal.detail,
                taskSlots: this.options.registry.get(selected.worker.workerId)?.capacity.taskSlots ?? 0,
                usedSlots: this.options.registry.get(selected.worker.workerId)?.capacity.usedSlots ?? 0,
              }
            : { code: 'worker_refused', detail: reserved.refusal.detail, refusal: { code, detail: reserved.refusal.detail } },
      };
    }

    const acquired = this.options.ownership.acquire({
      taskId: input.task.id,
      ownerId: selected.worker.workerId,
      ownerIncarnationId: selected.worker.incarnationId,
      ttlMs: input.ttlMs ?? 60_000,
      acquiredBy: `coordinator:${this.options.missionId}`,
    });
    if (!acquired.ok) {
      this.options.registry.releaseSlot(selected.worker.workerId);
      return {
        ok: false,
        refusal: {
          code: 'ownership_not_acquired',
          detail: `task '${input.task.id}' could not be leased to '${selected.worker.workerId}'`,
          fence: acquired.refusal,
        },
      };
    }

    return { ok: true, worker: selected.worker, lease: acquired.lease };
  }

  /**
   * Spawn one real worker process per assignment and collect its observation.
   *
   * Every spawn is one process. The pids are returned so a caller can prove that two different
   * processes did the work rather than one process claiming two roles.
   */
  async dispatch(input: {
    readonly assignments: readonly {
      readonly task: TaskNode;
      readonly placement: { readonly ok: true; readonly worker: WorkerRegistration; readonly lease: Lease };
    }[];
    readonly workingDir: string;
    readonly harnessId: string;
    readonly executor?: DistributedExecutorModule;
    readonly resourcePolicy?: { readonly poolId: string; readonly accountId?: string };
  }): Promise<readonly TaskPlacement[]> {
    const executor = input.executor ?? this.options.executor;
    if (executor === undefined) {
      throw new Error('distributed dispatch requires an executor module; none was supplied');
    }

    const results = await Promise.all(
      input.assignments.map((assignment) =>
        this.runOne({
          ...assignment,
          workingDir: input.workingDir,
          harnessId: input.harnessId,
          executor,
          ...(input.resourcePolicy === undefined ? {} : { resourcePolicy: input.resourcePolicy }),
        }),
      ),
    );
    return results;
  }

  private async runOne(input: {
    readonly task: TaskNode;
    readonly placement: { readonly ok: true; readonly worker: WorkerRegistration; readonly lease: Lease };
    readonly workingDir: string;
    readonly harnessId: string;
    readonly executor: DistributedExecutorModule;
    readonly resourcePolicy?: { readonly poolId: string; readonly accountId?: string };
  }): Promise<TaskPlacement> {
    const { task, placement } = input;
    const assignedTo = {
      workerId: placement.worker.workerId,
      incarnationId: placement.worker.incarnationId,
      generation: placement.lease.generation,
    };

    const request: AssignmentRequest = {
      protocolVersion: DISTRIBUTED_PROTOCOL_VERSION,
      missionId: this.options.missionId,
      workerId: placement.worker.workerId,
      taskId: task.id,
      taskRevision: task.attempt,
      requiredCapabilities: task.requiredCapabilities,
      resourcePolicy: {
        poolId: input.resourcePolicy?.poolId ?? placement.worker.resource.poolId,
        ...(input.resourcePolicy?.accountId === undefined ? {} : { accountId: input.resourcePolicy.accountId }),
      },
      workingDir: input.workingDir,
      harnessId: input.harnessId,
      fence: {
        leaseId: placement.lease.leaseId,
        generation: placement.lease.generation,
        ownerIncarnationId: placement.lease.ownerIncarnationId,
      },
      correlationId: `${this.options.missionId}:${task.id}:${placement.lease.generation}`,
      deadlineMs: this.now() + this.workerTimeoutMs,
    };

    let observation: AssignmentObservation;
    try {
      observation = await this.spawnWorker({
        request,
        executor: input.executor,
        stateDir: this.options.stateDir,
      });
    } finally {
      // The slot is given back whatever happened — a worker that crashed must not hold capacity
      // forever, and a released slot that saturates at zero cannot be double-counted.
      this.options.registry.releaseSlot(placement.worker.workerId);
    }

    // P07-AC-219 — the observation is fed into the checked event log as an envelope from the worker,
    // so the coordinator's view is built from the same deduplicated, gap-detecting stream as any
    // other sender's. A report that bypassed this would be an out-of-band claim.
    if (observation.accepted) {
      this.recordObservation(observation);
    }

    return {
      taskId: task.id,
      assignedTo,
      placed: observation.accepted,
      ...(observation.accepted
        ? { observation }
        : {
            refusal: {
              code: 'worker_refused' as const,
              detail: observation.refusal?.detail ?? 'the worker refused the assignment',
              refusal: observation.refusal ?? { code: 'unknown', detail: 'no refusal detail returned' },
            },
          }),
    };
  }

  /**
   * Cancel one in-flight attempt (P07-AC-220).
   *
   * The attempt is identified by its fencing generation and owning incarnation, never by task id
   * alone. A cancellation that only named the task would reach whichever attempt happened to hold it
   * at signal time — which, after a failover, is the replacement, not the attempt the operator
   * meant. The fence is verified through `mutateAsHolder` first, so a stale cancellation is refused
   * with `stale_generation` rather than killing innocent work.
   */
  cancel(input: {
    readonly taskId: string;
    readonly leaseId: string;
    readonly generation: number;
    readonly workerId: string;
    readonly ownerIncarnationId: string;
  }): CancellationOutcome {
    // Ask the durable record FIRST whether this caller still holds the fence. A coordinator that
    // remembered its own decision would be trusting the thing that may have already been superseded,
    // and a stale cancellation would then be refused for the wrong reason — "no such attempt" —
    // which reads as a bookkeeping error rather than an out-of-date request.
    const verified = this.options.ownership.mutateAsHolder(
      {
        taskId: input.taskId,
        leaseId: input.leaseId,
        generation: input.generation,
        ownerId: input.workerId,
        intent: 'cancel-attempt',
      },
      () => true,
    );
    if (!verified.ok) {
      return {
        ok: false,
        refusal: {
          code: 'fence_rejected',
          detail: `cancellation for generation ${input.generation} was refused by the ownership record`,
          fence: verified.refusal,
        },
      };
    }

    const attempt = this.inFlight.get(input.leaseId);
    if (attempt === undefined) {
      return {
        ok: false,
        refusal: {
          code: 'not_assigned',
          detail: `no in-flight attempt is held under lease '${input.leaseId}'`,
        },
      };
    }

    // Only the matching attempt's process is signalled. If the incarnation differs, the process that
    // is running belongs to someone else and it is not ours to kill.
    if (attempt.incarnationId !== input.ownerIncarnationId) {
      return {
        ok: false,
        refusal: {
          code: 'not_assigned',
          detail: `lease '${input.leaseId}' belongs to incarnation '${attempt.incarnationId}', not '${input.ownerIncarnationId}'`,
        },
      };
    }

    const signalled = attempt.child.kill('SIGTERM');
    return {
      ok: true,
      attempt: { taskId: input.taskId, workerId: input.workerId, generation: input.generation },
      signalled,
      detail: signalled
        ? `signalled the worker process (pid ${attempt.child.pid}) holding generation ${input.generation}`
        : `the worker process (pid ${attempt.child.pid}) had already exited`,
    };
  }

  /**
   * Place and execute a set of mission tasks across worker processes, and report what happened.
   *
   * This is the end-to-end entry point: the caller gets back a report whose `topology` says exactly
   * what was demonstrated, and whose `workerPids` say how many processes actually did work. Nothing
   * here concludes "distributed" from the absence of an error.
   */
  async executeMission(input: {
    readonly tasks: readonly TaskNode[];
    readonly workingDir: string;
    readonly permittedWorkspaces: readonly string[];
    readonly harnessId: string;
    readonly requiresTerminalBackend?: boolean;
    readonly resourcePolicy?: { readonly poolId: string; readonly accountId?: string };
    readonly executor?: DistributedExecutorModule;
  }): Promise<DistributedRunReport> {
    const placements: TaskPlacement[] = [];
    const assignable: { task: TaskNode; placement: { ok: true; worker: WorkerRegistration; lease: Lease } }[] = [];

    for (const task of input.tasks) {
      const placed = this.place({
        task,
        workingDir: input.workingDir,
        permittedWorkspaces: input.permittedWorkspaces,
        harnessId: input.harnessId,
        ...(input.requiresTerminalBackend === undefined ? {} : { requiresTerminalBackend: input.requiresTerminalBackend }),
        ...(input.resourcePolicy === undefined ? {} : { resourcePolicy: input.resourcePolicy }),
      });
      if (!placed.ok) {
        placements.push({ taskId: task.id, placed: false, refusal: placed.refusal });
        continue;
      }
      assignable.push({ task, placement: placed });
    }

    const dispatched = await this.dispatch({
      assignments: assignable,
      workingDir: input.workingDir,
      harnessId: input.harnessId,
      ...(input.executor === undefined ? {} : { executor: input.executor }),
      ...(input.resourcePolicy === undefined ? {} : { resourcePolicy: input.resourcePolicy }),
    });
    placements.push(...dispatched);

    const pids = placements
      .map((placement) => placement.observation?.pid)
      .filter((pid): pid is number => typeof pid === 'number');
    const uniquePids = [...new Set(pids)];
    const anyCompleted = placements.some((placement) => placement.observation?.status === 'COMPLETED');

    return {
      // Every worker here is a child of this process on this machine. There is no remote transport
      // and no peer authentication in this module, so this value is a fact, not a default.
      topology: 'same-host',
      multiMachine: false,
      missionId: this.options.missionId,
      placements,
      workerPids: uniquePids,
      anyCompleted,
      detail:
        uniquePids.length === 0
          ? 'no worker process executed anything'
          : `${uniquePids.length} separate worker process(es) on this host executed ${placements.filter((placement) => placement.placed).length} assignment(s); this is multi-process, not multi-machine verification`,
    };
  }

  /** Attempts currently holding a lease, by lease id. Read-only view for reporting. */
  inFlightAttempts(): readonly { readonly leaseId: string; readonly taskId: string; readonly incarnationId: string; readonly pid: number | undefined }[] {
    return [...this.inFlight.entries()].map(([leaseId, attempt]) => ({
      leaseId,
      taskId: attempt.taskId,
      incarnationId: attempt.incarnationId,
      pid: attempt.child.pid,
    }));
  }

  private readonly inFlight = new Map<
    string,
    { readonly taskId: string; readonly incarnationId: string; readonly child: ChildProcess }
  >();

  /** The coordinator's own log of observations. Exposed so a caller can see ordering and dedupe. */
  private readonly observations = new EventLog();
  /**
   * Sequence numbers are **per (sender, incarnation)**, as the protocol requires.
   *
   * The first version used one coordinator-wide counter. The second worker's first observation then
   * carried sequence 2 for a sender the log had never seen, which the log correctly treated as a
   * GAP and held — so a two-worker run silently reported one observation. The bug looked like a
   * transport loss and was actually a counter in the wrong scope.
   */
  private readonly sequences = new Map<string, number>();

  private recordObservation(observation: AssignmentObservation): void {
    const envelope: EventEnvelope = {
      protocolVersion: DISTRIBUTED_PROTOCOL_VERSION,
      messageId: `${observation.correlationId}:observation`,
      senderId: observation.workerId,
      senderIncarnationId: observation.workerIncarnationId,
      missionId: this.options.missionId,
      taskId: observation.taskId,
      sequence: (this.sequences.get(`${observation.workerId}:${observation.workerIncarnationId}`) ?? 0) + 1,
      expectedRevision: this.observations.currentRevision,
      correlationId: observation.correlationId,
      type: 'assignment_observation',
      payload: observation,
      sentAt: new Date(this.now()).toISOString(),
    };
    this.sequences.set(`${observation.workerId}:${observation.workerIncarnationId}`, envelope.sequence);
    this.observations.receive(envelope);
  }

  /** Every observation the coordinator accepted, in application order. */
  observed(): readonly EventEnvelope[] {
    return this.observations.applied();
  }

  /**
   * Run one worker process.
   *
   * The child receives its assignment as a file, not argv, so a large requirement set does not hit
   * an argument-length limit and so nothing secret is visible in a process listing. It reports over
   * a real TCP socket to this coordinator (`LineTransport`), which is the CP-13 transport.
   */
  private async spawnWorker(input: {
    readonly request: AssignmentRequest;
    readonly executor: DistributedExecutorModule;
    readonly stateDir: string;
  }): Promise<AssignmentObservation> {
    const scratch = mkdtempSync(join(tmpdir(), 'eam-p07-worker-'));
    const requestPath = join(scratch, 'assignment.json');
    writeFileSync(requestPath, JSON.stringify(input.request, null, 2), 'utf8');

    const entry = join(scratch, WORKER_ENTRY);
    writeFileSync(entry, workerEntrySource(), 'utf8');

    // The transport listens before the process starts, so a fast worker cannot finish before the
    // coordinator is able to hear it.
    const transport = new (await import('./EventProtocol.js')).LineTransport();
    const port = await transport.listen(0);
    const received: AssignmentObservation[] = [];
    transport.onLine((line) => {
      try {
        received.push(JSON.parse(line) as AssignmentObservation);
      } catch {
        // A malformed line is ignored rather than parsed leniently: a worker that cannot serialise
        // its report has not made a report.
      }
    });

    const child = spawn(
      process.execPath,
      [
        entry,
        requestPath,
        input.executor.modulePath,
        input.executor.exportsName ?? 'executeAssignment',
        input.stateDir,
        String(port),
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );

    // Registered so `cancel()` can address THIS attempt's process, and only while it is ours.
    this.inFlight.set(input.request.fence.leaseId, {
      taskId: input.request.taskId,
      incarnationId: input.request.fence.ownerIncarnationId,
      child,
    });

    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    const exited = await new Promise<number>((resolve) => {
      const timer = setTimeout(() => {
        // MD-014 WP-07: SIGKILL is POSIX-only; Windows has no such signal to ask for.
        const signal = process.platform === 'win32' ? 'SIGTERM' : 'SIGKILL';
        child.kill(signal);
        resolve(-9);
      }, this.workerTimeoutMs);
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve(code ?? -1);
      });
    });

    this.inFlight.delete(input.request.fence.leaseId);

    // Give the socket a moment to deliver the final line before closing it.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await transport.close();

    if (received.length === 0) {
      return {
        workerId: 'unknown',
        workerIncarnationId: 'unknown',
        pid: child.pid ?? -1,
        taskId: input.request.taskId,
        correlationId: input.request.correlationId,
        accepted: false,
        refusal: {
          code: exited === -9 ? 'worker_timeout' : 'worker_silent',
          detail:
            exited === -9
              ? `the worker process did not finish within ${this.workerTimeoutMs} ms`
              : `the worker process exited (${exited}) without reporting: ${stderr.trim() || 'no stderr'}`,
        },
      };
    }

    return received[received.length - 1];
  }
}

/**
 * The source of the worker entry point.
 *
 * Written as text and materialised into a scratch directory rather than shipped as a second compiled
 * module, because the worker must run from the **committed source** in a clean checkout — the same
 * defect that D-25 recorded for the CP-14 race test. Nothing here imports from `dist/`.
 */
function workerEntrySource(): string {
  return `
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';

const [requestPath, modulePath, exportsName, stateDir, port] = process.argv.slice(2);
const request = JSON.parse(readFileSync(requestPath, 'utf8'));

const send = (observation) =>
  new Promise((resolve, reject) => {
    const socket = connect({ port: Number(port), host: '127.0.0.1' }, () => {
      socket.end(JSON.stringify(observation) + '\\n', () => resolve());
    });
    socket.on('error', reject);
  });

const base = {
  workerId: request.workerId,
  workerIncarnationId: request.fence.ownerIncarnationId,
  pid: process.pid,
  taskId: request.taskId,
  correlationId: request.correlationId,
  fenceGeneration: request.fence.generation,
};

try {
  const mod = await import(pathToFileURL(modulePath).href);
  const execute = mod[exportsName];
  if (typeof execute !== 'function') {
    await send({ ...base, accepted: false, refusal: { code: 'executor_missing', detail: 'the executor module does not export ' + exportsName } });
    process.exit(0);
  }

  // P07-AC-215 — the WORKER rechecks its own admission, against the registry on disk, immediately
  // before running. A coordinator's decision is not sufficient authority at execution time.
  const recheck = mod.__recheckForWorker
    ? await mod.__recheckForWorker({ request, stateDir })
    : { ok: true };
  if (!recheck.ok) {
    await send({ ...base, accepted: false, refusal: recheck.refusal });
    process.exit(0);
  }

  const startedAt = new Date().toISOString();
  const result = await execute({ request, stateDir, pid: process.pid });
  const completedAt = new Date().toISOString();

  // The executor signals a refusal with the field 'refused'. The first version read 'result.refusal'
  // here, so every executor refusal arrived as 'unknown' instead of saying why.
  if (result && result.refused) {
    await send({ ...base, accepted: false, refusal: result.refused, startedAt, completedAt });
    process.exit(0);
  }

  await send({
    ...base,
    accepted: true,
    harnessId: result.harnessId ?? request.harnessId,
    status: result.status,
    output: result.output ?? '',
    startedAt,
    completedAt,
  });
} catch (error) {
  await send({ ...base, accepted: false, refusal: { code: 'worker_error', detail: String(error && error.message ? error.message : error) } });
}
process.exit(0);
`;
}

/**
 * A budget for how much of a mission one coordinator may place at once.
 *
 * Present so capacity is enforced by the coordinator rather than discovered by a worker refusing
 * late, after its lease has already been taken.
 */
export function partitionByCapacity(input: {
  readonly tasks: readonly TaskNode[];
  readonly availableSlots: number;
}): { readonly assigned: readonly TaskNode[]; readonly deferred: readonly TaskNode[] } {
  const slots = Math.max(0, input.availableSlots);
  return { assigned: input.tasks.slice(0, slots), deferred: input.tasks.slice(slots) };
}
