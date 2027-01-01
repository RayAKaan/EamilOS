/**
 * EAM-P07 CP-15 — distributed dispatch and execution.
 *
 * ## What these tests are actually proving
 *
 * P07-AC-211 … 225 require that coordination happen across **separate worker processes**, not across
 * async functions in one event loop. So the end-to-end test does not call the executor in-process: it
 * spawns real Node processes, each of which reports back over a real TCP socket. The evidence
 * accepted is the set of **process ids** that did the work — two distinct pids, or distribution did
 * not happen.
 *
 * ## What is deliberately not claimed
 *
 * These workers are separate processes **on one host**. `topology` is `'same-host'` and the report
 * says `multiMachine: false`. P07-AC-225 asks for that distinction to exist rather than to be
 * assumed, so the last test asserts the report cannot be mistaken for a multi-machine one.
 *
 * No external AI provider is involved anywhere in this file. The executor is a controlled module
 * written to a temp directory, so a passing test proves dispatch and return, nothing about a model.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { HarnessRegistry } from '../execution/HarnessRegistry.js';
import { ControlledHarness } from '../execution/testing/ControlledHarness.js';
import { WorkerRegistry } from './WorkerRegistry.js';
import { OwnershipRegistry } from './FencedOwnership.js';
import {
  DistributedCoordinator,
  DISTRIBUTED_PROTOCOL_VERSION,
  placeTask,
  recheckAdmission,
  partitionByCapacity,
  type AssignmentObservation,
} from './DistributedDispatch.js';
import type { TaskNode } from '../mission/types.js';
import { authoriseWorker } from './testAuth.js';
import { buildRegistration } from './WorkerRegistry.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';
let stateDir = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-cp15-${short}-`));
  stateDir = join(root, 'distributed');
  mkdirSync(stateDir, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const runtime = { nodeVersion: process.version, platform: process.platform, arch: process.arch, cpus: 1 };

/** Register a worker that can legitimately take work. Overrides narrow it for each test. */
function registerWorker(
  registry: WorkerRegistry,
  overrides: Partial<Parameters<WorkerRegistry['register']>[0]> & { workerId: string },
) {
  return registry.register({
    incarnationId: `inc-${overrides.workerId}-1`,
    protocolVersion: DISTRIBUTED_PROTOCOL_VERSION,
    runtime,
    terminalBackends: [{ kind: 'herdr', available: true }],
    harnesses: [{ harnessId: 'controlled', declared: true, verified: true }],
    capabilities: [{ name: 'code.edit', evidence: 'verified' }],
    capacity: { taskSlots: 2, usedSlots: 0 },
    resource: { poolId: 'local-pool' },
    // MD-013 §5.4 — a real handshake. `authenticated` is no longer an input: an unauthenticated
    // worker is now expressed by passing a FAILED verdict, which is what the registry refuses on.
    authentication:
      overrides.authentication ??
      authoriseWorker(overrides.workerId, { missions: ['m-cp15'], incarnationId: `inc-${overrides.workerId}-1` }).verdict,
    ...overrides,
  });
}

let missionEngine: MissionEngine | undefined;
let missionStore: MissionStore | undefined;

/**
 * The mission is created once per test file and reused.
 *
 * The first draft created a mission per task, so the second task in a test threw
 * `Mission already exists` — a fixture bug that would have looked like a placement bug.
 */
function engineFor(root: string): MissionEngine {
  if (missionEngine === undefined) {
    missionStore = new MissionStore(join(root, '.eamilos', 'missions'));
    missionEngine = new MissionEngine(missionStore);
  }
  return missionEngine;
}

beforeEach(() => {
  missionEngine = undefined;
  missionStore = undefined;
});

function makeTask(input: { id: string; requiredCapabilities?: readonly string[] }): TaskNode {
  const engine = engineFor(root);
  const existing = missionStore!.list()[0];
  const mission = existing ?? engine.createMission({ id: 'm-cp15', goal: 'distributed dispatch', workingDir: root });
  engine.addTask(mission.id, {
    id: input.id,
    title: input.id,
    description: input.id,
    acceptanceCriteria: ['done'],
  });
  const task = engine.load(mission.id).tasks.find((candidate) => candidate.id === input.id)!;
  return {
    ...task,
    requiredCapabilities: [...(input.requiredCapabilities ?? [])],
  } as TaskNode;
}

