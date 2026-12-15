/**
 * EAM-P07 MD-012 Workstream C — the worker authority in the production dispatch path.
 *
 * ## The gap this closes
 *
 * The report recorded that `WorkerRegistry` participated in placement and leasing but was **not
 * consulted by `MissionTaskDispatcher`**. The component that decides whether a worker may accept work
 * was absent from the path that actually assigns it — so "worker placement" was a decision made
 * somewhere else, about an execution that ignored it.
 *
 * ## What these tests insist on
 *
 * An UNKNOWN answer must block. A worker that cannot be established as eligible is not an available
 * worker, and a dispatcher that treats "I could not tell" as "yes" is how work lands on a worker that is
 * draining, unauthorised, or a different incarnation than the one that was registered.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { WorkerRegistry } from '../distributed/WorkerRegistry.js';
import { HarnessRegistry } from './HarnessRegistry.js';
import { MissionTaskDispatcher } from './MissionTaskDispatcher.js';
import { MissionRuntimeDriver } from '../runtime/MissionRuntimeDriver.js';
import { GitWorkspaceIsolator } from '../workspace/GitWorkspaceIsolator.js';
import type { HarnessAdapter } from './HarnessAdapter.js';
import { authoriseWorker } from '../distributed/testAuth.js';

let root = '';

function git(args: string[], cwd = root): string {
  return execFileSync('git', ['-c', 'user.email=t@t.invalid', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
}

class ReadyHarness {
  readonly executions: { taskId: string; workingDir: string }[] = [];
  readonly adapter: HarnessAdapter = {
    descriptor: {
      id: 'worker-harness', name: 'worker harness', kind: 'cli', provider: 'synthetic', command: 'w', args: [],
      status: 'AVAILABLE', supportedModes: ['communication', 'execution'],
      capabilities: {
        codeGeneration: true, fileEditing: true, commandExecution: true, webResearch: false,
        communication: true, execution: true, local: true, remote: false, streaming: true,
        cancellation: true, checkpointResume: false, workspaceIsolation: false,
        multimodal: false, longContext: true,
      },
      limits: { maxConcurrentTasks: 8 },
      availability: { installed: true, authenticated: true, executable: true, checkedAt: new Date().toISOString() },
    } as never,
    // `checkedAt` is REQUIRED: the registry validates the detection result, and omitting it surfaced as
    // DISPATCH_ERROR rather than as a registration failure — which is why the first version of these
    // tests failed with "expected false to be true" instead of saying what was wrong.
    detect: async () => ({
      installed: true, authenticated: true, executable: true, checkedAt: new Date().toISOString(),
    }) as never,
    health: async () => ({ status: 'AVAILABLE' }) as never,
    start: async (request: never) => {
      const req = request as { executionId: string; missionId: string; taskId: string; workingDir: string };
      this.executions.push({ taskId: req.taskId, workingDir: req.workingDir });
      return {
        executionId: req.executionId, missionId: req.missionId, taskId: req.taskId,
        harnessId: 'worker-harness', nodeId: req.taskId, status: 'COMPLETED', output: 'ok', artifacts: [],
        metrics: { startedAt: new Date().toISOString(), completedAt: new Date().toISOString(), durationMs: 1 },
      } as never;
    },
    cancel: async () => undefined,
    checkpoint: async () => ({ id: 'cp' }) as never,
  } as unknown as HarnessAdapter;
}

function workerInput(workerId: string, missionId: string, overrides: Record<string, unknown> = {}) {
  return {
    workerId,
    incarnationId: `inc-${workerId}`,
    protocolVersion: 3,
    runtime: { nodeVersion: process.version, platform: process.platform, arch: process.arch, cpus: 2 },
    terminalBackends: [{ kind: 'pty', available: true }],
    harnesses: [{ id: 'worker-harness', available: true, authenticated: true }],
    resource: { poolId: 'local', nodeId: `n-${workerId}` },
    // MD-013 §5.4 — real handshake; scope travels on the verdict, not as a caller claim.
    authentication: authoriseWorker(workerId, { missions: [missionId], incarnationId: `inc-${workerId}` }).verdict,
    taskSlots: 2,
    ...overrides,
  } as never;
}

function mission(engine: MissionEngine, id: string, tasks = 1) {
  const m = engine.createMission({ id, goal: 'worker dispatch', workingDir: root });
  engine.addTasks(m.id, Array.from({ length: tasks }, (_, index) => ({
    id: `${id}-t${index}`, title: `t${index}`, description: `t${index}`, acceptanceCriteria: ['x'],
  })));
  engine.start(m.id);
  return m;
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-workerd-'));
  git(['init', '-q', '-b', 'main']);
  writeFileSync(join(root, 'base.txt'), 'base\n', 'utf8');
  writeFileSync(join(root, '.gitignore'), '.eamilos/\n', 'utf8');
  git(['add', '.']);
  git(['commit', '-q', '-m', 'base']);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('MD-012 C — MissionTaskDispatcher consults the worker authority', () => {
  it('with NO registry the dispatcher behaves exactly as before (configuration, not a silent change)', async () => {
    const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', 'm0')));
    mission(engine, 'm-no-registry');
    const harness = new ReadyHarness();
    const registry = new HarnessRegistry(false);
    registry.register(harness.adapter);
    const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));

    const summary = await dispatcher.dispatchReadyTasks('m-no-registry', {
      workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: root }),
    });
    expect(summary.anyAttempted).toBe(true);
    expect(harness.executions).toHaveLength(1);
  }, 60_000);

  it('with a registry and NO eligible worker, nothing is attempted and the reason says why', async () => {
    const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', 'm1')));
    mission(engine, 'm-no-worker');
    const harness = new ReadyHarness();
    const harnesses = new HarnessRegistry(false);
    harnesses.register(harness.adapter);
    // Empty registry: no worker is registered at all.
    const workers = new WorkerRegistry({ stateDir: join(root, '.eamilos', 'workers1') });
    const dispatcher = new MissionTaskDispatcher(engine, harnesses, new CoordinationEngine(engine));

    const summary = await dispatcher.dispatchReadyTasks('m-no-worker', {
      workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: root }),
      workerRegistry: workers,
    });

    // THE POINT: a harness was fully available, and the work still did not run, because no worker may
    // accept it. Before this wiring, worker placement was simply not consulted.
    expect(summary.anyAttempted).toBe(false);
    expect(harness.executions).toHaveLength(0);
    expect(summary.tasks[0]?.skipped).toBe('NO_ELIGIBLE_WORKER');
    expect(summary.tasks[0]?.error).toContain('no registered worker may accept');
    expect(summary.blocked).toBe(true);
  }, 60_000);

  it('an eligible registered worker lets the work proceed', async () => {
    const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', 'm2')));
    mission(engine, 'm-eligible');
    const harness = new ReadyHarness();
    const harnesses = new HarnessRegistry(false);
    harnesses.register(harness.adapter);
    const workers = new WorkerRegistry({ stateDir: join(root, '.eamilos', 'workers2') });
    workers.register(workerInput('worker-a', 'm-eligible'));

    const dispatcher = new MissionTaskDispatcher(engine, harnesses, new CoordinationEngine(engine));
    const summary = await dispatcher.dispatchReadyTasks('m-eligible', {
      workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: root }),
      workerRegistry: workers,
    });
    expect(summary.anyAttempted).toBe(true);
    expect(harness.executions).toHaveLength(1);
  }, 60_000);

  it('a worker authorised for ONE mission cannot accept another, and the refusal is attributable', async () => {
    const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', 'm3')));
    mission(engine, 'm-allowed');
    mission(engine, 'm-forbidden');
    const harness = new ReadyHarness();
    const harnesses = new HarnessRegistry(false);
    harnesses.register(harness.adapter);
    const workers = new WorkerRegistry({ stateDir: join(root, '.eamilos', 'workers3') });
    workers.register(workerInput('worker-a', 'm-allowed'));

    const dispatcher = new MissionTaskDispatcher(engine, harnesses, new CoordinationEngine(engine));
    const forbidden = await dispatcher.dispatchReadyTasks('m-forbidden', {
      workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: root }),
      workerRegistry: workers,
    });

    expect(harness.executions).toHaveLength(0);
    expect(forbidden.tasks[0]?.skipped).toBe('NO_ELIGIBLE_WORKER');
    // The refusal names the WORKER and its reason, so an operator can act on it.
    expect(forbidden.tasks[0]?.error).toContain('worker-a');
    expect(forbidden.tasks[0]?.error).toMatch(/mission|unauthori|not_authori/i);
  }, 60_000);

  it('a worker that has exhausted its slots cannot accept more work', async () => {
    const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', 'm4')));
    mission(engine, 'm-slots', 2);
    const harness = new ReadyHarness();
    const harnesses = new HarnessRegistry(false);
    harnesses.register(harness.adapter);
    const workers = new WorkerRegistry({ stateDir: join(root, '.eamilos', 'workers4') });
    workers.register(workerInput('worker-tiny', 'm-slots', { taskSlots: 1 }));
    // Consume the only slot.
    workers.reserveSlot('worker-tiny', 'm-slots');

    const dispatcher = new MissionTaskDispatcher(engine, harnesses, new CoordinationEngine(engine));
    const summary = await dispatcher.dispatchReadyTasks('m-slots', {
      workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: root }),
      workerRegistry: workers,
    });
    expect(summary.anyAttempted).toBe(false);
    expect(harness.executions).toHaveLength(0);
  }, 60_000);
});

describe('MD-012 C — the check is reachable from PRODUCTION, not only from tests', () => {
  it('MissionRuntimeDriver carries the worker authority into its dispatch', () => {
    const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', 'm5')));
    mission(engine, 'm-prod');
    const workers = new WorkerRegistry({ stateDir: join(root, '.eamilos', 'workers5') });
    workers.register(workerInput('worker-prod', 'm-prod'));
    const harness = new ReadyHarness();
    const harnesses = new HarnessRegistry(false);
    harnesses.register(harness.adapter);

    const driver = MissionRuntimeDriver.create(engine, harnesses, {
      workerRegistry: workers,
    });
    // The property is what `drive()` passes at its dispatch call site; asserting it here proves the
    // production factory wires the authority rather than only the test constructing a dispatcher.
    expect((driver as unknown as { workerRegistry?: WorkerRegistry }).workerRegistry).toBe(workers);
  }, 60_000);

  it('COUNTERFACTUAL: without the wiring the same scenario would run the task anyway', async () => {
    const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', 'm6')));
    mission(engine, 'm-cf');
    const harness = new ReadyHarness();
    const harnesses = new HarnessRegistry(false);
    harnesses.register(harness.adapter);
    const workers = new WorkerRegistry({ stateDir: join(root, '.eamilos', 'workers6') }); // empty

    // Omitted registry = the pre-MD-012 behaviour.
    const withoutWiring = new MissionTaskDispatcher(engine, harnesses, new CoordinationEngine(engine));
    const ran = await withoutWiring.dispatchReadyTasks('m-cf', {
      workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: root }),
    });
    expect(ran.anyAttempted).toBe(true);

    // With the wiring, the identical scenario is refused. The difference is the wiring itself.
    const engine2 = new MissionEngine(new MissionStore(join(root, '.eamilos', 'm6b')));
    mission(engine2, 'm-cf2');
    const dispatcher2 = new MissionTaskDispatcher(engine2, harnesses, new CoordinationEngine(engine2));
    const refused = await dispatcher2.dispatchReadyTasks('m-cf2', {
      workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: root }),
      workerRegistry: workers,
    });
    expect(refused.anyAttempted).toBe(false);
    console.log('[MD-012 C] counterfactual: without wiring anyAttempted=true; with wiring anyAttempted=false');
  }, 60_000);
});
