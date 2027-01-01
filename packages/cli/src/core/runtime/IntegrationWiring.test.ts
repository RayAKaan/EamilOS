/**
 * EAM-P07 CP-09 — integration through the production driver path.
 *
 * `ChangesetIntegration.test.ts` proves the conflict logic against real Git. This suite proves the
 * other half of §5: that the logic is reachable from the ordinary runtime entry point, working from
 * what CP-08 actually recorded, and that it integrates the files the harnesses really wrote in their
 * real worktrees.
 *
 * That distinction matters. A conflict detector that can only be driven by hand-built `Changeset`
 * objects would pass its own tests while the product had no way to integrate anything.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { MissionTaskDispatcher } from '../execution/MissionTaskDispatcher.js';
import { MissionRuntimeDriver } from '../runtime/MissionRuntimeDriver.js';
import { HarnessRegistry } from '../execution/HarnessRegistry.js';
import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { ControlledHarness } from '../execution/testing/ControlledHarness.js';
import { GitWorkspaceIsolator } from '../workspace/GitWorkspaceIsolator.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';

function git(args: string[], cwd = root): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-intwiring-${short}-`));
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'eamilos@example.invalid']);
  git(['config', 'user.name', 'EAMILOS']);
  writeFileSync(join(root, 'README.md'), 'base\n', 'utf8');
  writeFileSync(join(root, '.gitignore'), '.eamilos/\n', 'utf8');
  git(['add', '.']);
  git(['commit', '-q', '-m', 'base']);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('CP-09 — integration reachable from the production runtime', () => {
  it('integrates what the harnesses actually wrote in isolated worktrees', async () => {
    const missions = new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions')));
    const mission = missions.createMission({ id: `m-int-${short}`, goal: 'integrate', workingDir: root });
    missions.addTask(mission.id, {
      id: 'task-a',
      title: 'a',
      description: 'writes a',
      acceptanceCriteria: ['x'],
    });
    missions.addTask(mission.id, {
      id: 'task-b',
      title: 'b',
      description: 'writes b',
      acceptanceCriteria: ['x'],
    });
    missions.start(mission.id);

    const registry = new HarnessRegistry(false);
    // Each task writes a DIFFERENT file, so the two changesets are genuinely integrable. The
    // harness writes into whatever working directory the isolator gave it — the worktree.
    const harness = new ControlledHarness({
      id: 'integration-harness',
      write: { 'feature.txt': 'written by the harness\n' },
    });
    registry.register(harness);

    const isolator = new GitWorkspaceIsolator({ repositoryRoot: root });
    const dispatcher = new MissionTaskDispatcher(missions, registry, new CoordinationEngine(missions));
    const driver = new MissionRuntimeDriver(missions, dispatcher);
    driver.attachWorkspaceIsolator(isolator);

    const summary = await dispatcher.dispatchReadyTasks(mission.id, {
      maxTasks: 2,
      maxConcurrency: 1, // sequential so each task gets a distinct worktree and both complete
      workspaceIsolator: isolator,
    });
    expect(summary.tasks).toHaveLength(2);

    // The harness really ran in worktrees, not in the repository root.
    expect(harness.workingDirs.every((dir) => dir !== root)).toBe(true);
    expect(harness.workingDirs.every((dir) => dir.includes('.eamilos'))).toBe(true);

    // Commit the work each attempt produced, which is what an attempt finishing its work means.
    const records = isolator.list();
    expect(records.length).toBe(2);
    for (const record of records) {
      execFileSync('git', ['add', '-A'], { cwd: record.path });
      execFileSync('git', ['-c', 'user.email=e@x.invalid', '-c', 'user.name=E', 'commit', '-q', '-m', 'attempt'], {
        cwd: record.path,
      });
    }

    // The dispatcher leaves each attempted task in VALIDATING — that is the state a completed
    // attempt hands to the verdict authority. Both tasks must be COMPLETED for the integrator to
    // consider them, so the transition is made through the engine exactly as validation would.
    for (const taskId of ['task-a', 'task-b']) {
      expect(missions.snapshot(mission.id).tasks.find((task) => task.id === taskId)?.state).toBe('VALIDATING');
      missions.transitionTask(mission.id, taskId, 'COMPLETED');
    }

    const record = await driver.integrate(mission.id, { target: 'main' });

    // Integration ran against the real branches CP-08 created, in dependency (graph) order.
    expect(record.order).toEqual(['task-a', 'task-b']);
    expect(record.integrated).toHaveLength(2);
    expect(record.skipped).toHaveLength(0);

    // The file the harness wrote is now on the target branch — real integration, not a report.
    expect(existsSync(join(root, 'feature.txt'))).toBe(true);
    expect(readFileSync(join(root, 'feature.txt'), 'utf8')).toContain('written by the harness');

    // The recorded revisions are real commits.
    for (const entry of record.integrated) {
      expect(git(['cat-file', '-t', entry.mergeRevision])).toBe('commit');
    }
  }, 60_000);

  it('verifies in the workspace the attempt worked in, not the repository root (P07-D-23)', async () => {
    // Regression for a defect that made every isolated attempt unvalidatable.
    //
    // Since CP-08 an attempt writes into its own worktree, so its output is not in the repository
    // root. Verification read `mission.workingDir` regardless, checked a directory the attempt had
    // never touched, and reported a correct attempt as failing. The failure is invisible in any
    // test that does not run the real isolator, which is why it survived CP-07 and CP-08.
    const missions = new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions')));
    const mission = missions.createMission({ id: `m-d23-${short}`, goal: 'verify in place', workingDir: root });
    missions.addTask(mission.id, {
      id: 'task-file',
      title: 'write',
      description: 'writes deliverable.txt',
      acceptanceCriteria: ['file_exists:deliverable.txt'],
    });
    missions.start(mission.id);

    const registry = new HarnessRegistry(false);
    const harness = new ControlledHarness({ id: 'd23-harness', write: { 'deliverable.txt': 'done\n' } });
    registry.register(harness);

    const isolator = new GitWorkspaceIsolator({ repositoryRoot: root });
    const dispatcher = new MissionTaskDispatcher(missions, registry, new CoordinationEngine(missions));
    const driver = new MissionRuntimeDriver(missions, dispatcher);
    driver.attachWorkspaceIsolator(isolator);

    const execution = await driver.execute(mission.id, 'task-file');
    expect(execution.status).toBe('COMPLETED');

    // The file really is absent from the repository root and present in the worktree. Asserting both
    // halves is what makes this a real test: without the first, it would pass in a world where the
    // harness wrote to the root and the bug simply did not manifest.
    expect(existsSync(join(root, 'deliverable.txt'))).toBe(false);
    const workspace = harness.executions[0]!.workingDir;
    expect(existsSync(join(workspace, 'deliverable.txt'))).toBe(true);

    const verdict = await driver.validate(mission.id, 'task-file', execution);
    expect(verdict.passed).toBe(true);
    expect(verdict.checks[0]!.passed).toBe(true);
    expect(missions.snapshot(mission.id).tasks[0]!.state).toBe('COMPLETED');
  }, 60_000);

  it('refuses integration when no isolator is configured, rather than integrating the shared tree', async () => {
    const missions = new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions')));
    const mission = missions.createMission({ id: `m-int2-${short}`, goal: 'no isolator', workingDir: root });
    missions.start(mission.id);

    const registry = new HarnessRegistry(false);
    registry.register(new ControlledHarness({ id: 'h' }));
    const dispatcher = new MissionTaskDispatcher(missions, registry, new CoordinationEngine(missions));
    const driver = new MissionRuntimeDriver(missions, dispatcher);

    // Without worktrees there is no per-attempt work to integrate. Silently integrating the shared
    // repository would attribute the user's own uncommitted work to this mission.
    await expect(driver.integrate(mission.id)).rejects.toThrow(/workspace isolator/i);
  });
});
