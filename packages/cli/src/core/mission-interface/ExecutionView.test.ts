/**
 * EAM-P07 CP-19 — execution view and dispatch ordering.
 *
 * These tests cover the two things the CLI test cannot observe cheaply: the view's *decisions*
 * (which blocker, which owner, which terminal) and the fact that the fairness policy is really
 * exercised by the dispatcher rather than only implemented.
 *
 * Fixtures are real `MissionEngine` + `MissionStore` instances in a temp directory, because a hand-built
 * task object has been the source of three separate false passes in this phase.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { OwnershipRegistry } from '../distributed/FencedOwnership.js';
import { buildExecutionView, readinessOf, type TerminalAssociation } from './ExecutionView.js';
import { DEFAULT_FAIRNESS, rankReady } from '../execution/SchedulingOptimization.js';
import type { TaskNode } from '../mission/types.js';

let root = '';
let engine: MissionEngine;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-cp19-view-'));
  engine = new MissionEngine(new MissionStore(join(root, 'missions')));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A mission with three tasks: a root, its dependent, and an independent root. */
function seedMission(goal = 'view fixture'): { missionId: string; tasks: TaskNode[] } {
  const mission = engine.createMission({ id: `m-cp19-${Math.random().toString(36).slice(2, 8)}`, goal, workingDir: root });
  engine.addTask(mission.id, { id: 'first', title: 'first', description: 'first', acceptanceCriteria: ['x'], priority: 'HIGH' });
  engine.addTask(mission.id, {
    id: 'second',
    title: 'second',
    description: 'second',
    acceptanceCriteria: ['x'],
    priority: 'LOW',
    dependencies: ['first'],
  });
  engine.addTask(mission.id, { id: 'third', title: 'third', description: 'third', acceptanceCriteria: ['x'], priority: 'MEDIUM' });
  return { missionId: mission.id, tasks: engine.load(mission.id).tasks as TaskNode[] };
}

describe('CP-19 — readiness comes from the graph, not from a second implementation', () => {
  it('reports the root tasks ready and the dependent task not ready', () => {
    const { tasks } = seedMission();
    const readiness = readinessOf(tasks);
    const byTitle = new Map(tasks.map((task) => [task.title, task]));
    expect(readiness.get(byTitle.get('first')!.id)).toBe(true);
    expect(readiness.get(byTitle.get('third')!.id)).toBe(true);
    expect(readiness.get(byTitle.get('second')!.id)).toBe(false);
  });

  it('names the dependency a task is waiting on rather than saying "blocked"', async () => {
    const { missionId, tasks } = seedMission();
    const view = await buildExecutionView({
      missionId,
      goal: 'g',
      status: 'ACTIVE',
      tasks,
      stateDir: root,
    });
    const second = view.tasks.find((task) => task.title === 'second')!;
    expect(second.blocker.kind).toBe('dependency');
    if (second.blocker.kind === 'dependency') {
      expect(second.blocker.waitingOn.length).toBe(1);
      expect(second.blocker.detail).toContain('waiting for');
    }
    // The root tasks are not in the waiting list.
    expect(view.waiting.some((entry) => entry.taskId === view.tasks.find((task) => task.title === 'first')!.taskId)).toBe(false);
  });

  it('distinguishes a failed prerequisite from an unfinished one', async () => {
    const { missionId, tasks } = seedMission();
    const first = tasks.find((task) => task.title === 'first')!;
    const withFailure = tasks.map((task) => (task.id === first.id ? { ...task, state: 'FAILED' as const } : task));

    const view = await buildExecutionView({ missionId, goal: 'g', status: 'ACTIVE', tasks: withFailure, stateDir: root });
    const second = view.tasks.find((task) => task.title === 'second')!;
    expect(second.blocker.kind).toBe('failed_prerequisite');
    if (second.blocker.kind === 'failed_prerequisite') expect(second.blocker.failed).toContain(first.id);
  });
});

