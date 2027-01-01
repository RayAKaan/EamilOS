/**
 * EAM-P07 CP-08 — PRODUCTION WIRING of workspace isolation (P07-AC-120).
 *
 * `GitWorkspaceIsolator.test.ts` proves isolation works when called. This proves the **production
 * dispatch path actually calls it**, which is the distinction FD-006 §7 draws between component
 * existence and product integration.
 *
 * The counterfactual is a real configuration difference: the same driver, with and without the
 * isolator, dispatching the same task. Without it the attempt runs in the shared mission directory;
 * with it, in its own worktree.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { MissionRuntimeDriver } from '../runtime/MissionRuntimeDriver.js';
import { HarnessRegistry } from '../execution/HarnessRegistry.js';
import { GitWorkspaceIsolator } from './GitWorkspaceIsolator.js';
import { ControlledHarness } from '../execution/testing/ControlledHarness.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';

function git(args: string[], cwd = root): string {
  // Windows can transiently refuse process creation under antivirus/process pressure
  // ("error launching git: Access is denied"). That is a launch failure, not a Git result.
  for (let attempt = 0; ; attempt++) {
    try {
      return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const transient = /EACCES|EPERM|EBUSY|Access is denied/i.test(message);
      if (!transient || attempt >= 6) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * (attempt + 1));
    }
  }
}

function makeEngine(name: string): MissionEngine {
  return new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions', name)));
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-isowire-${short}-`));
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'eamilos@example.invalid']);
  git(['config', 'user.name', 'EAMILOS']);
  writeFileSync(join(root, 'source.txt'), 'base\n', 'utf8');
  writeFileSync(join(root, '.gitignore'), '.eamilos/\n', 'utf8');
  git(['add', '.']);
  git(['commit', '-q', '-m', 'base']);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('CP-08 — isolation reaches the production dispatch path', () => {
  it('P07-AC-120: the attempt runs in the isolated workspace, not the shared directory', async () => {
    const missions = makeEngine('iso');
    const mission = missions.createMission({ id: `m-wire-${short}`, goal: 'isolate', workingDir: root });
    const task = missions.addTask(mission.id, {
      title: 'write a file',
      description: 'produce output',
      acceptanceCriteria: ['anything'],
    });

    const registry = new HarnessRegistry(false);
    // Configured to write a real file, so "where did the work land" is observable on disk.
    const harness = new ControlledHarness({
      id: 'recording-harness',
      write: { 'produced.txt': 'work done\n' },
    });
    registry.register(harness);

    const driver = MissionRuntimeDriver.create(missions, registry);
    driver.attachWorkspaceIsolator(new GitWorkspaceIsolator({ repositoryRoot: root }));

    await driver.execute(mission.id, task.id);

    expect(harness.executions).toHaveLength(1);
    const workingDir = harness.executions[0]!.workingDir;

    // The attempt did NOT run in the mission directory.
    expect(workingDir).not.toBe(root);
    // It ran inside a real worktree, inside the isolation root.
    expect(workingDir).toContain(join('.eamilos', 'worktrees'));
    expect(workingDir.startsWith(root)).toBe(true);
    expect(existsSync(join(workingDir, 'source.txt'))).toBe(true);

    // The file it wrote is in the worktree, and the shared tree is untouched.
    //
    // The filename comes from the harness record's OWN executionId, not from the request the
    // scheduler handed it: the harness writes `written-by-<its executionId>` and constructing a
    // different expected name from the request would assert a naming convention rather than the
    // isolation actually under test.
    const written = harness.executions[0]!.filesWritten;
    expect(written.length).toBeGreaterThan(0);
    for (const file of written) {
      expect(existsSync(join(workingDir, file))).toBe(true);
      expect(existsSync(join(root, file))).toBe(false);
    }
  }, 60_000);

  it('the counterfactual: without the isolator the attempt runs in the SHARED directory', async () => {
    const missions = makeEngine('shared');
    const mission = missions.createMission({ id: `m-shared-${short}`, goal: 'no isolation', workingDir: root });
    const task = missions.addTask(mission.id, {
      title: 'write a file',
      description: 'produce output',
      acceptanceCriteria: ['anything'],
    });

    const registry = new HarnessRegistry(false);
    const harness = new ControlledHarness({ id: 'recording-harness' });
    registry.register(harness);

    // The SAME driver construction, minus the isolator: the pre-CP-08 configuration.
    const driver = MissionRuntimeDriver.create(missions, registry);
    await driver.execute(mission.id, task.id);

    expect(harness.executions).toHaveLength(1);
    // This is the collision the checkpoint exists to remove: every attempt shares one directory.
    expect(harness.executions[0]!.workingDir).toBe(root);
  }, 60_000);

  it('two attempts on one mission receive DIFFERENT workspaces through production dispatch', async () => {
    const missions = makeEngine('two');
    const mission = missions.createMission({ id: `m-two-${short}`, goal: 'parallel', workingDir: root });
    const first = missions.addTask(mission.id, { title: 'one', description: 'a', acceptanceCriteria: ['x'] });
    const second = missions.addTask(mission.id, { title: 'two', description: 'b', acceptanceCriteria: ['x'] });

    const registry = new HarnessRegistry(false);
    const harness = new ControlledHarness({ id: 'recording-harness' });
    registry.register(harness);

    const driver = MissionRuntimeDriver.create(missions, registry);
    driver.attachWorkspaceIsolator(new GitWorkspaceIsolator({ repositoryRoot: root }));

    await driver.execute(mission.id, first.id);
    await driver.execute(mission.id, second.id);

    expect(harness.executions).toHaveLength(2);
    const [dirA, dirB] = harness.executions.map((request) => request.workingDir);
    expect(dirA).not.toBe(dirB);
    expect(dirA).not.toBe(root);
    expect(dirB).not.toBe(root);
  }, 60_000);

  it('refuses the attempt when the workspace cannot be isolated', async () => {
    // A mission whose workingDir is not a repository: isolation is impossible, and the attempt must
    // NOT silently fall back to the shared directory. The refusal is what keeps concurrency honest.
    const plain = mkdtempSync(join(tmpdir(), `eam-p07-plain-${short}-`));
    try {
      const missions = makeEngine('plain');
      const mission = missions.createMission({ id: `m-plain-${short}`, goal: 'no repo', workingDir: plain });
      const task = missions.addTask(mission.id, { title: 't', description: 'd', acceptanceCriteria: ['x'] });

      const registry = new HarnessRegistry(false);
      const harness = new ControlledHarness({ id: 'recording-harness' });
      registry.register(harness);

      const driver = MissionRuntimeDriver.create(missions, registry);
      driver.attachWorkspaceIsolator(new GitWorkspaceIsolator({ repositoryRoot: plain }));

      await driver.execute(mission.id, task.id);

      // The harness was never launched: no unsafe shared-directory write happened.
      expect(harness.executions).toHaveLength(0);
    } finally {
      rmSync(plain, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }
  }, 60_000);
});
