/**
 * MD-014 WP-03 ? continuation onto a DIFFERENT harness executable.
 *
 * The demonstrations use genuinely different executables: bash and python3 on POSIX, Node and Windows
 * PowerShell on Windows where bash is absent. A relabelled copy of one harness would prove nothing about
 * moving work to a different tool, which is the capability at issue.
 */

import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planCrossHarnessContinuation, interpretCrossHarnessOutcome } from './CrossHarnessContinuation.js';
import { planCrossWorkerContinuation, readContinuationPackage } from '../distributed/DistributedContinuation.js';
import { recordTerminal, readReplicatedTerminals } from '../distributed/ReplicationLedger.js';
import { runHarnessOnce } from '../distributed/WorkerDaemon.js';
import { unknownCapabilities } from '../execution/UniversalAdapterContract.js';

/** Capabilities from the contract's own default, then the two fields under test. */
function caps(support: 'supported' | 'unsupported') {
  return {
    ...unknownCapabilities(),
    nativeSessionResume: { support, evidence: support === 'supported' ? ('real_harness' as const) : ('documentation' as const) },
    nativeSessionIdentifiers: { support, evidence: support === 'supported' ? ('real_harness' as const) : ('documentation' as const) },
  };
}

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'p07xh-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = '2026-12-10T16:00:00.000Z';

/** Write a real harness and return the command that runs it. */
interface HarnessSpec { readonly command: string; readonly args: string[]; }

