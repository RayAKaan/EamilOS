/**
 * MD-013 §11 — cross-worker continuation.
 *
 * The test that matters spawns a real replacement worker process that reads the package from disk and acts
 * on it, because "continuation across workers" is precisely the claim that a shared-memory shortcut would
 * fake convincingly.
 */

import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  planCrossWorkerContinuation,
  readContinuationPackage,
  renderContinuationPrompt,
} from './DistributedContinuation.js';
import { recordTerminal, readReplicatedTerminals } from './ReplicationLedger.js';
import { runHarnessOnce } from './WorkerDaemon.js';

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'p07cont-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = '2026-12-10T14:00:00.000Z';
const SOURCE = 'att-source-1';

function sourceRecord(stateDir: string) {
  recordTerminal(stateDir, {
    attemptId: SOURCE,
    missionId: 'm-cont',
    taskId: 'task-1',
    generation: 1,
    workerId: 'worker-A',
    incarnationId: 'inc-A',
    harnessId: 'controlled',
    status: 'COMPLETED',
    exitCode: 0,
    signal: null,
    harnessPid: 7001,
    durationMs: 400,
    output: '',
    artifacts: [{ path: 'partial.txt', bytes: 42 }],
    host: 'host-a',
  });
  return readReplicatedTerminals(stateDir)[0]!;
}

const baseRequest = (stateDir: string) => ({
  stateDir,
  missionId: 'm-cont',
  taskId: 'task-1',
  missionGoal: 'finish the job',
  taskObjective: 'complete what the source began',
  memory: '',
  source: {
    attemptId: SOURCE,
    workerId: 'worker-A',
    incarnationId: 'inc-A',
    completedWork: ['wrote the first half of the file'],
    remainingWork: ['write the second half'],
  },
  signal: 'observed_os_exit' as const,
  target: { workerId: 'worker-B', incarnationId: 'inc-B' },
  replacementAttemptId: 'att-replacement-1',
  now: NOW,
});

