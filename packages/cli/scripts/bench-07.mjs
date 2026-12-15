#!/usr/bin/env node
/**
 * EAM-P07 MD-012 Workstream K — standalone CPU/memory benchmark (P07-AC-308, P07-AC-310).
 *
 * ## Why this exists as a separate process
 *
 * Inside Vitest, `heapUsed` deltas read 0.000 MB because vitest's environment holds references and its
 * worker has no `--expose-gc`. That made the in-suite measurement unusable, and the previous report
 * correctly refused to assert on it — but refusing to assert is not measuring. This runs as its own
 * process with `--expose-gc` so garbage collection can be forced and the retained cost is real.
 *
 * ## What is measured and what is NOT
 *
 * - Retained heap of a mission, with the snapshot held so it cannot be collected before reading.
 * - CPU time via `process.cpuUsage()`, which measures THIS process.
 * - RSS, which includes the whole node runtime and is therefore a coarse number.
 * - NOT measured: per-child-process memory (children are separate and not sampled here), asymptotic
 *   complexity inferred from two points (a growth RATIO is reported, not a complexity class).
 *
 * Usage: node scripts/bench-07.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const { MissionEngine } = await import('../dist/core/mission/MissionEngine.js');
const { MissionStore } = await import('../dist/core/mission/MissionStore.js');

const gc = globalThis.gc ?? (() => {});
const hasGc = typeof globalThis.gc === 'function';

const root = mkdtempSync(join(tmpdir(), 'eam-bench07-'));
const heapMb = () => process.memoryUsage().heapUsed / 1024 / 1024;
const rssMb = () => process.memoryUsage().rss / 1024 / 1024;

function cpuMs() {
  const usage = process.cpuUsage();
  return (usage.user + usage.system) / 1000;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Cost of ONE retained mission of `taskCount` tasks, measured as the marginal difference between two
 * retained missions of the same size. The first build of any size in a fresh process is dominated by
 * one-off allocation, so a single before/after reading overstates it.
 */
function measureRetained(engine, taskCount, tag) {
  const build = (index) => {
    const missionId = `m-${tag}-${taskCount}-${index}`;
    const mission = engine.createMission({ id: missionId, goal: 'bench', workingDir: root });
    engine.addTasks(
      mission.id,
      Array.from({ length: taskCount }, (_, i) => ({
        id: `${missionId}-t${i}`,
        title: `t${i}`,
        description: `t${i}`,
        acceptanceCriteria: ['x'],
      })),
    );
    return engine.load(missionId);
  };

  const held = [];
  held.push(build(0));
  gc();
  const afterFirst = heapMb();
  held.push(build(1));
  gc();
  const afterSecond = heapMb();

  const marginalMb = Math.max(0, afterSecond - afterFirst);
  return { held, marginalMb, perTaskKb: (marginalMb * 1024) / taskCount };
}

const results = { environment: {}, retention: [], timing: [], cpu: [] };

results.environment = {
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  cpus: (await import('node:os')).cpus().length,
  totalMemMb: Math.round((await import('node:os')).totalmem() / 1024 / 1024),
  exposeGc: hasGc,
  measuredAt: new Date().toISOString(),
};

const engine = new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions')));
const allHeld = [];

// --- retention across scale -------------------------------------------------------------------------
for (const taskCount of [10, 100, 1000, 2000]) {
  const r = measureRetained(engine, taskCount, 'ret');
  allHeld.push(...r.held);
  results.retention.push({
    tasks: taskCount,
    marginalMb: Number(r.marginalMb.toFixed(4)),
    perTaskKb: Number(r.perTaskKb.toFixed(3)),
  });
}

// --- timing: build + persist, median of 5 -----------------------------------------------------------
for (const taskCount of [10, 100, 1000, 2000]) {
  const samples = [];
  for (let run = 0; run < 5; run += 1) {
    const missionId = `m-time-${taskCount}-${run}`;
    gc();
    const t0 = performance.now();
    const mission = engine.createMission({ id: missionId, goal: 'bench', workingDir: root });
    engine.addTasks(
      mission.id,
      Array.from({ length: taskCount }, (_, i) => ({
        id: `${missionId}-t${i}`,
        title: `t${i}`,
        description: `t${i}`,
        acceptanceCriteria: ['x'],
      })),
    );
    samples.push(performance.now() - t0);
  }
  results.timing.push({ tasks: taskCount, medianMs: Number(median(samples).toFixed(3)) });
}

// --- CPU time for one 1000-task build ---------------------------------------------------------------
{
  const before = cpuMs();
  const missionId = 'm-cpu-1000';
  const mission = engine.createMission({ id: missionId, goal: 'bench', workingDir: root });
  engine.addTasks(
    mission.id,
    Array.from({ length: 1000 }, (_, i) => ({
      id: `${missionId}-t${i}`,
      title: `t${i}`,
      description: `t${i}`,
      acceptanceCriteria: ['x'],
    })),
  );
  engine.load(missionId);
  results.cpu.push({ work: 'build+load 1000 tasks', cpuMs: Number((cpuMs() - before).toFixed(2)) });
}

results.memory = {
  heapMb: Number(heapMb().toFixed(2)),
  rssMb: Number(rssMb().toFixed(2)),
  retainedMissions: allHeld.length,
};

// --- storage growth (P07-AC-310) --------------------------------------------------------------------
{
  const { execFileSync: exec } = await import('node:child_process');
  const stateDir = join(root, '.eamilos', 'missions');
  const bytes = Number(exec('du', ['-sb', stateDir], { encoding: 'utf8' }).split('\t')[0]);
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(stateDir).filter((name) => name.endsWith('.json'));
  results.storage = {
    missionFiles: files.length,
    totalBytes: bytes,
    bytesPerMission: files.length === 0 ? 0 : Math.round(bytes / files.length),
    duplicatesDetected: 'not measured (content hashing across missions not performed)',
  };
}

// --- growth ratios (reported as RATIOS, never as complexity classes) ---------------------------------
{
  const byTasks = Object.fromEntries(results.timing.map((row) => [row.tasks, row.medianMs]));
  results.growth = {
    '10->100': Number((byTasks[100] / byTasks[10]).toFixed(2)),
    '100->1000': Number((byTasks[1000] / byTasks[100]).toFixed(2)),
    '1000->2000': Number((byTasks[2000] / byTasks[1000]).toFixed(2)),
    note:
      'A ratio compares two points. Linear work shows a ratio near the task ratio (10x). ' +
      'Reporting a ratio is not reporting asymptotic complexity.',
  };
}

console.log(JSON.stringify(results, null, 2));

rmSync(root, { recursive: true, force: true });
