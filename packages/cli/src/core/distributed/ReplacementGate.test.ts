/**
 * MD-013 §9 — ownership and liveness safety.
 *
 * Every test here is a negative-space test: it asserts that something is **not** permitted. A test that
 * confirmed a permitted replacement would be trivially satisfiable by a gate that permits everything, so
 * the value of this file is in the refusals.
 */

import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decideReplacement, permitsReissue, type LivenessSignal } from './ReplacementGate.js';
import { recordTerminal, readReplicatedTerminals } from './ReplicationLedger.js';

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'p07live-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = '2026-12-10T12:00:00.000Z';
const ATTEMPT = 'att-live-1';

/** A replication record as a worker would write it after its harness really exited. */
function recordAttempt(dir: string, status: 'COMPLETED' | 'FAILED' = 'COMPLETED') {
  recordTerminal(dir, {
    attemptId: ATTEMPT,
    missionId: 'm-live',
    taskId: 'task-1',
    generation: 1,
    workerId: 'worker-A',
    incarnationId: 'inc-1',
    harnessId: 'controlled',
    status,
    exitCode: status === 'COMPLETED' ? 0 : 7,
    signal: null,
    harnessPid: 5001,
    durationMs: 400,
    output: '',
    artifacts: [],
    host: 'h',
  });
  return readReplicatedTerminals(dir).find((record) => record.attemptId === ATTEMPT)!;
}

describe('§9.2 unknown termination blocks incompatible replacement', () => {
  const nonTerminating: Array<[LivenessSignal, string]> = [
    ['connection_lost', 'connection_lost'],
    ['heartbeat_missed', 'heartbeat_missed'],
    ['terminal_missing', 'terminal_missing'],
  ];

  for (const [signal, expected] of nonTerminating) {
    it(`${expected} does NOT permit replacement`, () => {
      const verdict = decideReplacement({ attemptId: ATTEMPT, signal, now: NOW });
      expect(verdict.decision).toBe('UNKNOWN_BLOCKED');
      expect(permitsReissue(verdict)).toBe(false);
      if (verdict.decision !== 'SAFE_TO_REISSUE') {
        // The block names what would resolve it, so it is actionable rather than merely a refusal.
        expect(verdict.resolvesWith.length).toBeGreaterThan(0);
        expect(verdict.detail).toMatch(/not|absence|indistinguishable/i);
      }
    });
  }

  it('a cancellation request is not a termination', () => {
    const verdict = decideReplacement({ attemptId: ATTEMPT, signal: 'cancellation_requested', now: NOW });
    expect(verdict.decision).toBe('NOT_A_TERMINATION');
    expect(permitsReissue(verdict)).toBe(false);
    if (verdict.decision !== 'SAFE_TO_REISSUE') expect(verdict.code).toBe('cancellation_is_not_termination');
  });

  it('a worker answering "I cannot cancel" does not permit replacement', () => {
    const verdict = decideReplacement({ attemptId: ATTEMPT, signal: 'cancellation_not_supported', now: NOW });
    expect(permitsReissue(verdict)).toBe(false);
    if (verdict.decision === 'SAFE_TO_REISSUE') throw new Error('unreachable');
    // The harness may still be running; this is the case where reissuing creates two processes.
    expect(verdict.detail).toContain('two processes on one task');
  });

  it('lease expiry is not a termination', () => {
    const verdict = decideReplacement({ attemptId: ATTEMPT, signal: 'lease_expired', now: NOW });
    expect(verdict.decision).toBe('NOT_A_TERMINATION');
    expect(permitsReissue(verdict)).toBe(false);
  });

  it('a superseded incarnation is not a termination', () => {
    const verdict = decideReplacement({ attemptId: ATTEMPT, signal: 'incarnation_superseded', now: NOW });
    expect(verdict.decision).toBe('NOT_A_TERMINATION');
    expect(permitsReissue(verdict)).toBe(false);
  });

  it('a CLAIMED OS exit with no record is not believed', () => {
    const verdict = decideReplacement({ attemptId: ATTEMPT, signal: 'observed_os_exit', now: NOW });
    expect(verdict.decision).toBe('UNKNOWN_BLOCKED');
    expect(permitsReissue(verdict)).toBe(false);
    if (verdict.decision !== 'SAFE_TO_REISSUE') expect(verdict.detail).toMatch(/without evidence/);
  });
});

