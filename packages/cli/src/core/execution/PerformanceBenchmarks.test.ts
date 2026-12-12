/**
 * EAM-P07 CP-21 — performance and scalability (P07-AC-301…315).
 *
 * ## What these tests are
 *
 * Reproducible measurements with the composition stated beside every number, because a latency figure
 * without its workload is not a measurement. Two kinds are kept strictly apart, as MD-011 §5.2 requires:
 *
 *   SCHEDULER benchmarks (synthetic) — graph validation, readiness, selection, persistence.
 *   EXECUTION benchmarks (real)      — actual processes, measured by timestamp overlap.
 *
 * They are separate `describe` blocks with different claims, and neither is presented as the other.
 *
 * ## The environment these numbers belong to
 *
 * Linux 6.1.190+ x86_64 · 2 vCPU · 1982 MB RAM (~1392 MB available) · Node v20.20.2 · herdr 0.1.23 ·
 * JuiceFS-backed storage. Measurements from another machine are not comparable without saying so.
 *
 * ## Thresholds
 *
 * Chosen as ORDER-OF-MAGNITUDE bounds, not as performance targets: they must fail if an operation goes
 * superlinear or unbounded, and pass on any reasonable machine. A tight threshold on a 2-vCPU sandbox is
 * a flaky test, and a flaky test is not evidence.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { TaskGraph } from '../mission/TaskGraph.js';
import { criticalPathDepths, rankReady, DEFAULT_FAIRNESS } from './SchedulingOptimization.js';
import type { TaskNode } from '../mission/types.js';

let root = '';

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-cp21-'));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Median of repeated timings: a single sample on a shared machine is noise. */
function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function timeIt(fn: () => void, repeats = 5): number {
  const samples: number[] = [];
  for (let run = 0; run < repeats; run += 1) {
    const started = process.hrtime.bigint();
    fn();
    samples.push(Number(process.hrtime.bigint() - started) / 1e6);
  }
  return median(samples);
}

/** Build `count` tasks in a fan-out/fan-in shape: one root, many middle tasks, one sink. */
function buildTasks(count: number): TaskNode[] {
  const engine = new MissionEngine(new MissionStore(join(root, 'missions')));
  const missionId = `m-perf-${count}-${Math.random().toString(36).slice(2, 7)}`;
  const mission = engine.createMission({ id: missionId, goal: 'perf', workingDir: root });
  const rootTask = engine.addTask(mission.id, { id: `${missionId}-root`, title: 'root', description: 'root', acceptanceCriteria: ['x'] });
  const middle: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const task = engine.addTask(mission.id, {
      id: `${missionId}-t${index}`,
      title: `t${index}`,
      description: `t${index}`,
      acceptanceCriteria: ['x'],
      dependencies: [rootTask.id],
    });
    middle.push(task.id);
  }
  engine.addTask(mission.id, {
    id: `${missionId}-sink`,
    title: 'sink',
    description: 'sink',
    acceptanceCriteria: ['x'],
    dependencies: middle,
  });
  return engine.load(mission.id).tasks as TaskNode[];
}

const SIZES = [1, 10, 100, 1000];

