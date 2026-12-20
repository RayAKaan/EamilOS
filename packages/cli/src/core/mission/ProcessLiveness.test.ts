/**
 * EAM-P07 MD-012 Workstream B — P07-D-12 resolution (P07-AC-226…240 region).
 *
 * ## The defect being closed
 *
 * `commands/run.ts` and `commands/mission.ts` passed `livenessOf: () => 'unknown'`. The ownership layer
 * refuses to guess, so a constant 'unknown' was not conservative — it was a permanent block. A dead
 * attempt's claim could never be released because nothing ever established its process had ended.
 *
 * ## What makes these tests evidence rather than assertion
 *
 * Every case uses a REAL child process: spawned, observed, killed or allowed to exit. No case substitutes
 * a lease expiry, a missing terminal or an unreachable worker for termination, because those are exactly
 * the substitutions that make a recovery mechanism unsafe.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  authorisesReplacement,
  describeLiveness,
  observeAttemptLiveness,
  observeProcess,
  readProcessIdentity,
  toAttemptLiveness,
} from './ProcessLiveness.js';

let root = '';
const children: ChildProcess[] = [];

function spawnSleeper(seconds = 30): ChildProcess {
  const child = spawn(process.execPath, ['-e', `setTimeout(() => {}, ${seconds * 1000})`], { stdio: 'ignore' });
  children.push(child);
  return child;
}

async function waitForExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => child.once('exit', () => resolve()));
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-liveness-'));
  // Warm the Windows start-time probe once. Each cold probe is a PowerShell launch (~3–4s), which
  // is not a property of liveness but of the platform's process-start cost. Warming keeps the
  // assertions about identity, not about how long PowerShell took to boot under load.
  readProcessIdentity(process.pid);
}, 30_000);

afterAll(async () => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  await Promise.all(children.map((child) => waitForExit(child)));
  rmSync(root, { recursive: true, force: true });
});

describe('P07-D-12 — liveness identity', () => {
  it('records a pid AND the kernel start time, so identity survives PID reuse', () => {
    const identity = readProcessIdentity(process.pid);
    expect(identity).toBeDefined();
    expect(identity!.pid).toBe(process.pid);
    // On Linux /proc gives a start time; its absence would be reported as pid_only rather than hidden.
    if (process.platform === 'linux') {
      expect(identity!.startTime).toBeDefined();
      expect(identity!.startTime).toMatch(/^\d+$/);
      expect(identity!.bootId).toBeDefined();
    }
    console.log(`[P07-D-12] own identity: pid=${identity!.pid} startTime=${identity!.startTime ?? 'n/a'} strength=${identity!.startTime ? 'pid_start_time_boot' : 'pid_only'}`);
  }, 30_000);

  it('a bare pid is NOT accepted as identity: a reused pid reports a mismatch, not "live"', () => {
    // Simulate reuse by recording an identity whose start time differs from the live process's own.
    const real = readProcessIdentity(process.pid)!;
    const forged = { pid: process.pid, startTime: String(Number(real.startTime ?? '0') + 1_000_000) };
    const observation = observeProcess({ identity: forged });
    expect(observation.kind).toBe('mismatch');
    // A mismatch is NOT termination: it strongly suggests the original ended, but "strongly suggests"
    // is the class of reasoning that produced this defect in the first place.
    expect(toAttemptLiveness(observation)).toBe('unknown');
    expect(authorisesReplacement(observation)).toBe(false);
  }, 30_000);

  it('an exact identity match reports active, and says how strong the identity is', () => {
    const identity = readProcessIdentity(process.pid)!;
    const observation = observeProcess({ identity });
    expect(observation.kind).toBe('active');
    if (observation.kind === 'active') {
      expect(observation.identityStrength).toMatch(/^pid_start_time/);
    }
    expect(toAttemptLiveness(observation)).toBe('live');
  }, 30_000);
});

describe('P07-D-12 — real process lifecycle', () => {
  it('a live child is OBSERVED ACTIVE, not assumed live', async () => {
    const child = spawnSleeper();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const identity = readProcessIdentity(child.pid!)!;
    const observation = observeProcess({ identity });
    expect(observation.kind).toBe('active');
    expect(toAttemptLiveness(observation)).toBe('live');
    child.kill('SIGKILL');
    await waitForExit(child);
  }, 30_000);

  it('a killed child is OBSERVED TERMINATED with signal evidence, which DOES authorise replacement', async () => {
    const child = spawnSleeper();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const identity = readProcessIdentity(child.pid!)!;
    expect(observeProcess({ identity }).kind).toBe('active');

    child.kill('SIGKILL');
    await waitForExit(child);

    // After the process is gone, the pid no longer exists: that is real evidence.
    const after = observeProcess({ identity });
    expect(after.kind).toBe('terminated');
    if (after.kind === 'terminated') expect(after.evidence).toBe('process_absent');
    expect(toAttemptLiveness(after)).toBe('ended');
    expect(authorisesReplacement(after)).toBe(true);
  }, 30_000);

  it('an OBSERVED EXIT is the strongest evidence and distinguishes exit from signal', () => {
    const asExit = observeProcess({ identity: { pid: 1 }, observedExit: { exitCode: 0, signal: null } });
    expect(asExit.kind).toBe('terminated');
    if (asExit.kind === 'terminated') expect(asExit.evidence).toBe('exit_observed');

    const asSignal = observeProcess({ identity: { pid: 1 }, observedExit: { exitCode: null, signal: 15 } });
    expect(asSignal.kind).toBe('terminated');
    if (asSignal.kind === 'terminated') expect(asSignal.evidence).toBe('signal_observed');
  });

  it('repeated observation is stable — a dead process does not flicker back to live', async () => {
    const child = spawnSleeper();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const identity = readProcessIdentity(child.pid!)!;
    child.kill('SIGKILL');
    await waitForExit(child);

    const observations = [observeProcess({ identity }), observeProcess({ identity }), observeProcess({ identity })];
    for (const observation of observations) expect(observation.kind).toBe('terminated');
  }, 30_000);
});

describe('P07-D-12 — unknown is NOT terminated', () => {
  it('no recorded identity is UNKNOWN and does not authorise replacement', () => {
    const observation = observeProcess({ identity: undefined });
    expect(observation.kind).toBe('unknown');
    expect(toAttemptLiveness(observation)).toBe('unknown');
    expect(authorisesReplacement(observation)).toBe(false);
    // The message must say so, not leave the reader to infer it.
    expect(describeLiveness(observation)).toContain('not evidence that it ended');
  });

  it('an unreachable backend is UNKNOWN, not terminated — the lease-expiry substitution this forbids', () => {
    const observation = observeProcess({
      identity: readProcessIdentity(process.pid)!,
      backendError: 'connect ENOENT /tmp/herdr.sock',
    });
    // The process is demonstrably alive here, so a backend failure must never be read as termination.
    expect(observation.kind).toBe('backend_unavailable');
    expect(toAttemptLiveness(observation)).toBe('unknown');
    expect(authorisesReplacement(observation)).toBe(false);
  }, 30_000);

  it('never-started is distinguished from terminated', () => {
    const observation = observeProcess({ identity: undefined, neverStarted: true });
    expect(observation.kind).toBe('never_started');
    // A process that never existed has not "terminated"; it needs no termination evidence to replace.
    expect(describeLiveness(observation)).toContain('no process was launched');
    expect(toAttemptLiveness(observation)).toBe('unknown');
  });

  it('observeAttemptLiveness returns unknown for a record with no identity, rather than assuming', () => {
    expect(observeAttemptLiveness({ attemptId: 'attempt-a' })).toBe('unknown');
  });

  it('observeAttemptLiveness observes a REAL recorded holder: live while running, ended once killed', async () => {
    const child = spawnSleeper();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const identity = readProcessIdentity(child.pid!)!;

    // This is the exact shape a later invocation reads back from the durable record.
    const persisted = { attemptId: 'attempt-a', processIdentity: identity };
    expect(observeAttemptLiveness(persisted)).toBe('live');

    child.kill('SIGKILL');
    await waitForExit(child);
    expect(observeAttemptLiveness(persisted)).toBe('ended');
  }, 30_000);

  it('a dead process whose pid is now nothing reports ended, so the claim CAN be released', async () => {
    const child = spawnSleeper();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const identity = readProcessIdentity(child.pid!)!;
    child.kill('SIGKILL');
    await waitForExit(child);

    // Before P07-D-12 this answered 'unknown' forever, and the claim was unreleasable.
    expect(observeAttemptLiveness({ attemptId: 'a', processIdentity: identity })).toBe('ended');
  }, 30_000);
});

describe('P07-D-12 — every observation is reportable', () => {
  it('each outcome has an operator-readable description that never overstates what is known', () => {
    const cases = [
      observeProcess({ identity: readProcessIdentity(process.pid)! }),
      observeProcess({ identity: undefined }),
      observeProcess({ identity: undefined, neverStarted: true }),
      observeProcess({ identity: readProcessIdentity(process.pid)!, backendError: 'unreachable' }),
      observeProcess({ identity: { pid: process.pid, startTime: 'impossible' } }),
    ];
    for (const observation of cases) {
      const line = describeLiveness(observation);
      expect(line.length).toBeGreaterThan(10);
      if (observation.kind !== 'terminated') {
        // Nothing that is not established termination may be described as though it were.
        expect(line).not.toMatch(/^TERMINATED/);
      }
    }
    console.log(`[P07-D-12] ${cases.map(describeLiveness).join(' | ')}`);
  }, 30_000);
});

/**
 * P07-D-12 — the counterfactual.
 *
 * The defect was not that liveness was unobservable; it was that the production callers passed a
 * CONSTANT. This shows the difference is load-bearing: with the old constant a dead holder blocks
 * recovery forever, and with the observation it is released. If this test passed either way, the wiring
 * would be decorative.
 */