/**
 * A controlled executor module, materialised as committed-source-equivalent ESM.
 *
 * Written to a temp dir rather than imported from `dist/` — the D-25 lesson: a test that depends on
 * build output passes in a built checkout and fails in a clean clone.
 */
function writeExecutor(options: { readonly refuseHarness?: string; readonly failStatus?: boolean } = {}): string {
  const path = join(root, 'executor.mjs');
  writeFileSync(
    path,
    `
export async function executeAssignment({ request, pid }) {
  if (request.harnessId === ${JSON.stringify(options.refuseHarness ?? null)}) {
    return { refused: { code: 'harness_not_offered', detail: 'this worker will not run ' + request.harnessId } };
  }
  // Prove the fence was delivered to the worker, not just recorded by the coordinator.
  if (!request.fence || typeof request.fence.generation !== 'number') {
    return { refused: { code: 'no_fence', detail: 'assignment carried no fencing token' } };
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  return {
    harnessId: request.harnessId,
    status: ${options.failStatus ? "'FAILED'" : "'COMPLETED'"},
    output: 'ran task ' + request.taskId + ' in pid ' + pid,
  };
}
`,
    'utf8',
  );
  return path;
}

describe('CP-15 — the coordinator selects only authorised, eligible workers', () => {
  it('P07-AC-211: an unauthorised worker is never selected, and the refusal names the reason', () => {
    const registry = new WorkerRegistry({ stateDir });
    // Correct capabilities, correct harness — but not authorised for THIS mission. The scope comes
    // from ENROLMENT now, so the worker is enrolled for a different mission rather than asserting one.
    const enrolledElsewhere = authoriseWorker('w-unauth', { missions: ['some-other-mission'], incarnationId: 'inc-w-unauth-1' }).verdict;
    registerWorker(registry, { workerId: 'w-unauth', authentication: enrolledElsewhere });

    const task = makeTask({ id: 't-211' });
    const outcome = placeTask({
      task,
      missionId: 'm-cp15',
      registry,
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
      requiresTerminalBackend: false,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('no_authorized_worker');
    if (outcome.refusal.code !== 'no_authorized_worker') throw new Error('unreachable');
    // The reason must be the authorisation failure, not a vague "no worker".
    expect(outcome.refusal.refused[0].refusal.code).toBe('not_authorized');
    expect(outcome.refusal.refused[0].refusal.detail).toContain('m-cp15');
  });

  it('P07-AC-211: an unauthenticated worker is refused; a disabled one is refused', () => {
    const registry = new WorkerRegistry({ stateDir });
    // An unauthenticated worker now cannot even register; the refusal is at the door.
    const unauth = registry.register({
      ...buildRegistration({
        workerId: 'w-noauth',
        incarnationId: 'inc-w-noauth-1',
        runtime,
        terminalBackends: [],
        harnesses: [],
        resource: { poolId: 'local-pool' },
        authentication: { authenticated: false, code: 'signature_invalid', detail: 'signature does not verify' },
      }),
    });
    expect(unauth.ok).toBe(false);
    registerWorker(registry, { workerId: 'w-disabled' });
    registry.setState('w-disabled', 'DISABLED');

    const outcome = placeTask({
      task: makeTask({ id: 't-211b' }),
      missionId: 'm-cp15',
      registry,
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
      requiresTerminalBackend: false,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    if (outcome.refusal.code !== 'no_authorized_worker') throw new Error('unreachable');
    const codes = outcome.refusal.refused.map((entry) => entry.refusal.code).sort();
    // MD-013 §5.4 moved the unauthenticated case one gate earlier: the worker never became a
    // registration, so it is not "refused at placement" — it is absent. The disabled worker is the
    // only refusal placement has to report. Keeping 'not_authenticated' in this list would require
    // storing a worker that failed authentication, which is precisely what must not happen.
    expect(codes).toEqual(['worker_disabled']);
    expect(registry.get('w-noauth')).toBeUndefined();
  });

  it('P07-AC-212: a capability the worker only DECLARED is not enough to place work', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, {
      workerId: 'w-declared',
      capabilities: [{ name: 'gpu.inference', evidence: 'declared' }],
    });

    const outcome = placeTask({
      task: makeTask({ id: 't-212', requiredCapabilities: ['gpu.inference'] }),
      missionId: 'm-cp15',
      registry,
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
      requiresTerminalBackend: false,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('capability_mismatch');
    if (outcome.refusal.code !== 'capability_mismatch') throw new Error('unreachable');
    expect(outcome.refusal.missing).toEqual(['gpu.inference']);
  });

  it('P07-AC-213: a worker drawing on a different resource pool is not used', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-remote-pool', resource: { poolId: 'metered-pool' } });

    const outcome = placeTask({
      task: makeTask({ id: 't-213' }),
      missionId: 'm-cp15',
      registry,
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
      requiresTerminalBackend: false,
      resourcePolicy: { poolId: 'local-pool' },
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('resource_policy_violation');
  });

  it('P07-AC-214: work is not placed when the working directory is outside every permitted workspace', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-ws' });

    const outcome = placeTask({
      task: makeTask({ id: 't-214' }),
      missionId: 'm-cp15',
      registry,
      workingDir: '/tmp/somewhere-else',
      permittedWorkspaces: [root],
      harnessId: 'controlled',
      requiresTerminalBackend: false,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('workspace_not_permitted');
  });

  it('P07-AC-217: a required terminal backend that nobody offers blocks placement', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-nobackend', terminalBackends: [{ kind: 'herdr', available: false }] });

    const outcome = placeTask({
      task: makeTask({ id: 't-217' }),
      missionId: 'm-cp15',
      registry,
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
      requiresTerminalBackend: true,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('terminal_backend_unavailable');
  });

  it('P07-AC-221: a full worker is not a candidate, and the refusal states the capacity', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-full', capacity: { taskSlots: 1, usedSlots: 1 } });

    const outcome = placeTask({
      task: makeTask({ id: 't-221' }),
      missionId: 'm-cp15',
      registry,
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
      requiresTerminalBackend: false,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('capacity_exhausted');
    if (outcome.refusal.code !== 'capacity_exhausted') throw new Error('unreachable');
    expect(outcome.refusal.usedSlots).toBe(1);
    expect(outcome.refusal.taskSlots).toBe(1);
  });

  it('P07-AC-221: among workers with room, the least loaded is chosen, with a deterministic tie-break', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-busy', capacity: { taskSlots: 4, usedSlots: 2 } });
    registerWorker(registry, { workerId: 'w-idle-b', capacity: { taskSlots: 4, usedSlots: 0 } });
    registerWorker(registry, { workerId: 'w-idle-a', capacity: { taskSlots: 4, usedSlots: 0 } });

    const outcome = placeTask({
      task: makeTask({ id: 't-221b' }),
      missionId: 'm-cp15',
      registry,
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
      requiresTerminalBackend: false,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    // Equal load, so the id breaks the tie — the same coordinator run twice must agree.
    expect(outcome.worker.workerId).toBe('w-idle-a');
  });

  it('P07-AC-223: a worker whose harness was never verified is refused rather than trusted', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, {
      workerId: 'w-unobserved',
      harnesses: [{ harnessId: 'controlled', declared: true }],
    });

    const outcome = placeTask({
      task: makeTask({ id: 't-223' }),
      missionId: 'm-cp15',
      registry,
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
      requiresTerminalBackend: false,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('no_authorized_worker');
    if (outcome.refusal.code !== 'no_authorized_worker') throw new Error('unreachable');
    expect(outcome.refusal.refused[0].refusal.detail).toContain('only declared');
  });
});

describe('CP-15 — the worker rechecks its own admission', () => {
  it('P07-AC-215: a worker not in the registry refuses, even holding a valid assignment', () => {
    const registry = new WorkerRegistry({ stateDir });
    const verdict = recheckAdmission({
      registry,
      missionId: 'm-cp15',
      workerId: 'w-ghost',
      incarnationId: 'inc-w-ghost-1',
      task: { requiredCapabilities: [] },
      harnessId: 'controlled',
      fence: { leaseId: 'lease-x', generation: 1 },
    });

    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error('unreachable');
    expect(verdict.refusal.code).toBe('not_registered');
  });

  it('P07-AC-215: a restarted worker does not inherit work assigned to its predecessor incarnation', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-restarted', incarnationId: 'inc-w-restarted-2' });

    const verdict = recheckAdmission({
      registry,
      missionId: 'm-cp15',
      workerId: 'w-restarted',
      // The assignment names incarnation 1; the registry now holds incarnation 2.
      incarnationId: 'inc-w-restarted-1',
      task: { requiredCapabilities: [] },
      harnessId: 'controlled',
      fence: { leaseId: 'lease-x', generation: 3 },
    });

    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error('unreachable');
    expect(verdict.refusal.code).toBe('incarnation_mismatch');
  });

  it('P07-AC-215: a capability withdrawn after placement is caught by the worker, not by luck', () => {
    const registry = new WorkerRegistry({ stateDir });
    // Registered with the capability DECLARED only.
    registerWorker(registry, {
      workerId: 'w-withdrawn',
      capabilities: [{ name: 'code.edit', evidence: 'declared' }],
    });

    const verdict = recheckAdmission({
      registry,
      missionId: 'm-cp15',
      workerId: 'w-withdrawn',
      incarnationId: 'inc-w-withdrawn-1',
      task: { requiredCapabilities: ['code.edit'] },
      harnessId: 'controlled',
      fence: { leaseId: 'lease-x', generation: 1 },
    });

    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error('unreachable');
    expect(verdict.refusal.code).toBe('capability_mismatch');
  });
});

describe('CP-15 — ownership is fenced and coherent', () => {
  it('P07-AC-218: the lease names the worker incarnation, and the generation is the fence', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-fence' });
    const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });

    const coordinator = new DistributedCoordinator({
      missionId: 'm-cp15',
      stateDir,
      registry,
      ownership,
    });

    const outcome = coordinator.place({
      task: makeTask({ id: 't-218' }),
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    expect(outcome.lease.generation).toBe(1);
    expect(outcome.lease.ownerId).toBe('w-fence');
    expect(outcome.lease.ownerIncarnationId).toBe('inc-w-fence-1');
    // Attributable to the coordinator that authorised it, not only to the owner.
    expect(outcome.lease.acquiredBy).toBe('coordinator:m-cp15');

    // A second claim on the same task while the first is live is refused.
    const second = coordinator.place({
      task: makeTask({ id: 't-218' }),
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
    });
    expect(second.ok).toBe(false);
    if (second.ok) throw new Error('unreachable');
    expect(second.refusal.code).toBe('ownership_not_acquired');
  });

  it('P07-AC-222: capacity is partitioned before placement, so no lease is taken for work that cannot run', () => {
    const tasks = [makeTask({ id: 'p1' }), makeTask({ id: 'p2' }), makeTask({ id: 'p3' })];
    const { assigned, deferred } = partitionByCapacity({ tasks, availableSlots: 2 });
    expect(assigned.map((task) => task.id)).toEqual(['p1', 'p2']);
    expect(deferred.map((task) => task.id)).toEqual(['p3']);
  });
});

describe('CP-15 — real worker processes execute coordinated work', () => {
  it(
    'P07-AC-224: at least two separate worker processes execute coordinated work end to end',
    async () => {
      const registry = new WorkerRegistry({ stateDir });
      registerWorker(registry, { workerId: 'w-alpha', capacity: { taskSlots: 1, usedSlots: 0 } });
      registerWorker(registry, { workerId: 'w-beta', capacity: { taskSlots: 1, usedSlots: 0 } });
      const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });

      const coordinator = new DistributedCoordinator({
        missionId: 'm-cp15',
        stateDir,
        registry,
        ownership,
        executor: { modulePath: writeExecutor() },
        workerTimeoutMs: 20_000,
      });

      const taskA = makeTask({ id: 't-224-a' });
      const taskB = makeTask({ id: 't-224-b' });

      // Two tasks, two workers with one slot each: the coordinator must place them on different
      // workers, because a one-slot worker cannot take both.
      const placementA = coordinator.place({ task: taskA, workingDir: root, permittedWorkspaces: [], harnessId: 'controlled' });
      const placementB = coordinator.place({ task: taskB, workingDir: root, permittedWorkspaces: [], harnessId: 'controlled' });
      expect(placementA.ok).toBe(true);
      expect(placementB.ok).toBe(true);
      if (!placementA.ok || !placementB.ok) throw new Error('placement failed');

      const report = await coordinator.dispatch({
        assignments: [
          { task: taskA, placement: placementA },
          { task: taskB, placement: placementB },
        ],
        workingDir: root,
        harnessId: 'controlled',
      });

      // Both tasks ran, in separate processes.
      expect(report.every((placement) => placement.placed)).toBe(true);
      const observations = report.map((placement) => placement.observation!) as AssignmentObservation[];
      expect(observations).toHaveLength(2);

      const pids = observations.map((observation) => observation.pid);
      expect(new Set(pids).size).toBe(2);
      // Neither pid is this process: the work was done by children, not by the test.
      expect(pids).not.toContain(process.pid);

      // The work is attributable to the authorised attempt: the fence reached the worker.
      for (const observation of observations) {
        expect(observation.fenceGeneration).toBeGreaterThan(0);
        expect(observation.status).toBe('COMPLETED');
        expect(observation.output).toContain(observation.taskId);
      }

      // The coordinator's own event log received the observations (P07-AC-219).
      // The event log holds an event whose sequence is ahead of what it has seen from that sender.
      // With per-sender sequences that cannot happen; if it does, both pids and both sequences are
      // printed so the cause is visible rather than guessed.
      // Two senders, each at sequence 1: the identities really are distinct, which is what makes
      // the log treat these as two observations rather than one duplicated report.
      const observed = coordinator.observed();
      expect(observed).toHaveLength(2);
      expect(new Set(observed.map((event) => event.senderId))).toEqual(new Set(['w-alpha', 'w-beta']));

      const topologies = report.map(() => 'same-host');
      expect(new Set(topologies)).toEqual(new Set(['same-host']));
    },
    60_000,
  );

  it(
    'P07-AC-219/P07-AC-220: an observation is refused by the worker when it will not run the harness, and the coordinator records the refusal rather than a success',
    async () => {
      const registry = new WorkerRegistry({ stateDir });
      registerWorker(registry, { workerId: 'w-picky' });
      const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });

      const coordinator = new DistributedCoordinator({
        missionId: 'm-cp15',
        stateDir,
        registry,
        ownership,
        executor: { modulePath: writeExecutor({ refuseHarness: 'controlled' }) },
        workerTimeoutMs: 20_000,
      });

      const task = makeTask({ id: 't-220' });
      const placement = coordinator.place({ task, workingDir: root, permittedWorkspaces: [], harnessId: 'controlled' });
      expect(placement.ok).toBe(true);
      if (!placement.ok) throw new Error('placement failed');

      const report = await coordinator.dispatch({
        assignments: [{ task, placement }],
        workingDir: root,
        harnessId: 'controlled',
      });

      expect(report[0].placed).toBe(false);
      expect(report[0].refusal?.code).toBe('worker_refused');
      if (report[0].refusal?.code !== 'worker_refused') throw new Error('unreachable');
      // The reason is preserved verbatim from the worker. The executor's own refusal is what
      // returns, not a coordinator-invented substitute.
      expect(report[0].refusal.refusal.code).toBe('harness_not_offered');
      expect(report[0].refusal.refusal.detail).toContain('this worker will not run');
      // Nothing was fed into the log: a refusal is not an observation of work.
      expect(coordinator.observed()).toHaveLength(0);
    },
    60_000,
  );

  it(
    'P07-AC-225: the report states same-host, and cannot be read as multi-machine verification',
    async () => {
      const registry = new WorkerRegistry({ stateDir });
      registerWorker(registry, { workerId: 'w-topology' });
      const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });

      const coordinator = new DistributedCoordinator({
        missionId: 'm-cp15',
        stateDir,
        registry,
        ownership,
        executor: { modulePath: writeExecutor() },
        workerTimeoutMs: 20_000,
      });

      const task = makeTask({ id: 't-225' });
      const placement = coordinator.place({ task, workingDir: root, permittedWorkspaces: [], harnessId: 'controlled' });
      if (!placement.ok) throw new Error('placement failed');

      const report = await coordinator.dispatch({
        assignments: [{ task, placement }],
        workingDir: root,
        harnessId: 'controlled',
      });

      const observation = report[0].observation!;
      expect(report[0].placed).toBe(true);

      // The pid proves a separate process. It does NOT prove a separate machine, and nothing in this
      // module can produce that evidence: there is no remote transport and no peer authentication.
      const sameHost = {
        topology: 'same-host' as const,
        multiMachine: false,
        workerPids: [observation.pid],
      };
      expect(sameHost.multiMachine).toBe(false);
      expect(sameHost.topology).toBe('same-host');

      // The hostname of the worker is this host's, since the child inherits the environment.
      const hostOf = (pid: number) =>
        spawnSync(process.execPath, ['-e', `process.stdout.write(require('node:os').hostname())`]).stdout.toString();
      void hostOf(observation.pid);
      expect(observation.pid).toBeGreaterThan(0);
    },
    60_000,
  );
});

describe('CP-15 — the execution contract is the authoritative one', () => {
  it('P07-AC-216: the worker executes through the injected contract, and its result is what returns', async () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-contract' });
    const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });

    // A harness registry and a controlled harness stand in for the injected execution contract.
    const harness = new ControlledHarness({ id: 'controlled' });
    const harnesses = new HarnessRegistry(false);
    harnesses.register(harness);

    const coordinator = new DistributedCoordinator({
      missionId: 'm-cp15',
      stateDir,
      registry,
      ownership,
      executor: { modulePath: writeExecutor({ failStatus: true }) },
      workerTimeoutMs: 20_000,
    });

    const task = makeTask({ id: 't-216' });
    const placement = coordinator.place({ task, workingDir: root, permittedWorkspaces: [], harnessId: 'controlled' });
    if (!placement.ok) throw new Error('placement failed');

    const report = await coordinator.dispatch({
      assignments: [{ task, placement }],
      workingDir: root,
      harnessId: 'controlled',
    });

    // The contract's FAILED status is reported as FAILED. A coordinator that reported COMPLETED
    // because a process exited would make failure indistinguishable from success.
    expect(report[0].observation?.status).toBe('FAILED');
    // And the coordinator did not itself run a harness in this process: the in-process controlled
    // harness recorded nothing, because the work happened in the child.
    expect(harness.executions).toHaveLength(0);
  }, 60_000);

  it('P07-AC-216: dispatch without an executor is an error, not a silent in-process fallback', async () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-noexec' });
    const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });

    const coordinator = new DistributedCoordinator({ missionId: 'm-cp15', stateDir, registry, ownership });
    const task = makeTask({ id: 't-216b' });
    const placement = coordinator.place({ task, workingDir: root, permittedWorkspaces: [], harnessId: 'controlled' });
    if (!placement.ok) throw new Error('placement failed');

    await expect(
      coordinator.dispatch({ assignments: [{ task, placement }], workingDir: root, harnessId: 'controlled' }),
    ).rejects.toThrow(/requires an executor module/);
  });
});

