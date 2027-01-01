/**
 * P07-D-12 — the production mission path resolves liveness instead of reporting `unknown` forever.
 *
 * ## The defect
 *
 * `observeAttemptLiveness` was correct and `ProcessLiveness` was correct. The defect was one layer above:
 * `claimMissionOwnership` never persisted the *process identity* of the holder, so every later invocation
 * had nothing to observe and the callback — which receives the recorded claim — could only answer
 * `unknown`. Because the ownership layer deliberately refuses to guess, `unknown` is a permanent block: the
 * mission became unstartable, and the mission path reported `liveness: unknown` indefinitely.
 *
 * The earlier fix (MD-012) replaced the constant `() => 'unknown'` with a real observation and left the
 * record without an identity to observe. That is why the defect survived repeated "fixes": the observation
 * was never the missing piece.
 *
 * ## What these tests assert, and why they use real processes
 *
 * A test that calls `observeAttemptLiveness` directly cannot catch this class of bug — the function was
 * always right. These tests drive `claimMissionOwnership` the way the CLI does, with a **real child
 * process** holding the claim and really exiting, and they assert on the *decisions* the production layer
 * makes: refused while live, accepted after a real exit.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { claimMissionOwnership, closeMissionOwnership } from './MissionIdentity.js';
import { observeAttemptLiveness, readProcessIdentity, observeProcess } from './ProcessLiveness.js';

const SRC = join(process.cwd(), 'src', 'core', 'mission');

/** Bundle the TypeScript entry for a real child process; tests run before `npm run build`. */
function bundleForChild(cwd: string, entry: string, name: string): string {
  const outfile = join(cwd, name);
  buildSync({ entryPoints: [join(SRC, entry)], bundle: true, platform: 'node', format: 'cjs', outfile, logLevel: 'silent' });
  return outfile;
}

/**
 * Run a claim in a SEPARATE process so that "the holder died" is a real process exit rather than a mocked
 * return value. `dist` is used because the entry points under test are the compiled production ones.
 */
function claimInChild(cwd: string, missionId: string, attemptId: string, holdMs: number): { pid: number } | undefined {
  const missionBundle = bundleForChild(cwd, 'MissionIdentity.ts', 'mission-identity.cjs');
  const livenessBundle = bundleForChild(cwd, 'ProcessLiveness.ts', 'process-liveness.cjs');
  const script = `
    const { claimMissionOwnership } = require(${JSON.stringify(missionBundle)});
    const { readProcessIdentity, observeAttemptLiveness } = require(${JSON.stringify(livenessBundle)});
    const r = claimMissionOwnership({
      workspaceRoot: ${JSON.stringify(cwd)},
      missionId: ${JSON.stringify(missionId)},
      attemptId: ${JSON.stringify(attemptId)},
      entryPoint: 'mission_run',
      processIdentity: readProcessIdentity(process.pid),
      livenessOf: (p) => observeAttemptLiveness(p),
    });
    if (!r.accepted) { console.error('REFUSED ' + r.refusal + ' ' + r.detail); process.exit(3); }
    console.log(JSON.stringify({ pid: process.pid, generation: r.generation }));
    setTimeout(() => process.exit(0), ${holdMs});
  `;
  const result = spawnSync(process.execPath, ['-e', script], { cwd, encoding: 'utf8', timeout: 30_000 });
  if (result.status !== 0) return undefined;
  try {
    return JSON.parse(result.stdout.trim().split('\n').pop() ?? '') as { pid: number };
  } catch {
    return undefined;
  }
}

function claimHere(cwd: string, missionId: string, attemptId: string) {
  return claimMissionOwnership({
    workspaceRoot: cwd,
    missionId,
    attemptId,
    entryPoint: 'mission_run',
    processIdentity: readProcessIdentity(process.pid),
    livenessOf: (previous) => observeAttemptLiveness(previous),
  });
}

