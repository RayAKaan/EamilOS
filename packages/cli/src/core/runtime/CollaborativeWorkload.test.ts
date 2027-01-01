/**
 * EAM-P07 CP-11 — a controlled multi-role engineering workload through production composition.
 *
 * P07-AC-165 asks for a multi-role workload executed through the product's own composition rather
 * than a bespoke harness in a test. So this runs the whole thing:
 *
 *   - real Git repository, real worktrees via `GitWorkspaceIsolator` (CP-08);
 *   - real harness processes via `ControlledHarness`, dispatched through `HarnessScheduler`;
 *   - the task completed through the production driver, its verdict decided by the runtime's own
 *     `AcceptanceVerifier` — not by any role's opinion;
 *   - collaboration recorded around it: a coder produces and submits, a reviewer reviews, and the
 *     review is shown NOT to be what completed the task.
 *
 * That last point is why this test exists. It is easy to build a collaboration layer whose approval
 * path is the acceptance path. Here the two are provably separate, so an implementation that
 * substituted review for verification would fail on which authority decided.
 */

import { describe, expect, it } from 'vitest';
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
import {
  CollaborationRegistry,
  CollaborationSession,
  DEFAULT_ENGINEERING_ROLES,
  roleReady,
  survivorArtifacts,
} from '../collaboration/CollaborativeExecution.js';

const short = Math.random().toString(36).slice(2, 8);

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function initRepo(root: string): void {
  git(['init', '-q', '-b', 'main'], root);
  git(['config', 'user.email', 'eamilos@example.invalid'], root);
  git(['config', 'user.name', 'EAMILOS'], root);
  writeFileSync(join(root, 'README.md'), 'base\n', 'utf8');
  writeFileSync(join(root, '.gitignore'), '.eamilos/\n', 'utf8');
  git(['add', '.'], root);
  git(['commit', '-q', '-m', 'base'], root);
}