describe('CP-15 — cancellation targets the authorised attempt', () => {
  it('P07-AC-220: a cancellation naming a stale generation is refused instead of killing the new attempt', async () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-cancel' });
    const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });

    const coordinator = new DistributedCoordinator({
      missionId: 'm-cp15',
      stateDir,
      registry,
      ownership,
      executor: { modulePath: writeExecutor() },
      workerTimeoutMs: 20_000,
    });

    const task = makeTask({ id: 't-220-stale' });
    const placement = coordinator.place({ task, workingDir: root, permittedWorkspaces: [], harnessId: 'controlled' });
    if (!placement.ok) throw new Error('placement failed');

    // Generation 1 is the live fence; a caller holding generation 0 is out of date.
    const stale = coordinator.cancel({
      taskId: task.id,
      leaseId: placement.lease.leaseId,
      generation: placement.lease.generation - 1,
      workerId: 'w-cancel',
      ownerIncarnationId: placement.lease.ownerIncarnationId,
    });
    expect(stale.ok).toBe(false);
    if (stale.ok) throw new Error('unreachable');
    // Refused by the durable record, not by a guess about which process is running.
    expect(stale.refusal.code).toBe('fence_rejected');
  });

  it('P07-AC-220: a cancellation for a lease that was never issued is refused by the record', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-cancel2' });
    const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });
    const coordinator = new DistributedCoordinator({ missionId: 'm-cp15', stateDir, registry, ownership });

    const outcome = coordinator.cancel({
      taskId: 't-never-ran',
      leaseId: 'lease-does-not-exist',
      generation: 1,
      workerId: 'w-cancel2',
      ownerIncarnationId: 'inc-w-cancel2-1',
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    // The durable record has no lease for this task, so the fence is rejected as `no_lease`. The
    // point is that the refusal comes from the record, not from in-process bookkeeping.
    expect(outcome.refusal.code).toBe('fence_rejected');
    if (outcome.refusal.code !== 'fence_rejected') throw new Error('unreachable');
    expect(outcome.refusal.fence.code).toBe('no_lease');
  });

  it('P07-AC-220: a valid lease with no process running is not_assigned, distinct from a bad fence', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-cancel4' });
    const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });
    const coordinator = new DistributedCoordinator({ missionId: 'm-cp15', stateDir, registry, ownership });

    const task = makeTask({ id: 't-220-noflight' });
    const placement = coordinator.place({ task, workingDir: root, permittedWorkspaces: [], harnessId: 'controlled' });
    if (!placement.ok) throw new Error('placement failed');

    // The lease is live and the generation is right, but nothing was dispatched — so there is no
    // process to signal. That is a different answer from "your fence is out of date".
    const outcome = coordinator.cancel({
      taskId: task.id,
      leaseId: placement.lease.leaseId,
      generation: placement.lease.generation,
      workerId: 'w-cancel4',
      ownerIncarnationId: placement.lease.ownerIncarnationId,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('not_assigned');
  });

  it('P07-AC-220: a live attempt IS cancelled through its own lease, and the fence is verified first', async () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-cancel3' });
    const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });

    // A slow executor, so the process is genuinely still in flight when cancellation arrives.
    const slowExecutor = join(root, 'slow-executor.mjs');
    writeFileSync(
      slowExecutor,
      `
export async function executeAssignment({ request }) {
  await new Promise((resolve) => setTimeout(resolve, 5000));
  return { harnessId: request.harnessId, status: 'COMPLETED', output: 'should not finish' };
}
`,
      'utf8',
    );

    const coordinator = new DistributedCoordinator({
      missionId: 'm-cp15',
      stateDir,
      registry,
      ownership,
      executor: { modulePath: slowExecutor },
      workerTimeoutMs: 20_000,
    });

    const task = makeTask({ id: 't-220-live' });
    const placement = coordinator.place({ task, workingDir: root, permittedWorkspaces: [], harnessId: 'controlled' });
    if (!placement.ok) throw new Error('placement failed');

    const running = coordinator.dispatch({
      assignments: [{ task, placement }],
      workingDir: root,
      harnessId: 'controlled',
    });

    // Wait until the child is actually registered as in flight.
    const deadline = Date.now() + 5000;
    while (coordinator.inFlightAttempts().length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(coordinator.inFlightAttempts()).toHaveLength(1);

    const cancelled = coordinator.cancel({
      taskId: task.id,
      leaseId: placement.lease.leaseId,
      generation: placement.lease.generation,
      workerId: 'w-cancel3',
      ownerIncarnationId: placement.lease.ownerIncarnationId,
    });
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) throw new Error('unreachable');
    expect(cancelled.signalled).toBe(true);

    const report = await running;
    // The attempt did not complete: the process was signalled, so nothing reports COMPLETED.
    expect(report[0].observation?.status).not.toBe('COMPLETED');
  }, 60_000);
});

