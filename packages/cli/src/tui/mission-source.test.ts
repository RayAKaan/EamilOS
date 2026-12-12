/**
 * EAM-P07 CP-19 §3.3 — the TUI reads the same authoritative state as the CLI.
 *
 * ## Why this test compares two independent paths
 *
 * The directive is explicit that TUI requirements must not be called PASS merely because a shared view
 * module exists. So this does not assert that `loadMissionProjection` returns something plausible — it
 * runs the **real CLI** against the same state directory and compares the two answers task by task. A
 * shared module that is wired into neither surface, or wired differently, fails here.
 *
 * The second thing it pins down is the defect the TUI had before: `SESSION_STARTED` invented
 * `mission-<timestamp>` and `task-<timestamp>` identifiers that exist nowhere. A mission the store does
 * not contain must not appear.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MissionEngine } from '../core/mission/MissionEngine.js';
import { MissionStore } from '../core/mission/MissionStore.js';
import { loadMissionProjection } from './mission-source.js';

let root = '';
let stateDir = '';
let bundleDir = '';
let cliPath = '';

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-cp19-tui-'));
  stateDir = join(root, 'state');
  // The bundle must sit inside the package so `src/index.ts` can resolve its own package.json.
  bundleDir = join(process.cwd(), '.cp19-tui-bin');
  mkdirSync(bundleDir, { recursive: true });
  cliPath = join(bundleDir, 'index.mjs');
  await esbuild.build({
    entryPoints: [join(process.cwd(), 'src', 'index.ts')],
    outfile: cliPath,
    bundle: true,
    platform: 'node',
    format: 'esm',
    external: ['node:*', 'node-pty'],
    logLevel: 'silent',
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
}, 120_000);

afterAll(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true });
  if (bundleDir !== '') rmSync(bundleDir, { recursive: true, force: true });
});

function runCli(args: readonly string[]) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    encoding: 'utf8',
    env: { ...process.env, EAMILOS_STATE_DIR: stateDir },
    timeout: 60_000,
  });
}

/** Build a mission with a dependency chain directly through the authoritative store, once. */
function seedMission(): { missionId: string; taskIds: string[] } {
  const engine = new MissionEngine(new MissionStore(join(stateDir, 'missions')));
  const existing = (() => {
    try {
      return engine.load('m-tui-parity');
    } catch {
      return undefined;
    }
  })();
  if (existing !== undefined) {
    return { missionId: existing.mission.id, taskIds: existing.tasks.map((task) => task.id) };
  }
  const mission = engine.createMission({ id: 'm-tui-parity', goal: 'parity fixture', workingDir: root });
  const first = engine.addTask(mission.id, { id: 't-first', title: 'first', description: 'first', acceptanceCriteria: ['x'], priority: 'HIGH' });
  const second = engine.addTask(mission.id, { id: 't-second', title: 'second', description: 'second', acceptanceCriteria: ['x'], dependencies: [first.id] });
  return { missionId: mission.id, taskIds: [first.id, second.id] };
}

describe('CP-19 §3.3 — TUI and CLI report the same authoritative mission', () => {
  it('reads the real store rather than an invented mission', () => {
    const { missionId, taskIds } = seedMission();
    const projection = loadMissionProjection({ stateDir, missionId });

    expect(projection.found).toBe(true);
    expect(projection.missionId).toBe(missionId);
    expect(projection.data.tasks.map((task) => task.id).sort()).toEqual([...taskIds].sort());
    // Readiness comes from the mission's own graph: the dependent task is not ready.
    expect(projection.readyNow).toEqual(['t-first']);
  });

  it('agrees with the CLI task-by-task on the same state directory', () => {
    seedMission();
    const projection = loadMissionProjection({ stateDir, missionId: 'm-tui-parity' });

    const cliResult = runCli(['mission', 'status', 'm-tui-parity', '--json']);
    expect(cliResult.status).toBe(0);
    const cli = JSON.parse(cliResult.stdout) as {
      progress: { totalTasks: number; readyTasks: number };
      execution: { tasks: { taskId: string; state: string }[]; readyNow: string[] };
    };

    // Same number of tasks, same identities, same readiness — from two separate processes.
    expect(projection.data.tasks).toHaveLength(cli.progress.totalTasks);
    expect(projection.data.tasks.map((task) => task.id).sort()).toEqual(
      cli.execution.tasks.map((task) => task.taskId).sort(),
    );
    expect([...projection.readyNow].sort()).toEqual([...cli.execution.readyNow].sort());
  });

  it('maps the mission state onto the TUI vocabulary without smoothing over disagreement', () => {
    seedMission();
    const projection = loadMissionProjection({ stateDir, missionId: 'm-tui-parity' });
    const byId = new Map(projection.data.tasks.map((task) => [task.id, task]));
    expect(byId.get('t-first')!.status).toBe('ready');
    // The dependent task is READY in the mission's own state machine only once its dependency
    // completes; here it is not, and the TUI must show it as blocked rather than ready.
    expect(byId.get('t-second')!.status).toBe('blocked');
    expect(byId.get('t-second')!.dependsOn).toEqual(['t-first']);
  });

  it('reports an unreadable or absent store instead of drawing an empty mission', () => {
    const absent = loadMissionProjection({ stateDir: join(root, 'no-such-state') });
    expect(absent.found).toBe(false);
    expect(absent.reason).toMatch(/no mission store/);
    expect(absent.data.tasks).toHaveLength(0);

    const missingMission = loadMissionProjection({ stateDir, missionId: 'm-does-not-exist' });
    expect(missingMission.found).toBe(false);
    // The reason names the mission: "empty" and "not found" must not look the same.
    expect(missingMission.reason).toContain('m-does-not-exist');
  });

  it('never invents identifiers that are absent from the store', () => {
    const projection = loadMissionProjection({ stateDir, missionId: 'm-tui-parity' });
    for (const task of projection.data.tasks) {
      expect(task.id).not.toMatch(/^task-\d+$/);
      expect(task.missionId).toBe('m-tui-parity');
    }
  });

  it('is reachable from the TUI command surface', async () => {
    // The command exists and asks for a store read; asserting the effect (not just the label) is what
    // distinguishes "wired" from "documented".
    const { COMMANDS } = await import('./commands/registry.js');
    const reload = COMMANDS.find((command) => command.id === 'mission.reload');
    expect(reload).toBeDefined();
    const effect = reload!.execute({ model: {} as never, query: '' });
    expect(effect).toEqual({ type: 'load-mission' });
  });
});
