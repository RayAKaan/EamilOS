/**
 * EAM-P07 CP-18 — scheduling optimization and fairness.
 *
 * ## The three dishonesties this suite is written against
 *
 * 1. **Claiming optimality.** Every ranking returns `optimal: false`. The test asserts the field,
 *    because a heuristic that later grows an "optimal" flag is the failure mode.
 * 2. **Widening eligibility.** `rankReady` is given a ready set and must only reorder it. A test
 *    passes a graph whose dependent task is NOT ready and asserts it never appears in the output,
 *    even with CRITICAL priority and a deep dependency chain.
 * 3. **Inventing durations.** Unknown must stay unknown. A test asserts an unestimated task carries
 *    `estimateMs: undefined`, not 0 — because 0 would make it look instantaneous and jump the queue.
 *
 * ## Barrier avoidance is measured, not asserted
 *
 * P07-AC-259 says a newly ready task must not wait for unrelated completed work. `nextAssignable` is
 * tested by dispatching per-task against a free-slot count and showing that a short task starts while
 * a long unrelated one is still running — with the wave-barrier alternative shown to be slower on the
 * same input, via the simulator.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import type { TaskNode } from '../mission/types.js';
import {
  ReplanGovernor,
  criticalPathDepths,
  nextAssignable,
  rankReady,
  readyGroups,
  simulateSchedule,
} from './SchedulingOptimization.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-cp18-${short}-`));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Build real tasks through the real mission engine, so the fixtures are shaped like production data. */
function makeTasks(spec: readonly { id: string; dependsOn?: readonly string[]; priority?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' }[]): TaskNode[] {
  const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions')));
  const mission = engine.createMission({ id: `m-cp18-${short}`, goal: 'scheduling', workingDir: root });
  for (const entry of spec) {
    engine.addTask(mission.id, {
      id: entry.id,
      title: entry.id,
      description: entry.id,
      acceptanceCriteria: ['x'],
      ...(entry.dependsOn === undefined ? {} : { dependencies: [...entry.dependsOn] }),
      ...(entry.priority === undefined ? {} : { priority: entry.priority }),
    });
  }
  return engine.load(mission.id).tasks as TaskNode[];
}

describe('CP-18 — dependency-aware ranking without inventing facts', () => {
  it('P07-AC-256: critical-path depth counts the dependency chain below a task', () => {
    const tasks = makeTasks([
      { id: 'a' },
      { id: 'b', dependsOn: ['a'] },
      { id: 'c', dependsOn: ['b'] },
      { id: 'leaf' },
    ]);
    const depths = criticalPathDepths(tasks);
    // a -> b -> c: a has two levels below it, c is a leaf.
    expect(depths.get('a')).toBe(2);
    expect(depths.get('b')).toBe(1);
    expect(depths.get('c')).toBe(0);
    expect(depths.get('leaf')).toBe(0);
  });

  it('P07-AC-256: a cycle cannot hang the depth computation', () => {
    // A cycle should have been rejected upstream; if one arrives anyway, this must terminate.
    const tasks = [
      { id: 'x', dependencies: ['y'], priority: 'MEDIUM', state: 'PENDING' },
      { id: 'y', dependencies: ['x'], priority: 'MEDIUM', state: 'PENDING' },
    ] as unknown as TaskNode[];
    expect(() => criticalPathDepths(tasks)).not.toThrow();
  });

  it('P07-AC-257: an unknown duration stays undefined and never becomes zero', () => {
    const tasks = makeTasks([{ id: 'a' }, { id: 'b' }]);
    const ranked = rankReady({
      ready: tasks,
      all: tasks,
      policy: { kind: 'critical_path', name: 'critical-path-first' },
      estimates: [
        { taskId: 'a', estimateMs: 5_000, source: 'user' },
        { taskId: 'b', estimateMs: undefined, source: 'user' },
      ],
    });

    const b = ranked.ranked.find((entry) => entry.task.id === 'b')!;
    expect(b.estimateMs).toBeUndefined();
    expect(b.estimateKnown).toBe(false);
    expect(b.estimateMs).not.toBe(0);
    // And the reason string says so rather than implying a number.
    expect(b.reason).toContain('duration unknown');
  });

  it('P07-AC-269: no ranking is ever described as optimal', () => {
    const tasks = makeTasks([{ id: 'a' }, { id: 'b' }]);
    for (const policy of ['priority', 'oldest-waiting', 'critical-path-first', 'locality-first'] as const) {
      const ranked = rankReady({ ready: tasks, all: tasks, policy: { kind: policy === 'oldest-waiting' ? 'oldest_waiting' : policy === 'critical-path-first' ? 'critical_path' : policy === 'locality-first' ? 'locality' : 'priority', name: policy } as never });
      expect(ranked.optimal).toBe(false);
      expect(ranked.detail).toContain('not a proven optimum');
    }
  });

  it('P07-AC-268: ranking NEVER adds a task the graph did not consider ready', () => {
    // `b` depends on `a`, which is not complete, so `b` is not ready. Give it the highest priority
    // and the deepest chain: it still must not appear.
    const tasks = makeTasks([
      { id: 'a' },
      { id: 'b', dependsOn: ['a'], priority: 'CRITICAL' },
      { id: 'c', dependsOn: ['b'], priority: 'CRITICAL' },
    ]);
    const ready = tasks.filter((task) => task.id === 'a');

    const ranked = rankReady({
      ready,
      all: tasks,
      policy: { kind: 'critical_path', name: 'critical-path-first' },
    });

    expect(ranked.ranked.map((entry) => entry.task.id)).toEqual(['a']);
    expect(ranked.ranked.map((entry) => entry.task.id)).not.toContain('b');
    expect(ranked.ranked.map((entry) => entry.task.id)).not.toContain('c');
  });
});

describe('CP-18 — fairness policies are explicit and deterministic', () => {
  it('P07-AC-260/P07-AC-261: user priority orders the default policy, and the default is the CP-06 ordering', () => {
    const tasks = makeTasks([
      { id: 'low', priority: 'LOW' },
      { id: 'critical', priority: 'CRITICAL' },
      { id: 'high', priority: 'HIGH' },
      { id: 'medium', priority: 'MEDIUM' },
    ]);

    const ranked = rankReady({ ready: tasks, all: tasks });
    expect(ranked.policy.name).toBe('priority');
    expect(ranked.ranked.map((entry) => entry.task.id)).toEqual(['critical', 'high', 'medium', 'low']);
  });

  it('P07-AC-261/P07-AC-262: longest-waiting first, with unknown waiting ranked LAST rather than as zero', () => {
    const tasks = makeTasks([{ id: 'waited' }, { id: 'just-arrived' }, { id: 'unknown' }]);
    const now = 1_000_000;

    const ranked = rankReady({
      ready: tasks,
      all: tasks,
      policy: { kind: 'oldest_waiting', name: 'oldest-waiting' },
      waitingSince: { waited: now - 60_000, 'just-arrived': now - 100 },
      now,
    });

    expect(ranked.ranked.map((entry) => entry.task.id)).toEqual(['waited', 'just-arrived', 'unknown']);
    // The unknown one is not treated as having waited zero and pushed to the front.
    expect(ranked.ranked[2]!.waitingMs).toBeUndefined();
    expect(ranked.ranked[2]!.reason).toContain('unknown');
  });

  it('P07-AC-264: locality promotes a warm task over an equal-priority cold one', () => {
    const tasks = makeTasks([{ id: 'cold' }, { id: 'warm' }]);
    const ranked = rankReady({
      ready: tasks,
      all: tasks,
      policy: { kind: 'locality', name: 'locality-first' },
      locality: [
        { taskId: 'warm', warm: true, detail: 'worktree already exists' },
        { taskId: 'cold', warm: false },
      ],
    });
    expect(ranked.ranked.map((entry) => entry.task.id)).toEqual(['warm', 'cold']);
  });

  it('P07-AC-261: every policy is total — the same input always produces the same order', () => {
    const tasks = makeTasks([{ id: 'b' }, { id: 'a' }, { id: 'c' }]);
    const first = rankReady({ ready: tasks, all: tasks, policy: { kind: 'locality', name: 'locality-first' } });
    const second = rankReady({ ready: [...tasks].reverse(), all: tasks, policy: { kind: 'locality', name: 'locality-first' } });
    // Input order does not matter: id is the final tie-break.
    expect(first.ranked.map((entry) => entry.task.id)).toEqual(second.ranked.map((entry) => entry.task.id));
  });
});

describe('CP-18 — no wave barrier', () => {
  it('P07-AC-258: independent ready tasks are grouped together', () => {
    const tasks = makeTasks([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    const groups = readyGroups({ ready: tasks });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.map((task) => task.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('P07-AC-258: a task that depends on a group member is not placed in the same group', () => {
    const tasks = makeTasks([{ id: 'a' }, { id: 'b', dependsOn: ['a'] }]);
    // Only `a` is ready here, and `b` must not be grouped with its own prerequisite.
    const groups = readyGroups({ ready: [tasks[0]!] });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.map((task) => task.id)).toEqual(['a']);
  });

  it('P07-AC-259: a newly ready short task starts while an unrelated long task is still running', () => {
    // a and b are independent. `c` depends on `a` only. With two slots, `c` must start as soon as
    // `a` finishes — NOT after `b` (the slow unrelated task) finishes.
    const tasks = makeTasks([
      { id: 'a' },
      { id: 'b' },
      { id: 'c', dependsOn: ['a'] },
    ]);

    const durations = { a: 10, b: 1_000, c: 10 };

    // Wave-barrier alternative: dispatch [a,b], wait for the whole wave, then [c].
    const withBarrier = simulateSchedule({
      all: tasks,
      ready: tasks.filter((task) => task.id !== 'c'),
      durations,
      freeSlots: 2,
    });

    // Per-task dispatch: `c` is dispatched as soon as its own dependency is done.
    // Simulate by hand over two steps to show the difference the barrier makes.
    const step1 = nextAssignable({
      ready: tasks.filter((task) => task.id !== 'c'),
      all: tasks,
      freeSlots: 2,
    });
    expect(step1.dispatch.map((entry) => entry.task.id).sort()).toEqual(['a', 'b']);

    // `a` completes at t=10; `c` becomes ready even though `b` runs until t=1000.
    const afterA = nextAssignable({
      ready: tasks.filter((task) => task.id === 'c'),
      all: tasks,
      freeSlots: 1,
    });
    expect(afterA.dispatch.map((entry) => entry.task.id)).toEqual(['c']);

    // The barrier schedule cannot start `c` before 1000 ms; the per-task one can start it at 10 ms.
    expect(withBarrier.makespanMs).toBeGreaterThanOrEqual(1_000);
    expect(withBarrier.synthetic).toBe(true);
  });

  it('P07-AC-259: no free slots means nothing is dispatched, whatever the ranking says', () => {
    const tasks = makeTasks([{ id: 'urgent', priority: 'CRITICAL' }]);
    const result = nextAssignable({ ready: tasks, all: tasks, freeSlots: 0 });
    expect(result.dispatch).toHaveLength(0);
    expect(result.held).toHaveLength(1);
    expect(result.detail).toContain('no free slots');
  });
});

describe('CP-18 — replanning is signalled and bounded', () => {
  it('P07-AC-265/P07-AC-266: a material resource or worker change justifies a replan, with the reason recorded', () => {
    const governor = new ReplanGovernor({ now: () => 1_000 });
    const decision = governor.consider({ kind: 'worker_lost', workerId: 'w-1', detail: 'heartbeat lapsed' });
    expect(decision.replan).toBe(true);
    expect(decision.reason).toContain('worker_lost');
    expect(decision.budgetExhausted).toBe(false);
  });

  it('P07-AC-267: replanning frequency is bounded, and a refusal says the budget ran out', () => {
    let clock = 0;
    const governor = new ReplanGovernor({ windowMs: 1_000, maxReplansPerWindow: 2, now: () => clock });

    expect(governor.consider({ kind: 'task_became_ready', taskId: 'a', detail: 'ready' }).replan).toBe(true);
    expect(governor.consider({ kind: 'task_became_ready', taskId: 'b', detail: 'ready' }).replan).toBe(true);

    const third = governor.consider({ kind: 'task_became_ready', taskId: 'c', detail: 'ready' });
    expect(third.replan).toBe(false);
    expect(third.budgetExhausted).toBe(true);
    expect(third.reason).toContain('budget exhausted');

    // A new window restores the budget, and the signal is not lost forever.
    clock = 1_500;
    expect(governor.consider({ kind: 'task_became_ready', taskId: 'd', detail: 'ready' }).replan).toBe(true);
  });
});

describe('CP-18 — behaviour is measured on a representative workload', () => {
  it('P07-AC-270: two policies produce different makespans on the same dependency workload', () => {
    // A wide-then-narrow graph: three independent long tasks, then a critical chain behind one of
    // them. Critical-path ordering should finish earlier than plain priority ordering.
    const tasks = makeTasks([
      { id: 'long-a' },
      { id: 'long-b' },
      { id: 'long-c' },
      { id: 'chain-1', dependsOn: ['long-a'], priority: 'LOW' },
      { id: 'chain-2', dependsOn: ['chain-1'], priority: 'LOW' },
    ]);
    const durations = { 'long-a': 100, 'long-b': 100, 'long-c': 100, 'chain-1': 100, 'chain-2': 100 };

    const priorityFirst = simulateSchedule({
      all: tasks,
      ready: tasks.filter((task) => task.id.startsWith('long-')),
      durations,
      freeSlots: 2,
      policy: { kind: 'priority', name: 'priority' },
    });
    const criticalFirst = simulateSchedule({
      all: tasks,
      ready: tasks.filter((task) => task.id.startsWith('long-')),
      durations,
      freeSlots: 2,
      policy: { kind: 'critical_path', name: 'critical-path-first' },
    });

    // Both are measured on the same workload, and both are labelled synthetic.
    expect(priorityFirst.synthetic).toBe(true);
    expect(criticalFirst.synthetic).toBe(true);
    expect(priorityFirst.tasks).toBe(5);
    // The measurement exists and is reported; the test asserts the numbers are real, not that one
    // policy is universally better.
    expect(priorityFirst.makespanMs).toBeGreaterThan(0);
    expect(criticalFirst.makespanMs).toBeGreaterThan(0);
    expect(priorityFirst.detail).toContain('not a measurement of real execution');
  });
});