function writeHarness(dir: string, name: string, lang: 'bash' | 'python', body: string): HarnessSpec {
  const windows = process.platform === 'win32';
  const extension = windows ? (lang === 'bash' ? '.js' : '.ps1') : (lang === 'python' ? '.py' : '.sh');
  const path = join(dir, name + extension);
  const contents = windows ? body : (lang === 'python' ? '#!/usr/bin/env python3\n' + body : '#!/bin/bash\n' + body);
  writeFileSync(path, contents, 'utf8');
  if (windows) {
    return lang === 'bash'
      ? { command: process.execPath, args: [path] }
      : { command: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-File', path] };
  }
  chmodSync(path, 0o755);
  return { command: path, args: [] };
}

function prepare(dir: string) {
  const record = recordTerminal(dir, {
    attemptId: 'att-A',
    missionId: 'm-x',
    taskId: 't-x',
    generation: 1,
    workerId: 'worker-A',
    incarnationId: 'inc-A',
    harnessId: 'harness-A',
    status: 'COMPLETED',
    exitCode: 0,
    signal: null,
    harnessPid: 9001,
    durationMs: 300,
    output: '',
    artifacts: [{ path: 'work.txt', bytes: 30 }],
    host: 'local',
  });
  const plan = planCrossWorkerContinuation({
    stateDir: dir,
    missionId: 'm-x',
    taskId: 't-x',
    missionGoal: 'finish the engineering work',
    taskObjective: 'append the second half',
    memory: '',
    source: {
      attemptId: 'att-A',
      workerId: 'worker-A',
      incarnationId: 'inc-A',
      completedWork: ['wrote the first half'],
      remainingWork: ['append the second half'],
    },
    recorded: record.record,
    signal: 'observed_os_exit',
    target: { workerId: 'worker-B', incarnationId: 'inc-B' },
    replacementAttemptId: 'att-B',
    now: NOW,
  });
  if (!plan.ok) throw new Error(`fixture plan refused: ${plan.code}`);
  return { recorded: record.record, packagePath: plan.packagePath };
}

describe('WP-03 cross-harness continuation', () => {
  it('a first harness\u2019s work is continued by a different harness executable, and the combined output is verified', { timeout: 60_000 }, async () => {
    const dir = scratch();
    const ws = join(dir, 'ws');
    mkdirSync(ws, { recursive: true });
    const { recorded, packagePath } = prepare(dir);

    // Harness A: bash. Writes the first half and records its own pid.
    const harnessA = writeHarness(
      dir,
      'harnessA',
      'bash',
      process.platform === 'win32'
        ? [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            "const cwd = process.cwd();",
            "fs.writeFileSync(path.join(cwd, 'work.txt'), 'HALF-ONE by A pid=' + process.pid + '\\n');",
            "fs.writeFileSync(path.join(cwd, 'identity.txt'), 'A:' + process.pid);",
          ].join('\n')
        : `printf 'HALF-ONE by A pid=%s\\n' "$$" > "$(pwd)/work.txt"\nprintf 'A:%s' "$$" > "$(pwd)/identity.txt"\n`,
    );
    const aRun = await runHarnessOnce({
      harness: { harnessId: 'harness-A', promptDelivery: 'argv', ...harnessA },
      prompt: 'write the first half',
      cwd: ws,
      timeoutMs: 20_000,
    });
    expect(aRun.status).toBe('COMPLETED');

    // Harness B: python3 — a different interpreter and a different file.
    const harnessB = writeHarness(
      dir,
      'harnessB',
      'python',
      process.platform === 'win32'
        ? [
            '$cwd = (Get-Location).Path',
            '[System.IO.File]::AppendAllText((Join-Path $cwd \'identity.txt\'), "B:$PID")',
            'Add-Content -LiteralPath (Join-Path $cwd \'work.txt\') -Value "HALF-TWO by B pid=$PID"',
          ].join('\n')
        : [
            'import sys, os',
            'open(os.path.join(os.getcwd(), "identity.txt"), "a").write("B:%d" % os.getpid())',
            'open(os.path.join(os.getcwd(), "work.txt"), "a").write("HALF-TWO by B pid=%d\\n" % os.getpid())',
          ].join('\n'),
    );

    const outcome = planCrossHarnessContinuation({
      source: { attemptId: 'att-A', harnessId: 'harness-A', workerId: 'worker-A', incarnationId: 'inc-A' },
      recorded,
      signal: 'observed_os_exit',
      packagePath,
      target: {
        harnessId: 'harness-B',
        capabilities: caps('unsupported'),
        workspaceId: ws,
      },
      policy: { resourceAllowed: true },
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    // A harness that cannot resume has no native option, and the code says so rather than pretending.
    expect(outcome.strategy).toBe('portable');

    const bRun = await runHarnessOnce({
      harness: { harnessId: 'harness-B', promptDelivery: 'argv', ...harnessB },
      prompt: outcome.prompt ?? '',
      cwd: ws,
      timeoutMs: 20_000,
    });
    expect(bRun.status).toBe('COMPLETED');

    const verdict = interpretCrossHarnessOutcome(outcome, { exitCode: 0 });
    expect(verdict.continued).toBe(true);
    // Never reported as native.
    expect(verdict.strategy).toBe('portable');

    // Independent verification of the combined output.
    const work = readFileSync(join(ws, 'work.txt'), 'utf8');
    expect(work).toContain('HALF-ONE by A');
    expect(work).toContain('HALF-TWO by B');
    // Two DIFFERENT processes produced the two halves.
    const identity = readFileSync(join(ws, 'identity.txt'), 'utf8');
    const pids = identity.split(/(?=[AB]:)/).map((part) => part.split(':')[1]);
    expect(pids).toHaveLength(2);
    expect(pids[0]).not.toBe(pids[1]);
  });

  it('refuses a "cross-harness" continuation onto the SAME harness', () => {
    const dir = scratch();
    const { recorded, packagePath } = prepare(dir);
    const outcome = planCrossHarnessContinuation({
      source: { attemptId: 'att-A', harnessId: 'harness-A', workerId: 'worker-A', incarnationId: 'inc-A' },
      recorded,
      signal: 'observed_os_exit',
      packagePath,
      target: {
        harnessId: 'harness-A',
        capabilities: caps('unsupported'),
        workspaceId: '/ws',
      },
      policy: { resourceAllowed: true },
      now: NOW,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.code).toBe('same_harness');
  });

  it('refuses when the source termination is not established', () => {
    const dir = scratch();
    const { packagePath } = prepare(dir);
    const outcome = planCrossHarnessContinuation({
      source: { attemptId: 'att-A', harnessId: 'harness-A', workerId: 'worker-A', incarnationId: 'inc-A' },
      // No record, and a signal that says nothing about the process.
      signal: 'connection_lost',
      packagePath,
      target: {
        harnessId: 'harness-B',
        capabilities: caps('unsupported'),
        workspaceId: '/ws',
      },
      policy: { resourceAllowed: true },
      now: NOW,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.code).toBe('termination_unknown');
  });

  it('a native session cannot be resumed by a DIFFERENT harness, and falls back with the reason', () => {
    const dir = scratch();
    const { recorded, packagePath } = prepare(dir);
    const outcome = planCrossHarnessContinuation({
      source: { attemptId: 'att-A', harnessId: 'harness-A', workerId: 'worker-A', incarnationId: 'inc-A', nativeSessionId: 'sess-abc' },
      recorded,
      signal: 'observed_os_exit',
      packagePath,
      target: {
        harnessId: 'harness-B',
        capabilities: caps('supported'),
        workspaceId: '/ws',
      },
      policy: { resourceAllowed: true },
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    // The session belongs to harness A; harness B cannot inherit it. Falling back is correct, not a failure.
    expect(outcome.strategy).toBe('portable');
    expect(outcome.plan?.reason).toMatch(/belongs to harness-A/);
  });

  it('a native resume on the SAME harness is planned as native with an argv, not a shell string', () => {
    const dir = scratch();
    const { recorded, packagePath } = prepare(dir);
    const outcome = planCrossHarnessContinuation({
      source: { attemptId: 'att-A', harnessId: 'harness-A', workerId: 'worker-A', incarnationId: 'inc-A', nativeSessionId: 'sess-abc' },
      recorded,
      signal: 'observed_os_exit',
      packagePath,
      // Same harness and same observable account: the precondition for a native resume.
      target: {
        harnessId: 'harness-A',
        capabilities: caps('supported'),
        workspaceId: '/ws',
        accountRef: 'acct-1',
      },
      policy: { resourceAllowed: true },
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    expect(outcome.strategy).toBe('native');
    // An ARRAY, so a session id containing a space or semicolon cannot become two arguments.
    expect(Array.isArray(outcome.args)).toBe(true);
    expect(outcome.args).toContain('--resume');
    expect(outcome.args).toContain('sess-abc');
  });

  it('a native resume is only a continuation if the harness reports the SAME session id', () => {
    const dir = scratch();
    const { recorded, packagePath } = prepare(dir);
    const outcome = planCrossHarnessContinuation({
      source: { attemptId: 'att-A', harnessId: 'harness-A', workerId: 'worker-A', incarnationId: 'inc-A', nativeSessionId: 'sess-abc' },
      recorded,
      signal: 'observed_os_exit',
      packagePath,
      target: {
        harnessId: 'harness-A',
        capabilities: caps('supported'),
        workspaceId: '/ws',
        accountRef: 'acct-1',
      },
      policy: { resourceAllowed: true },
      now: NOW,
    });
    if (!outcome.ok) throw new Error('unreachable');

    // Confirmed: same id.
    const confirmed = interpretCrossHarnessOutcome(outcome, { exitCode: 0, sessionId: 'sess-abc' });
    expect(confirmed.continued).toBe(true);
    expect(confirmed.strategy).toBe('native');

    // A DIFFERENT id is a fresh session answering, which is not a continuation.
    const fresh = interpretCrossHarnessOutcome(outcome, { exitCode: 0, sessionId: 'sess-DIFFERENT' });
    expect(fresh.continued).toBe(false);
    expect(fresh.detail).toMatch(/not confirmed|fell back|fresh/i);

    // No id at all cannot confirm which session answered.
    const silent = interpretCrossHarnessOutcome(outcome, { exitCode: 0 });
    expect(silent.continued).toBe(false);
  });

  it('a non-zero exit is never reported as continued', () => {
    const dir = scratch();
    const { recorded, packagePath } = prepare(dir);
    const outcome = planCrossHarnessContinuation({
      source: { attemptId: 'att-A', harnessId: 'harness-A', workerId: 'worker-A', incarnationId: 'inc-A' },
      recorded,
      signal: 'observed_os_exit',
      packagePath,
      target: {
        harnessId: 'harness-B',
        capabilities: caps('unsupported'),
        workspaceId: '/ws',
      },
      policy: { resourceAllowed: true },
      now: NOW,
    });
    if (!outcome.ok) throw new Error('unreachable');
    const verdict = interpretCrossHarnessOutcome(outcome, { exitCode: 7, error: 'harness crashed' });
    expect(verdict.continued).toBe(false);
    expect(verdict.detail).toMatch(/crashed/);
  });

  it('a resource policy that forbids the native attempt forces the portable path', () => {
    const dir = scratch();
    const { recorded, packagePath } = prepare(dir);
    const outcome = planCrossHarnessContinuation({
      source: { attemptId: 'att-A', harnessId: 'harness-A', workerId: 'worker-A', incarnationId: 'inc-A', nativeSessionId: 'sess-abc' },
      recorded,
      signal: 'observed_os_exit',
      packagePath,
      target: {
        harnessId: 'harness-A',
        capabilities: caps('supported'),
        workspaceId: '/ws',
        accountRef: 'acct-1',
      },
      policy: { resourceAllowed: false, resourceReason: 'Free Only forbids the paid native resume' },
      now: NOW,
    });
    if (!outcome.ok) throw new Error('unreachable');
    expect(outcome.strategy).toBe('portable');
    // The policy's own reason is preserved verbatim.
    expect(outcome.plan?.reason).toContain('Free Only forbids the paid native resume');
  });

  it('an unreadable package is refused rather than continued from nothing', () => {
    const dir = scratch();
    const { recorded } = prepare(dir);
    const outcome = planCrossHarnessContinuation({
      source: { attemptId: 'att-A', harnessId: 'harness-A', workerId: 'worker-A', incarnationId: 'inc-A' },
      recorded,
      signal: 'observed_os_exit',
      packagePath: join(dir, 'does-not-exist.json'),
      target: {
        harnessId: 'harness-B',
        capabilities: caps('unsupported'),
        workspaceId: '/ws',
      },
      policy: { resourceAllowed: true },
      now: NOW,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.code).toBe('package_unreadable');
  });

  it('the source attempt identity survives into the continuation package', () => {
    const dir = scratch();
    const { packagePath } = prepare(dir);
    const pkg = readContinuationPackage(packagePath);
    expect(pkg.sourceAttemptId).toBe('att-A');
    expect(pkg.sourceWorkerId).toBe('worker-A');
    expect(existsSync(packagePath)).toBe(true);
    expect(readReplicatedTerminals(dir)).toHaveLength(1);
  });
});
