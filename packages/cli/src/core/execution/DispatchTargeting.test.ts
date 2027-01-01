/**
 * EAM-P07 CP-07 — dispatch targeting: a request for task X must run X.
 *
 * ## The defect this suite exists for (P07-D-19)
 *
 * Two components decided which task to run, and they used different orderings:
 *
 *   - `MissionRuntimeDriver.schedule()` sorted ready tasks by priority, then `createdAt`.
 *   - `MissionTaskDispatcher.dispatchReadyTasks()` admits candidates in the graph's order:
 *     priority, then task id.
 *
 * With two READY tasks of equal priority those disagree whenever the older task is not the lower
 * id. The driver named one task, the dispatcher ran the other, and `execute()` then did two things
 * that hid it: it accepted `summary.tasks.find(...) ?? summary.tasks[0]`, so a record for a
 * different task became "the result for this task"; and it reported COMPLETED for a task that was
 * still READY on disk.
 *
 * The failure did not surface as a wrong answer. It surfaced much later as
 * `Cannot transition task ... from READY to RECOVERABLE` during validation — an error that names
 * neither ordering nor dispatch. That is why this suite asserts the POSTCONDITION (the named task is
 * the task that ran, and it is COMPLETED) rather than the absence of an exception.
 *
 * ## Why the test is built this way
 *
 * Task ids are fixed, and the older task is deliberately given the HIGHER id. That makes the two
 * orderings provably disagree for this input, so the test cannot pass by luck of generated ids.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { MissionRuntimeDriver } from '../runtime/MissionRuntimeDriver.js';
import { MissionTaskDispatcher } from './MissionTaskDispatcher.js';
import { HarnessRegistry } from './HarnessRegistry.js';
import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { ControlledHarness } from './testing/ControlledHarness.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-target-${short}-`));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function setup(taskIds: readonly string[]) {
  const missions = new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions')));
  const mission = missions.createMission({ id: `m-target-${short}`, goal: 'targeting', workingDir: root });
  for (const id of taskIds) {
    // Equal priority throughout, so ordering falls through to the tie-break — which is the point.
    missions.addTask(mission.id, { id, title: id, description: id, acceptanceCriteria: ['x'] });
  }
  missions.start(mission.id);

  const registry = new HarnessRegistry(false);
  const harness = new ControlledHarness({ id: 'targeting-harness' });
  registry.register(harness);

  const dispatcher = new MissionTaskDispatcher(missions, registry, new CoordinationEngine(missions));
  return { missions, mission, harness, dispatcher };
}

describe('CP-07 — a dispatch runs the task it was asked for', () => {
  it('schedule() and the dispatcher agree on WHICH task is next', () => {
    // 'task_b' was created first (so it is "older") but sorts AFTER 'task_a' by id. The old
    // schedule() ordering picked 'task_b'; the dispatcher's ordering picks 'task_a'.
    const { missions, mission, dispatcher } = setup(['task_b', 'task_a']);

    const ready = missions.readyTasks(mission.id).map((task) => task.id);
    expect(ready).toEqual(['task_a', 'task_b']);

    const driver = new MissionRuntimeDriver(missions, dispatcher);
    return driver.schedule(mission.id).then((scheduled) => {
      expect(scheduled.taskId).toBe('task_a');
    });
  });

  it('dispatching with an explicit target runs exactly that task, not the head of the queue', async () => {
    const { missions, mission, harness, dispatcher } = setup(['task_b', 'task_a']);

    // Ask for the task that is NOT first in admission order. If targeting were ignored, this would
    // run 'task_a' and leave 'task_b' untouched.
    const summary = await dispatcher.dispatchReadyTasks(mission.id, {
      maxTasks: 1,
      taskIds: ['task_b'],
    });

    expect(summary.tasks.map((entry) => entry.taskId)).toEqual(['task_b']);
    expect(harness.executions.map((record) => record.taskId)).toEqual(['task_b']);

    const states = Object.fromEntries(
      missions.snapshot(mission.id).tasks.map((task) => [task.id, task.state]),
    );
    expect(states['task_b']).toBe('VALIDATING');
    // 'task_a' was not requested, so it must still be waiting — untouched, not executed.
    expect(states['task_a']).toBe('READY');
  });

  it('THE COUNTERFACTUAL: without targeting, the head of the queue is what runs', async () => {
    // If this did not fail, the previous test would prove nothing: it would pass even if targeting
    // were a no-op and the head of the queue happened to be 'task_b'.
    const { missions, mission, harness, dispatcher } = setup(['task_b', 'task_a']);

    const summary = await dispatcher.dispatchReadyTasks(mission.id, { maxTasks: 1 });

    expect(summary.tasks.map((entry) => entry.taskId)).toEqual(['task_a']);
    expect(harness.executions.map((record) => record.taskId)).toEqual(['task_a']);
    expect(
      missions.snapshot(mission.id).tasks.find((task) => task.id === 'task_b')?.state,
    ).toBe('READY');
  });

  it('execute() reports a result for the task it was given, and that task is the one that ran', async () => {
    const { missions, mission, harness, dispatcher } = setup(['task_b', 'task_a']);
    const driver = new MissionRuntimeDriver(missions, dispatcher);

    const execution = await driver.execute(mission.id, 'task_b');

    // The reported execution belongs to 'task_b'...
    expect(execution.taskId).toBe('task_b');
    expect(execution.status).toBe('COMPLETED');
    // ...and the harness really ran 'task_b', not the task at the head of the queue.
    expect(harness.executions.map((record) => record.taskId)).toEqual(['task_b']);

    // The decisive postcondition: the task whose result was reported is the task that moved.
    const states = Object.fromEntries(
      missions.snapshot(mission.id).tasks.map((task) => [task.id, task.state]),
    );
    expect(states['task_b']).toBe('VALIDATING');
    expect(states['task_a']).toBe('READY');
  });

  it('detects harness availability once per dispatch wave, not once per attempt', async () => {
    // P07-D-18. `execute()` used to re-probe every registered adapter at the start of every attempt.
    // Probing 35 adapters costs ~2.4s here, so a three-task wave paid that cost three times and the
    // "parallel" dispatch took the sum of its parts. The observable fact is how many times `detect`
    // was called: once per wave, not once per attempt.
    const { mission, dispatcher } = setup(['task_a', 'task_b', 'task_c']);
    const registry = (dispatcher as unknown as { scheduler: { registry: HarnessRegistry } }).scheduler.registry;
    const instrumented = registry as unknown as { adapters: Map<string, { detect: () => Promise<unknown> }> };
    const adapter = instrumented.adapters.get('targeting-harness')!;
    let detectCalls = 0;
    const original = adapter.detect.bind(adapter);
    adapter.detect = async () => {
      detectCalls += 1;
      return original();
    };

    await dispatcher.dispatchReadyTasks(mission.id, { maxTasks: 3, maxConcurrency: 3 });

    // Three attempts ran under ONE detection, so the count is 1 rather than 3.
    expect(detectCalls).toBe(1);
  });

  it('execute() does not report success for a task it did not run', async () => {
    const { missions, mission, dispatcher } = setup(['task_b', 'task_a']);
    const driver = new MissionRuntimeDriver(missions, dispatcher);

    // Ask for a task that is not dispatchable at all. The only honest answers are "nothing ran" and
    // a non-completed status; silently substituting another task is not one of them.
    const execution = await driver.execute(mission.id, 'task_does_not_exist');

    expect(execution.taskId).toBe('task_does_not_exist');
    expect(execution.status).not.toBe('COMPLETED');
  });
});