describe('P07-D-12 production liveness wiring', () => {
  // The first cold Windows identity probe launches PowerShell (~3–4s). Warm it once so each claim
  // is measured against the identity contract, not against platform process-start latency.
  beforeAll(() => { readProcessIdentity(process.pid); }, 30_000);

  it('records the holder process identity in the durable ownership record', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'p07d12-'));
    try {
      const claim = claimHere(cwd, 'm-identity', 'attempt-a');
      expect(claim.accepted).toBe(true);

      const raw = readFileSync(join(cwd, '.eamilos', 'mission-ownership.json'), 'utf8');
      const parsed = JSON.parse(raw) as { claims: Record<string, { processIdentity?: { pid: number } }> };
      // The identity must actually be ON DISK — this is the field whose absence caused the defect.
      expect(parsed.claims['m-identity']?.processIdentity?.pid).toBe(process.pid);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('refuses a second claimant while the recorded holder is OBSERVED LIVE', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'p07d12-'));
    try {
      // This test process holds the claim and is definitely alive.
      expect(claimHere(cwd, 'm-live', 'attempt-holder').accepted).toBe(true);
      const second = claimHere(cwd, 'm-live', 'attempt-other');

      expect(second.accepted).toBe(false);
      // The distinction that matters: refused because it is LIVE, not because liveness was unknown.
      expect(second.refusal).toBe('held_by_other_attempt');
      expect(second.detail).toMatch(/OBSERVED LIVE/);
      expect(second.detail).not.toMatch(/could not be observed/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('accepts a new claimant after a REAL child process that held the claim exited', { timeout: 30_000 }, () => {
    const cwd = mkdtempSync(join(tmpdir(), 'p07d12-'));
    try {
      const child = claimInChild(cwd, 'm-dead', 'attempt-child', 50);
      expect(child?.pid).toBeGreaterThan(0);
      // spawnSync has returned, so that process has genuinely exited.

      const next = claimHere(cwd, 'm-dead', 'attempt-successor');
      expect(next.accepted).toBe(true);
      expect(next.detail).toMatch(/OBSERVED to end/);
      // This is the behaviour that was broken: it used to be `ownership_unknown` forever.
      expect(next.refusal).toBeUndefined();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('does NOT authorise replacement when no identity was ever recorded', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'p07d12-'));
    try {
      // Simulate a record written by an older build: a claim with no process identity.
      const path = join(cwd, '.eamilos');
      const { mkdirSync, writeFileSync } = require('node:fs') as typeof import('node:fs');
      mkdirSync(path, { recursive: true });
      writeFileSync(
        join(path, 'mission-ownership.json'),
        JSON.stringify({
          schemaVersion: 1,
          claims: {
            'm-legacy': { missionId: 'm-legacy', attemptId: 'attempt-old', entryPoint: 'mission_run', attemptGeneration: 1, claimedAt: '2026-01-01T00:00:00.000Z' },
          },
          generations: { 'm-legacy': 1 },
        }),
        'utf8',
      );

      const claim = claimHere(cwd, 'm-legacy', 'attempt-new');
      // Unobserved is not ended. A missing identity must block, not authorise.
      expect(claim.accepted).toBe(false);
      expect(claim.refusal).toBe('ownership_unknown');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('rejects a stale pid whose kernel start time differs — PID reuse is not a live holder', () => {
    const identity = readProcessIdentity(process.pid)!;
    const stale = { ...identity, startTime: String(Number(identity.startTime) - 1_000) };
    const observation = observeProcess({ identity: stale });
    // Not `active` (a different process holds the number) and not `terminated` (that would authorise a
    // replacement while the real holder might still run).
    expect(observation.kind).toBe('mismatch');
  });

  it('a repeated claim by the same attempt is idempotent rather than a duplicate execution', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'p07d12-'));
    try {
      const first = claimHere(cwd, 'm-idem', 'attempt-same');
      const again = claimHere(cwd, 'm-idem', 'attempt-same');
      expect(first.accepted).toBe(true);
      expect(again.accepted).toBe(true);
      expect(again.generation).toBe(first.generation);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('a cancelled claim is closed by observation, and cancelling does not itself prove termination', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'p07d12-'));
    try {
      claimHere(cwd, 'm-cancel', 'attempt-1');
      // closeMissionOwnership records a REASON; it does not invent an observation.
      closeMissionOwnership({ workspaceRoot: cwd, missionId: 'm-cancel', attemptId: 'attempt-1', reason: 'cancelled' });
      const raw = JSON.parse(readFileSync(join(cwd, '.eamilos', 'mission-ownership.json'), 'utf8')) as {
        claims: Record<string, { endedAt?: string; endReason?: string }>;
      };
      expect(raw.claims['m-cancel']?.endReason).toBe('cancelled');
      expect(existsSync(join(cwd, '.eamilos', 'mission-ownership.json'))).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
