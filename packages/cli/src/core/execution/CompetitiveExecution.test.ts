/**
 * EAM-P07 CP-10 — Competitive execution.
 *
 * Candidates here are real: each runs a controlled harness in its own real Git worktree, writes real
 * files, and is verified by the real `AcceptanceVerifier` reading those files. Nothing is simulated
 * at the point where the decision is made.
 *
 * The suite is built around the failure mode competition invites: picking the candidate that claims
 * the most. Several tests exist purely to fail for an implementation that lets a claim, a report, or
 * an ordering decide the outcome.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { MissionTaskDispatcher } from './MissionTaskDispatcher.js';
import { HarnessRegistry } from './HarnessRegistry.js';
import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { ControlledHarness } from './testing/ControlledHarness.js';
import { GitWorkspaceIsolator } from '../workspace/GitWorkspaceIsolator.js';
import { AcceptanceVerifier } from '../verification/AcceptanceVerifier.js';
import {
  CompetitiveExecutor,
  assertIndependentWorkspaces,
  authoriseCompetition,
  type CompetitionPolicy,
} from './CompetitiveExecution.js';

// Each case builds a real repository and runs real candidates in separate worktrees. Git process
// creation on Windows is not a 5s operation under load; the default timeout was a bound on the
// machine, not on the behaviour, and it truncated the test instead of failing the assertion.
vi.setConfig({ testTimeout: 30_000 });

const short = Math.random().toString(36).slice(2, 8);
let root = '';

function git(args: string[], cwd = root): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

const POLICY: CompetitionPolicy = { enabled: true, maxCandidates: 3, retainNonselected: 'preserve' };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-comp-${short}-`));
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'eamilos@example.invalid']);
  git(['config', 'user.name', 'EAMILOS']);
  writeFileSync(join(root, 'README.md'), 'base\n', 'utf8');
  writeFileSync(join(root, '.gitignore'), '.eamilos/\n', 'utf8');
  git(['add', '.']);
  git(['commit', '-q', '-m', 'base']);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** Which candidate a working directory belongs to, read from the branch the isolator created. */
function candidateOf(workingDir: string): number {
  const match = /candidate-(\d+)/.exec(workingDir);
  if (match === null) throw new Error(`not a candidate workspace: ${workingDir}`);
  return Number(match[1]);
}

/**
 * One harness whose behaviour depends on WHICH candidate is running.
 *
 * A harness per candidate would not work: the scheduler picks the harness, so every candidate would
 * be routed to whichever one it preferred and the candidates would not differ at all. Keying on the
 * worktree makes the behaviour a function of candidate identity, which is the property under test.
 */
function competitiveHarness(onCandidate: (index: number) => Record<string, string>, delayMs = 0) {
  return new ControlledHarness({
    id: 'competitive-harness',
    delayMs,
    writeFor: ({ workingDir }) => onCandidate(candidateOf(workingDir)),
  });
}

function setup() {
  const missions = new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions')));
  const mission = missions.createMission({ id: `m-comp-${short}`, goal: 'compete', workingDir: root });
  missions.addTask(mission.id, {
    id: 'task-out',
    title: 'write the deliverable',
    description: 'produce out.txt',
    acceptanceCriteria: ['file_exists:out.txt'],
  });
  missions.start(mission.id);

  const registry = new HarnessRegistry(false);
  const isolator = new GitWorkspaceIsolator({ repositoryRoot: root });
  const dispatcher = new MissionTaskDispatcher(missions, registry, new CoordinationEngine(missions));
  const scheduler = (dispatcher as unknown as { scheduler: never }).scheduler;
  return { missions, mission, registry, isolator, scheduler };
}

/**
 * Run competition where candidate 1 writes a WRONG deliverable and candidate 2 writes the right one.
 * Candidate 1 claims far higher confidence; only candidate 2 did the work.
 */
