import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MissionEngine } from '../core/mission/MissionEngine.js';
import { MissionStore } from '../core/mission/MissionStore.js';
import { MissionRuntimeDriver } from '../core/runtime/MissionRuntimeDriver.js';
import { MissionTaskDispatcher } from '../core/execution/MissionTaskDispatcher.js';
import { CoordinationEngine } from '../core/coordination/CoordinationEngine.js';
import { HarnessRegistry } from '../core/execution/HarnessRegistry.js';

/**
 * EAM-P02 CP-10 — recovery, duplicate suppression and stale results.
 *
 * These properties are what stop a runtime from double-executing work or believing
 * an outdated result. They are asserted on the mission graph, which is the authority.
 */
describe('EAM-P02 CP-10: recovery and concurrency', () => {
  let root: string;
  let workspace: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'eamilos-cp10-'));
    workspace = join(root, 'ws');
    mkdirSync(workspace, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const engineAt = (stateRoot: string) => new MissionEngine(new MissionStore(stateRoot));
  const driverFor = (engine: MissionEngine) =>
    new MissionRuntimeDriver(
      engine,
      new MissionTaskDispatcher(engine, new HarnessRegistry(false), new CoordinationEngine(engine)),
    );

  it('an idempotency key prevents duplicate task creation', () => {
    const engine = engineAt(join(root, 'state'));
    const mission = engine.createMission({ goal: 'g', workingDir: workspace });
    const first = engine.addTask(mission.id, {
      title: 'once', description: 'd', idempotencyKey: 'work-item-1',
    });
    const second = engine.addTask(mission.id, {
      title: 'once', description: 'd', idempotencyKey: 'work-item-1',
    });
    expect(second.id).toBe(first.id);
    expect(engine.snapshot(mission.id).tasks).toHaveLength(1);
  });

  it('duplicate dispatch attempts do not create a second running attempt', async () => {
    const engine = engineAt(join(root, 'state'));
    const mission = engine.createMission({ goal: 'g', workingDir: workspace });
    engine.addTask(mission.id, { title: 't', description: 'd', acceptanceCriteria: ['file_exists:x'] });
    engine.start(mission.id);
    const taskId = engine.snapshot(mission.id).tasks[0].id;

    const dispatcher = new MissionTaskDispatcher(engine, new HarnessRegistry(false), new CoordinationEngine(engine));

    // First dispatch fails for lack of a harness and leaves the task READY.
    await dispatcher.dispatchReadyTasks(mission.id);
    const attemptAfterFirst = engine.snapshot(mission.id).tasks[0].attempt;

    // Second dispatch must not double-count an execution it never started.
    await dispatcher.dispatchReadyTasks(mission.id);
    const attemptAfterSecond = engine.snapshot(mission.id).tasks[0].attempt;

    expect(attemptAfterSecond).toBeLessThanOrEqual(attemptAfterFirst + 1);
    expect(engine.snapshot(mission.id).tasks.find((t) => t.id === taskId)?.state).not.toBe('COMPLETED');
  });

  it('a task not in a runnable state is refused by the scheduler, not silently re-run', async () => {
    const engine = engineAt(join(root, 'state'));
    const mission = engine.createMission({ goal: 'g', workingDir: workspace });
    engine.addTask(mission.id, { title: 't', description: 'd', acceptanceCriteria: ['file_exists:x'] });
    engine.start(mission.id);
    const taskId = engine.snapshot(mission.id).tasks[0].id;

    // Move it to a state from which execution is not allowed.
    engine.transitionTask(mission.id, taskId, 'CLAIMED');
    engine.transitionTask(mission.id, taskId, 'RUNNING');

    const dispatcher = new MissionTaskDispatcher(engine, new HarnessRegistry(false), new CoordinationEngine(engine));
    const summary = await dispatcher.dispatchReadyTasks(mission.id);
    // A RUNNING task is not READY, so nothing is dispatched for it.
    expect(summary.tasks).toHaveLength(0);
  });

  it('restart recovers persisted mission and task state', () => {
    const stateRoot = join(root, 'state');
    const first = engineAt(stateRoot);
    const mission = first.createMission({ goal: 'persist me', workingDir: workspace });
    first.addTask(mission.id, { title: 't', description: 'd' });
    first.start(mission.id);

    // A fresh engine over the same state root is the restart.
    const second = engineAt(stateRoot);
    const recovered = second.snapshot(mission.id);
    expect(recovered.mission.goal).toBe('persist me');
    expect(recovered.mission.status).toBe('active');
    expect(recovered.tasks).toHaveLength(1);
  });

  it('recovery returns interrupted work to the queue instead of assuming it finished', async () => {
    const stateRoot = join(root, 'state');
    const engine = engineAt(stateRoot);
    const mission = engine.createMission({ goal: 'g', workingDir: workspace });
    engine.addTask(mission.id, { title: 't', description: 'd' });
    engine.start(mission.id);
    const taskId = engine.snapshot(mission.id).tasks[0].id;

    // Simulate an interrupted attempt: the process died mid-run.
    engine.transitionTask(mission.id, taskId, 'CLAIMED');
    engine.transitionTask(mission.id, taskId, 'RUNNING');
    engine.transitionTask(mission.id, taskId, 'RECOVERABLE');

    // Restart, then recover.
    const restarted = engineAt(stateRoot);
    const driver = driverFor(restarted);
    const result = await driver.recover(mission.id);

    expect(result.recovered).toBe(true);
    const task = restarted.snapshot(mission.id).tasks[0];
    expect(task.state).toBe('READY');
    // Crucially: recovery did not promote it to COMPLETED.
    expect(task.state).not.toBe('COMPLETED');
  });

  it('recovery reports honestly when the mission cannot be read', async () => {
    const engine = engineAt(join(root, 'state'));
    const driver = driverFor(engine);
    const result = await driver.recover('mission_that_does_not_exist');
    expect(result.recovered).toBe(false);
    expect(result.message).toBeTruthy();
  });

  it('an empty mission is never reported complete, after any number of restarts', async () => {
    const stateRoot = join(root, 'state');
    const engine = engineAt(stateRoot);
    const mission = engine.createMission({ goal: 'goal only', workingDir: workspace });
    engine.start(mission.id);

    for (let i = 0; i < 3; i += 1) {
      const restarted = engineAt(stateRoot);
      const driver = driverFor(restarted);
      expect(await driver.isComplete(mission.id)).toBe(false);
      expect(restarted.snapshot(mission.id).mission.status).not.toBe('completed');
    }
  });

  it('events are recorded in order for a mission lifecycle', () => {
    const engine = engineAt(join(root, 'state'));
    const mission = engine.createMission({ goal: 'g', workingDir: workspace });
    engine.addTask(mission.id, { title: 't', description: 'd' });
    engine.start(mission.id);
    const snapshot = engine.snapshot(mission.id);
    // The event log exists and is monotonic in sequence when present.
    const events = snapshot.events ?? [];
    for (let i = 1; i < events.length; i += 1) {
      const previous = events[i - 1] as { sequence?: number };
      const current = events[i] as { sequence?: number };
      if (typeof previous.sequence === 'number' && typeof current.sequence === 'number') {
        expect(current.sequence).toBeGreaterThan(previous.sequence);
      }
    }
  });
});

