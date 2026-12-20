/**
 * EAM-P07 CP-19 — the production CLI's execution view.
 *
 * ## Why this test drives the real binary
 *
 * P07-AC-285 says production interface behaviour must be exercised "beyond reducer-only tests". A test
 * that imports `buildExecutionView` and calls it proves the function works and proves nothing about
 * whether an operator can see anything. So these tests invoke the built CLI as a subprocess, against a
 * real mission in a real state directory, and read what it printed.
 *
 * The CLI is run from the committed source through esbuild — the D-25 lesson: a test that spawns
 * `dist/` passes locally after a build and fails on a clean clone.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

import * as esbuild from 'esbuild';

import { OwnershipRegistry } from '../core/distributed/FencedOwnership.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const short = Math.random().toString(36).slice(2, 8);
let root = '';
let cliPath = '';
let bundleDir = '';

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-cp19-${short}-`));
  // The bundle must live INSIDE the package: `src/index.ts` reads `../package.json` from its own
  // directory. A bundle in /tmp resolves that to /package.json and dies at startup — which is how
  // this test first failed, and the same layout constraint `dist/` obeys.
  bundleDir = join(process.cwd(), '.cp19-test-bin');
  mkdirSync(bundleDir, { recursive: true });
  cliPath = join(bundleDir, 'index.mjs');
  await esbuild.build({
    entryPoints: [join(process.cwd(), 'src', 'index.ts')],
    outfile: cliPath,
    bundle: true,
    platform: 'node',
    format: 'esm',
    // node-pty is a native addon: bundling it breaks the `.node` lookup, and the CLI must be runnable
    // without it because the tested subcommands never open a PTY.
    external: ['node:*', 'node-pty'],
    logLevel: 'silent',
    banner: {
      js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
    },
  });
}, 120_000);

afterAll(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true });
  if (bundleDir !== '') rmSync(bundleDir, { recursive: true, force: true });
});

/** Run the CLI with an isolated state root, so tests never touch the developer's real state. */
function runCli(args: readonly string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    encoding: 'utf8',
    env: { ...process.env, EAMILOS_STATE_DIR: join(root, 'state'), ...env },
    // `mission run` performs harness discovery and startup recovery; on 2-vCPU CI runners it
    // exceeded 60s (spawnSync ETIMEDOUT). The bound only stops a genuine hang.
    timeout: 180_000,
  });
}

function gitInit(dir: string): void {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['-c', 'user.email=t@t.invalid', '-c', 'user.name=t', 'commit', '--allow-empty', '-m', 'init'], {
    cwd: dir,
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.invalid' },
  });
}