describe('CP-11 — controlled multi-role workload through production composition', () => {
  it('produces, reviews and verifies through the real runtime, keeping review and verification distinct', async () => {
    const root = mkdtempSync(join(tmpdir(), `eam-p07-collab-${short}-`));
    const secondRoot = mkdtempSync(join(tmpdir(), `eam-p07-collab2-${short}-`));
    try {
      initRepo(root);

      // ---- the mission, through the engine ------------------------------------------------
      const missions = new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions')));
      const mission = missions.createMission({ id: `m-collab-${short}`, goal: 'ship the parser', workingDir: root });
      missions.addTask(mission.id, {
        id: 'task-parser',
        title: 'parser',
        description: 'write parser.ts',
        acceptanceCriteria: ['file_exists:parser.ts'],
      });
      missions.start(mission.id);

      // ---- the collaboration, composed around the same mission ----------------------------
      const collaborationRegistry = new CollaborationRegistry(DEFAULT_ENGINEERING_ROLES);
      const session = new CollaborationSession(collaborationRegistry, mission.id);
      collaborationRegistry.assign({ role: 'planner', missionId: mission.id, provider: 'controlled', harnessId: 'h-planner' });
      collaborationRegistry.assign({ role: 'coder', missionId: mission.id, provider: 'controlled', harnessId: 'h-coder' });
      collaborationRegistry.assign({ role: 'reviewer', missionId: mission.id, provider: 'controlled', harnessId: 'h-reviewer' });

      // The planner delivers, which is what unblocks the coder.
      const planning = session.post({
        senderRole: 'planner',
        recipientRole: 'broadcast',
        kind: 'status',
        content: 'task graph: task-parser',
      });
      expect(planning.ok).toBe(true);
      const coderRole = DEFAULT_ENGINEERING_ROLES.find((role) => role.role === 'coder')!;
      expect(roleReady({ definition: coderRole, deliveredRoles: new Set(['planner'] as const) })).toEqual({
        ready: true,
        waitingOn: [],
      });

      // ---- the coder actually runs, in a real worktree, through the production driver -----
      const registry = new HarnessRegistry(false);
      const harness = new ControlledHarness({
        id: 'collab-harness',
        write: { 'parser.ts': 'export const parse = (input: string) => input.trim();\n' },
      });
      registry.register(harness);

      const isolator = new GitWorkspaceIsolator({ repositoryRoot: root });
      const dispatcher = new MissionTaskDispatcher(missions, registry, new CoordinationEngine(missions));
      const driver = new MissionRuntimeDriver(missions, dispatcher);
      driver.attachWorkspaceIsolator(isolator);

      const execution = await driver.execute(mission.id, 'task-parser');
      expect(execution.status).toBe('COMPLETED');

      // The real process wrote the file in an isolated worktree, not in the repository root.
      expect(harness.executions).toHaveLength(1);
      const coderWorkspace = harness.executions[0]!.workingDir;
      expect(coderWorkspace).not.toBe(root);
      expect(existsSync(join(coderWorkspace, 'parser.ts'))).toBe(true);
      expect(readFileSync(join(coderWorkspace, 'parser.ts'), 'utf8')).toContain('export const parse');

      // The coder reports its artifact, attributed to its own execution (P07-AC-156, 159).
      const submission = session.submitArtifact({
        producedByRole: 'coder',
        path: 'parser.ts',
        taskId: 'task-parser',
        executionId: harness.executions[0]!.executionId,
      });
      expect(submission.ok).toBe(true);
      if (!submission.ok) throw new Error('unreachable');
      expect(submission.artifact.provenance.harnessId).toBe('h-coder');
      expect(submission.artifact.provenance.executionId).toBe(harness.executions[0]!.executionId);

      // ---- the reviewer reviews ----------------------------------------------------------
      const review = session.review({
        reviewerRole: 'reviewer',
        verdict: 'approve',
        comments: ['trim() is the right primitive here'],
      });
      expect(review.ok).toBe(true);
      if (!review.ok) throw new Error('unreachable');
      expect(review.review.constitutesVerification).toBe(false);

      // ---- and VERIFICATION decides the task, not the review ------------------------------
      const verdict = await driver.validate(mission.id, 'task-parser', execution);
      expect(verdict.passed).toBe(true);
      expect(verdict.checks.map((check) => check.name)).toEqual(['file_exists:parser.ts']);
      expect(missions.snapshot(mission.id).tasks[0]!.state).toBe('COMPLETED');

      // ---- THE COUNTERFACTUAL: the same approval, with no work, completes nothing --------
      initRepo(secondRoot);
      const emptyMissions = new MissionEngine(new MissionStore(join(secondRoot, '.eamilos', 'missions')));
      const emptyMission = emptyMissions.createMission({
        id: `m-collab-empty-${short}`,
        goal: 'ship nothing',
        workingDir: secondRoot,
      });
      emptyMissions.addTask(emptyMission.id, {
        id: 'task-parser',
        title: 'parser',
        description: 'write parser.ts',
        acceptanceCriteria: ['file_exists:parser.ts'],
      });
      emptyMissions.start(emptyMission.id);

      const emptyRegistry = new HarnessRegistry(false);
      // A harness that reports success but writes nothing.
      emptyRegistry.register(new ControlledHarness({ id: 'lazy-harness' }));
      const emptyDispatcher = new MissionTaskDispatcher(
        emptyMissions,
        emptyRegistry,
        new CoordinationEngine(emptyMissions),
      );
      const emptyDriver = new MissionRuntimeDriver(emptyMissions, emptyDispatcher);
      emptyDriver.attachWorkspaceIsolator(new GitWorkspaceIsolator({ repositoryRoot: secondRoot }));

      const lazy = await emptyDriver.execute(emptyMission.id, 'task-parser');
      // The harness SAID it completed...
      expect(lazy.status).toBe('COMPLETED');

      // ...and an approving review says the same...
      const emptySession = new CollaborationSession(collaborationRegistry, emptyMission.id);
      collaborationRegistry.assign({
        role: 'reviewer',
        missionId: emptyMission.id,
        provider: 'controlled',
        harnessId: 'h-reviewer',
      });
      const approving = emptySession.review({ reviewerRole: 'reviewer', verdict: 'approve', comments: [] });
      expect(approving.ok && approving.review.verdict).toBe('approve');

      // ...but verification rejects it, because the file is not there.
      const rejected = await emptyDriver.validate(emptyMission.id, 'task-parser', lazy);
      expect(rejected.passed).toBe(false);
      expect(rejected.checks[0]!.passed).toBe(false);
      expect(emptyMissions.snapshot(emptyMission.id).tasks[0]!.state).not.toBe('COMPLETED');
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(secondRoot, { recursive: true, force: true });
    }
  }, 120_000);

  it('preserves the coder contribution when the reviewer role fails entirely', () => {
    const registry = new CollaborationRegistry(DEFAULT_ENGINEERING_ROLES);
    for (const role of ['planner', 'coder', 'reviewer'] as const) {
      registry.assign({ role, missionId: 'm-1', provider: 'controlled', harnessId: `h-${role}` });
    }
    const session = new CollaborationSession(registry, 'm-1');
    session.submitArtifact({ producedByRole: 'coder', path: 'parser.ts', taskId: 'task-parser' });

    // The reviewer fails. The delivered work survives (P07-AC-163), so retrying the review does not
    // also require redoing the production.
    const survivors = survivorArtifacts(session.artifactsFor('task-parser'), new Set(['reviewer'] as const));
    expect(survivors).toHaveLength(1);
    expect(survivors[0]!.path).toBe('parser.ts');
  });
});
