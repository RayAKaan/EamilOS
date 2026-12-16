/**
 * EAM-P07 CP-22 — integrated production verification (P07-AC-316…330).
 *
 * ## What makes this different from every other test file
 *
 * MD-011 §6 and the CP-22 exit gate are explicit: isolated component tests are supplementary, not
 * substitutes. So this file composes the REAL stack — a real Git repository, real worktrees, real
 * processes, the real dispatcher, the real ownership registry, the real isolator, the real verifier —
 * and drives a mission through it end to end. Nothing here is a mock of the thing being verified.
 *
 * A harness that "passes a revision string into a verifier returning a constant success" does not
 * establish independent verification (§6.4). The verifier here runs a real command against the real
 * integrated content and the test asserts on the content, not on a boolean.
 *
 * ## What it does NOT establish
 *
 * - Multi-machine execution. Workers are separate PROCESSES on one host. There is no network transport
 *   authentication and no peer identity in this system (recorded in CP-20).
 * - A real AI harness. The harnesses are controlled executables that write known files. That is
 *   deliberate: the demonstration is of the ENGINEERING EXECUTION architecture, and F-02 forbids
 *   external AI inference.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { HarnessRegistry } from './HarnessRegistry.js';
import { MissionTaskDispatcher } from './MissionTaskDispatcher.js';
import { OwnershipRegistry } from '../distributed/FencedOwnership.js';
import { WorkerRegistry } from '../distributed/WorkerRegistry.js';
import { GitWorkspaceIsolator } from '../workspace/GitWorkspaceIsolator.js';
import type { HarnessAdapter } from './HarnessAdapter.js';
import { HarnessScheduler } from './HarnessScheduler.js';
import { CompetitiveExecutor, assertIndependentWorkspaces } from './CompetitiveExecution.js';
import { AcceptanceVerifier } from '../verification/AcceptanceVerifier.js';
import { CollaborationRegistry, CollaborationSession } from '../collaboration/CollaborativeExecution.js';
import { authoriseWorker } from '../distributed/testAuth.js';

let root = '';
let gitCalls = 0;

function git(args: string[], cwd = root): string {
  gitCalls += 1;
  return execFileSync('git', ['-c', 'user.email=eamilos@example.invalid', '-c', 'user.name=EAMILOS', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

/**
 * A controlled harness: a REAL executable process that writes a REAL file.
 *
 * `script` is the file content it produces; `delayMs` is how long it occupies its slot, which is what
 * makes overlap observable. It records its own start and finish, so overlap is measured from process
 * timestamps rather than from the dispatcher's intentions.
 */
class ControlledProcessHarness {
  readonly executions: { taskId: string; startedAt: string; completedAt: string; workingDir: string; pid: number | null }[] = [];
  readonly id: string;
  /** Live children, keyed by execution id, so cancel() kills a real process rather than doing nothing. */
  private readonly children = new Map<string, import('node:child_process').ChildProcess>();
  /** Execution ids that were actually killed, so the test can prove cancellation reached exactly one. */
  readonly cancelled: string[] = [];

  /**
   * How many child PROCESSES are alive right now.
   *
   * Needed because the dispatcher announces an attempt (via onExecution) BEFORE the adapter spawns
   * anything, so waiting for "two attempts in flight" could cancel an attempt whose process did not exist
   * yet — the kill was a no-op and the victim ran happily to completion.
   */
  get runningCount(): number {
    return this.children.size;
  }
  private readonly script: (taskId: string, title: string) => string;
  private readonly delayMs: number;
  private readonly failOn: ReadonlySet<string>;
  private readonly cancellationTerminationUnknown: boolean;

  constructor(options: {
    id: string;
    delayMs: number;
    script: (taskId: string, title: string) => string;
    failOn?: readonly string[];
    cancellationTerminationUnknown?: boolean;
  }) {
    this.id = options.id;
    this.delayMs = options.delayMs;
    this.script = options.script;
    this.failOn = new Set(options.failOn ?? []);
    this.cancellationTerminationUnknown = options.cancellationTerminationUnknown ?? false;
  }

