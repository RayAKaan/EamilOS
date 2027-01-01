import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MissionEngine } from '../core/mission/MissionEngine.js';
import { MissionControl } from '../core/mission-interface/MissionControl.js';
import { HarnessRegistry } from '../core/execution/HarnessRegistry.js';
import type { HarnessAdapter } from '../core/execution/HarnessAdapter.js';

/**
 * EAM-P02 CP-03 — the user-facing path must reach verified completion.
 *
 * `MissionControl.start()` is what `eamilos run --mission` calls. Before CP-03 it
 * could dispatch work but never complete it: the task stopped at VALIDATING with
 * nothing able to move it. This test walks the whole path through that entry point.
 *
 * The harness is a synthetic fixture (see the note in MissionRuntimeDriver.test.ts);
 * real-harness verification stays founder-deferred.
 */

const NOW = () => new Date().toISOString();

function fixture(opts: { writes?: boolean } = {}): HarnessAdapter {
  const descriptor = {
    id: 'synthetic-control-fixture',
    name: 'Synthetic Control Fixture (NOT a real harness)',
    kind: 'cli',
    provider: 'synthetic',
    command: 'synthetic-control-fixture',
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
      const wanted = /write-file:([^\s]+)/.exec(req.prompt)?.[1];
      if (opts.writes !== false && wanted) {
        mkdirSync(req.workingDir, { recursive: true });
        writeFileSync(join(req.workingDir, wanted), 'hello from fixture\n', 'utf8');
      }
      const at = NOW();
      return {
        executionId: req.executionId, missionId: req.missionId, taskId: req.taskId,
        harnessId: descriptor.id, nodeId: req.taskId, status: 'COMPLETED',
        output: 'done', artifacts: [], metrics: { startedAt: at, completedAt: at, durationMs: 1 },
      } as never;
    },
    cancel: async () => undefined,
    checkpoint: async () => ({ id: 'cp' }) as never,
  } as unknown as HarnessAdapter;
}

describe('EAM-P02 CP-03: MissionControl reaches verified completion', () => {
  let root: string;
  let workspace: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'eamilos-control-'));
    workspace = join(root, 'ws');
    mkdirSync(workspace, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  /**
   * MissionControl builds its own registry lazily. To inject the fixture without
   * adding a test-only path to production code, the dispatcher's registry is
   * replaced on the instance the control creates.
   */
  const controlWith = (missions: MissionEngine, adapter?: HarnessAdapter) => {
    const control = new MissionControl(
      missions, undefined, undefined, undefined, { executeThroughHarnesses: true });
    const dispatcher = (control as unknown as { dispatcherFor: () => unknown }).dispatcherFor() as {
      scheduler: { registry: HarnessRegistry };
      missions: MissionEngine;
    };
    const registry = (dispatcher as unknown as { scheduler: { registry: HarnessRegistry } }).scheduler.registry;
    if (adapter) {
      registry.register(adapter);
      for (const descriptor of registry.list()) {
        if (descriptor.id !== adapter.descriptor.id) registry.unregister(descriptor.id);
      }
    }
    return control;
  };

  it('drives a mission from submission to verified completion', async () => {
    const missions = new MissionEngine();
    const mission = missions.createMission({ goal: 'write hello.txt', workingDir: workspace });
    missions.addTask(mission.id, {
      title: 'write hello.txt',
      description: 'Create the requested file: write-file:hello.txt',
      acceptanceCriteria: ['file_exists:hello.txt'],
    });
    missions.start(mission.id);

    const control = controlWith(missions, fixture());
    const outcome = await control.start(mission.id);

    expect(outcome.started).toBe(true);
    expect(outcome.result?.completed).toBe(true);
    expect(outcome.result?.verificationFailed).toBe(false);
    expect(outcome.result?.readiness).toBe('ALL_TASKS_VERIFIED');

    // The work is real.
    expect(existsSync(join(workspace, 'hello.txt'))).toBe(true);

    // The lifecycle is recorded step by step, not inferred from a status string.
    const outcomes = (outcome.result?.lifecycle ?? []).map((entry) => entry.outcome);
    expect(outcomes).toContain('EXECUTED_COMPLETED');
    expect(outcomes).toContain('VALIDATION_PASSED');
    expect(outcomes).toContain('VERIFIED_COMPLETE');

    // And the authoritative store agrees.
    const final = missions.snapshot(mission.id);
    expect(final.tasks[0].state).toBe('COMPLETED');
    expect(final.mission.status).toBe('completed');
    expect(final.evidence.some((e) => e.type === 'validation' && e.passed)).toBe(true);
  });

  it('reports verification failure when the harness claims success without the work', async () => {
    const missions = new MissionEngine();
    const mission = missions.createMission({ goal: 'write hello.txt', workingDir: workspace });
    missions.addTask(mission.id, {
      title: 'write hello.txt',
      description: 'Create the requested file: write-file:hello.txt',
      acceptanceCriteria: ['file_exists:hello.txt'],
    });
    missions.start(mission.id);

    // Claims COMPLETED, writes nothing.
    const control = controlWith(missions, fixture({ writes: false }));
    const outcome = await control.start(mission.id);

    expect(outcome.result?.completed).toBe(false);
    expect(outcome.result?.verificationFailed).toBe(true);
    expect(missions.snapshot(mission.id).tasks[0].state).not.toBe('COMPLETED');
    expect(missions.snapshot(mission.id).mission.status).not.toBe('completed');
  });

  it('completes every task of a multi-task mission through the same entry point', async () => {
    const missions = new MissionEngine();
    const mission = missions.createMission({ goal: 'two files', workingDir: workspace });
    for (const name of ['one.txt', 'two.txt']) {
      missions.addTask(mission.id, {
        title: name,
        description: `write-file:${name}`,
        acceptanceCriteria: [`file_exists:${name}`],
      });
    }
    missions.start(mission.id);

    const control = controlWith(missions, fixture());
    const outcome = await control.start(mission.id);

    expect(outcome.result?.completed).toBe(true);
    const states = missions.snapshot(mission.id).tasks.map((task) => task.state);
    expect(states).toEqual(['COMPLETED', 'COMPLETED']);
    expect(existsSync(join(workspace, 'one.txt'))).toBe(true);
    expect(existsSync(join(workspace, 'two.txt'))).toBe(true);
  });
});