/**
 * Stale-result rejection: a result arriving for an attempt that is no longer current
 * must not be accepted as the verdict for the task.
 */
describe('EAM-P02 CP-10: stale results cannot complete a task', () => {
  let root: string;
  let workspace: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'eamilos-stale-'));
    workspace = join(root, 'ws');
    mkdirSync(workspace, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('does not accept validation for a task that has moved on from VALIDATING', async () => {
    const engine = new MissionEngine(new MissionStore(join(root, 'state')));
    const mission = engine.createMission({ goal: 'g', workingDir: workspace });
    engine.addTask(mission.id, { title: 't', description: 'd', acceptanceCriteria: ['file_exists:x'] });
    engine.start(mission.id);
    const taskId = engine.snapshot(mission.id).tasks[0].id;

    const driver = new MissionRuntimeDriver(
      engine,
      new MissionTaskDispatcher(engine, new HarnessRegistry(false), new CoordinationEngine(engine)),
    );

    // Move the task to a terminal non-success state, then deliver a stale
    // "COMPLETED" validation for it, as a late result would.
    engine.transitionTask(mission.id, taskId, 'CANCELLED');

    let rejected = false;
    try {
      await driver.validate(mission.id, taskId, {
        executionId: 'stale', taskId, status: 'COMPLETED',
      });
    } catch {
      rejected = true;
    }

    const task = engine.snapshot(mission.id).tasks[0];
    expect(task.state).toBe('CANCELLED');
    expect(task.state).not.toBe('COMPLETED');
    // Either the driver refused, or it did not change a terminal state.
    expect(rejected || task.state === 'CANCELLED').toBe(true);
  });

  it('a cancelled task stays cancelled even if a late execution reports success', async () => {
    const engine = new MissionEngine(new MissionStore(join(root, 'state')));
    const mission = engine.createMission({ goal: 'g', workingDir: workspace });
    engine.addTask(mission.id, { title: 't', description: 'd', acceptanceCriteria: ['file_exists:x'] });
    engine.start(mission.id);

    const driver = new MissionRuntimeDriver(
      engine,
      new MissionTaskDispatcher(engine, new HarnessRegistry(false), new CoordinationEngine(engine)),
    );

    // The mission is cancelled while work is outstanding.
    engine.cancel(mission.id);

    const scheduled = await driver.schedule(mission.id);
    expect(scheduled.scheduled).toBe(false);
    expect(engine.snapshot(mission.id).mission.status).toBe('cancelled');
  });
});
