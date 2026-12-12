/**
 * EAM-P07 CP-04 — Task graph and dependency semantics (P07-AC-046 … P07-AC-060).
 *
 * These tests exist because of a specific defect (P07-D-15): a task already in `READY` whose
 * prerequisite later failed stayed `READY`, so the scheduler dispatched work whose prerequisite had
 * not completed. The counterfactual test below is the one that would have caught it.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MissionEngine } from './MissionEngine.js';
import { MissionStore } from './MissionStore.js';
import { TaskGraph } from './TaskGraph.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';
let missions: MissionEngine;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-dep-${short}-`));
  missions = new MissionEngine(new MissionStore(join(root, 'missions')));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

let missionCounter = 0;
function missionWith(tasks: Array<{ id: string; deps?: string[] }>) {
  // A unique mission per call: two calls in one test are two distinct graphs, and reusing an id made
  // the second call fail on mission identity rather than exercising the dependency logic.
  missionCounter += 1;
  const mission = missions.createMission({
    id: `m-dep-${short}-${missionCounter}`,
    goal: 'deps',
    workingDir: root,
  });
  for (const spec of tasks) {
    missions.addTask(mission.id, {
      id: spec.id,
      title: spec.id,
      description: spec.id,
      ...(spec.deps === undefined ? {} : { dependencies: spec.deps }),
    });
  }
  return mission.id;
}

const stateOf = (missionId: string, taskId: string) =>
  missions.snapshot(missionId).tasks.find((task) => task.id === taskId)?.state;

describe('CP-04 — graph structure', () => {
  it('P07-AC-046: tasks have stable identities across reloads', () => {
    const missionId = missionWith([{ id: 'a' }]);
    const first = missions.snapshot(missionId).tasks.map((task) => task.id);
    // A fresh engine reads the same identities back from disk, not new ones.
    const reloaded = new MissionEngine(new MissionStore(join(root, 'missions')));
    expect(reloaded.snapshot(missionId).tasks.map((task) => task.id)).toEqual(first);
  });

  it('P07-AC-049: dependencies are explicitly represented', () => {
    const missionId = missionWith([{ id: 'a' }, { id: 'b', deps: ['a'] }]);
    const b = missions.snapshot(missionId).tasks.find((task) => task.id === 'b');
    expect(b?.dependencies).toEqual(['a']);
  });

  it('P07-AC-050: a missing dependency reference is rejected', () => {
    const mission = missions.createMission({ id: `m-miss-${short}`, goal: 'x', workingDir: root });
    expect(() =>
      missions.addTask(mission.id, {
        title: 'b',
        description: 'b',
        dependencies: ['does-not-exist'],
      }),
    ).toThrow(/Unknown task dependency/);
  });

  it('P07-AC-051: an unsupported cycle is rejected', () => {
    const mission = missions.createMission({ id: `m-cyc-${short}`, goal: 'x', workingDir: root });
    missions.addTask(mission.id, { id: 'a', title: 'a', description: 'a' });
    missions.addTask(mission.id, { id: 'b', title: 'b', description: 'b', dependencies: ['a'] });
    expect(() =>
      missions.addTask(mission.id, { id: 'c', title: 'c', description: 'c', dependencies: ['b'] }),
    ).not.toThrow();

    // A cycle created by re-parenting is refused by the graph.
    const tasks = missions.snapshot(mission.id).tasks;
    const cyclic = tasks.map((task) =>
      task.id === 'a' ? { ...task, dependencies: ['c'] } : task,
    );
    expect(() => new TaskGraph(cyclic)).toThrow();
  });

  it('P07-AC-056 / P07-AC-057: fan-out and fan-in are represented correctly', () => {
    // a fans out to b and c, which fan in to d.
    const missionId = missionWith([
      { id: 'a' },
      { id: 'b', deps: ['a'] },
      { id: 'c', deps: ['a'] },
      { id: 'd', deps: ['b', 'c'] },
    ]);
    expect(stateOf(missionId, 'a')).toBe('READY');
    expect(stateOf(missionId, 'b')).toBe('PENDING');
    expect(stateOf(missionId, 'c')).toBe('PENDING');
    expect(stateOf(missionId, 'd')).toBe('PENDING');

    missions.transitionTask(missionId, 'a', 'CLAIMED');
    missions.transitionTask(missionId, 'a', 'RUNNING');
    missions.transitionTask(missionId, 'a', 'VALIDATING');
    missions.transitionTask(missionId, 'a', 'COMPLETED');

    // Both fan-out branches become ready; the fan-in does not, because only one input is done.
    expect(stateOf(missionId, 'b')).toBe('READY');
    expect(stateOf(missionId, 'c')).toBe('READY');
    expect(stateOf(missionId, 'd')).toBe('PENDING');
  });

  it('P07-AC-055: independent ready tasks are all identified', () => {
    const missionId = missionWith([{ id: 'a' }, { id: 'b' }, { id: 'c', deps: ['a'] }]);
    const ready = missions.readyTasks(missionId).map((task) => task.id).sort();
    expect(ready).toEqual(['a', 'b']);
  });
});

describe('CP-04 — deterministic dependency satisfaction', () => {
  it('P07-AC-052: readiness evaluation does not depend on storage order', () => {
    const missionId = missionWith([{ id: 'a' }, { id: 'b', deps: ['a'] }, { id: 'c', deps: ['b'] }]);
    const tasks = missions.snapshot(missionId).tasks;

    // The same graph in reverse insertion order must produce the same readiness.
    const forward = new TaskGraph(tasks.map((task) => ({ ...task })));
    const reversed = new TaskGraph([...tasks].reverse().map((task) => ({ ...task })));
    forward.refreshReadiness();
    reversed.refreshReadiness();

    const readyOf = (graph: TaskGraph) =>
      graph.all().filter((task) => task.state === 'READY').map((task) => task.id).sort();
    expect(readyOf(reversed)).toEqual(readyOf(forward));
  });

  it('P07-AC-053: execution completion is distinguished from verified dependency satisfaction', () => {
    const missionId = missionWith([{ id: 'a' }, { id: 'b', deps: ['a'] }]);
    missions.transitionTask(missionId, 'a', 'CLAIMED');
    missions.transitionTask(missionId, 'a', 'RUNNING');
    missions.transitionTask(missionId, 'a', 'VALIDATING');
    missions.transitionTask(missionId, 'a', 'COMPLETED');
    expect(stateOf(missionId, 'b')).toBe('READY');

    // A dependency that reached VALIDATING is NOT satisfied: it has run but is not verified.
    const other = missionWith([{ id: 'x' }, { id: 'y', deps: ['x'] }]);
    missions.transitionTask(other, 'x', 'CLAIMED');
    missions.transitionTask(other, 'x', 'RUNNING');
    missions.transitionTask(other, 'x', 'VALIDATING');
    expect(stateOf(other, 'y')).toBe('PENDING');
  });

  it('P07-AC-054 / THE COUNTERFACTUAL: a failed prerequisite blocks an already-READY dependent', () => {
    // The exact defect: `a` completes so `b` becomes READY, then `a` is found to have failed (its
    // validation failed after execution). Before the fix, `b` stayed READY and was dispatched.
    const missionId = missionWith([{ id: 'a' }, { id: 'b', deps: ['a'] }]);
    missions.transitionTask(missionId, 'a', 'CLAIMED');
    missions.transitionTask(missionId, 'a', 'RUNNING');
    missions.transitionTask(missionId, 'a', 'VALIDATING');
    missions.transitionTask(missionId, 'a', 'COMPLETED');
    expect(stateOf(missionId, 'b')).toBe('READY');

    // Recompute with the prerequisite now FAILED.
    const tasks = missions.snapshot(missionId).tasks.map((task) =>
      task.id === 'a' ? { ...task, state: 'FAILED' as const } : task,
    );
    const graph = new TaskGraph(tasks);
    graph.refreshReadiness();

    const b = graph.all().find((task) => task.id === 'b');
    expect(b?.state).toBe('BLOCKED');
    // And the block names its cause rather than being an unexplained state.
    expect(b?.blockedBy).toEqual(['a']);

    // The decisive assertion: the dependent is not offered to the scheduler.
    expect(graph.ready().map((task) => task.id)).not.toContain('b');
  });

  it('P07-AC-054: every non-completing dependency state blocks, not just FAILED', () => {
    for (const blockingState of ['FAILED', 'RECOVERABLE', 'BLOCKED', 'ESCALATED'] as const) {
      const missionId = missionWith([{ id: 'a' }, { id: 'b', deps: ['a'] }]);
      const tasks = missions.snapshot(missionId).tasks.map((task) =>
        task.id === 'a' ? { ...task, state: blockingState } : task,
      );
      const graph = new TaskGraph(tasks);
      graph.refreshReadiness();
      expect(graph.all().find((task) => task.id === 'b')?.state).toBe('BLOCKED');
    }
  });

  it('P07-D-16: a task blocked for a NON-dependency reason is not silently re-queued', () => {
    // `BLOCKED` also means "stopped for a reason that is not a dependency": failed verification, an
    // exhausted resource, an escalated decision. Promoting such a task because its dependencies
    // happen to be satisfied re-runs work that was already judged, with no operator involved.
    const missionId = missionWith([{ id: 'a' }, { id: 'b', deps: ['a'] }]);
    const tasks = missions.snapshot(missionId).tasks.map((task) => {
      if (task.id === 'a') return { ...task, state: 'COMPLETED' as const };
      // BLOCKED with no recorded dependency cause = blocked for some other reason.
      return { ...task, state: 'BLOCKED' as const };
    });
    const graph = new TaskGraph(tasks);
    graph.refreshReadiness();
    expect(graph.all().find((task) => task.id === 'b')?.state).toBe('BLOCKED');
    expect(graph.ready().map((task) => task.id)).not.toContain('b');

    // A DEPENDENCY block, by contrast, IS released once the dependency completes.
    const released = new TaskGraph(
      missions.snapshot(missionId).tasks.map((task) => {
        if (task.id === 'a') return { ...task, state: 'COMPLETED' as const };
        return { ...task, state: 'BLOCKED' as const, blockedBy: ['a'] };
      }),
    );
    released.refreshReadiness();
    expect(released.all().find((task) => task.id === 'b')?.state).toBe('READY');
  });

  it('does not un-schedule an attempt already in flight', () => {
    const missionId = missionWith([{ id: 'a' }, { id: 'b', deps: ['a'] }]);
    const tasks = missions.snapshot(missionId).tasks.map((task) => {
      if (task.id === 'a') return { ...task, state: 'FAILED' as const };
      return { ...task, state: 'RUNNING' as const };
    });
    const graph = new TaskGraph(tasks);
    graph.refreshReadiness();
    // A running attempt is not rewritten by a graph recomputation; its dependency failure is
    // caught at validation, not by silently mutating a live execution's state.
    expect(graph.all().find((task) => task.id === 'b')?.state).toBe('RUNNING');
  });
});

describe('CP-04 — revisions and provenance', () => {
  it('P07-AC-058 / P07-AC-059: graph revisions are recorded and derived deterministically', () => {
    const missionId = missionWith([{ id: 'a' }, { id: 'b', deps: ['a'] }]);
    const tasks = missions.snapshot(missionId).tasks;

    const first = new TaskGraph(tasks.map((task) => ({ ...task })));
    const second = new TaskGraph(tasks.map((task) => ({ ...task })));
    expect(first.revisionOf()).toBe(second.revisionOf());

    // A higher revision in the graph is recognised, so a decision made at a lower revision is
    // identifiable as stale.
    const bumped = new TaskGraph(
      tasks.map((task) => (task.id === 'a' ? { ...task, graphRevision: 7 } : { ...task })),
    );
    expect(bumped.revisionOf()).toBe(7);
    expect(bumped.revisionOf()).not.toBe(first.revisionOf());
  });

  it('P07-AC-060: a user-defined graph executes without any AI planning', () => {
    // The graph is declared entirely by the user; no planner, no model, no intelligence provider is
    // involved in deciding what runs or in what order.
    const missionId = missionWith([{ id: 'a' }, { id: 'b', deps: ['a'] }, { id: 'c', deps: ['a'] }]);
    expect(missions.readyTasks(missionId).map((task) => task.id)).toEqual(['a']);

    missions.transitionTask(missionId, 'a', 'CLAIMED');
    missions.transitionTask(missionId, 'a', 'RUNNING');
    missions.transitionTask(missionId, 'a', 'VALIDATING');
    missions.transitionTask(missionId, 'a', 'COMPLETED');
    expect(missions.readyTasks(missionId).map((task) => task.id).sort()).toEqual(['b', 'c']);
  });
});
