import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MissionEngine } from '../core/mission/MissionEngine.js';
import { CoordinationEngine } from '../core/coordination/CoordinationEngine.js';
import { HarnessRegistry } from '../core/execution/HarnessRegistry.js';
import { MissionTaskDispatcher } from '../core/execution/MissionTaskDispatcher.js';
import type { HarnessAdapter } from '../core/execution/HarnessAdapter.js';

/**
 * EAM-P02-DEF-202 (P0) — mission orchestration could not reach a harness.
 *
 * Observed on the built product: `run --mission` ran the autonomous loop for 10
 * iterations, produced 10 decisions and 10 plans, reported `executions: 0`, and
 * escalated. Two causes: (a) the loop only executes when a strategic intelligence
 * decision says EXECUTE, and (b) nothing dispatched READY tasks deterministically.
 *
 * These tests pin the dispatch seam. They use a synthetic adapter — clearly not a
 * real harness — because a real harness is founder-deferred (F-02). A synthetic
 * adapter verifies that EamilOS routes an attempt to a harness and records what
 * happened; it says nothing about any real harness.
 */

/** Minimal HarnessAdapter that records the attempt and writes a file. */
function syntheticAdapter(workspace: string, opts: { unauthenticated?: boolean } = {}): HarnessAdapter {
  const descriptor = {
    id: 'synthetic-fixture',
    name: 'Synthetic Fixture (NOT a real harness)',
    kind: 'cli',
    provider: 'synthetic',
    command: 'synthetic-fixture',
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
    availability: {
      installed: true,
      authenticated: !opts.unauthenticated,
      executable: true,
      checkedAt: new Date().toISOString(),
      reason: opts.unauthenticated ? 'Native login is required' : undefined,
    },
  };
  return {
    descriptor: descriptor as never,
    detect: async () => descriptor.availability as never,
    health: async () => ({
      harnessId: descriptor.id, status: 'AVAILABLE', lastCheckedAt: new Date().toISOString(),
      successCount: 0, failureCount: 0, consecutiveFailures: 0,
    }) as never,
    start: async (request: never) => {
      writeFileSync(join(workspace, 'hello.txt'), 'hello\n', 'utf8');
      const req = request as { executionId: string; missionId: string; taskId: string };
      const now = new Date().toISOString();
      return {
        executionId: req.executionId,
        missionId: req.missionId,
        taskId: req.taskId,
        harnessId: descriptor.id,
        nodeId: req.taskId,
        status: 'COMPLETED',
        output: 'created hello.txt',
        artifacts: [{ path: 'hello.txt', type: 'file' }],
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

describe('EAM-P02-DEF-202: mission tasks reach a harness deterministically', () => {
  let root: string;
  let workspace: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'eamilos-dispatch-'));
    workspace = join(root, 'ws');
    mkdirSync(workspace, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const missionWithTask = (): { missions: MissionEngine; missionId: string; taskId: string } => {
    const missions = new MissionEngine();
    const mission = missions.createMission({ goal: 'create hello.txt', workingDir: workspace });
    const task = missions.addTask(mission.id, {
      title: 'write hello.txt',
      description: 'Create hello.txt containing hello',
      acceptanceCriteria: ['hello.txt exists'],
    });
    missions.start(mission.id);
    return { missions, missionId: mission.id, taskId: task.id };
  };

  it('dispatches a READY task to an available harness without any intelligence provider', async () => {
    const { missions, missionId } = missionWithTask();
    const dispatcher = new MissionTaskDispatcher(
      missions, registryWith(syntheticAdapter(workspace)), new CoordinationEngine(missions));

    const result = await dispatcher.dispatchReadyTasks(missionId);

    expect(result.anyAttempted).toBe(true);
    expect(result.blocked).toBe(false);
    expect(result.tasks).toHaveLength(1);
    // `anyCompleted` means the harness reported COMPLETED for the attempt. It is
    // NOT mission completion: the task is parked at VALIDATING and still needs
    // verification before anyone may call it done.
    expect(result.anyCompleted).toBe(true);
  });

  it('actually executes: the harness ran and the workspace changed', async () => {
    const { missions, missionId } = missionWithTask();
    const dispatcher = new MissionTaskDispatcher(
      missions, registryWith(syntheticAdapter(workspace)), new CoordinationEngine(missions));

    await dispatcher.dispatchReadyTasks(missionId);

    const { readFileSync } = await import('node:fs');
    expect(readFileSync(join(workspace, 'hello.txt'), 'utf8')).toBe('hello\n');
  });

  it('does NOT mark the task COMPLETED — execution success is not verified success', async () => {
    const { missions, missionId, taskId } = missionWithTask();
    const dispatcher = new MissionTaskDispatcher(
      missions, registryWith(syntheticAdapter(workspace)), new CoordinationEngine(missions));

    await dispatcher.dispatchReadyTasks(missionId);

    const task = missions.snapshot(missionId).tasks.find((t) => t.id === taskId);
    // HarnessScheduler parks a successful attempt at VALIDATING and stops, so the
    // task is never COMPLETED by execution alone. Nothing in the dispatcher may
    // promote it: that would be false completion.
    expect(task?.state).toBe('VALIDATING');
    expect(task?.state).not.toBe('COMPLETED');
  });

  it('reports an actionable blocked state when no harness is eligible, and does not spin', async () => {
    const { missions, missionId } = missionWithTask();
    // A registry with no adapters at all.
    const dispatcher = new MissionTaskDispatcher(
      missions, new HarnessRegistry(false), new CoordinationEngine(missions));

    const result = await dispatcher.runToIdle(missionId, { maxPasses: 5 });

    expect(result.finalBlocked).toBe(true);
    expect(result.blockedReason).toBeTruthy();
    // Exactly one pass: no meaningless iterations once we know nothing can run.
    expect(result.passes).toBe(1);
    expect(result.summaries[0].tasks[0].skipped).toBe('NO_ELIGIBLE_HARNESS');
  });

  it('a mission created from a goal alone has no tasks, so nothing can execute', async () => {
    // Root cause (b) of DEF-202, pinned as behaviour rather than left implicit.
    const missions = new MissionEngine();
    const mission = missions.createMission({ goal: 'write a hello world function', workingDir: workspace });
    const dispatcher = new MissionTaskDispatcher(
      missions, registryWith(syntheticAdapter(workspace)), new CoordinationEngine(missions));

    const result = await dispatcher.dispatchReadyTasks(mission.id);

    expect(missions.snapshot(mission.id).tasks).toHaveLength(0);
    expect(result.anyAttempted).toBe(false);
    expect(result.tasks).toHaveLength(0);
  });

  it('does not execute a harness whose status is AUTH_REQUIRED', async () => {
    const { missions, missionId } = missionWithTask();
    // An unauthenticated harness is reported through detect(), because
    // HarnessScheduler.execute() calls registry.refresh() and derives status from
    // detection — a status merely injected on the descriptor would be overwritten.
    const authRequired = syntheticAdapter(workspace, { unauthenticated: true });

    const dispatcher = new MissionTaskDispatcher(
      missions, registryWith(authRequired), new CoordinationEngine(missions));
    const result = await dispatcher.dispatchReadyTasks(missionId);

    expect(result.anyAttempted).toBe(false);
    expect(result.blocked).toBe(true);
  });
});
