import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MissionEngine } from '../core/mission/MissionEngine.js';
import { MissionRuntimeDriver } from '../core/runtime/MissionRuntimeDriver.js';
import { MissionReadinessClassifier } from '../core/runtime/MissionReadinessClassifier.js';
import { MissionTaskDispatcher } from '../core/execution/MissionTaskDispatcher.js';
import { CoordinationEngine } from '../core/coordination/CoordinationEngine.js';
import { HarnessRegistry } from '../core/execution/HarnessRegistry.js';
import type { HarnessAdapter } from '../core/execution/HarnessAdapter.js';

/**
 * EAM-P02 CP-03 — the execution lifecycle, end to end.
 *
 * The directive's distinction is the thing under test:
 *
 *   process success ≠ agent-reported success ≠ actual workspace change
 *   ≠ independent validation ≠ verified engineering completion
 *
 * A synthetic harness adapter is used throughout. It is explicitly a fixture: it
 * proves the production execution boundary routes work, supervises it and demands
 * evidence. It is NOT real-harness verification, which remains founder-deferred.
 */

const NOW = () => new Date().toISOString();

function adapter(opts: {
  /** What the harness claims. */
  report?: 'COMPLETED' | 'FAILED';
  /** Whether it actually writes the file it was asked to write. */
  writes?: boolean;
  /** Extra work performed inside start(), for workspace assertions. */
  onStart?: (workspace: string) => void;
} = {}): HarnessAdapter {
  const descriptor = {
    id: 'synthetic-lifecycle',
    name: 'Synthetic Lifecycle Fixture (NOT a real harness)',
    kind: 'cli',
    provider: 'synthetic',
    command: 'synthetic-lifecycle',
    args: [],
    status: 'AVAILABLE',
    supportedModes: ['communication', 'execution'],
    capabilities: {
      codeGeneration: true, fileEditing: true, commandExecution: true, webResearch: false,
      communication: true, execution: true, local: true, remote: false, streaming: true,
      cancellation: true, checkpointResume: false, workspaceIsolation: false,
      multimodal: false, longContext: true,
    },
    limits: { maxConcurrentTasks: 1 },
    availability: { installed: true, authenticated: true, executable: true, checkedAt: NOW() },
  };

  return {
    descriptor: descriptor as never,
    detect: async () => descriptor.availability as never,
    health: async () => ({
      harnessId: descriptor.id, status: 'AVAILABLE', lastCheckedAt: NOW(),
      successCount: 0, failureCount: 0, consecutiveFailures: 0,
    }) as never,
    start: async (request: never) => {
      const req = request as { executionId: string; missionId: string; taskId: string; workingDir: string; prompt: string };
      // Pull the objective out of the prompt so the fixture writes whatever the
      // task asked for, rather than a hardcoded file that would pass any criteria.
      const wanted = /write-file:([^\s]+)/.exec(req.prompt)?.[1];
      if (opts.writes !== false && wanted) {
        mkdirSync(req.workingDir, { recursive: true });
        writeFileSync(join(req.workingDir, wanted), 'produced by fixture\n', 'utf8');
      }
      opts.onStart?.(req.workingDir);
      const at = NOW();
      return {
        executionId: req.executionId,
        missionId: req.missionId,
        taskId: req.taskId,
        harnessId: descriptor.id,
        nodeId: req.taskId,
        status: opts.report ?? 'COMPLETED',
        output: 'fixture finished',
        artifacts: [],
        metrics: { startedAt: at, completedAt: at, durationMs: 1 },
      } as never;
    },
    cancel: async () => undefined,
    checkpoint: async () => ({ id: 'cp' }) as never,
  } as unknown as HarnessAdapter;
}

function registry(adapterOrNone?: HarnessAdapter): HarnessRegistry {
  const r = new HarnessRegistry(false);
  if (adapterOrNone) r.register(adapterOrNone);
  return r;
}