async function compete(options: { readonly selfReports?: number[] } = {}) {
  const { missions, mission, registry, isolator, scheduler } = setup();
  // `candidateOf` returns the 1-based candidate number from the worktree path, so candidate 1 is
  // the one that does the wrong work.
  const harness = competitiveHarness((candidate): Record<string, string> =>
    candidate === 1 ? { 'wrong.txt': 'not the deliverable\n' } : { 'out.txt': 'the deliverable\n' },
  );
  registry.register(harness);

  const executor = new CompetitiveExecutor({
    scheduler,
    isolator,
    verifier: new AcceptanceVerifier(),
    missionEngine: missions,
  });

  const outcome = await executor.run({
    missionId: mission.id,
    taskId: 'task-out',
    requirements: {
      goal: 'compete',
      description: 'produce out.txt',
      acceptanceCriteria: ['file_exists:out.txt'],
    },
    policy: POLICY,
    candidateCount: 2,
    selfReport: ({ index }) => (options.selfReports === undefined ? (index === 0 ? 0.99 : 0.1) : options.selfReports[index]),
  });

  return { outcome, harness, isolator, mission, missions };
}

describe('CP-10 — the policy gate', () => {
  it('refuses competition without an authorising policy (P07-AC-136)', () => {
    const result = authoriseCompetition({
      policy: undefined,
      requestedCandidates: 2,
      acceptanceCriteria: ['file_exists:out.txt'],
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.refusal.code).toBe('no_policy');
  });

  it('refuses competition when the policy does not enable it', () => {
    const result = authoriseCompetition({
      policy: { ...POLICY, enabled: false },
      requestedCandidates: 2,
      acceptanceCriteria: ['file_exists:out.txt'],
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.refusal.code).toBe('policy_disabled');
  });

  it('bounds the candidate count by the policy and by the mission limit (P07-AC-137)', () => {
    const overPolicy = authoriseCompetition({
      policy: POLICY,
      requestedCandidates: 5,
      acceptanceCriteria: ['x'],
    });
    expect(overPolicy.ok).toBe(false);
    if (overPolicy.ok) throw new Error('unreachable');
    expect(overPolicy.refusal.code).toBe('candidate_bound');
    expect(overPolicy.refusal.code === 'candidate_bound' && overPolicy.refusal.limit).toBe(3);

    // The tighter of the two bounds wins.
    const overMission = authoriseCompetition({
      policy: POLICY,
      requestedCandidates: 3,
      missionLimit: 2,
      acceptanceCriteria: ['x'],
    });
    expect(overMission.ok).toBe(false);
    if (overMission.ok) throw new Error('unreachable');
    expect(overMission.refusal.code === 'candidate_bound' && overMission.refusal.limit).toBe(2);
  });

  it('refuses competition with no acceptance criteria, because nothing could be compared', () => {
    const result = authoriseCompetition({
      policy: POLICY,
      requestedCandidates: 2,
      acceptanceCriteria: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.refusal.code).toBe('no_criteria');
  });
});

describe('CP-10 — selection is made on evidence', () => {
  it('selects the candidate that VERIFIED, not the one that claimed most confidence (P07-AC-144, 145)', async () => {
    const { outcome } = await compete();

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    // Candidate 2 wrote the deliverable; candidate 1 wrote something else and claimed 0.99.
    expect(outcome.accepted).not.toBeNull();
    expect(outcome.accepted!.attemptId).toBe('candidate-2');
    expect(outcome.accepted!.verified).toBe(true);

    // The losing candidate's claim is recorded — the point is that it was not used.
    const loser = outcome.rejected.find((candidate) => candidate.attemptId === 'candidate-1');
    expect(loser).toBeDefined();
    expect(loser!.selfReportedConfidence).toBe(0.99);
    expect(loser!.verified).toBe(false);
    expect(outcome.accepted!.selfReportedConfidence).toBe(0.1);
  });

  it('does not let a claim decide between TWO candidates that both verified (P07-AC-145)', async () => {
    // The decisive case. When only one candidate verifies, confidence could not have mattered — no
    // ordering was ever computed. This test makes both verify and gives the LATER candidate the
    // higher claim, so a confidence-ordered selection would choose candidate-2 while an
    // evidence-and-index selection chooses candidate-1.
    const { missions, mission, registry, isolator, scheduler } = setup();
    // Both candidates produce the deliverable, so both verify.
    registry.register(
      competitiveHarness((candidate): Record<string, string> => ({ [`out-${candidate}.txt`]: 'x\n', 'out.txt': 'the deliverable\n' })),
    );

    const executor = new CompetitiveExecutor({
      scheduler,
      isolator,
      verifier: new AcceptanceVerifier(),
      missionEngine: missions,
    });
    const outcome = await executor.run({
      missionId: mission.id,
      taskId: 'task-out',
      requirements: { goal: 'compete', description: 'produce out.txt', acceptanceCriteria: ['file_exists:out.txt'] },
      policy: POLICY,
      candidateCount: 2,
      selfReport: ({ index }) => (index === 0 ? 0.05 : 0.95),
    });

    if (!outcome.ok) throw new Error('unreachable');
    // Both verified — so this really is a comparison.
    const all = [outcome.accepted!, ...outcome.rejected];
    expect(all.filter((candidate) => candidate.verified)).toHaveLength(2);

    // Deterministic selection by evidence and index, NOT by the 0.95 claim.
    expect(outcome.accepted!.attemptId).toBe('candidate-1');
    expect(outcome.accepted!.selfReportedConfidence).toBe(0.05);
    expect(outcome.rationale).toContain('2 candidates verified');
    expect(outcome.rationale).toContain('does not consider self-reported confidence');
  });

  it('THE COUNTERFACTUAL: inverting the confidence claims does not change the outcome', async () => {
    // Same candidates, same work, opposite claims. If confidence influenced selection at all, the
    // winner would change. It must not.
    const { outcome } = await compete({ selfReports: [0.1, 0.99] });

    if (!outcome.ok) throw new Error('unreachable');
    expect(outcome.accepted!.attemptId).toBe('candidate-2');
    expect(outcome.accepted!.selfReportedConfidence).toBe(0.99);
    const loser = outcome.rejected.find((candidate) => candidate.attemptId === 'candidate-1');
    expect(loser!.selfReportedConfidence).toBe(0.1);
  });

  it('gives every candidate the same acceptance criteria and verifies each in its own workspace (P07-AC-138, 139, 141, 144)', async () => {
    const { outcome } = await compete();
    if (!outcome.ok) throw new Error('unreachable');

    const all = [outcome.accepted!, ...outcome.rejected];
    expect(all).toHaveLength(2);

    // Each candidate has its own workspace, and they are genuinely different directories.
    const paths = all.map((candidate) => candidate.workspace!.path);
    expect(new Set(paths).size).toBe(2);
    expect(assertIndependentWorkspaces(all)).toEqual({
      independent: true,
      detail: '2 candidates in 2 distinct workspaces',
    });

    // Each was verified against the same criterion. Candidate 1's evidence reflects ITS files only.
    for (const candidate of all) {
      expect(candidate.verification!.results.map((result) => result.criterion)).toEqual(['file_exists:out.txt']);
    }
    expect(outcome.accepted!.verification!.passed).toBe(true);
    const loser = outcome.rejected.find((candidate) => candidate.attemptId === 'candidate-1')!;
    expect(loser.verification!.passed).toBe(false);
  });

  it('gives candidates distinct attempt identities and workspace branches (P07-AC-140)', async () => {
    const { outcome } = await compete();
    if (!outcome.ok) throw new Error('unreachable');
    const all = [outcome.accepted!, ...outcome.rejected];

    // Sorted, because `accepted` is listed first and the accepted candidate here is #2: the
    // distinction under test is that the identities are distinct, not the listing order.
    expect(all.map((candidate) => candidate.attemptId).sort()).toEqual(['candidate-1', 'candidate-2']);
    const branches = all.map((candidate) => candidate.workspace!.branch);
    expect(new Set(branches).size).toBe(2);
    // The branch names carry the attempt identity, so the work is attributable after the fact. The
    // association is asserted per candidate rather than per list position: `accepted` is listed
    // first, and pairing by index would assert a listing order nobody promised.
    for (const candidate of all) {
      expect(candidate.workspace!.branch).toContain(candidate.attemptId);
    }
  });

  it('reports an explicit unsuccessful result when NO candidate verifies (P07-AC-146)', async () => {
    const { missions, mission, registry, isolator, scheduler } = setup();
    // Both candidates do the wrong thing. A competition still has to be honest about that.
    registry.register(
      competitiveHarness((index) => ({ [`wrong-${index}.txt`]: 'not the deliverable\n' })),
    );

    const executor = new CompetitiveExecutor({
      scheduler,
      isolator,
      verifier: new AcceptanceVerifier(),
      missionEngine: missions,
    });
    const outcome = await executor.run({
      missionId: mission.id,
      taskId: 'task-out',
      requirements: { goal: 'compete', description: 'produce out.txt', acceptanceCriteria: ['file_exists:out.txt'] },
      policy: POLICY,
      candidateCount: 2,
      // Both are extremely confident. That must not manufacture a winner.
      selfReport: () => 0.99,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    expect(outcome.accepted).toBeNull();
    expect(outcome.rejected).toHaveLength(2);
    expect(outcome.rationale).toContain('No candidate satisfied the acceptance criteria');
    // Both failures are named, rather than collapsed into one line.
    expect(outcome.rationale).toContain('candidate-1');
    expect(outcome.rationale).toContain('candidate-2');
  });

  it('records why the winner won, citing the checks it passed and its revisions (P07-AC-147)', async () => {
    const { outcome } = await compete();
    if (!outcome.ok) throw new Error('unreachable');

    expect(outcome.rationale).toContain('Selected candidate-2');
    expect(outcome.rationale).toContain('file_exists:out.txt');
    expect(outcome.rationale).toContain(outcome.accepted!.workspace!.baseRevision.slice(0, 12));
    // Only one candidate verified here, so the multi-candidate clause does not apply; what the
    // rationale must do is say so, rather than implying a comparison took place.
    expect(outcome.rationale).toContain('It was the only candidate to verify.');
    // Non-selected work is named, so the rejection is auditable.
    expect(outcome.rationale).toContain('Nonselected work is preserved');
    expect(outcome.rationale).toContain('candidate-1');
  });

  it('preserves nonselected work under a preserve policy (P07-AC-148)', async () => {
    const { outcome, isolator } = await compete();
    if (!outcome.ok) throw new Error('unreachable');

    const loser = outcome.rejected.find((candidate) => candidate.attemptId === 'candidate-1')!;
    // The losing workspace still exists, on disk, with the work it did.
    expect(existsSync(loser.workspace!.path)).toBe(true);
    expect(existsSync(join(loser.workspace!.path, 'wrong.txt'))).toBe(true);
    // And it is still recorded by the isolator, so it can be found later.
    expect(isolator.list().some((record) => record.branch === loser.workspace!.branch)).toBe(true);
  });

  it('runs the candidates one after another, so no candidate is verified on another one\'s work', async () => {
    const { outcome, harness } = await compete();
    if (!outcome.ok) throw new Error('unreachable');

    // Both candidates were really executed, in distinct worktrees, never in the repository root.
    expect(harness.executions).toHaveLength(2);
    expect(harness.executions.every((record) => record.workingDir !== root)).toBe(true);
    expect(new Set(harness.executions.map((record) => record.workingDir)).size).toBe(2);

    // Sequential: the first candidate finished before the second started. Concurrent candidates
    // would make each one's timing — and therefore its evidence — depend on its sibling.
    const [first, second] = harness.executions;
    expect(Date.parse(first!.completedAt)).toBeLessThanOrEqual(Date.parse(second!.startedAt));
  });
});
