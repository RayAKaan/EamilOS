/**
 * EAM-P07 CP-19 — the fairness policy reaches the production dispatch path.
 *
 * CP-18 implemented `rankReady` and, honestly recorded, no production path called it. This test exists
 * to keep that gap closed: it goes through `MissionTaskDispatcher.dispatchReadyTasks`, the same method
 * the CLI and the mission control layer call, and asserts on the ORDER tasks were selected in.
 *
 * The ordering is observed through `DispatchSummary.tasks`, which records the selection in dispatch
 * order. If the policy were merely constructed and never consulted, both assertions below would see the
 * graph's order and the second one would fail.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MissionEngine } from '../mission/MissionEngine.js';
import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { HarnessRegistry } from './HarnessRegistry.js';
import { MissionTaskDispatcher } from './MissionTaskDispatcher.js';
import type { HarnessAdapter } from './HarnessAdapter.js';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-cp19-order-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/**
 * An adapter that succeeds without doing anything, so ordering is the only variable.
 *
 * The descriptor is spelled out in full because `HarnessAdapter` validates it: a hand-waved stub fails
 * with a ZodError from inside the dispatch path, which is how this test first failed (and a reminder
 * that a stub of a large interface must be built from the real shape, not guessed).
 */
function inertAdapter(): HarnessAdapter {
  const descriptor = {
    id: 'inert-fixture',
    name: 'Inert Fixture (NOT a real harness)',
    kind: 'cli',
    provider: 'synthetic',
    command: 'inert-fixture',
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
    availability: { installed: true, authenticated: true, executable: true, checkedAt: new Date().toISOString() },
  };
  return {
    descriptor: descriptor as never,
    detect: async () => descriptor.availability as never,
    health: async () => ({
      harnessId: descriptor.id, status: 'AVAILABLE', lastCheckedAt: new Date().toISOString(),
      successCount: 0, failureCount: 0, consecutiveFailures: 0,
    }) as never,
    start: async (request: never) => {
      const req = request as { executionId: string; missionId: string; taskId: string };
      const now = new Date().toISOString();
      return {
        executionId: req.executionId,
        missionId: req.missionId,
        taskId: req.taskId,
        harnessId: descriptor.id,
        nodeId: req.taskId,
        status: 'COMPLETED',
        output: 'no-op',
        artifacts: [],
        metrics: { startedAt: now, completedAt: now, durationMs: 1 },
      } as never;
    },
    cancel: async () => undefined,
    checkpoint: async () => ({ id: 'cp' }) as never,
  } as unknown as HarnessAdapter;
}

function registryWith(adapter: HarnessAdapter): HarnessRegistry {
  const registry = new HarnessRegistry(false);
  registry.register(adapter);
  return registry;
}

/** Three independent ready tasks with different priorities and a fixed insertion order. */
function readyFixture(): { missions: MissionEngine; missionId: string; ids: Record<string, string> } {
  const missions = new MissionEngine();
  const mission = missions.createMission({ goal: 'ordering', workingDir: root });
  const ids: Record<string, string> = {};
  for (const [key, priority] of [['low', 'LOW'], ['critical', 'CRITICAL'], ['medium', 'MEDIUM']] as const) {
    const task = missions.addTask(mission.id, {
      title: key,
      description: key,
      acceptanceCriteria: ['x'],
      priority,
    });
    ids[key] = task.id;
  }
  missions.start(mission.id);
  return { missions, missionId: mission.id, ids };
}

describe('CP-19 — dispatch ordering is governed by the fairness policy', () => {
  it('the default policy dispatches in the graph order (behaviour preserved)', async () => {
    const { missions, missionId } = readyFixture();
    const graphOrder = missions.readyTasks(missionId).map((task) => task.id);

    const dispatcher = new MissionTaskDispatcher(missions, registryWith(inertAdapter()), new CoordinationEngine(missions));
    const summary = await dispatcher.dispatchReadyTasks(missionId, { maxTasks: 1 });

    // With a limit of one, exactly the first task of the order is chosen — so the order is observable
    // even though every attempt is started.
    expect(summary.tasks).toHaveLength(1);
    expect(summary.tasks[0]!.taskId).toBe(graphOrder[0]);
  });

  it('an explicit critical_path policy changes the FIRST dispatch, and the default did not', async () => {
    // The default ordering is already priority-first (CP-06), so a `priority` policy proves nothing.
    // `critical_path` is the policy that genuinely differs: a LOW task with a long chain of dependants
    // below it outranks a CRITICAL leaf.
    const missions = new MissionEngine();
    const mission = missions.createMission({ goal: 'ordering', workingDir: root });
    const critical = missions.addTask(mission.id, { title: 'crit', description: 'crit', acceptanceCriteria: ['x'], priority: 'CRITICAL' });
    const head = missions.addTask(mission.id, { title: 'head', description: 'head', acceptanceCriteria: ['x'], priority: 'LOW' });
    const middle = missions.addTask(mission.id, { title: 'mid', description: 'mid', acceptanceCriteria: ['x'], priority: 'LOW', dependencies: [head.id] });
    missions.addTask(mission.id, { title: 'leaf', description: 'leaf', acceptanceCriteria: ['x'], priority: 'LOW', dependencies: [middle.id] });
    missions.start(mission.id);
    const missionId = mission.id;

    // Precondition, asserted so the test cannot pass with the policy unwired.
    expect(missions.readyTasks(missionId)[0]!.id).toBe(critical.id);

    const withPolicy = new MissionTaskDispatcher(missions, registryWith(inertAdapter()), new CoordinationEngine(missions));
    // Policies are objects, not names: a bare string would be accepted by TS at the boundary only if
    // the type were widened, and at runtime `policy.kind` would be `undefined`.
    const summary = await withPolicy.dispatchReadyTasks(missionId, {
      maxTasks: 1,
      fairness: { kind: 'critical_path', name: 'critical-path-first' },
    });

    expect(summary.tasks[0]!.taskId).toBe(head.id);
    expect(summary.tasks[0]!.taskId).not.toBe(critical.id);
  });

  it('the policy cannot introduce a task that is not ready', async () => {
    const { missions, missionId } = readyFixture();
    // Add a task that depends on an unfinished task, so it is not ready.
    const gated = missions.addTask(missionId, {
      title: 'gated',
      description: 'gated',
      acceptanceCriteria: ['x'],
      priority: 'CRITICAL',
      dependencies: [missions.readyTasks(missionId)[0]!.id],
    });

    const dispatcher = new MissionTaskDispatcher(missions, registryWith(inertAdapter()), new CoordinationEngine(missions));
    // A limit larger than the ready set: if the policy widened eligibility, `gated` would appear.
    const summary = await dispatcher.dispatchReadyTasks(missionId, { fairness: { kind: 'critical_path', name: 'critical-path-first' } });

    expect(summary.tasks.map((entry) => entry.taskId)).not.toContain(gated.id);
  });
});