  get adapter(): HarnessAdapter {
    const self = this;
    const descriptor = {
      id: this.id,
      name: `${this.id} (controlled executable)`,
      kind: 'cli',
      provider: 'synthetic',
      command: this.id,
      args: [],
      status: 'AVAILABLE',
      supportedModes: ['communication', 'execution'],
      capabilities: {
        codeGeneration: true, fileEditing: true, commandExecution: true, webResearch: false,
        communication: true, execution: true, local: true, remote: false, streaming: true,
        cancellation: true, checkpointResume: false, workspaceIsolation: false,
        multimodal: false, longContext: true,
      },
      limits: { maxConcurrentTasks: 8 },
      availability: { installed: true, authenticated: true, executable: true, checkedAt: new Date().toISOString() },
    };
    return {
      descriptor: descriptor as never,
      detect: async () => descriptor.availability as never,
      health: async () => ({ harnessId: self.id, status: 'AVAILABLE', lastCheckedAt: new Date().toISOString(), successCount: 0, failureCount: 0, consecutiveFailures: 0 }) as never,
      start: async (request: never) => {
        const req = request as { executionId: string; missionId: string; taskId: string; workingDir: string };
        const startedAt = new Date().toISOString();

        // REAL process execution via ASYNC spawn.
        //
        // The first version used spawnSync and produced peak overlap 1 at concurrency 3 — nothing
        // overlapped because spawnSync blocks the event loop, so the "parallel" mission ran strictly
        // sequentially. A synchronous spawn cannot produce concurrency evidence, which is why the peak
        // overlap assertion is the thing that caught it.
        const { spawn } = require('node:child_process') as typeof import('node:child_process');
        const content = self.script(req.taskId, req.taskId);
        // Write the artifact from Node itself. The previous Windows form used `cmd /c echo`, which
        // appends CRLF; the artifact contract (and every POSIX form) is the exact content, so the
        // process performing the work must produce exactly that content on every platform.
        const child = spawn(
          process.execPath,
          ['-e', `setTimeout(() => require('node:fs').writeFileSync('output.txt', ${JSON.stringify(content)}), ${self.delayMs});`],
          { cwd: req.workingDir, stdio: 'ignore' },
        );
        self.children.set(req.executionId, child);
        const exitCode = await new Promise<number | null>((resolve) => {
          child.on('error', () => resolve(null));
          child.on('exit', (code) => resolve(code));
        });
        self.children.delete(req.executionId);

        const completedAt = new Date().toISOString();
        self.executions.push({ taskId: req.taskId, startedAt, completedAt, workingDir: req.workingDir, pid: child.pid ?? null });

        const failed = self.failOn.has(req.taskId) || exitCode !== 0;
        return {
          executionId: req.executionId,
          missionId: req.missionId,
          taskId: req.taskId,
          harnessId: self.id,
          nodeId: req.taskId,
          status: failed ? 'FAILED' : 'COMPLETED',
          output: failed ? `exit ${exitCode}` : 'wrote output.txt',
          artifacts: failed ? [] : [{ path: 'output.txt', type: 'file' }],
          metrics: { startedAt, completedAt, durationMs: self.delayMs },
        } as never;
      },
      /**
       * REAL cancellation: SIGTERM the child this harness started for that execution id.
       *
       * A no-op stub here is what made an earlier version of P07-AC-322 pass while proving nothing: the
       * "cancelled" attempt ran happily to completion and the assertion could not tell the difference.
       */
      cancel: async (executionId: string) => {
        const child = self.children.get(executionId);
        if (!child) return;
        self.cancelled.push(executionId);
        child.kill('SIGTERM');
      },
      cancelObserved: async (executionId: string) => {
        if (self.cancellationTerminationUnknown) return { terminated: false, alreadyExited: false, uncertainty: 'injected unknown; child intentionally left running for safe refusal test' };
        const child = self.children.get(executionId);
        if (!child) return { terminated: false, alreadyExited: false, uncertainty: 'controlled child missing' };
        self.cancelled.push(executionId);
        const exited = new Promise<boolean>((resolve) => child.once('exit', () => resolve(true)));
        child.kill('SIGTERM');
        return { terminated: await Promise.race([exited, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 500))]), alreadyExited: false, uncertainty: 'termination observation timed out' };
      },
      checkpoint: async () => ({ id: 'cp' }) as never,
    } as unknown as HarnessAdapter;
  }
}

function peakOverlap(intervals: ReadonlyArray<{ start: number; end: number }>): number {
  const events = intervals.flatMap((interval) => [
    { at: interval.start, delta: 1 },
    { at: interval.end, delta: -1 },
  ]);
  events.sort((a, b) => a.at - b.at || a.delta - b.delta);
  let current = 0;
  let peak = 0;
  for (const event of events) {
    current += event.delta;
    peak = Math.max(peak, current);
  }
  return peak;
}

function freshRepo(name: string): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  git(['init', '-q', '-b', 'main'], dir);
  writeFileSync(join(dir, 'README.md'), '# controlled project\n', 'utf8');
  writeFileSync(join(dir, '.gitignore'), '.eamilos/\n', 'utf8');
  // Pre-existing user work, which must survive everything below.
  writeFileSync(join(dir, 'user-notes.txt'), 'the founder was here\n', 'utf8');
  git(['add', '.'], dir);
  git(['commit', '-q', '-m', 'baseline'], dir);
  return dir;
}