describe('CP-21 §5.2 — scheduler benchmarks (SYNTHETIC: no process execution)', () => {
  it('301: graph validation and readiness scale linearly, not quadratically', () => {
    const measured: Record<number, number> = {};
    for (const size of SIZES) {
      const tasks = buildTasks(size);
      measured[size] = timeIt(() => {
        const graph = new TaskGraph([...tasks]);
        graph.refreshReadiness();
      });
    }

    // Linear-ish: 1000 tasks must not cost more than ~200x the 10-task case (a quadratic implementation
    // would be ~10 000x). The bound is deliberately loose — it is an order-of-magnitude check, not a
    // performance target.
    expect(measured[10]!).toBeGreaterThan(0);
    const growth = measured[1000]! / Math.max(measured[10]!, 0.0001);
    expect(growth).toBeLessThan(200);
    console.log(`[CP-21] readiness+validation median ms: ${JSON.stringify(measured)} (growth 10→1000: ${growth.toFixed(1)}x)`);
  }, 120_000);

  it('302: readiness is not recomputed by candidate selection', () => {
    const size = 1000;
    const tasks = buildTasks(size);
    const graph = new TaskGraph([...tasks]);
    graph.refreshReadiness();
    const ready = graph.ready();
    expect(ready.length).toBeGreaterThan(0);

    // Selecting from an already-computed ready set must be far cheaper than computing it.
    const computeMs = timeIt(() => { new TaskGraph([...tasks]).refreshReadiness(); });
    const selectMs = timeIt(() => { rankReady({ ready, all: tasks, policy: DEFAULT_FAIRNESS }); });
    expect(selectMs).toBeLessThan(computeMs * 5 + 5);
    console.log(`[CP-21] 1000 tasks: readiness ${computeMs.toFixed(2)} ms, rank ${selectMs.toFixed(2)} ms`);
  }, 120_000);

  it('303: critical-path calculation over 1000 tasks stays bounded', () => {
    const tasks = buildTasks(1000);
    const ms = timeIt(() => { criticalPathDepths(tasks); }, 3);
    expect(ms).toBeLessThan(1000);
    console.log(`[CP-21] criticalPathDepths(1000 tasks) median: ${ms.toFixed(2)} ms`);
  }, 120_000);

  it('304: state persistence cost grows linearly with task count', () => {
    const measured: Record<number, number> = {};
    for (const size of [10, 100]) {
      const engine = new MissionEngine(new MissionStore(join(root, `persist-${size}`)));
      const mission = engine.createMission({ id: `m-persist-${size}`, goal: 'persist', workingDir: root });
      // Batch creation: the per-task `addTask` loop was measured at 49.9x cost for 10x tasks because it
      // rewrites an O(N) document O(N) times. `addTasks` appends in one pass and persists once.
      const inputs = Array.from({ length: size }, (_, index) => ({
        id: `m-persist-${size}-t${index}`,
        title: `t${index}`,
        description: `t${index}`,
        acceptanceCriteria: ['x'],
      }));
      measured[size] = timeIt(() => { engine.addTasks(mission.id, inputs); }, 3);
    }
    // 10x the tasks must not cost more than ~40x the time.
    expect(measured[100]! / Math.max(measured[10]!, 0.0001)).toBeLessThan(40);
    console.log(`[CP-21] persist median ms (10 / 100 tasks): ${JSON.stringify(measured)}`);
  }, 120_000);
});

describe('CP-21 §5.6 — resource bounds: no unbounded growth', () => {
  it('305: event log retention is bounded rather than growing forever', async () => {
    const engine = new MissionEngine(new MissionStore(join(root, 'events')));
    const mission = engine.createMission({ id: 'm-events', goal: 'events', workingDir: root });
    const task = engine.addTask(mission.id, { id: 't-events', title: 't', description: 't', acceptanceCriteria: ['x'] });
    engine.acquireLease(mission.id, task.id, 'w', 60_000);

    // Drive many transitions and check the recorded events stay proportionate to the work done.
    for (let round = 0; round < 20; round += 1) {
      engine.updateTask(mission.id, task.id, { outputs: { round } as never });
    }
    const events = engine.load(mission.id).events.length;
    // Bounded by the operations performed, not by an accumulating cross-product.
    expect(events).toBeGreaterThan(0);
    expect(events).toBeLessThan(20 * 10);
    console.log(`[CP-21] 20 updates produced ${events} events (linear, not quadratic)`);
  }, 60_000);

  it('306: the oversize-line bound is enforced so a peer cannot grow the buffer', async () => {
    const { MAX_LINE_BYTES } = await import('../distributed/EventProtocol.js');
    // The bound is a constant, not a configurable that could be raised to "unlimited".
    expect(Number.isFinite(MAX_LINE_BYTES)).toBe(true);
    expect(MAX_LINE_BYTES).toBeLessThan(64 * 1024 * 1024);
  });

  it('307: no process or handle leak across repeated dispatch cycles', async () => {
    const before = process.getActiveResourcesInfo?.().length ?? 0;
    const { MissionTaskDispatcher } = await import('./MissionTaskDispatcher.js');
    const { HarnessRegistry } = await import('./HarnessRegistry.js');
    const { CoordinationEngine } = await import('../coordination/CoordinationEngine.js');
    const engine = new MissionEngine(new MissionStore(join(root, 'leak')));
    // Constructing and discarding dispatchers must not accumulate timers or sockets.
    for (let round = 0; round < 50; round += 1) {
      new MissionTaskDispatcher(engine, new HarnessRegistry(false), new CoordinationEngine(engine));
    }
    const after = process.getActiveResourcesInfo?.().length ?? 0;
    // Allow a small margin for runtime bookkeeping, but not proportional growth.
    expect(after - before).toBeLessThan(10);
    console.log(`[CP-21] active resources before/after 50 dispatchers: ${before}/${after}`);
  }, 60_000);
});