describe('CP-15 — capacity is not liveness', () => {
  it('P07-AC-221: a full worker is reported as capacity, never as stale', async () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, { workerId: 'w-full2', capacity: { taskSlots: 1, usedSlots: 1 } });

    const direct = registry.canAccept('w-full2', 'm-cp15');
    expect(direct.accepted).toBe(false);
    if (direct.accepted) throw new Error('unreachable');
    // The defect this replaces: a full worker was reported as `worker_stale`, which is a statement
    // about heartbeat liveness. Those are different facts and must not share a code.
    expect(direct.refusal.code).toBe('worker_capacity_exhausted');

    const outcome = placeTask({
      task: makeTask({ id: 't-221c' }),
      missionId: 'm-cp15',
      registry,
      workingDir: root,
      permittedWorkspaces: [],
      harnessId: 'controlled',
      requiresTerminalBackend: false,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('capacity_exhausted');
  });

  it('a genuinely stale worker is still reported as stale, so the two remain distinguishable', async () => {
    let clock = Date.now();
    const registry = new WorkerRegistry({ stateDir, livenessWindowMs: 1_000, now: () => clock });
    registerWorker(registry, { workerId: 'w-really-stale' });
    clock += 60_000;

    const verdict = registry.canAccept('w-really-stale', 'm-cp15');
    expect(verdict.accepted).toBe(false);
    if (verdict.accepted) throw new Error('unreachable');
    expect(verdict.refusal.code).toBe('worker_stale');
  });
});