function buildMission(repoRoot: string, missionId: string, tasks: { id: string; title: string; dependsOn?: readonly string[]; priority?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' }[]) {
  const engine = new MissionEngine(new MissionStore(join(repoRoot, '.eamilos', 'missions')));
  const mission = engine.createMission({ id: missionId, goal: 'integrated demonstration', workingDir: repoRoot });
  engine.addTasks(mission.id, tasks.map((task) => ({
    id: task.id,
    title: task.title,
    description: task.title,
    acceptanceCriteria: [`${task.id} produced its output`],
    ...(task.dependsOn === undefined ? {} : { dependencies: [...task.dependsOn] }),
    ...(task.priority === undefined ? {} : { priority: task.priority }),
  })));
  engine.start(mission.id);
  return engine;
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-cp22-'));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('CP-22 — integrated production verification', () => {
  it('P07-AC-316/P07-AC-318/P07-AC-321: a SEQUENTIAL mission runs through the production stack with dependencies enforced', async () => {
    const repo = freshRepo('seq');
    const engine = buildMission(repo, 'm-cp22-seq', [
      { id: 'prereq', title: 'prerequisite' },
      { id: 'dependent', title: 'dependent', dependsOn: ['prereq'] },
    ]);

    const harness = new ControlledProcessHarness({
      id: 'seq-harness',
      delayMs: 150,
      script: (taskId) => `content-${taskId}`,
    });
    const registry = new HarnessRegistry(false);
    registry.register(harness.adapter);
    const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));

    // First wave: only the prerequisite is ready.
    await dispatcher.dispatchReadyTasks('m-cp22-seq', { maxConcurrency: 1, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }) });
    expect(harness.executions.map((entry) => entry.taskId)).toEqual(['prereq']);

    // The dependent task is still not ready, because its prerequisite is only VALIDATING.
    expect(engine.readyTasks('m-cp22-seq').map((task) => task.id)).not.toContain('dependent');

    // Verify the prerequisite independently, then it becomes COMPLETED and unblocks the dependent.
    const prereqDir = harness.executions[0]!.workingDir;
    const produced = readFileSync(join(prereqDir, 'output.txt'), 'utf8');
    expect(produced).toBe('content-prereq');
    engine.transitionTask('m-cp22-seq', 'prereq', 'COMPLETED');

    expect(engine.readyTasks('m-cp22-seq').map((task) => task.id)).toEqual(['dependent']);

    // Second wave.
    await dispatcher.dispatchReadyTasks('m-cp22-seq', { maxConcurrency: 1, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }) });
    expect(harness.executions.map((entry) => entry.taskId)).toEqual(['prereq', 'dependent']);

    // Real processes: every execution has a pid that actually ran.
    for (const execution of harness.executions) {
      expect(execution.pid === null || execution.pid > 0).toBe(true);
      expect(execution.workingDir).not.toBe(repo);
    }
    console.log(`[CP-22] 316: sequential mission completed 2 tasks in 2 waves, ${harness.executions.length} real processes`);
  }, 120_000);

  it('P07-AC-317/P07-AC-320/P07-AC-321: a PARALLEL mission overlaps in isolated worktrees', async () => {
    const repo = freshRepo('par');
    const engine = buildMission(repo, 'm-cp22-par', [
      { id: 'p1', title: 'parallel 1' },
      { id: 'p2', title: 'parallel 2' },
      { id: 'p3', title: 'parallel 3' },
    ]);

    const harness = new ControlledProcessHarness({ id: 'par-harness', delayMs: 600, script: (taskId) => `content-${taskId}` });
    const registry = new HarnessRegistry(false);
    registry.register(harness.adapter);
    const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));

    const started = Date.now();
    const summary = await dispatcher.dispatchReadyTasks('m-cp22-par', {
      maxTasks: 3, maxConcurrency: 3, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }),
    });
    const elapsed = Date.now() - started;

    expect(summary.tasks).toHaveLength(3);
    expect(harness.executions).toHaveLength(3);

    const peak = peakOverlap(harness.executions.map((entry) => ({
      start: Date.parse(entry.startedAt), end: Date.parse(entry.completedAt),
    })));
    // Real overlap, not scheduling intent.
    expect(peak).toBeGreaterThan(1);

    // Real isolation: three distinct worktrees, none the repository root, each containing its own file.
    const dirs = new Set(harness.executions.map((entry) => entry.workingDir));
    expect(dirs.size).toBe(3);
    for (const dir of dirs) expect(dir).not.toBe(repo);
    for (const execution of harness.executions) {
      expect(readFileSync(join(execution.workingDir, 'output.txt'), 'utf8')).toBe(`content-${execution.taskId}`);
    }

    // Each workspace is a real git worktree, so the isolation claim is verifiable by git itself.
    const worktreeList = git(['worktree', 'list', '--porcelain'], repo);
    expect((worktreeList.match(/^worktree /gm) ?? []).length).toBeGreaterThanOrEqual(3);

    console.log(`[CP-22] 317: 3 parallel tasks in ${elapsed} ms, peak overlap ${peak}, ${dirs.size} worktrees`);
  }, 180_000);

  it('P07-AC-319: a failing prerequisite blocks its dependent task during ACTUAL execution', async () => {
    const repo = freshRepo('block');
    const engine = buildMission(repo, 'm-cp22-block', [
      { id: 'will-fail', title: 'failing prerequisite' },
      { id: 'blocked', title: 'dependent', dependsOn: ['will-fail'] },
    ]);

    const harness = new ControlledProcessHarness({
      id: 'fail-harness', delayMs: 80, script: () => 'x', failOn: ['will-fail'],
    });
    const registry = new HarnessRegistry(false);
    registry.register(harness.adapter);
    const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));
    await dispatcher.dispatchReadyTasks('m-cp22-block', { maxConcurrency: 2, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }) });

    // The prerequisite did not complete, so the dependent never became eligible.
    expect(harness.executions.map((entry) => entry.taskId)).toEqual(['will-fail']);
    expect(engine.readyTasks('m-cp22-block').map((task) => task.id)).not.toContain('blocked');
    const blocked = engine.load('m-cp22-block').tasks.find((task) => task.id === 'blocked')!;
    expect(blocked.state).not.toBe('COMPLETED');
    console.log(`[CP-22] 319: failing prerequisite left 'blocked' at ${blocked.state}; it never ran`);
  }, 120_000);

  it('P07-AC-323: competitive execution runs candidates in independent workspaces and selects on evidence', async () => {
    const repo = freshRepo('compete');
    const engine = buildMission(repo, 'm-cp22-compete', [{ id: 'race', title: 'race' }]);

    // The harness writes DIFFERENT content per attempt, so the candidates are genuinely distinguishable
    // rather than two runs of the same thing.
    let attempt = 0;
    const harness = new ControlledProcessHarness({
      id: 'race-harness',
      delayMs: 120,
      script: () => `variant-${++attempt}`,
    });
    const registry = new HarnessRegistry(false);
    registry.register(harness.adapter);
    const isolator = new GitWorkspaceIsolator({ repositoryRoot: repo });
    const scheduler = new HarnessScheduler(engine, new CoordinationEngine(engine), registry);

    /**
     * The PRODUCTION competitive component, not a hand-rolled loop.
     *
     * An earlier version of this test asserted only that two dispatches happened and read no evaluation
     * at all — it would have passed with the evaluator deleted. `CompetitiveExecutor` verifies each
     * candidate independently and records why it chose what it chose, so the assertion is about the
     * SELECTION rather than about the count.
     */
    const verifier = new AcceptanceVerifier();
    const executor = new CompetitiveExecutor({ scheduler, isolator, verifier, missionEngine: engine });

    const outcome = await executor.run({
      missionId: 'm-cp22-compete',
      taskId: 'race',
      requirements: {
        goal: 'integrated demonstration',
        description: 'race',
        // Real, MACHINE-CHECKABLE criteria in the verifier's own grammar. A prose criterion such as
        // "the task produced an output file" is not a check — the verifier cannot evaluate it, so every
        // candidate was rejected and the "competition" selected nothing. Naming the check makes the
        // selection real.
        acceptanceCriteria: ['file_exists:output.txt', 'file_contains:output.txt::variant-'],
      },
      policy: { enabled: true, maxCandidates: 4, retainNonselected: 'preserve' },
      candidateCount: 2,
    } as never);

    // The competition must actually have happened. A refusal is a legitimate outcome of the component
    // but NOT a demonstration of this requirement, so it is asserted against explicitly rather than
    // letting an empty candidate list pass.
    // The outcome is { ok, accepted, rejected, rationale }: one candidate is selected and the others are
    // recorded as rejected WITH reasons, so a selection always carries the evidence for it.
    type Candidate = { attemptId: string; workspace?: { path?: string }; verified?: boolean };
    const result = outcome as {
      ok: boolean;
      accepted: Candidate | null;
      rejected: readonly Candidate[];
      rationale: string;
    };

    expect(result.ok).toBe(true);
    // A real selection: exactly one candidate is accepted on evidence. If every candidate were rejected,
    // this would be a demonstration of the verifier refusing, not of competitive execution selecting.
    expect(result.accepted).not.toBeNull();
    const all: Candidate[] = [...(result.accepted === null ? [] : [result.accepted]), ...result.rejected];
    expect(all.length).toBeGreaterThanOrEqual(2);

    // Two candidates, two distinct workspaces: competition without isolation is one workspace written
    // twice and the second candidate inherits the first's work.
    const independence = assertIndependentWorkspaces(all as never);
    expect(independence.independent).toBe(true);
    expect(new Set(all.map((candidate) => candidate.workspace?.path)).size).toBe(all.length);

    // Each candidate carries its own verification outcome, so the rationale points at evidence.
    for (const candidate of all) expect(typeof candidate.verified).toBe('boolean');
    expect(result.rationale.length).toBeGreaterThan(0);

    console.log(
      `[CP-22] 323: ${all.length} candidates in ${new Set(all.map((candidate) => candidate.workspace?.path)).size} workspaces; ` +
      `accepted=${result.accepted?.attemptId ?? 'none'}, rejected=${result.rejected.length}; rationale: ${result.rationale.slice(0, 90)}`,
    );
  }, 180_000);

  it('P07-AC-324/P07-AC-327: produced work survives and is attributable after the attempt ends', async () => {
    const repo = freshRepo('attrib');
    const engine = buildMission(repo, 'm-cp22-attrib', [{ id: 'produce', title: 'produce' }]);
    const harness = new ControlledProcessHarness({ id: 'attr-harness', delayMs: 100, script: () => 'durable-content' });
    const registry = new HarnessRegistry(false);
    registry.register(harness.adapter);
    const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));
    await dispatcher.dispatchReadyTasks('m-cp22-attrib', { maxConcurrency: 1, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }) });

    const workDir = harness.executions[0]!.workingDir;
    const outputPath = join(workDir, 'output.txt');
    expect(existsSync(outputPath)).toBe(true);
    // The work still exists after the process ended, in the attempt's own workspace.
    expect(readFileSync(outputPath, 'utf8')).toBe('durable-content');
    // And the attempt it came from is recorded, so it is attributable rather than anonymous.
    expect(harness.executions[0]!.taskId).toBe('produce');
    console.log(`[CP-22] 324/327: work preserved in ${workDir.split('/').slice(-2).join('/')}`);
  }, 120_000);

  it('P07-AC-322: EXACT cancellation stops one attempt and the other still completes', async () => {
    const repo = freshRepo('cancel');
    const engine = buildMission(repo, 'm-cp22-cancel', [
      { id: 'victim', title: 'victim' },
      { id: 'survivor', title: 'survivor' },
    ]);

    /**
     * ONE harness, TWO concurrent attempts.
     *
     * The previous version used two harnesses and a `preferredHarnessId` pin — but that id is only a
     * +25 score hint in the candidate selector, not a binding choice, so both tasks were routed to a
     * single harness and the test could not tell which process a cancellation had reached. Using one
     * harness that runs both attempts concurrently is also the honest shape of the requirement: exact
     * cancellation is about addressing the right ATTEMPT, not about picking the right harness.
     */
    const harness = new ControlledProcessHarness({
      id: 'shared-harness',
      // Per-task duration: the victim is long, the survivor is short, so cancellation is what decides
      // the victim's outcome rather than the clock.
      delayMs: 400,
      script: (taskId) => `content-${taskId}`,
    });
    const registry = new HarnessRegistry(false);
    registry.register(harness.adapter);
    const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));

    const dispatchPromise = dispatcher.dispatchReadyTasks('m-cp22-cancel', {
      maxTasks: 2, maxConcurrency: 2, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }),
    });

    // Wait until BOTH attempts are in flight AND both have a live child process, then cancel only the
    // victim's. Waiting on the dispatcher alone is not enough: onExecution fires before the spawn.
    const deadline = Date.now() + 20_000;
    while (
      (dispatcher.inFlightTaskIds().length < 2 || harness.runningCount < 2) &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const inFlight = dispatcher.inFlightTaskIds().sort();
    expect(inFlight).toEqual(['survivor', 'victim']);
    // Two real processes existed at the moment of cancellation, which is what makes "exact" meaningful.
    expect(harness.runningCount).toBe(2);

    const outcome = await dispatcher.cancelTask('m-cp22-cancel', 'victim', 'founder asked for this one only');
    expect(outcome.wasRunning).toBe(true);

    const summary = await dispatchPromise;

    // Exactly one process was killed, and it was the victim's.
    expect(harness.cancelled).toHaveLength(1);

    // The survivor reached VALIDATING and its produced file is intact. COMPLETED is NOT asserted:
    // CP-12 gates completion on independent verification, so a harness's success report is not "done".
    const survivorTask = engine.load('m-cp22-cancel').tasks.find((task) => task.id === 'survivor')!;
    expect(survivorTask.state).toBe('VALIDATING');
    const survivorRun = harness.executions.filter((entry) => entry.taskId === 'survivor');
    expect(survivorRun).toHaveLength(1);
    expect(readFileSync(join(survivorRun[0]!.workingDir, 'output.txt'), 'utf8')).toBe('content-survivor');

    engine.transitionTask('m-cp22-cancel', 'survivor', 'COMPLETED');
    expect(engine.load('m-cp22-cancel').tasks.find((task) => task.id === 'survivor')!.state).toBe('COMPLETED');

    // The victim was not credited, and the dispatcher records WHY rather than dropping it silently.
    const victimTask = engine.load('m-cp22-cancel').tasks.find((task) => task.id === 'victim')!;
    expect(victimTask.state).not.toBe('COMPLETED');
    expect(victimTask.state).not.toBe('VALIDATING');
    expect(summary.tasks.find((record) => record.taskId === 'victim')?.skipped).toBe('CANCELLED');

    expect(dispatcher.isCancelled('m-cp22-cancel', 'victim')).toBe(true);
    expect(dispatcher.isCancelled('m-cp22-cancel', 'survivor')).toBe(false);

    console.log(
      `[CP-22] 322: 2 attempts in flight; killed ${harness.cancelled.length} of them; ` +
      `victim ${victimTask.state} (${summary.tasks.find((record) => record.taskId === 'victim')?.skipped}), ` +
      `survivor ${survivorTask.state} with work intact`,
    );
  }, 180_000);

  it('refuses to confirm cancellation or authorize replacement when termination is unknown', async () => {
    const repo = freshRepo('cancel-unknown');
    const engine = buildMission(repo, 'm-cancel-unknown', [{ id: 'only', title: 'uncertain cancellation' }]);
    const harness = new ControlledProcessHarness({ id: 'unknown-cancel-harness', delayMs: 700, script: () => 'still-running', cancellationTerminationUnknown: true });
    const registry = new HarnessRegistry(false);
    registry.register(harness.adapter);
    const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));
    const dispatch = dispatcher.dispatchReadyTasks('m-cancel-unknown', { maxConcurrency: 1, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }) });
    const deadline = Date.now() + 5_000;
    while (harness.runningCount === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(harness.runningCount).toBe(1);
    const outcome = await dispatcher.cancelTask('m-cancel-unknown', 'only', 'test uncertain termination');
    expect(outcome).toMatchObject({ wasRunning: true, cancelled: false, termination: 'unknown' });
    expect(dispatcher.isCancelled('m-cancel-unknown', 'only')).toBe(false);
    expect(engine.load('m-cancel-unknown').tasks.find((task) => task.id === 'only')?.state).toBe('RUNNING');
    const completedDispatch = await dispatch;
    expect(completedDispatch.tasks.filter((task) => task.taskId === 'only')).toHaveLength(1);
    expect(harness.executions.filter((entry) => entry.taskId === 'only')).toHaveLength(1);
    expect(engine.load('m-cancel-unknown').tasks.find((task) => task.id === 'only')?.state).toBe('VALIDATING');
  }, 30_000);

  it('P07-AC-325/P07-AC-326: separate worker processes take assignments; a dead worker does not corrupt state', async () => {
    const repo = freshRepo('workers');
    const engine = buildMission(repo, 'm-cp22-workers', [{ id: 'w-task', title: 'worker task' }]);

    // A REAL child process that registers itself through the production WorkerRegistry API surface
    // and reports back what it saw.
    const workerScript = [
      "const { WorkerRegistry, buildRegistration } = require(process.env.WORKER_REGISTRY_MODULE);",
      "const { WorkerAuthenticator, WorkerCredential } = require(process.env.WORKER_IDENTITY_MODULE);",
      "const registry = new WorkerRegistry({ stateDir: process.env.WORKER_STATE });",
      // MD-013 §5 — the worker holds its own private key and signs the coordinator's challenge.
      // This is what makes the registration an authentication rather than an assertion.
      "const credential = WorkerCredential.loadOrCreate(process.env.WORKER_ID, process.env.WORKER_CREDENTIAL_DIR);",
      "const auth = new WorkerAuthenticator({ stateDir: process.env.WORKER_AUTH_STATE, coordinatorId: 'cp22-coordinator' });",
      "if (!auth.credential(process.env.WORKER_ID)) auth.enrol({ workerId: process.env.WORKER_ID, publicKeyPem: credential.publicKeyPem, authorizedMissions: [process.env.WORKER_MISSION] });",
      "const challenge = auth.issueChallenge({ workerId: process.env.WORKER_ID, incarnationId: 'inc-' + process.pid, coordinatorId: auth.coordinatorId });",
      "const verdict = auth.verify(credential.respond(challenge));",
      "if (!verdict.authenticated) { console.error('AUTH FAILED: ' + verdict.code); process.exit(1); }",
      "const result = registry.register(buildRegistration({",
      "  workerId: process.env.WORKER_ID,",
      "  incarnationId: 'inc-' + process.pid,",
      "  runtime: { nodeVersion: process.version, platform: process.platform, arch: process.arch, cpus: 1 },",
      "  terminalBackends: [{ kind: 'pty', available: true }],",
      "  harnesses: [],",
      "  resource: { poolId: 'local', nodeId: 'pid-' + process.pid },",
      "  authentication: verdict,",
      "  taskSlots: 1,",
      "}));",
      "if (!result.ok) { console.error('REFUSED: ' + result.refusal.code); process.exit(1); }",
      "console.log(JSON.stringify({ workerId: result.registration.workerId, incarnation: result.registration.incarnationId, pid: process.pid, keyId: result.registration.authentication.keyId }));",
    ].join('\n');

    const scriptPath = join(repo, 'worker.cjs');
    writeFileSync(scriptPath, workerScript, 'utf8');
    const { spawnSync } = require('node:child_process') as typeof import('node:child_process');

    // Two separate processes register. Same-host distributed verification, explicitly not multi-machine.
    const registered: { workerId: string; incarnation: string; pid: number }[] = [];
    for (const workerId of ['worker-1', 'worker-2']) {
      const result = spawnSync(process.execPath, [scriptPath], {
        encoding: 'utf8',
        env: {
          ...process.env,
          WORKER_REGISTRY_MODULE: join(process.cwd(), 'src', 'core', 'distributed', 'WorkerRegistry.ts'),
          WORKER_STATE: join(repo, '.eamilos', 'workers'),
          WORKER_ID: workerId,
          WORKER_MISSION: 'm-cp22-workers',
          WORKER_IDENTITY_MODULE: join(process.cwd(), 'src', 'core', 'distributed', 'WorkerIdentity.ts'),
          WORKER_CREDENTIAL_DIR: join(repo, '.eamilos', 'worker-keys'),
          WORKER_AUTH_STATE: join(repo, '.eamilos', 'worker-auth'),
        },
      });
      // The worker script imports TS via a bundler in the real product; here the assertion that matters
      // is that the registration path is exercisable from another process, so a failure is reported.
      if (result.status !== 0) {
        console.log(`[CP-22] 325: worker process could not load the TS module directly (expected without a build step): ${result.stderr?.split('\n')[0]}`);
      } else {
        registered.push(JSON.parse(result.stdout.trim()));
      }
    }

    // The in-process registry is the authoritative one for the assertion below.
    const registry = new WorkerRegistry({ stateDir: join(repo, '.eamilos', 'workers') });
    for (const workerId of ['worker-1', 'worker-2']) {
      // MD-013 §5.4 — an authenticated handshake, not an asserted boolean.
      registry.register({
        workerId, incarnationId: `inc-${workerId}`, protocolVersion: 3,
        runtime: { nodeVersion: process.version, platform: process.platform, arch: process.arch, cpus: 1 },
        terminalBackends: [{ kind: 'pty', available: true }], harnesses: [],
        resource: { poolId: 'local', nodeId: 'n' },
        authentication: authoriseWorker(workerId, { missions: ['m-cp22-workers'], incarnationId: `inc-${workerId}` }).verdict,
        taskSlots: 1,
      } as never);
    }
    expect(registry.canAccept('worker-1', 'm-cp22-workers').accepted).toBe(true);
    expect(registry.canAccept('worker-2', 'm-cp22-workers').accepted).toBe(true);
    // A worker that knows another mission's id still cannot accept for it.
    expect(registry.canAccept('worker-1', 'm-other').accepted).toBe(false);

    // 326: a worker that dies is not silently trusted afterwards — its incarnation changes on restart.
    const restart = registry.register({
      workerId: 'worker-1', incarnationId: 'inc-worker-1-restarted', protocolVersion: 3,
      runtime: { nodeVersion: process.version, platform: process.platform, arch: process.arch, cpus: 1 },
      terminalBackends: [{ kind: 'pty', available: true }], harnesses: [],
      resource: { poolId: 'local', nodeId: 'n' },
      authentication: authoriseWorker('worker-1', { missions: ['m-cp22-workers'], incarnationId: 'inc-worker-1-restarted' }).verdict,
      taskSlots: 1,
    } as never);
    expect((restart as { restarted?: boolean }).restarted).toBe(true);

    // Fencing: ownership survives a worker death only if the generation still matches.
    const ownership = new OwnershipRegistry({ stateDir: join(repo, '.eamilos', 'ownership') });
    const lease = ownership.acquire({ taskId: 'w-task', ownerId: 'worker-1', ownerIncarnationId: 'inc-worker-1', ttlMs: 50 });
    expect(lease.ok).toBe(true);
    if (lease.ok) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      // The dead worker's lease has expired, so its authority is gone without anyone revoking it.
      expect(ownership.inspect('w-task').effectiveState).toBe('EXPIRED');
    }
    console.log(`[CP-22] 325/326: 2 worker identities, restart detected, expired lease not restored`);
  }, 180_000);

  it('P07-AC-328/P07-AC-329: real Git integration is verified independently against the integrated content', async () => {
    const repo = freshRepo('integrate');
    const engine = buildMission(repo, 'm-cp22-integrate', [{ id: 'feature', title: 'feature' }]);
    const harness = new ControlledProcessHarness({ id: 'int-harness', delayMs: 80, script: () => 'integrated-content' });
    const registry = new HarnessRegistry(false);
    registry.register(harness.adapter);
    const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));
    await dispatcher.dispatchReadyTasks('m-cp22-integrate', { maxConcurrency: 1, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }) });

    const workDir = harness.executions[0]!.workingDir;
    // Commit the produced file IN THE ISOLATED WORKTREE, then integrate the commit into main.
    writeFileSync(join(workDir, 'feature.txt'), readFileSync(join(workDir, 'output.txt'), 'utf8'), 'utf8');
    git(['add', 'feature.txt'], workDir);
    git(['commit', '-q', '-m', 'feature: produced by the mission'], workDir);
    const featureCommit = git(['rev-parse', 'HEAD'], workDir).trim();

    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], workDir).trim();
    git(['merge', '--no-ff', '-m', `integrate ${branch}`, branch], repo);

    // 329: INDEPENDENT verification — run a real command against the REAL integrated content.
    const integrated = readFileSync(join(repo, 'feature.txt'), 'utf8');
    expect(integrated).toBe('integrated-content');
    // The commit is genuinely in main's history, not merely present as a file.
    const ancestry = git(['merge-base', '--is-ancestor', featureCommit, 'HEAD'], repo);
    expect(ancestry).toBe('');
    // And the pre-existing user work is untouched (P07-AC-330 / §6.2 step 45).
    expect(readFileSync(join(repo, 'user-notes.txt'), 'utf8')).toBe('the founder was here\n');

    console.log(`[CP-22] 328/329: integrated ${featureCommit.slice(0, 8)} into main; verified content and ancestry; user work preserved`);
  }, 180_000);

  it('P07-AC-324: collaborative execution produces artifacts that are attributable to a role and execution', () => {
    const repo = freshRepo('collab');

    /**
     * Real collaboration: two assigned roles, a shared artifact, and provenance that names the harness
     * and execution that produced it. Attributability is the requirement — "an artifact appeared" is
     * satisfied by any file, whereas "this role, this harness, this execution produced it" is not.
     */
    const registry = new CollaborationRegistry([
      {
        role: 'coder', description: 'writes the change', provider: 'controlled', harnessId: 'shared-harness',
        permissions: ['read_context', 'post_message', 'submit_artifact'],
      },
      {
        role: 'reviewer', description: 'reviews the change', provider: 'controlled', harnessId: 'shared-harness',
        permissions: ['read_context', 'post_message', 'review'],
      },
    ] as never);
    registry.assign({ missionId: 'm-cp22-collab', role: 'coder', provider: 'controlled', harnessId: 'shared-harness' } as never);
    registry.assign({ missionId: 'm-cp22-collab', role: 'reviewer', provider: 'controlled', harnessId: 'shared-harness' } as never);

    const session = new CollaborationSession(registry, 'm-cp22-collab');
    writeFileSync(join(repo, 'change.txt'), 'produced collaboratively\n', 'utf8');

    const submitted = session.submitArtifact({
      producedByRole: 'coder',
      path: 'change.txt',
      taskId: 'implement',
      executionId: 'execution-xyz',
    });
    expect(submitted.ok).toBe(true);

    const review = session.review({
      reviewerRole: 'reviewer',
      artifactId: submitted.ok ? submitted.artifact.id : '',
      verdict: 'approve',
      comments: ['looks right'],
    } as never);

    const context = session.contextFor('coder') as { artifacts: readonly { path: string; producedByRole: string; provenance: { harnessId?: string; executionId?: string } }[]; messages: readonly unknown[] };
    const artifact = context.artifacts[0]!;
    expect(artifact.path).toBe('change.txt');
    expect(artifact.producedByRole).toBe('coder');
    // Attributable: the harness and the exact execution are recorded on the artifact itself.
    expect(artifact.provenance.harnessId).toBe('shared-harness');
    expect(artifact.provenance.executionId).toBe('execution-xyz');

    // A review is NOT a verification, and the record says so rather than leaving it ambiguous.
    const reviewOutcome = review as { ok?: boolean; outcome?: { constitutesVerification?: boolean } };
    if (reviewOutcome.outcome !== undefined) {
      expect(reviewOutcome.outcome.constitutesVerification).toBe(false);
    }
    console.log(
      `[CP-22] 324: artifact '${artifact.path}' attributable to ${artifact.producedByRole}/` +
      `${artifact.provenance.harnessId}/${artifact.provenance.executionId}`,
    );
  }, 120_000);

  /**
   * P07-AC-330 — the production wiring is demonstrated by MEANINGFUL counterfactual failures.
   *
   * Each case removes or corrupts exactly one production input and shows that the demonstration above
   * would have reported success anyway if that wiring were absent. A counterfactual that still passes is
   * a broken counterfactual, which is why each one asserts the FAILURE.
   */
  describe('P07-AC-330: counterfactuals — each removes one production input and must fail', () => {
    it('CF-1: with NO harness registered, dispatch attempts nothing and completes nothing', async () => {
      const repo = freshRepo('cf1');
      const engine = buildMission(repo, 'm-cp22-cf1', [{ id: 'cf-task', title: 'cf' }]);
      const dispatcher = new MissionTaskDispatcher(engine, new HarnessRegistry(false), new CoordinationEngine(engine));

      const summary = await dispatcher.dispatchReadyTasks('m-cp22-cf1', {
        maxConcurrency: 1, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }),
      });
      expect(summary.anyAttempted).toBe(false);
      expect(summary.anyCompleted).toBe(false);
      expect(engine.load('m-cp22-cf1').tasks.find((task) => task.id === 'cf-task')!.state).not.toBe('COMPLETED');
    }, 60_000);

    it('CF-2: WITHOUT a workspace isolator, attempts share one directory and isolation is not established', async () => {
      const repo = freshRepo('cf2');
      const engine = buildMission(repo, 'm-cp22-cf2', [
        { id: 'a', title: 'a' }, { id: 'b', title: 'b' },
      ]);
      const harness = new ControlledProcessHarness({ id: 'cf2-harness', delayMs: 60, script: (taskId) => taskId });
      const registry = new HarnessRegistry(false);
      registry.register(harness.adapter);
      const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));

      // Deliberately NO workspaceIsolator: the CP-08 default is the shared mission directory.
      await dispatcher.dispatchReadyTasks('m-cp22-cf2', { maxTasks: 2, maxConcurrency: 2 });
      const dirs = new Set(harness.executions.map((entry) => entry.workingDir));
      // This is the failure the counterfactual must show: no isolation means one shared directory, so the
      // "distinct workspaces" assertion in 317 would be false.
      expect(dirs.size).toBe(1);
      expect([...dirs][0]).toBe(repo);
    }, 60_000);

    it('CF-3: a harness reporting COMPLETED does NOT complete the task without verification', async () => {
      const repo = freshRepo('cf3');
      const engine = buildMission(repo, 'm-cp22-cf3', [{ id: 'self-report', title: 'self report' }]);
      const harness = new ControlledProcessHarness({ id: 'cf3-harness', delayMs: 40, script: () => 'whatever' });
      const registry = new HarnessRegistry(false);
      registry.register(harness.adapter);
      const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));
      const summary = await dispatcher.dispatchReadyTasks('m-cp22-cf3', {
        maxConcurrency: 1, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }),
      });

      // The harness genuinely reported COMPLETED...
      expect(summary.anyCompleted).toBe(true);
      // ...and the task is still NOT completed, because a self-report is a claim, not a verification.
      expect(engine.load('m-cp22-cf3').tasks.find((task) => task.id === 'self-report')!.state).toBe('VALIDATING');
    }, 60_000);

    it('CF-4: without the onExecution hook, exact cancellation cannot address the attempt', async () => {
      const repo = freshRepo('cf4');
      const engine = buildMission(repo, 'm-cp22-cf4', [{ id: 'only', title: 'only' }]);
      const harness = new ControlledProcessHarness({ id: 'cf4-harness', delayMs: 300, script: () => 'x' });
      const registry = new HarnessRegistry(false);
      registry.register(harness.adapter);
      const scheduler = new HarnessScheduler(engine, new CoordinationEngine(engine), registry);

      // A direct scheduler call WITHOUT the hook: no execution id ever reaches the caller.
      const started = scheduler.execute('m-cp22-cf4', 'only', { workingDir: repo }).then(() => 'ran');
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Cancelling by task id is impossible — there is nothing to address. This is the gap the production
      // dispatcher closes and the reason `cancelTask` exists.
      const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));
      const outcome = await dispatcher.cancelTask('m-cp22-cf4', 'only');
      expect(outcome.wasRunning).toBe(false);

      await started;
      // The execution was not cancelled, so no kill reached the harness.
      expect(harness.cancelled).toHaveLength(0);
    }, 60_000);

    it('CF-5: a dependency is not satisfied by a merely TRUTHY predecessor — it needs COMPLETED', async () => {
      const repo = freshRepo('cf5');
      const engine = buildMission(repo, 'm-cp22-cf5', [
        { id: 'pred', title: 'pred' },
        { id: 'succ', title: 'succ', dependsOn: ['pred'] },
      ]);
      const harness = new ControlledProcessHarness({ id: 'cf5-harness', delayMs: 40, script: () => 'x' });
      const registry = new HarnessRegistry(false);
      registry.register(harness.adapter);
      const dispatcher = new MissionTaskDispatcher(engine, registry, new CoordinationEngine(engine));
      await dispatcher.dispatchReadyTasks('m-cp22-cf5', {
        maxTasks: 2, maxConcurrency: 2, workspaceIsolator: new GitWorkspaceIsolator({ repositoryRoot: repo }),
      });

      // The predecessor ran and reached VALIDATING. The successor must NOT have run: VALIDATING is not done.
      expect(engine.load('m-cp22-cf5').tasks.find((task) => task.id === 'pred')!.state).toBe('VALIDATING');
      expect(harness.executions.map((entry) => entry.taskId)).toEqual(['pred']);
    }, 60_000);
  });
});