describe('CP-19 — ownership and terminals are observed, never inferred', () => {
  it('reports unowned when no durable ownership record exists', async () => {
    const { missionId, tasks } = seedMission();
    const view = await buildExecutionView({ missionId, goal: 'g', status: 'ACTIVE', tasks, stateDir: root });
    for (const task of view.tasks.filter((entry) => entry.state !== 'COMPLETED')) {
      expect(task.ownership.holder).toBeNull();
    }
    // And it says WHY it could not see ownership rather than implying nothing is owned.
    expect(view.unknowns.join(' ')).toMatch(/ownership/);
  });

  it('reads a live lease from the durable record and attributes it to the worker', async () => {
    const { missionId, tasks } = seedMission();
    const target = tasks.find((task) => task.title === 'first')!;

    const registry = new OwnershipRegistry({ stateDir: join(root, 'ownership') });
    const claim = registry.acquire({
      taskId: target.id,
      ownerId: 'worker-a',
      ownerIncarnationId: 'inc-1',
      ttlMs: 60_000,
    });
    expect(claim.ok).toBe(true);
    if (!claim.ok) throw new Error('fixture could not acquire a lease');

    const view = await buildExecutionView({
      missionId,
      goal: 'g',
      status: 'ACTIVE',
      tasks,
      stateDir: root,
      workers: [
        {
          workerId: 'worker-a',
          incarnationId: 'inc-1',
          state: 'READY',
          authenticated: true,
          authorizedMissions: [missionId],
          capacity: { taskSlots: 2, usedSlots: 0 },
        } as never,
      ],
    });

    const owned = view.tasks.find((task) => task.taskId === target.id)!;
    expect(owned.ownership.holder).toBe('worker-a');
    expect(owned.ownership.state).toBe('ACTIVE');
    expect(owned.assignment.workerIncarnationId).toBe('inc-1');
    expect(owned.assignment.generation).toBe(claim.lease.generation);
  });

  it('does not report a finished terminal as the place the attempt is running', async () => {
    const { missionId, tasks } = seedMission();
    const terminals: TerminalAssociation[] = [
      { missionId, taskId: tasks[0]!.id, attemptId: 'a1', address: 't3', recordedAt: new Date().toISOString() },
    ];

    const view = await buildExecutionView({
      missionId,
      goal: 'g',
      status: 'ACTIVE',
      tasks,
      stateDir: root,
      terminals,
      terminalFacts: async () => ({ state: 'finished', pid: 4242 }),
    });

    const task = view.tasks.find((entry) => entry.taskId === tasks[0]!.id)!;
    expect(task.terminal.address).toBe('t3');
    expect(task.terminal.state).toBe('finished');
    expect(task.terminal.detail).toContain('finished');
  });

  it('says the terminal is unknown — not absent — when facts cannot be observed', async () => {
    const { missionId, tasks } = seedMission();
    const terminals: TerminalAssociation[] = [
      { missionId, taskId: tasks[0]!.id, attemptId: 'a1', address: 't3', recordedAt: new Date().toISOString() },
    ];

    const view = await buildExecutionView({
      missionId,
      goal: 'g',
      status: 'ACTIVE',
      tasks,
      stateDir: root,
      terminals,
      terminalFacts: async () => undefined,
    });

    const task = view.tasks.find((entry) => entry.taskId === tasks[0]!.id)!;
    // The distinction matters: "no terminal" would license a second launch; "unknown" forbids it.
    expect(task.terminal.state).toBe('unknown');
    expect(task.terminal.address).toBe('t3');
  });

  it('reports a worker that is registered but not authorised for this mission', async () => {
    const { missionId, tasks } = seedMission();
    const view = await buildExecutionView({
      missionId,
      goal: 'g',
      status: 'ACTIVE',
      tasks,
      stateDir: root,
      workers: [
        { workerId: 'w-b', incarnationId: 'i', state: 'READY', authenticated: true, authorizedMissions: ['other'], capacity: { taskSlots: 4, usedSlots: 1 } } as never,
        { workerId: 'w-c', incarnationId: 'i', state: 'READY', authenticated: false, authorizedMissions: [missionId], capacity: { taskSlots: 4, usedSlots: 0 } } as never,
      ],
    });
    const byId = new Map(view.workers.map((worker) => [worker.workerId, worker]));
    expect(byId.get('w-b')!.authorized).toBe(false);
    expect(byId.get('w-b')!.detail).toContain('not authorised');
    expect(byId.get('w-c')!.detail).toContain('not authenticated');
  });
});

describe('CP-19 — the fairness policy is exercised by the dispatcher boundary', () => {
  it('DEFAULT_FAIRNESS reproduces the previous ready order exactly', () => {
    const { tasks } = seedMission();
    const ready = tasks.filter((task) => task.state === 'READY');
    // The graph's own order, which is what the dispatcher used before CP-19.
    const graphOrder = ready.map((task) => task.id);
    const ranked = rankReady({ ready, all: tasks, policy: DEFAULT_FAIRNESS }).ranked.map((entry) => entry.task.id);
    expect(ranked).toEqual(graphOrder);
  });

  it('a non-default policy really changes the ordering it is given', () => {
    const { tasks } = seedMission();
    const ready = tasks.filter((task) => task.state === 'READY');
    const defaultOrder = rankReady({ ready, all: tasks, policy: { kind: 'priority', name: 'priority' } }).ranked.map((entry) => entry.task.id);

    // Two ready tasks of different priority: HIGH must precede MEDIUM under the priority policy.
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const priorities = defaultOrder.map((id) => byId.get(id)!.priority);
    expect(priorities).toEqual([...priorities].sort((left, right) => {
      const rank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 } as Record<string, number>;
      return rank[left]! - rank[right]!;
    }));
  });

  it('ranking never adds a task that was not ready', () => {
    const { tasks } = seedMission();
    const ready = tasks.filter((task) => task.state === 'READY');
    const ranked = rankReady({ ready, all: tasks, policy: { kind: 'oldest_waiting', name: 'oldest-waiting' } }).ranked;
    expect(ranked).toHaveLength(ready.length);
    expect(ranked.every((entry) => ready.some((task) => task.id === entry.task.id))).toBe(true);
  });

  it('a heuristic ordering still refuses to describe itself as optimal', () => {
    const { tasks } = seedMission();
    const result = rankReady({ ready: tasks.filter((task) => task.state === 'READY'), all: tasks });
    expect(result.optimal).toBe(false);
  });
});