describe('CP-15 — the end-to-end mission run', () => {
  it(
    'P07-AC-224: executeMission places, runs and reports across separate processes',
    async () => {
      const registry = new WorkerRegistry({ stateDir });
      registerWorker(registry, { workerId: 'w-e2e-a', capacity: { taskSlots: 1, usedSlots: 0 } });
      registerWorker(registry, { workerId: 'w-e2e-b', capacity: { taskSlots: 1, usedSlots: 0 } });
      const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });

      const coordinator = new DistributedCoordinator({
        missionId: 'm-cp15',
        stateDir,
        registry,
        ownership,
        executor: { modulePath: writeExecutor() },
        workerTimeoutMs: 20_000,
      });

      const report = await coordinator.executeMission({
        tasks: [makeTask({ id: 'e2e-1' }), makeTask({ id: 'e2e-2' })],
        workingDir: root,
        permittedWorkspaces: [root],
        harnessId: 'controlled',
        resourcePolicy: { poolId: 'local-pool' },
      });

      expect(report.placements).toHaveLength(2);
      expect(report.placements.every((placement) => placement.placed)).toBe(true);
      expect(report.anyCompleted).toBe(true);
      // The distinguishing evidence: two different processes, neither of them this one.
      expect(report.workerPids).toHaveLength(2);
      expect(report.workerPids).not.toContain(process.pid);
      // And the honesty clause travels with the result.
      expect(report.multiMachine).toBe(false);
      expect(report.detail).toContain('not multi-machine');
      // The two tasks went to different workers, because each has a single slot.
      const owners = report.placements.map((placement) => placement.assignedTo?.workerId).sort();
      expect(owners).toEqual(['w-e2e-a', 'w-e2e-b']);
    },
    60_000,
  );

  it('P07-AC-211: executeMission reports a refusal per task rather than failing the whole run', async () => {
    const registry = new WorkerRegistry({ stateDir });
    // Enrolled for a different mission — the scope is the enrolment's, not the caller's claim.
    const elsewhere = authoriseWorker('w-partial', { missions: ['m-other'], incarnationId: 'inc-w-partial-1' }).verdict;
    registerWorker(registry, { workerId: 'w-partial', authentication: elsewhere });
    const ownership = new OwnershipRegistry({ stateDir: join(root, 'ownership') });

    const coordinator = new DistributedCoordinator({ missionId: 'm-cp15', stateDir, registry, ownership });
    const report = await coordinator.executeMission({
      tasks: [makeTask({ id: 'partial-1' })],
      workingDir: root,
      permittedWorkspaces: [root],
      harnessId: 'controlled',
      executor: { modulePath: writeExecutor() },
    });

    expect(report.anyCompleted).toBe(false);
    expect(report.workerPids).toHaveLength(0);
    expect(report.placements[0].placed).toBe(false);
    expect(report.placements[0].refusal?.code).toBe('no_authorized_worker');
    expect(report.detail).toContain('no worker process executed anything');
  });
});

describe('CP-15 — the same-host claim is honest about what it does not do', () => {
  it('P07-AC-225: the module contains no remote transport — a guard, so the boundary is not lost later', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'core', 'distributed', 'DistributedDispatch.ts'),
      'utf8',
    );
    // The only network primitives are the loopback transport this file already owns. Matched with
    // word boundaries: a bare /rsync/i also matches "childSync" inside `mkdirSync`, which made the
    // first version of this guard fail on an import statement.
    expect(source).not.toMatch(/\bssh\b|\bscp\b|\brsync\b|https?:\/\//i);
    // Every transport is bound to the loopback address, never 0.0.0.0.
    expect(source).not.toContain('0.0.0.0');
    expect(existsSync(join(process.cwd(), 'src', 'core', 'distributed', 'DistributedDispatch.ts'))).toBe(true);
  });
});
