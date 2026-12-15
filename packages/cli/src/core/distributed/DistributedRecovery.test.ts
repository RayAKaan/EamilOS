/**
 * EAM-P07 CP-16 — distributed recovery and continuity.
 *
 * ## The rule these tests exist to defend
 *
 * A lease expiring does not mean the process ended. The dangerous case is not "the worker died" — that
 * is easy. It is "the worker became invisible and a replacement started while the original was still
 * alive", which runs the same task twice against the same workspace. Every test that touches
 * replacement therefore asserts the refusal side as carefully as the success side.
 *
 * ## Real processes, again
 *
 * `interruptionIsDetectedFromARealProcess` kills a real child and observes the real exit, so
 * "termination was assessed" is evidence rather than a constructor argument. The recovery of a killed
 * worker runs the replacement in a second real process and checks the portable context reached it.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WorkerRegistry } from './WorkerRegistry.js';
import { DISTRIBUTED_PROTOCOL_VERSION } from './DistributedDispatch.js';
import {
  DurableAssignmentStore,
  assessTermination,
  decideRecovery,
  reconcileOnRestart,
  reevaluateReplacement,
  verifyCheckpointChain,
  type DurableAssignment,
} from './DistributedRecovery.js';
import { authoriseWorker } from './testAuth.js';
import { buildRegistration } from './WorkerRegistry.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';
let stateDir = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-cp16-${short}-`));
  stateDir = join(root, 'distributed');
  mkdirSync(stateDir, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const runtime = { nodeVersion: process.version, platform: process.platform, arch: process.arch, cpus: 1 };

function registerWorker(registry: WorkerRegistry, workerId: string, overrides: Record<string, unknown> = {}) {
  return registry.register({
    workerId,
    incarnationId: `inc-${workerId}-1`,
    protocolVersion: DISTRIBUTED_PROTOCOL_VERSION,
    runtime,
    terminalBackends: [{ kind: 'herdr', available: true }],
    harnesses: [{ harnessId: 'controlled', declared: true, verified: true }],
    capabilities: [{ name: 'code.edit', evidence: 'verified' }],
    capacity: { taskSlots: 2, usedSlots: 0 },
    resource: { poolId: 'local-pool' },
    authentication: authoriseWorker(workerId, { missions: ['m-cp16'], incarnationId: `inc-${workerId}-1` }).verdict,
    ...overrides,
  });
}

function beginAssignment(store: DurableAssignmentStore, overrides: Partial<Parameters<DurableAssignmentStore['begin']>[0]> = {}) {
  return store.begin({
    missionId: 'm-cp16',
    taskId: 't-1',
    workerId: 'w-alpha',
    workerIncarnationId: 'inc-w-alpha-1',
    leaseId: 'lease-t-1-1',
    generation: 1,
    harnessId: 'controlled',
    workingDir: join(root, 'workspace'),
    ...overrides,
  });
}

describe('CP-16 — interruption is detected, and unknown ownership is preserved', () => {
  it('P07-AC-226: a real process that is killed is assessed as terminated from its actual signal', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
      child.on('exit', (code, signal) => resolve({ code, signal })),
    );
    // Let it actually start, then kill it for real.
    await new Promise((resolve) => setTimeout(resolve, 120));
    child.kill('SIGKILL');
    const { code, signal } = await exited;

    const assessment = assessTermination({
      observation: { kind: 'ended', reason: 'killed', exitCode: code, signal: signal === null ? null : 9 },
    });

    expect(assessment.kind).toBe('terminated');
    if (assessment.kind !== 'terminated') throw new Error('unreachable');
    // The signal is the evidence, not an assumption that "it should be gone by now".
    expect(assessment.evidence).toBe('signal_observed');
    expect(assessment.detail).toContain('9');
  });

  it('P07-AC-226: a clean exit is reported as an exit, not as a signal', () => {
    const assessment = assessTermination({
      observation: { kind: 'ended', reason: 'exited', exitCode: 0, signal: null },
    });
    expect(assessment.kind).toBe('terminated');
    if (assessment.kind !== 'terminated') throw new Error('unreachable');
    expect(assessment.evidence).toBe('exit_observed');
  });

  it('P07-AC-227: an unobservable process is UNKNOWN, and a lease expiry does not make it terminated', () => {
    // The lease expired — that is all anyone knows. The process was never observed.
    const assessment = assessTermination({
      observation: { kind: 'unknown', why: 'the worker socket closed without an exit status' },
    });
    expect(assessment.kind).toBe('unknown');
    expect(assessment.kind).not.toBe('terminated');

    // And no observation at all is the same answer, not a convenient "ended".
    expect(assessTermination({ observation: undefined }).kind).toBe('unknown');
  });

  it('P07-AC-228: an unobservable holder BLOCKS replacement, and says why', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    const begun = beginAssignment(store);
    if (!begun.ok) throw new Error('could not begin assignment');

    const decision = decideRecovery({
      taskId: 't-1',
      assignment: store.read('t-1'),
      assessment: { kind: 'unknown', detail: 'no exit status was observed' },
      authoritativeGeneration: 1,
    });

    expect(decision.ok).toBe(false);
    if (decision.ok) throw new Error('unreachable');
    expect(decision.refusal.code).toBe('ownership_unknown');
    // The refusal carries the assessment, so a caller can report what it could and could not see.
    if (decision.refusal.code !== 'ownership_unknown') throw new Error('unreachable');
    expect(decision.refusal.assessment.kind).toBe('unknown');
    expect(decision.refusal.detail).toContain('not a terminated one');
  });

  it('P07-AC-228: a still-running holder blocks replacement even if its lease has expired', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store);

    const decision = decideRecovery({
      taskId: 't-1',
      assignment: store.read('t-1'),
      assessment: { kind: 'running', detail: 'pid 4242 is alive' },
      authoritativeGeneration: 1,
    });

    expect(decision.ok).toBe(false);
    if (decision.ok) throw new Error('unreachable');
    expect(decision.refusal.code).toBe('still_running');
    expect(decision.refusal.detail).toContain('twice');
  });

  it('P07-AC-226/P07-AC-232: an observed termination does authorise a replacement generation', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store);

    const decision = decideRecovery({
      taskId: 't-1',
      assignment: store.read('t-1'),
      assessment: { kind: 'terminated', evidence: 'signal_observed', detail: 'signalled 9' },
      authoritativeGeneration: 1,
    });

    expect(decision.ok).toBe(true);
    if (!decision.ok) throw new Error('unreachable');
    expect(decision.nextGeneration).toBe(2);
    // The workspace is named so a caller cannot lose the partial work by forgetting to look.
    expect(decision.preserveWorkspace).toBe(join(root, 'workspace'));
  });

  it('P07-AC-238: cancelled work is not resurrected by recovery', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store);
    store.finish({ taskId: 't-1', generation: 1, state: 'cancelled' });

    const decision = decideRecovery({
      taskId: 't-1',
      assignment: store.read('t-1'),
      assessment: { kind: 'terminated', evidence: 'exit_observed', detail: 'exited 0' },
      authoritativeGeneration: 1,
    });

    expect(decision.ok).toBe(false);
    if (decision.ok) throw new Error('unreachable');
    expect(decision.refusal.code).toBe('work_cancelled');

    // And the explicit cancellation signal has the same effect, so a caller cannot bypass it by
    // forgetting to persist the state first.
    const viaFlag = decideRecovery({
      taskId: 't-1',
      assignment: store.read('t-1'),
      assessment: { kind: 'terminated', evidence: 'exit_observed', detail: 'exited 0' },
      authoritativeGeneration: 1,
      cancelled: true,
    });
    expect(viaFlag.ok).toBe(false);
  });
});

describe('CP-16 — durable progress and partial work', () => {
  it('P07-AC-229: partial work is preserved and named after the holder is gone', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store);
    store.recordProgress({
      taskId: 't-1',
      generation: 1,
      sequence: 1,
      note: 'wrote the failing test',
      partialArtifacts: ['test/feature.test.ts'],
    });
    store.recordProgress({
      taskId: 't-1',
      generation: 1,
      sequence: 2,
      note: 'implemented half the parser',
      partialArtifacts: ['src/parser.ts'],
    });

    const context = store.portableContext('t-1');
    expect(context).toBeDefined();
    // Both files survive, and the context names them rather than copying or discarding them.
    expect([...context!.partialArtifacts].sort()).toEqual(['src/parser.ts', 'test/feature.test.ts']);
    expect(context!.completedWork).toHaveLength(2);
    expect(context!.nextGeneration).toBe(2);
  });

  it('P07-AC-230: a checkpoint chain with a gap is NOT intact, and the gap is named', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store);
    store.recordProgress({ taskId: 't-1', generation: 1, sequence: 1, note: 'one' });
    // Sequence 2 never arrives.
    store.recordProgress({ taskId: 't-1', generation: 1, sequence: 3, note: 'three' });

    const verdict = verifyCheckpointChain(store.read('t-1')!);
    expect(verdict.intact).toBe(false);
    expect(verdict.missing).toEqual([2]);
    expect(verdict.detail).toContain('gap');
  });

  it('P07-AC-230: a contiguous chain IS intact, and an empty one is not', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store, { taskId: 't-contig' });
    store.recordProgress({ taskId: 't-contig', generation: 1, sequence: 1, note: 'a' });
    store.recordProgress({ taskId: 't-contig', generation: 1, sequence: 2, note: 'b' });
    expect(verifyCheckpointChain(store.read('t-contig')!).intact).toBe(true);

    beginAssignment(store, { taskId: 't-empty' });
    const empty = verifyCheckpointChain(store.read('t-empty')!);
    expect(empty.intact).toBe(false);
    expect(empty.detail).toContain('no checkpoints');
  });

  it('P07-AC-230: duplicate progress reports do not inflate the history', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store);
    store.recordProgress({ taskId: 't-1', generation: 1, sequence: 1, note: 'once' });
    const second = store.recordProgress({ taskId: 't-1', generation: 1, sequence: 1, note: 'once again' });

    expect(second.ok).toBe(true);
    expect(store.read('t-1')!.checkpoints).toHaveLength(1);
    expect(verifyCheckpointChain(store.read('t-1')!).intact).toBe(true);
  });

  it('P07-AC-237: a superseded worker cannot write progress into the replacement record', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store, { taskId: 't-stale', generation: 1 });
    store.markReplaced('t-stale', 2);
    beginAssignment(store, { taskId: 't-stale', generation: 2, workerId: 'w-beta' });

    // The dead worker's report finally arrives.
    const late = store.recordProgress({
      taskId: 't-stale',
      generation: 1,
      sequence: 5,
      note: 'late work from the old attempt',
    });

    expect(late.ok).toBe(false);
    if (late.ok) throw new Error('unreachable');
    expect(late.refusal.code).toBe('stale_fence');
    // The replacement's record is untouched.
    expect(store.read('t-stale')!.generation).toBe(2);
    expect(store.read('t-stale')!.checkpoints).toHaveLength(0);
  });
});

describe('CP-16 — replacement eligibility is re-evaluated, not remembered', () => {
  it('P07-AC-232: a worker that became ineligible after the failure is not offered as a replacement', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, 'w-alpha');
    registerWorker(registry, 'w-beta');
    // beta is drained after the attempt began — its earlier eligibility must not be reused.
    registry.setState('w-beta', 'DRAINING');

    const outcome = reevaluateReplacement({
      registry,
      missionId: 'm-cp16',
      harnessId: 'controlled',
      excludeWorkerIds: ['w-alpha'],
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.detail).toContain('re-evaluation');
    expect(outcome.refused.map((entry) => entry.code)).toContain('worker_draining');
  });

  it('P07-AC-232: an eligible alternative is found when one genuinely exists', () => {
    const registry = new WorkerRegistry({ stateDir });
    registerWorker(registry, 'w-alpha');
    registerWorker(registry, 'w-gamma');

    const outcome = reevaluateReplacement({
      registry,
      missionId: 'm-cp16',
      harnessId: 'controlled',
      excludeWorkerIds: ['w-alpha'],
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    expect(outcome.workerIds).toEqual(['w-gamma']);
  });
});

describe('CP-16 — coordinator restart reconciles rather than relaunches', () => {
  it('P07-AC-235: reconciliation classifies each assignment and launches nothing', () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store, { taskId: 'running-1' });
    beginAssignment(store, { taskId: 'dead-1' });
    beginAssignment(store, { taskId: 'invisible-1' });
    beginAssignment(store, { taskId: 'done-1' });
    store.finish({ taskId: 'done-1', generation: 1, state: 'completed' });

    const assessments: Record<string, ReturnType<typeof assessTermination>> = {
      'running-1': { kind: 'running', detail: 'alive' },
      'dead-1': { kind: 'terminated', evidence: 'exit_observed', detail: 'exited 1' },
      'invisible-1': { kind: 'unknown', detail: 'never observed' },
      'done-1': { kind: 'terminated', evidence: 'exit_observed', detail: 'exited 0' },
    };

    const plan = reconcileOnRestart({
      store,
      taskIds: ['running-1', 'dead-1', 'invisible-1', 'done-1', 'never-assigned'],
      assess: (assignment) => assessments[assignment.taskId],
    });

    const byTask = Object.fromEntries(plan.map((entry) => [entry.taskId, entry.recommendation]));
    expect(byTask['running-1']).toBe('adopt_running');
    expect(byTask['dead-1']).toBe('recoverable');
    // The one that matters: invisible is UNRESOLVED, never "recoverable".
    expect(byTask['invisible-1']).toBe('unresolved');
    expect(byTask['done-1']).toBe('nothing_to_do');
    expect(byTask['never-assigned']).toBe('nothing_to_do');

    // Completed work is explicitly not resumed (P07-AC-207).
    expect(plan.find((entry) => entry.taskId === 'done-1')!.detail).toContain('not resumed or repeated');
  });

  it('P07-AC-237: recovery is idempotent — a second decision against the same record is refused', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store, { taskId: 't-idem' });

    const first = decideRecovery({
      taskId: 't-idem',
      assignment: store.read('t-idem'),
      assessment: { kind: 'terminated', evidence: 'exit_observed', detail: 'exited 1' },
      authoritativeGeneration: 1,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('unreachable');

    // Admit the replacement, which advances the record.
    store.markReplaced('t-idem', first.nextGeneration);
    beginAssignment(store, { taskId: 't-idem', generation: 2, workerId: 'w-beta' });

    // A second recovery pass, using the OLD generation, must not produce a second replacement.
    const second = decideRecovery({
      taskId: 't-idem',
      assignment: { ...store.read('t-idem')!, generation: 1 } as DurableAssignment,
      assessment: { kind: 'terminated', evidence: 'exit_observed', detail: 'exited 1' },
      authoritativeGeneration: 2,
    });

    expect(second.ok).toBe(false);
    if (second.ok) throw new Error('unreachable');
    expect(second.refusal.code).toBe('stale_fence');
  });

  it('P07-AC-237: begin() refuses to open a second live assignment for the same task', async () => {
    const store = new DurableAssignmentStore({ stateDir });
    beginAssignment(store);
    const duplicate = beginAssignment(store, { workerId: 'w-beta', workerIncarnationId: 'inc-w-beta-1' });

    expect(duplicate.ok).toBe(false);
    if (duplicate.ok) throw new Error('unreachable');
    expect(duplicate.refusal.code).toBe('replacement_already_admitted');
  });
});

describe('CP-16 — portable context reaches the actual replacement process', () => {
  it(
    'P07-AC-234: a killed worker’s context is delivered to a real replacement process',
    async () => {
      const store = new DurableAssignmentStore({ stateDir });

      // The first worker starts, records progress, then is killed.
      const firstGeneration = beginAssignment(store, {
        workerId: 'w-alpha',
        workerIncarnationId: 'inc-w-alpha-1',
        generation: 1,
      });
      expect(firstGeneration.ok).toBe(true);
      store.recordProgress({
        taskId: 't-1',
        generation: 1,
        sequence: 1,
        note: 'added the parser skeleton',
        partialArtifacts: ['src/parser.ts'],
      });

      const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        worker.on('exit', (code, signal) => resolve({ code, signal })),
      );
      await new Promise((resolve) => setTimeout(resolve, 120));
      worker.kill('SIGKILL');
      const { code, signal } = await exited;

      const assessment = assessTermination({
        observation: { kind: 'ended', reason: 'killed', exitCode: code, signal: signal === null ? null : 9 },
      });
      const decision = decideRecovery({
        taskId: 't-1',
        assignment: store.read('t-1'),
        assessment,
        authoritativeGeneration: 1,
      });
      expect(decision.ok).toBe(true);
      if (!decision.ok) throw new Error('recovery was refused');

      store.markReplaced('t-1', decision.nextGeneration);
      const context = store.portableContext('t-1')!;
      expect(context.partialArtifacts).toEqual(['src/parser.ts']);

      // The replacement is a REAL second process, and the context is handed to it as data.
      const contextPath = join(root, 'context.json');
      writeFileSync(contextPath, JSON.stringify(context), 'utf8');
      const replacement = spawn(
        process.execPath,
        [
          '-e',
          `const fs=require('node:fs');const c=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));
           process.stdout.write(JSON.stringify({pid:process.pid,artifacts:c.partialArtifacts,generation:c.nextGeneration}));`,
          contextPath,
        ],
        { stdio: ['ignore', 'pipe', 'ignore'] },
      );

      let out = '';
      replacement.stdout?.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      const replacementCode = await new Promise<number>((resolve) => replacement.on('exit', (c) => resolve(c ?? -1)));
      expect(replacementCode).toBe(0);

      const received = JSON.parse(out) as { pid: number; artifacts: string[]; generation: number };
      // A different process received the previous attempt's partial work.
      expect(received.pid).not.toBe(worker.pid);
      expect(received.artifacts).toEqual(['src/parser.ts']);
      expect(received.generation).toBe(2);
    },
    30_000,
  );
});
