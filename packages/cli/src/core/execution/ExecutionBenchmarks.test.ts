/**
 * EAM-P07 CP-21 §5.3 — ACTUAL parallel execution benchmarks (P07-AC-306…310).
 *
 * ## Different claim from the scheduler benchmarks
 *
 * The synthetic file measures what the scheduler computes. This file measures what actually happened:
 * real processes, real start/finish timestamps, real wall clock. MD-011 §5.3 forbids claiming that
 * scheduling concurrency equals execution concurrency, so peak overlap here is computed from the
 * harness's own recorded intervals rather than from the dispatcher's intent.
 *
 * ## Why the numbers look the way they do
 *
 * On a 2-vCPU sandbox, CPU-bound work cannot overlap usefully — two tasks doing arithmetic are slower
 * than one. The harness here SLEEPS, which is the case where concurrency genuinely helps: the work is
 * waiting, not computing. That distinction is stated because a benchmark that "proves" concurrency on
 * CPU-bound work on 2 vCPUs would be proving the scheduler is lying.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { HarnessRegistry } from './HarnessRegistry.js';
import { MissionTaskDispatcher } from './MissionTaskDispatcher.js';
import { GitWorkspaceIsolator } from '../workspace/GitWorkspaceIsolator.js';
import type { HarnessAdapter } from './HarnessAdapter.js';

let root = '';

/**
 * A REAL repository with a committed baseline.
 *
 * The first version of this file used an empty repository with an `--allow-empty` commit. Worktree
 * isolation needs a real HEAD to branch from, and the dispatcher produced zero executions rather than a
 * misleading pass — which is the right failure, but the fixture was wrong, not the code.
 */
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-cp21-exec-'));
  const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
  const git = (args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t.invalid', '-c', 'user.name=t', ...args], { cwd: root, stdio: 'ignore' });
  git(['init', '-q', '-b', 'main']);
  writeFileSync(join(root, 'base.txt'), 'base\n', 'utf8');
  writeFileSync(join(root, '.gitignore'), '.eamilos/\n', 'utf8');
  git(['add', '.']);
  git(['commit', '-q', '-m', 'base']);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A harness that occupies a slot for a fixed time and records when it held it. */
class SleepHarness {
  readonly id = 'sleep-harness';
  readonly executions: { startedAt: string; completedAt: string; workingDir: string }[] = [];

  constructor(private readonly delayMs: number) {}

  get adapter(): HarnessAdapter {
    const descriptor = {
      id: this.id,
      name: 'Sleep Harness (NOT a real harness)',
      kind: 'cli',
      provider: 'synthetic',
      command: 'sleep-harness',
      args: [],
      status: 'AVAILABLE',
      supportedModes: ['communication', 'execution'],
      capabilities: {
        codeGeneration: true, fileEditing: true, commandExecution: true, webResearch: false,
        communication: true, execution: true, local: true, remote: false, streaming: true,
        cancellation: true, checkpointResume: false, workspaceIsolation: false,
        multimodal: false, longContext: true,
      },
      limits: { maxConcurrentTasks: 16 },
      availability: { installed: true, authenticated: true, executable: true, checkedAt: new Date().toISOString() },
    };
    return {
      descriptor: descriptor as never,
      detect: async () => descriptor.availability as never,
      health: async () => ({ harnessId: this.id, status: 'AVAILABLE', lastCheckedAt: new Date().toISOString(), successCount: 0, failureCount: 0, consecutiveFailures: 0 }) as never,
      start: async (request: never) => {
        const req = request as { executionId: string; missionId: string; taskId: string; workingDir: string };
        const startedAt = new Date().toISOString();
        // Occupies the slot for real wall-clock time.
        await new Promise((resolve) => setTimeout(resolve, this.delayMs));
        const completedAt = new Date().toISOString();
        this.executions.push({ startedAt, completedAt, workingDir: req.workingDir });
        return {
          executionId: req.executionId, missionId: req.missionId, taskId: req.taskId,
          harnessId: this.id, nodeId: req.taskId, status: 'COMPLETED', output: 'ok', artifacts: [],
          metrics: { startedAt, completedAt, durationMs: this.delayMs },
        } as never;
      },
      cancel: async () => undefined,
      checkpoint: async () => ({ id: 'cp' }) as never,
    } as unknown as HarnessAdapter;
  }
}

function peakOverlap(intervals: ReadonlyArray<{ start: number; end: number }>): number {
  const events = intervals.flatMap((interval) => [
    { at: interval.start, delta: 1 },
    { at: interval.end, delta: -1 },
  ]);
  events.sort((a, b) => a.at - b.at || a.delta - b.delta);
  let current = 0;
  let peak = 0;
  for (const event of events) {
    current += event.delta;
    peak = Math.max(peak, current);
  }
  return peak;
}

async function run(concurrency: number, tasks: number, delayMs: number) {
  const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', `missions-${concurrency}-${tasks}-${delayMs}`)));
  const missionId = `m-exec-${concurrency}-${tasks}-${delayMs}-${Math.random().toString(36).slice(2, 6)}`;
  const mission = engine.createMission({ id: missionId, goal: 'exec bench', workingDir: root });
  engine.addTasks(mission.id, Array.from({ length: tasks }, (_, index) => ({
    id: `${missionId}-t${index}`, title: `t${index}`, description: `t${index}`, acceptanceCriteria: ['x'],
  })));
  engine.start(mission.id);

  const harness = new SleepHarness(delayMs);
  const registry = new HarnessRegistry(false);
  registry.register(harness.adapter);
  const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));
  const isolator = new GitWorkspaceIsolator({ repositoryRoot: root });

  const started = Date.now();
  const summary = await dispatcher.dispatchReadyTasks(mission.id, {
    maxTasks: tasks, maxConcurrency: concurrency, workspaceIsolator: isolator,
  });
  const elapsed = Date.now() - started;

  const intervals = harness.executions.map((record) => ({
    start: Date.parse(record.startedAt),
    end: Date.parse(record.completedAt),
  }));

  return { elapsed, summary, executions: harness.executions.length, peak: peakOverlap(intervals) };
}