describe('P07-D-12 — counterfactual: a constant "unknown" permanently blocks recovery', () => {
  it('a dead holder is released with a real observation and blocked forever with `() => "unknown"`', async () => {
    const { DurableAttemptRegistry } = await import('../continuity/DurableAttemptRegistry.js');

    const child = spawnSleeper();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const identity = readProcessIdentity(child.pid!)!;
    child.kill('SIGKILL');
    await waitForExit(child);

    // --- the OLD production behaviour: a constant ---
    const withConstant = new DurableAttemptRegistry({ persistPath: join(root, 'const.json') });
    withConstant.claim('m-cf', 'attempt-old', () => 'unknown', identity);
    const blocked = withConstant.claim('m-cf', 'attempt-new', () => 'unknown', readProcessIdentity(process.pid));
    expect(blocked.accepted).toBe(false);
    expect(blocked.refusal).toBe('ownership_unknown');
    // This is the defect: the holder is genuinely dead, and the claim is still refused, forever.

    // --- the NEW production behaviour: a real observation ---
    const withObservation = new DurableAttemptRegistry({ persistPath: join(root, 'obs.json') });
    withObservation.claim('m-cf', 'attempt-old', () => 'unknown', identity);
    const released = withObservation.claim(
      'm-cf',
      'attempt-new',
      (previous) => observeAttemptLiveness(previous),
      readProcessIdentity(process.pid),
    );
    expect(released.accepted).toBe(true);
    expect(released.detail).toMatch(/ended|terminated|supersed/i);

    console.log(
      `[P07-D-12] counterfactual: constant -> refused (${blocked.refusal}); ` +
      `observation -> accepted (${released.detail.slice(0, 70)})`,
    );
  }, 30_000);

  it('and a LIVE holder is refused under BOTH, so the fix did not simply make recovery permissive', async () => {
    const { DurableAttemptRegistry } = await import('../continuity/DurableAttemptRegistry.js');
    const child = spawnSleeper();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const identity = readProcessIdentity(child.pid!)!;

    const registry = new DurableAttemptRegistry({ persistPath: join(root, 'live.json') });
    registry.claim('m-live', 'attempt-old', () => 'unknown', identity);
    const refused = registry.claim(
      'm-live',
      'attempt-new',
      (previous) => observeAttemptLiveness(previous),
      readProcessIdentity(process.pid),
    );
    // A live holder must still block: the point was to release DEAD claims, not to stop refusing.
    expect(refused.accepted).toBe(false);
    expect(refused.refusal).toBe('held_by_other_attempt');
    console.log(`[P07-D-12] live holder refused: ${refused.refusal} — ${refused.detail.slice(0, 80)}`);

    child.kill('SIGKILL');
    await waitForExit(child);
  }, 30_000);
});
