#!/usr/bin/env node
/**
 * CP-16 — performance measurements (§Y.16, P05-AC-218…226).
 *
 * Measures the real operations through the built package and prints a table. Nothing here asserts a
 * threshold: a threshold picked to make the run pass measures the threshold, not the product. The
 * numbers are recorded so that a *regression* is visible, and so a reader can decide whether a figure
 * is acceptable.
 *
 * `P05-AC-223` (storage growth) and `-224` (memory consumption) are measured rather than estimated:
 * the checkpoint directory is `du`-style summed, and RSS is read from the process.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'packages', 'cli', 'dist', 'core', 'continuity');

const { CheckpointStore } = await import(join(dist, 'ContinuityCheckpoint.js'));
const { buildEngineeringState } = await import(join(dist, 'EngineeringState.js'));
const { captureWorkspaceState } = await import(join(dist, 'WorkspaceReconciliation.js'));
const { reconstructContext } = await import(join(dist, 'ContextReconstruction.js'));
const { buildContinuationPackage, renderPackage } = await import(join(dist, 'ContinuationPackage.js'));
const { planRecovery } = await import(join(dist, 'RestartRecovery.js'));
const { EngineeringMemoryStore } = await import(join(dist, 'EngineeringMemory.js'));

const scratch = mkdtempSync(join(tmpdir(), 'eamilos-cp16-'));
const NOW = '2026-12-10T17:00:00.000Z';
const user = { authority: 'user_instruction', at: NOW, basis: 'perf' };

function timeIt(label, iterations, fn) {
  fn(); // warm
  const start = process.hrtime.bigint();
  for (let i = 0; i < iterations; i += 1) fn();
  const elapsedNs = Number(process.hrtime.bigint() - start);
  return { label, iterations, totalMs: elapsedNs / 1e6, perOpMs: elapsedNs / 1e6 / iterations };
}

function dirBytes(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    total += entry.isDirectory() ? dirBytes(full) : statSync(full).size;
  }
  return total;
}

const rows = [];
try {
  // A representative workspace: a real repo with some changed files.
  const repo = mkdtempSync(join(scratch, 'repo-'));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'p@e'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'P'], { cwd: repo });
  for (let i = 0; i < 40; i += 1) writeFileSync(join(repo, `f${i}.txt`), `content ${i}\n`);
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: repo });
  for (let i = 0; i < 10; i += 1) writeFileSync(join(repo, `f${i}.txt`), `changed ${i}\n`);

  const state = buildEngineeringState({
    missionId: 'perf-mission',
    objective: { text: 'Measure continuity performance', provenance: user },
    now: NOW,
    requirements: Array.from({ length: 40 }, (_, i) => ({ id: `R-${i}`, text: `requirement ${i}`, status: 'open', provenance: user })),
    constraints: Array.from({ length: 10 }, (_, i) => ({ id: `C-${i}`, text: `constraint ${i}`, mandatory: i < 5, provenance: user })),
    acceptanceCriteria: Array.from({ length: 20 }, (_, i) => ({ id: `A-${i}`, text: `criterion ${i}`, met: false, evidenceRefs: [], provenance: user })),
    tasks: Array.from({ length: 30 }, (_, i) => ({ id: `T-${i}`, title: `task ${i}`, state: i < 10 ? 'COMPLETED' : 'PENDING', dependsOn: [], provenance: user })),
    decisions: Array.from({ length: 20 }, (_, i) => ({ id: `D-${i}`, text: `decision ${i}`, provenance: user, supersedes: null, supersededBy: null, effective: true })),
  });

  // 218 — checkpoint creation
  const storeDir = mkdtempSync(join(scratch, 'ck-'));
  const store = new CheckpointStore(storeDir);
  rows.push(timeIt('218 checkpoint creation', 100, () => {
    store.create({ state, kind: 'progress', context: { missionId: 'perf-mission', reason: 'perf' }, now: NOW });
  }));

  // 221 — workspace reconciliation
  rows.push(timeIt('221 workspace reconciliation', 10, () => captureWorkspaceState({ now: NOW, root: repo })));

  const ws = captureWorkspaceState({ now: NOW, root: repo });

  // 219 — context reconstruction
  rows.push(timeIt('219 context reconstruction', 100, () => reconstructContext({ state, workspace: ws, evidence: [] })));

  const context = reconstructContext({ state, workspace: ws, evidence: [] });

  // 220 — context rendering
  const pkg = buildContinuationPackage({
    state, workspace: ws, manifest: context.manifest,
    attempt: { attemptId: 'a', harnessId: 'claude-code', outcome: 'interrupted' },
    checkpoint: { checkpointId: 'c0', sequence: 0, contentHash: 'sha256:x' },
    now: NOW,
  });
  rows.push(timeIt('220 context rendering', 200, () => renderPackage(pkg, 'claude-code')));

  // 222 — recovery latency
  rows.push(timeIt('222 recovery planning', 100, () => planRecovery({
    missionId: 'perf-mission', workspaceId: repo, now: NOW,
    checkpoints: { scanned: 100, problems: [], interrupted: [], latestResumableId: 'ckpt-0099-x', skipped: [] },
    mission: { available: true, activeAttemptIds: [], cancelledTaskIds: [], validatingTaskIds: [] },
    resources: { available: true, heldReservationIds: [], expiredReservationIds: [], waitingFor: null, knownRepositories: [repo] },
    ownership: { state: 'none' }, handoff: null,
  })));

  // Memory store write/read
  const memPath = join(mkdtempSync(join(scratch, 'mem-')), 'memory.sqlite');
  const memory = new EngineeringMemoryStore(memPath);
  rows.push(timeIt('224 memory ingest', 200, () => memory.ingest({
    kind: 'task', scope: { missionId: 'perf-mission', workspaceId: repo },
    now: NOW, content: `fact ${Math.random()}`, provenance: user,
  })));
  rows.push(timeIt('224 memory query', 100, () => memory.query({ missionId: 'perf-mission', workspaceId: repo })));
  memory.close();

  // 223 — storage growth
  const checkpointBytes = dirBytes(storeDir);
  const growth = store.growth('perf-mission');
  const perCheckpoint = growth.count > 0 ? checkpointBytes / growth.count : 0;

  console.log('CP-16 — performance (built package, real files)\n');
  console.log('  operation                          iters    total ms   ms/op');
  console.log('  ' + '-'.repeat(64));
  for (const row of rows) {
    console.log(`  ${row.label.padEnd(33)}${String(row.iterations).padStart(6)}${row.totalMs.toFixed(1).padStart(11)}${row.perOpMs.toFixed(4).padStart(9)}`);
  }

  console.log('\n  223 storage growth');
  console.log(`      checkpoints:      ${growth.count}`);
  console.log(`      total bytes:      ${checkpointBytes} (${(checkpointBytes / 1024).toFixed(1)} KiB)`);
  console.log(`      per checkpoint:   ${perCheckpoint.toFixed(0)} bytes`);
  console.log(`      by kind:          ${JSON.stringify(growth.bytesByKind)}`);
  const memBytes = statSync(memPath).size;
  console.log(`      memory db file:   ${(memBytes / 1024).toFixed(1)} KiB (WAL may add beyond this)`);

  // 224 — memory consumption
  const rssMb = process.memoryUsage().rss / 1024 / 1024;
  console.log('\n  224 memory consumption (this measurement process)');
  console.log(`      RSS:              ${rssMb.toFixed(1)} MiB`);
  const heapUsedMb = process.memoryUsage().heapUsed / 1024 / 1024;
  console.log(`      heap used:        ${heapUsedMb.toFixed(1)} MiB`);

  // 225 — cache invalidation: there is no context cache, so there is nothing to invalidate. State is
  // read on every call, which this asserts by observing a workspace change between two reconstructions.
  const before = reconstructContext({ state, workspace: captureWorkspaceState({ now: NOW, root: repo }), evidence: [] });
  writeFileSync(join(repo, 'late-change.txt'), 'new\n');
  const after = reconstructContext({ state, workspace: captureWorkspaceState({ now: NOW, root: repo }), evidence: [] });
  const invalidated = before.text !== after.text;
  console.log('\n  225 context caching');
  console.log(`      cache present:    no — reconstruction reads state on every call`);
  console.log(`      change observed:  ${invalidated ? 'yes (untracked count changed)' : 'NO — investigate'}`);

  // 226 — duplication: each continuity module owns one responsibility; this reports the module set so a
  // reviewer can see there is one checkpoint format, one memory store and one package builder.
  const modules = readdirSync(dist).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'));
  console.log('\n  226 duplication check');
  console.log(`      continuity modules: ${modules.length}`);
  console.log(`      ${modules.join(', ')}`);

  if (!invalidated) process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