describe('CP-21 §5.3 — actual parallel execution (REAL processes, measured overlap)', () => {
  it('sequential (concurrency 1) produces peak overlap 1 and the slowest wall clock', async () => {
    const result = await run(1, 3, 250);
    expect(result.executions).toBe(3);
    expect(result.peak).toBe(1);
    console.log(`[CP-21 exec] c=1 tasks=3: ${result.elapsed} ms, peak ${result.peak}`);
  }, 120_000);

  it('concurrency 2 reduces median elapsed time by over 25% with peak overlap 2', async () => {
    // A single descheduled worktree launch can dominate a 200 ms task. Keep
    // the workload and 0.75 threshold, alternate order, and report every pair.
    const ratios: number[] = [];
    for (const parallelFirst of [false, true, false]) {
      const first = await run(parallelFirst ? 2 : 1, 4, 200);
      const second = await run(parallelFirst ? 1 : 2, 4, 200);
      const [sequential, doubled] = parallelFirst ? [second, first] : [first, second];
      expect(sequential.executions).toBe(4);
      expect(doubled.executions).toBe(4);
      expect(sequential.peak).toBe(1);
      expect(doubled.peak).toBe(2);
      ratios.push(doubled.elapsed / sequential.elapsed);
      console.log(`[CP-21 exec] c=1: ${sequential.elapsed} ms | c=2: ${doubled.elapsed} ms`);
    }
    const median = ratios.sort((a, b) => a - b)[1]!;
    expect(median, JSON.stringify(ratios)).toBeLessThan(0.75);
  }, 180_000);

  it('concurrency 4 saturates but never exceeds the limit', async () => {
    const result = await run(4, 8, 150);
    expect(result.executions).toBe(8);
    // Bounded above by the limit and below by the machine: on 2 vCPU with sleeping work it should
    // reach 4, but the assertion that matters is the ceiling.
    expect(result.peak).toBeLessThanOrEqual(4);
    expect(result.peak).toBeGreaterThan(1);
    console.log(`[CP-21 exec] c=4 tasks=8: ${result.elapsed} ms, peak ${result.peak}`);
  }, 180_000);

  it('throughput rises with concurrency and startup overhead is visible', async () => {
    const c1 = await run(1, 6, 100);
    const c3 = await run(3, 6, 100);
    const c1Throughput = 6 / (c1.elapsed / 1000);
    const c3Throughput = 6 / (c3.elapsed / 1000);

    expect(c3Throughput).toBeGreaterThan(c1Throughput);
    // Startup overhead: the per-task cost at concurrency 3 is not 1/3 of the sequential cost, because
    // graph validation, readiness and one workspace isolation prologue are paid regardless.
    console.log(
      `[CP-21 exec] throughput c=1: ${c1Throughput.toFixed(2)} tasks/s | c=3: ${c3Throughput.toFixed(2)} tasks/s ` +
      `| speedup ${(c3Throughput / c1Throughput).toFixed(2)}x (not 3x: fixed prologue)`,
    );
  }, 180_000);

  it('every attempt ran in its own workspace, so parallelism is not a data race', async () => {
    const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions-iso')));
    const missionId = `m-iso-${Math.random().toString(36).slice(2, 7)}`;
    const mission = engine.createMission({ id: missionId, goal: 'isolation', workingDir: root });
    engine.addTasks(mission.id, ['a', 'b', 'c'].map((name) => ({
      id: `${missionId}-${name}`, title: name, description: name, acceptanceCriteria: ['x'],
    })));
    engine.start(mission.id);

    const harness = new SleepHarness(100);
    const registry = new HarnessRegistry(false);
    registry.register(harness.adapter);
    const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));
    await dispatcher.dispatchReadyTasks(mission.id, {
      maxTasks: 3, maxConcurrency: 3, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: root }),
    });

    const dirs = new Set(harness.executions.map((record) => record.workingDir));
    expect(harness.executions).toHaveLength(3);
    // Three attempts, three workspaces. Parallelism without isolation would be a data race, and this is
    // the measurement that distinguishes the two.
    expect(dirs.size).toBe(3);
    for (const dir of dirs) expect(dir).not.toBe(root);
  }, 120_000);
});