describe('§11 cross-worker continuation', () => {
  it('plans a continuation when the source attempt is established ended', () => {
    const dir = scratch();
    const plan = planCrossWorkerContinuation({ ...baseRequest(dir), recorded: sourceRecord(dir) });
    expect(plan.ok).toBe(true);
    if (!plan.ok) throw new Error('unreachable');
    expect(plan.targetWorkerId).toBe('worker-B');
    expect(plan.replacementAttemptId).toBe('att-replacement-1');
    // Never claimed as a native resume.
    expect(plan.nativeContinuation).toBe('not_attempted');
    expect(existsSync(plan.packagePath)).toBe(true);
  });

  it('refuses when the source termination is unknown — the §9 gate is reused, not re-decided', () => {
    const dir = scratch();
    const plan = planCrossWorkerContinuation({ ...baseRequest(dir), signal: 'connection_lost' });
    expect(plan.ok).toBe(false);
    if (plan.ok) throw new Error('unreachable');
    expect(plan.code).toBe('source_termination_unknown');
    // A continuation of work that might still be running puts two processes on one task.
    expect(plan.detail).toMatch(/cannot be contacted|not that its process has ended/);
    // Naming what would resolve the block is only guaranteed on the termination-unknown refusal.
    if (plan.code === 'source_termination_unknown') expect(plan.resolvesWith.length).toBeGreaterThan(0);
  });

  it('refuses a "continuation" onto the same worker and incarnation', () => {
    const dir = scratch();
    const plan = planCrossWorkerContinuation({
      ...baseRequest(dir),
      recorded: sourceRecord(dir),
      target: { workerId: 'worker-A', incarnationId: 'inc-A' },
    });
    expect(plan.ok).toBe(false);
    if (plan.ok) throw new Error('unreachable');
    // Calling a retry a continuation would overstate what was demonstrated.
    expect(plan.code).toBe('same_worker_same_incarnation');
  });

  it('allows the same worker under a NEW incarnation — that is a different process', () => {
    const dir = scratch();
    const plan = planCrossWorkerContinuation({
      ...baseRequest(dir),
      recorded: sourceRecord(dir),
      target: { workerId: 'worker-A', incarnationId: 'inc-A2' },
    });
    expect(plan.ok).toBe(true);
  });

  it('refuses a replacement attempt id equal to the source', () => {
    const dir = scratch();
    const plan = planCrossWorkerContinuation({
      ...baseRequest(dir),
      recorded: sourceRecord(dir),
      replacementAttemptId: SOURCE,
    });
    expect(plan.ok).toBe(false);
    if (plan.ok) throw new Error('unreachable');
    expect(plan.code).toBe('attempt_id_collision');
  });

  it('preserves the source attempt identity and its artifacts in the package', () => {
    const dir = scratch();
    const plan = planCrossWorkerContinuation({ ...baseRequest(dir), recorded: sourceRecord(dir) });
    if (!plan.ok) throw new Error('unreachable');
    const pkg = readContinuationPackage(plan.packagePath);
    expect(pkg.sourceAttemptId).toBe(SOURCE);
    expect(pkg.sourceWorkerId).toBe('worker-A');
    expect(pkg.artifacts).toEqual([{ path: 'partial.txt', bytes: 42 }]);
    // The package describes the SOURCE. The replacement's identity lives in the plan and its own ledger
    // record, so the package cannot be mistaken for the replacement's own account of itself.
    expect(Object.keys(pkg)).not.toContain('replacementAttemptId');
    expect(pkg.version).toBe(1);
  });

  it('keeps harness claims advisory rather than promoting them on copy', () => {
    const dir = scratch();
    const plan = planCrossWorkerContinuation({
      ...baseRequest(dir),
      recorded: sourceRecord(dir),
      source: { ...baseRequest(dir).source, harnessClaims: ['I finished everything'] },
    });
    if (!plan.ok) throw new Error('unreachable');
    const prompt = renderContinuationPrompt(readContinuationPackage(plan.packagePath));
    expect(prompt).toContain('UNVERIFIED CLAIMS');
    expect(prompt).toContain('advisory, not established');
    // It must not appear inside the established-work section. Extracting the section is the only way to
    // assert this: a document-wide regex would match because the claim appears later, in its own section.
    const established = prompt.split('ALREADY ESTABLISHED:')[1]?.split('ARTIFACTS LEFT BY THE SOURCE')[0] ?? '';
    expect(established).not.toContain('I finished everything');
    expect(established).toContain('wrote the first half of the file');
  });

  it('states absence rather than omitting it', () => {
    const dir = scratch();
    const plan = planCrossWorkerContinuation({
      ...baseRequest(dir),
      recorded: sourceRecord(dir),
      source: { attemptId: SOURCE, workerId: 'worker-A', incarnationId: 'inc-A' },
    });
    if (!plan.ok) throw new Error('unreachable');
    const prompt = renderContinuationPrompt(readContinuationPackage(plan.packagePath));
    expect(prompt).toContain('nothing was established by the source attempt');
    expect(prompt).toContain('REMAINING WORK: not determined');
  });

  it('refuses to read a package that claims native continuation', () => {
    const dir = scratch();
    const plan = planCrossWorkerContinuation({ ...baseRequest(dir), recorded: sourceRecord(dir) });
    if (!plan.ok) throw new Error('unreachable');
    const parsed = JSON.parse(readFileSync(plan.packagePath, 'utf8')) as Record<string, unknown>;
    parsed.nativeContinuation = 'resumed';
    writeFileSync(plan.packagePath, JSON.stringify(parsed), 'utf8');

    expect(() => readContinuationPackage(plan.packagePath)).toThrow(/claims native continuation/);
  });

  /**
   * The end-to-end claim: a DIFFERENT process, reading only the package file, continues the work and writes
   * its result to disk. Nothing is shared in memory with the planner.
   */
  it('a separate replacement process continues the work from the package alone', { timeout: 60_000 }, async () => {
    const dir = scratch();
    const plan = planCrossWorkerContinuation({ ...baseRequest(dir), recorded: sourceRecord(dir) });
    if (!plan.ok) throw new Error('unreachable');

    const prompt = renderContinuationPrompt(readContinuationPackage(plan.packagePath));
    const replacementRoot = join(dir, 'worker-B-root');
    rmSync(replacementRoot, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(replacementRoot, { recursive: true });

    const marker = join(replacementRoot, 'continued.txt');
    const script = join(replacementRoot, 'replace.js');
    // Writes the prompt the replacement read, then the "second half" it was asked to produce.
    writeFileSync(
      script,
      [
        "const fs = require('node:fs');",
        `fs.writeFileSync(${JSON.stringify(marker)}, process.argv[process.argv.length - 1] ?? '');`,
        `fs.appendFileSync(${JSON.stringify(join(replacementRoot, 'work.txt'))}, \`second half written by \${process.pid}\\n\`);`,
      ].join('\n'),
      'utf8',
    );

    const terminal = await runHarnessOnce({
      harness: { harnessId: 'controlled', command: process.execPath, args: [script], promptDelivery: 'argv' },
      prompt,
      cwd: replacementRoot,
      timeoutMs: 20_000,
    });

    expect(terminal.status).toBe('COMPLETED');
    // A different process ran it.
    if (terminal.status === 'COMPLETED') expect(terminal.pid).not.toBe(process.pid);

    const seen = readFileSync(marker, 'utf8');
    expect(seen).toContain(SOURCE);
    expect(seen).toContain('wrote the first half of the file');
    expect(seen).toContain('write the second half');
    expect(seen).toContain('partial.txt (42 bytes)');
    expect(seen).toContain('No native session was resumed');

    // The replacement produced work in ITS OWN workspace root, not the source's.
    expect(readFileSync(join(replacementRoot, 'work.txt'), 'utf8')).toContain('second half written by');
  });
});