describe('§9.1 positive evidence permits replacement', () => {
  it('a recorded OS exit permits reissue', () => {
    const dir = scratch();
    const recorded = recordAttempt(dir);
    const verdict = decideReplacement({ attemptId: ATTEMPT, signal: 'observed_os_exit', recorded, now: NOW });

    expect(verdict.decision).toBe('SAFE_TO_REISSUE');
    expect(permitsReissue(verdict)).toBe(true);
    if (verdict.decision === 'SAFE_TO_REISSUE') {
      // The pid in the detail is the harness's, observed by the worker.
      expect(verdict.detail).toContain('5001');
      expect(verdict.recorded.attemptId).toBe(ATTEMPT);
    }
  });

  it('a recorded exit permits reissue EVEN IF the connection was also lost', () => {
    const dir = scratch();
    const recorded = recordAttempt(dir);
    // A worker that finished and then went away is replaceable: the termination question is settled, so
    // refusing here would strand the task forever for a reason already satisfied.
    const verdict = decideReplacement({ attemptId: ATTEMPT, signal: 'connection_lost', recorded, now: NOW });
    expect(verdict.decision).toBe('SAFE_TO_REISSUE');
  });

  it('a FAILED record permits reissue — a failed attempt ended', () => {
    const dir = scratch();
    const recorded = recordAttempt(dir, 'FAILED');
    const verdict = decideReplacement({ attemptId: ATTEMPT, signal: 'heartbeat_missed', recorded, now: NOW });
    expect(verdict.decision).toBe('SAFE_TO_REISSUE');
    if (verdict.decision === 'SAFE_TO_REISSUE') expect(verdict.detail).toContain('exit=7');
  });

  it('a record for a DIFFERENT attempt does not authorise this one', () => {
    const dir = scratch();
    const recorded = recordAttempt(dir);
    const verdict = decideReplacement({
      attemptId: 'att-different',
      signal: 'terminal_missing',
      recorded,
      now: NOW,
    });
    // The evidence must be about the attempt being considered, not merely present.
    expect(permitsReissue(verdict)).toBe(false);
  });
});

describe('§9.4 the gate cannot be satisfied by omission', () => {
  it('every liveness signal has a decided verdict — none falls through to permitted', () => {
    const signals: LivenessSignal[] = [
      'connection_lost',
      'heartbeat_missed',
      'lease_expired',
      'cancellation_requested',
      'cancellation_not_supported',
      'terminal_missing',
      'incarnation_superseded',
      'observed_os_exit',
    ];

    for (const signal of signals) {
      // Without a record, no signal may permit replacement. This is the whole guard.
      const verdict = decideReplacement({ attemptId: ATTEMPT, signal, now: NOW });
      expect(permitsReissue(verdict), `signal ${signal} permitted replacement without evidence`).toBe(false);
    }
  });

  it('the only path to SAFE_TO_REISSUE is a matching replication record', () => {
    const dir = scratch();
    const recorded = recordAttempt(dir);
    const signals: LivenessSignal[] = ['connection_lost', 'lease_expired', 'cancellation_requested'];
    for (const signal of signals) {
      expect(permitsReissue(decideReplacement({ attemptId: ATTEMPT, signal, recorded, now: NOW }))).toBe(true);
      expect(permitsReissue(decideReplacement({ attemptId: ATTEMPT, signal, now: NOW }))).toBe(false);
    }
  });
});