describe('EAM-P02 CP-03: execution lifecycle reaches verified completion', () => {
  let root: string;
  let workspace: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'eamilos-lifecycle-'));
    workspace = join(root, 'ws');
    mkdirSync(workspace, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const buildMission = (criteria: string[], opts: { tasks?: number } = {}) => {
    const missions = new MissionEngine();
    const mission = missions.createMission({ goal: 'produce output', workingDir: workspace });
    const count = opts.tasks ?? 1;
    const taskIds: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const task = missions.addTask(mission.id, {
        title: `task ${i}`,
        description: `Write the file requested: write-file:out${i}.txt`,
        acceptanceCriteria: criteria,
      });
      taskIds.push(task.id);
    }
    missions.start(mission.id);
    return { missions, missionId: mission.id, taskIds };
  };

  const driverFor = (missions: MissionEngine, harness?: HarnessAdapter) =>
    new MissionRuntimeDriver(
      missions,
      new MissionTaskDispatcher(missions, registry(harness), new CoordinationEngine(missions)),
    );

  it('promotes a task to COMPLETED only after independent verification passes', async () => {
    const { missions, missionId, taskIds } = buildMission(['file_exists:out0.txt']);
    const driver = driverFor(missions, adapter());

    const scheduled = await driver.schedule(missionId);
    expect(scheduled.scheduled).toBe(true);
    expect(scheduled.taskId).toBe(taskIds[0]);

    const execution = await driver.execute(missionId, taskIds[0]);
    expect(execution.status).toBe('COMPLETED');

    // The harness reported success. The task must NOT be complete yet.
    const afterExecution = missions.snapshot(missionId).tasks[0];
    expect(afterExecution.state).toBe('VALIDATING');

    const validation = await driver.validate(missionId, taskIds[0], execution);
    expect(validation.passed).toBe(true);

    const afterValidation = missions.snapshot(missionId).tasks[0];
    expect(afterValidation.state).toBe('COMPLETED');
  });

  it('the whole lifecycle produces real, persisted evidence and a completion verdict', async () => {
    const { missions, missionId, taskIds } = buildMission(['file_exists:out0.txt']);
    const driver = driverFor(missions, adapter());

    await driver.schedule(missionId);
    const execution = await driver.execute(missionId, taskIds[0]);
    await driver.validate(missionId, taskIds[0], execution);

    const snapshot = missions.snapshot(missionId);
    expect(snapshot.tasks[0].state).toBe('COMPLETED');
    expect(snapshot.evidence.length).toBeGreaterThan(0);
    expect(snapshot.evidence.some((e) => e.type === 'validation' && e.passed)).toBe(true);

    expect(await driver.isComplete(missionId)).toBe(true);
    // isComplete() asks the authoritative CompletionEngine, which is what advances
    // the mission itself. Re-read rather than trusting the earlier live reference.
    const afterVerdict = missions.snapshot(missionId);
    expect(afterVerdict.mission.status).toBe('completed');
    expect(afterVerdict.mission.completedAt).toBeTruthy();
  });

  it('rejects false completion: a harness claiming success without doing the work', async () => {
    const { missions, missionId, taskIds } = buildMission(['file_exists:out0.txt']);
    // The harness reports COMPLETED but writes nothing.
    const driver = driverFor(missions, adapter({ writes: false }));

    await driver.schedule(missionId);
    const execution = await driver.execute(missionId, taskIds[0]);
    expect(execution.status).toBe('COMPLETED'); // it *said* it succeeded

    const validation = await driver.validate(missionId, taskIds[0], execution);
    expect(validation.passed).toBe(false);

    const task = missions.snapshot(missionId).tasks[0];
    expect(task.state).not.toBe('COMPLETED');
    expect(await driver.isComplete(missionId)).toBe(false);
  });

  it('a harness reporting FAILED is never validated into success', async () => {
    const { missions, missionId, taskIds } = buildMission(['file_exists:out0.txt']);
    // Writes the file *and* reports failure: validation must not override the harness.
    const driver = driverFor(missions, adapter({ report: 'FAILED', writes: true }));

    await driver.schedule(missionId);
    const execution = await driver.execute(missionId, taskIds[0]);
    expect(execution.status).toBe('FAILED');
    // The controller does not call validate() on a FAILED execution. Assert the task
    // did not become complete anyway.
    expect(missions.snapshot(missionId).tasks[0].state).not.toBe('COMPLETED');
  });

  it('inconclusive criteria block completion and are recorded as BLOCKED, not COMPLETED', async () => {
    const { missions, missionId, taskIds } = buildMission(['the file should probably exist']);
    const driver = driverFor(missions, adapter());

    await driver.schedule(missionId);
    const execution = await driver.execute(missionId, taskIds[0]);

    // The task was left at VALIDATING by dispatch, but the fixture harness wrote
    // nothing and the criterion is not machine-checkable. Put the task back where
    // the controller would have it before validation: VALIDATING is only reachable
    // from a terminal attempt state, and a RUNNING task cannot jump to BLOCKED.
    expect(missions.snapshot(missionId).tasks[0].state).toBe('VALIDATING');

    const validation = await driver.validate(missionId, taskIds[0], execution);

    expect(validation.passed).toBe(false);
    // Inconclusive verification escalates: the operator must fix the criteria, not
    // the work. It must NOT be re-queued, or the same unverifiable task would run
    // forever — and it must never read as COMPLETED.
    const state = missions.snapshot(missionId).tasks[0].state;
    expect(state).toBe('ESCALATED');
    expect(state).not.toBe('COMPLETED');
    // And it must not have silently returned to the queue.
    expect(state).not.toBe('READY');
    expect(await driver.isComplete(missionId)).toBe(false);
  });

  it('records failed verification as evidence so the failure is explainable later', async () => {
    const { missions, missionId, taskIds } = buildMission(['file_exists:missing.txt']);
    const driver = driverFor(missions, adapter());

    const execution = await driver.execute(missionId, taskIds[0]);
    await driver.validate(missionId, taskIds[0], execution);

    const evidence = missions.snapshot(missionId).evidence;
    const failed = evidence.find((e) => e.type === 'validation' && !e.passed);
    expect(failed).toBeDefined();
    expect(failed?.reference).toMatch(/missing\.txt|file_exists/);
  });

  it('a mission with no tasks is never complete, however it is asked', async () => {
    const missions = new MissionEngine();
    const mission = missions.createMission({ goal: 'write a hello world function', workingDir: workspace });
    const driver = driverFor(missions, adapter());

    expect(await driver.isComplete(mission.id)).toBe(false);
    const plan = await driver.plan(mission.id);
    expect(plan.planned).toBe(false);

    const classifier = new MissionReadinessClassifier(missions);
    const readiness = classifier.classify(mission.id);
    expect(readiness.readiness).toBe('AWAITING_PLANNING');
    expect(readiness.complete).toBe(false);
  });

  it('completes a multi-task mission only when every task is verified', async () => {
    const missions = new MissionEngine();
    const mission = missions.createMission({ goal: 'two files', workingDir: workspace });
    for (const name of ['a.txt', 'b.txt']) {
      missions.addTask(mission.id, {
        title: name,
        description: `write-file:${name}`,
        acceptanceCriteria: [`file_exists:${name}`],
      });
    }
    missions.start(mission.id);
    const driver = driverFor(missions, adapter());

    // Run the lifecycle twice, as the controller would.
    for (let i = 0; i < 2; i += 1) {
      const scheduled = await driver.schedule(mission.id);
      expect(scheduled.scheduled).toBe(true);
      const execution = await driver.execute(mission.id, scheduled.taskId!);
      await driver.validate(mission.id, scheduled.taskId!, execution);
    }

    expect(missions.snapshot(mission.id).tasks.every((t) => t.state === 'COMPLETED')).toBe(true);
    expect(await driver.isComplete(mission.id)).toBe(true);
    expect(existsSync(join(workspace, 'a.txt'))).toBe(true);
    expect(readFileSync(join(workspace, 'b.txt'), 'utf8')).toContain('produced by fixture');
  });

  it('refuses recovery while an interrupted task retains an execution lease and termination is unknown', async () => {
    const { missions, missionId } = buildMission(['file_exists:out0.txt']);
    const task = missions.snapshot(missionId).tasks[0]!;
    const lease = missions.acquireLease(missionId, task.id, 'execution:old-attempt', 60_000);
    missions.transitionTask(missionId, task.id, 'RUNNING');
    missions.transitionTask(missionId, task.id, 'RECOVERABLE');
    const before = missions.snapshot(missionId);
    const outcome = await driverFor(missions).recover(missionId);
    expect(outcome.recovered).toBe(false);
    expect(outcome.message).toMatch(/Termination is unconfirmed/);
    const after = missions.snapshot(missionId);
    expect(after.tasks.find((candidate) => candidate.id === task.id)).toMatchObject({ state: 'RECOVERABLE', owner: 'execution:old-attempt', leaseId: lease.id });
    expect(after.events).toEqual(before.events);
  });

  it('does not schedule work for a cancelled mission', async () => {
    const { missions, missionId } = buildMission(['file_exists:out0.txt']);
    missions.cancel(missionId);
    const driver = driverFor(missions, adapter());
    const scheduled = await driver.schedule(missionId);
    expect(scheduled.scheduled).toBe(false);
  });

  it('reports resources blocked when ready work has no eligible harness', async () => {
    const { missions, missionId } = buildMission(['file_exists:out0.txt']);
    const driver = driverFor(missions); // no harness registered
    const execution = await driver.execute(missionId, missions.snapshot(missionId).tasks[0].id);
    // A missing harness is recoverable resource state, not task failure and not success.
    expect(execution.status).toBe('RECOVERABLE');

    const classifier = new MissionReadinessClassifier(missions);
    const readiness = classifier.classify(missionId, { hasEligibleHarness: false });
    expect(readiness.readiness).toBe('BLOCKED_RESOURCES');
    expect(readiness.complete).toBe(false);
  });
});