describe('CP-19 — the production CLI exposes execution state', () => {
  it('P07-AC-273/P07-AC-274/P07-AC-275: status shows per-task readiness and the operator view, not only counts', () => {
    const project = join(root, 'project');
    gitInit(project);

    const created = runCli(['mission', 'create', 'exercise the operator view', '--dir', project, '--json']);
    expect(created.status).toBe(0);
    const mission = JSON.parse(created.stdout) as { id: string };
    expect(mission.id).toBeTruthy();
    const missionId = mission.id;

    const status = runCli(['mission', 'status', missionId, '--json']);
    expect(status.status).toBe(0);
    // The concurrency limit in force is reported as a fact, not left for the operator to assume.
    expect(typeof (JSON.parse(status.stdout) as { execution?: unknown }).execution).toBe('object');

    const parsed = JSON.parse(status.stdout) as {
      progress: { totalTasks: number };
      execution: {
        tasks: unknown[];
        readyNow: string[];
        workers: unknown[];
        waiting: unknown[];
        unknowns: string[];
      };
    };

    // The long-standing summary is still there (backward compatible).
    expect(parsed.progress).toBeDefined();
    // And the CP-19 view is present.
    expect(parsed.execution).toBeDefined();
    expect(Array.isArray(parsed.execution.tasks)).toBe(true);
    expect(Array.isArray(parsed.execution.readyNow)).toBe(true);
    // The unknowns channel exists even when empty — that is what makes "no blockers" meaningful.
    expect(Array.isArray(parsed.execution.unknowns)).toBe(true);
  }, 120_000);

  it('P07-AC-273: the human-readable status prints an explicit Unknown section rather than silence', () => {
    const project = join(root, 'project2');
    gitInit(project);
    const created = runCli(['mission', 'create', 'human readable view', '--dir', project, '--json']);
    const mission = JSON.parse(created.stdout) as { id: string };

    // Mission 1: no workers, no ownership records, so the view must have something to be unsure about.
    const unknown = runCli(['mission', 'status', mission.id]);
    expect(unknown.status).toBe(0);
    expect(unknown.stdout).toMatch(/Unknown \([1-9]/);
    // A mission with no workers registered must SAY so: an operator cannot otherwise tell a healthy
    // idle mission from one whose workers are invisible.
    expect(unknown.stdout).toContain('no workers are registered');
    expect(unknown.stdout).toContain('Ready now:');

    // Mission 2: a registered, authorised worker and a durable ownership directory exist, so every fact
    // in the view was observed. The view must then print the explicit "none" line. This is what makes
    // the Unknown section a measurement rather than decoration.
    // Mission 2: give every fact in the view a real source — a registered, authorised worker and a
    // durable ownership record written by the production registry — so nothing is unknown.
    //
    // The lease is written with `OwnershipRegistry`, the same class the runtime uses; dispatch is
    // switched off so no external provider is involved. This fixture proves the "nothing unknown"
    // branch is REACHABLE: without it, an always-non-empty Unknown section would look correct.
    const started = runCli(
      ['mission', 'run', 'fully observable', '--dir', project, '--concurrency', '2', '--new-mission', '--json'],
      { EAMILOS_MISSION_DISPATCH: 'off' },
    );
    expect(started.status, `signal=${started.signal} error=${started.error?.message} stderr=${started.stderr}`).toBe(0);
    const secondId = (JSON.parse(started.stdout) as { mission: { id: string } }).mission.id;

    expect(runCli(['mission', 'workers', 'register', '--mission', secondId, '--task-slots', '2', '--json']).status).toBe(0);

    const snapshot = JSON.parse(
      readFileSync(join(root, 'state', 'missions', `${secondId}.json`), 'utf8'),
    ) as { tasks?: { id: string }[]; mission?: { taskIds?: string[] } };
    const taskId = snapshot.tasks?.[0]?.id;
    expect(taskId).toBeTruthy();

    const ownership = new OwnershipRegistry({ stateDir: join(root, 'state', 'ownership') });
    const acquired = ownership.acquire({
      taskId: taskId!,
      ownerId: `local-${hostname()}`,
      ownerIncarnationId: 'fixture-incarnation',
      ttlMs: 600_000,
    });
    expect(acquired.ok).toBe(true);
    expect(existsSync(join(root, 'state', 'ownership'))).toBe(true);

    const known = runCli(['mission', 'status', secondId]);
    expect(known.status).toBe(0);
    // Every fact was observable, so the view must say so explicitly rather than staying silent.
    expect(known.stdout).toContain('Unknown: none — every fact in this view was observed');
    // And the lease it read is attributed to the worker, proving the record was actually consulted.
    expect(known.stdout).toContain(`local-${hostname()}`);
  }, 120_000);

  it('P07-AC-271/P07-AC-272: run exposes concurrency policy and rejects a nonsensical value honestly', () => {
    const help = runCli(['mission', 'run', '--help']);
    expect(help.status).toBe(0);
    // The policy options are reachable from the production entry point.
    expect(help.stdout).toContain('--concurrency');
    expect(help.stdout).toContain('--autonomy');

    const project = join(root, 'project3');
    gitInit(project);
    const bad = runCli(['mission', 'run', 'x', '--dir', project, '--concurrency', 'not-a-number', '--json']);
    // It must refuse rather than clamp silently: a clamped value is a value the operator did not ask
    // for, reported as if it were. It must also refuse WITHOUT starting anything.
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('--concurrency must be a positive whole number');
    expect(bad.stderr).toContain('Nothing was started');

    // And zero/negative are refused on the same path.
    expect(runCli(['mission', 'run', 'x', '--dir', project, '--concurrency', '0', '--json']).status).toBe(2);

    /**
     * The flag must be APPLIED, not merely accepted. A valid value is echoed back in the JSON result;
     * the pre-CP-19 state (flag declared, never read) fails here because the field was absent.
     */
    const applied = runCli([
      'mission', 'run', 'concurrency applied', '--dir', project,
      // 7, not 3: 3 is the mission schema's default, so asking for 3 would pass whether the option was
      // read or ignored. The first version of this test made exactly that mistake and a counterfactual
      // caught it.
      '--concurrency', '7', '--new-mission', '--json',
    ], { EAMILOS_MISSION_DISPATCH: 'off' });
    // The option must be APPLIED and DURABLE, not merely parsed. Asserted on the mission record in the
    // state directory, because an in-memory value would satisfy a JSON echo and nothing else.
    expect(applied.status, `signal=${applied.signal} error=${applied.error?.message} stderr=${applied.stderr}`).toBe(0);
    const appliedBody = JSON.parse(applied.stdout) as { mission: { id: string; constraints: { maxConcurrentTasks: number } }; concurrency: number };
    expect(appliedBody.concurrency).toBe(7);
    expect(appliedBody.mission.constraints.maxConcurrentTasks).toBe(7);

    const record = JSON.parse(
      readFileSync(join(root, 'state', 'missions', `${appliedBody.mission.id}.json`), 'utf8'),
    ) as { mission?: { constraints: { maxConcurrentTasks: number } }; constraints?: { maxConcurrentTasks: number } };
    const persisted = record.mission ?? record;
    expect(persisted.constraints?.maxConcurrentTasks).toBe(7);
  }, 120_000);

  it('P07-AC-279/P07-AC-280: recording a terminal association launches nothing and is reported by `terminals`', () => {
    const project = join(root, 'project4');
    gitInit(project);
    const created = runCli(['mission', 'create', 'terminal association', '--dir', project, '--json']);
    const mission = JSON.parse(created.stdout) as { id: string };

    // The association store validates against the REAL mission, so the test must use a real task.
    // (Before CP-19 §3.1 it accepted any string — which was the defect.)
    //
    // `mission.taskIds` on the create response is empty: tasks are recorded in the snapshot's `tasks`
    // array, which `mission status --json` exposes. Read them from there rather than assuming.
    const status = JSON.parse(runCli(['mission', 'status', mission.id, '--json']).stdout) as {
      execution: { tasks: { taskId: string }[] };
    };
    const taskId = status.execution.tasks[0]?.taskId;
    expect(taskId).toBeTruthy();

    // Before: no associations, and the command says so plainly.
    const before = runCli(['mission', 'terminals', '--mission', mission.id]);
    expect(before.status).toBe(0);
    expect(before.stdout).toContain('No terminal associations recorded');

    // Record one. This must not start a process — the command has no launch path at all.
    const recorded = runCli(['mission', 'record-terminal', mission.id, taskId!, 'attempt-1', 't7']);
    expect(recorded.status).toBe(0);
    expect(recorded.stdout).toContain('No process was launched');

    // After: the association is visible and attributable.
    const after = runCli(['mission', 'terminals', '--mission', mission.id, '--json']);
    expect(after.status).toBe(0);
    const associations = JSON.parse(after.stdout) as { taskId: string; attemptId: string; address: string }[];
    expect(associations).toHaveLength(1);
    expect(associations[0]).toMatchObject({ taskId: taskId!, attemptId: 'attempt-1', address: 't7' });
  }, 120_000);

  it('P07-AC-279: an association for a task that is not in the mission is REFUSED', () => {
    const project = join(root, 'project4b');
    gitInit(project);
    const created = runCli(['mission', 'create', 'refused association', '--dir', project, '--json']);
    const mission = JSON.parse(created.stdout) as { id: string };

    // The pre-CP-19§3.1 behaviour: this would have been written and then reported as fact.
    const refused = runCli(['mission', 'record-terminal', mission.id, 'task-fabricated', 'attempt-1', 't7']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('task_unknown');
    expect(refused.stderr).toContain('Nothing was recorded');
  }, 120_000);

  it('P07-AC-284: headless JSON remains available and parseable for every view', () => {
    const project = join(root, 'project5');
    gitInit(project);
    const created = runCli(['mission', 'create', 'headless', '--dir', project, '--json']);
    const mission = JSON.parse(created.stdout) as { id: string };

    for (const args of [
      ['mission', 'status', mission.id, '--json'],
      ['mission', 'terminals', '--mission', mission.id, '--json'],
      ['mission', 'report', mission.id, '--json'],
    ] as const) {
      const result = runCli(args);
      expect(result.status).toBe(0);
      // Machine-readable means parseable, not merely "contains braces".
      expect(() => JSON.parse(result.stdout)).not.toThrow();
    }
  }, 120_000);

  it('P07-AC-273: an unknown mission id fails rather than printing an empty success', () => {
    const result = runCli(['mission', 'status', 'mission-does-not-exist']);
    expect(result.status).not.toBe(0);
  }, 60_000);
});
