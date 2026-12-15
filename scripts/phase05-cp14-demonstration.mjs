#!/usr/bin/env node
/**
 * CP-14 demonstration — continuity through the installed package (§AD.4, P05-AC-196, -197, -198…-205).
 *
 * This runs the **built** CLI (`dist/index.js`), not the sources, because §AD.4 is explicit: completion
 * is integrated behaviour through the installed package. A unit test on `registerContinuityCommand`
 * would prove the function exists; this proves `eamilos continuity …` works.
 *
 * No harness is installed or authenticated (§C.1/F-02). Every checkpoint here is created by the
 * product's own code paths through `SessionContinuity`, and the CLI reads them back.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cliEntry = join(here, '..', 'packages', 'cli', 'dist', 'index.js');

let passed = 0;
let failed = 0;
const record = (name, ok, detail = '') => {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};

function run(args, cwd) {
  try {
    const stdout = execFileSync('node', [cliEntry, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, stdout };
  } catch (error) {
    return { code: error.status ?? 1, stdout: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

const workspace = mkdtempSync(join(tmpdir(), 'eamilos-cp14-'));
try {
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: workspace });
  execFileSync('git', ['config', 'user.email', 'demo@eamilos.local'], { cwd: workspace });
  execFileSync('git', ['config', 'user.name', 'Demo'], { cwd: workspace });
  writeFileSync(join(workspace, 'README.md'), '# demo\n');
  execFileSync('git', ['add', '-A'], { cwd: workspace });
  execFileSync('git', ['commit', '-q', '-m', 'initial'], { cwd: workspace });

  console.log('CP-14 — continuity through the installed package\n');

  // --- 196: reachable through direct execution.
  const help = run(['continuity', '--help'], workspace);
  record('196 continuity is reachable as a CLI command', help.code === 0 && /checkpoints/i.test(help.stdout), help.stdout.slice(0, 120));

  // --- With no state, the commands say so rather than fabricating a view.
  const coldCheckpoints = run(['continuity', 'checkpoints', '--mission', 'm1'], workspace);
  record('199 with no .eamilos, inspection says nothing is recorded', coldCheckpoints.code === 0 && /nothing recorded/i.test(coldCheckpoints.stdout), coldCheckpoints.stdout.slice(0, 160));

  // --- Create real checkpoints through the product's own continuity layer.
  const { SessionContinuity } = await import(join(here, '..', 'packages', 'cli', 'dist', 'core', 'continuity', 'SessionContinuity.js'));
  const layer = new SessionContinuity({
    missionId: 'm1',
    workspaceId: workspace,
    attemptId: 'attempt-demo-1',
    harnessId: 'controlled-process',
    stateDir: join(workspace, '.eamilos'),
  });
  const began = layer.beginRun('demonstrate continuity through the CLI', [
    { id: 't1', title: 'capture', state: 'CHECKPOINTED' },
    { id: 't2', title: 'hand off', state: 'RUNNING' },
  ]);
  layer.endRun({ success: false, tasks: [{ id: 't1', title: 'capture', state: 'COMPLETED' }], summary: 'interrupted by the demonstration', error: 'controlled interruption' }, began.resumed);
  layer.dispose();

  record('198 checkpoints were produced by the product, not by the demonstration', began.openingCheckpoint !== null && began.gaps.length === 0);

  // --- 199: checkpoint inspection reads them back from disk.
  const listed = run(['continuity', 'checkpoints', '--mission', 'm1'], workspace);
  record('199 checkpoint inspection lists them', listed.code === 0 && /ckpt-/.test(listed.stdout) && /verified/i.test(listed.stdout), listed.stdout.slice(0, 200));

  const listedJson = run(['continuity', 'checkpoints', '--mission', 'm1', '--json'], workspace);
  let parsed = null;
  try { parsed = JSON.parse(listedJson.stdout); } catch { /* handled below */ }
  record('199 machine-readable inspection is valid JSON with integrity fields', parsed !== null && Array.isArray(parsed.checkpoints) && parsed.checkpoints.every((c) => typeof c.integrityVerified === 'boolean'));

  // --- 200: recovery inspection produces a plan without acting.
  const recovery = run(['continuity', 'recover', '--mission', 'm1'], workspace);
  record('200 recovery inspection produces a plan', recovery.code === 0 && /Recovery plan/.test(recovery.stdout) && /may continue/.test(recovery.stdout), recovery.stdout.slice(0, 200));
  record('200 recovery inspection states it does not resume anything', /does not resume anything/i.test(recovery.stdout));

  // --- 198: workspace inspection reports actual state.
  writeFileSync(join(workspace, 'uncommitted.txt'), 'dirty\n');
  const ws = run(['continuity', 'workspace'], workspace);
  record('198 workspace inspection reports the real branch and HEAD', /branch:\s+main/.test(ws.stdout) && /cleanliness:\s+dirty/.test(ws.stdout));
  record('198 workspace inspection lists the untracked change', /uncommitted\.txt/.test(ws.stdout));

  // --- 202/203: explanations and human intervention — the plan names blocking conditions.
  const recoverJson = run(['continuity', 'recover', '--mission', 'm1', '--json'], workspace);
  let plan = null;
  try { plan = JSON.parse(recoverJson.stdout); } catch { /* handled below */ }
  record('202 the plan explains its classification and steps', plan !== null && typeof plan.classification === 'string' && Array.isArray(plan.actions));
  record('203 the plan separates blocking steps for a human from required ones', plan !== null && plan.actions.every((a) => ['blocking', 'required', 'advisory'].includes(a.severity)));

  // --- 205: integration boundaries are documented.
  const { existsSync } = await import('node:fs');
  const matrix = join(here, '..', 'docs', 'programme', 'phase-05', 'PRODUCTION-INTEGRATION-MATRIX.md');
  record('205 integration boundaries are documented', existsSync(matrix));

  // --- A non-repository workspace is supported, and is not reported as clean (091 through the CLI).
  const plain = mkdtempSync(join(tmpdir(), 'eamilos-cp14-plain-'));
  const plainWs = run(['continuity', 'workspace'], plain);
  record('091 a non-git workspace is supported and reported as unknown, not clean', /cleanliness:\s+unknown/.test(plainWs.stdout) && /not a git repository/.test(plainWs.stdout));
  rmSync(plain, { recursive: true, force: true });
} finally {
  rmSync(workspace, { recursive: true, force: true });
}

console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
