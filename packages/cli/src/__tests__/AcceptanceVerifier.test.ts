import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AcceptanceVerifier } from '../core/verification/AcceptanceVerifier.js';

/**
 * EAM-P02 CP-09 — acceptance verification must be able to say "no" and "I don't know".
 *
 * The central property under test is that a criterion which cannot be evaluated is
 * never reported as satisfied. If that property fails, every other completion
 * guarantee in Phase 02 is decorative.
 */
describe('AcceptanceVerifier', () => {
  let root: string;
  let verifier: AcceptanceVerifier;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'eamilos-verify-'));
    verifier = new AcceptanceVerifier();
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('passes only when every criterion passes', async () => {
    writeFileSync(join(root, 'hello.txt'), 'hello world\n', 'utf8');
    const summary = await verifier.verify(
      ['file_exists:hello.txt', 'file_contains:hello.txt::hello'],
      root,
    );
    expect(summary.passed).toBe(true);
    expect(summary.results.map((r) => r.outcome)).toEqual(['passed', 'passed']);
  });

  it('fails when a required file is missing', async () => {
    const summary = await verifier.verify(['file_exists:absent.txt'], root);
    expect(summary.passed).toBe(false);
    expect(summary.results[0].outcome).toBe('failed');
  });

  it('fails a file_exists check when the path is a directory', async () => {
    mkdirSync(join(root, 'adir'));
    const summary = await verifier.verify(['file_exists:adir'], root);
    expect(summary.results[0].outcome).toBe('failed');
  });

  it('does not treat a bare English sentence as a satisfied criterion', async () => {
    writeFileSync(join(root, 'hello.txt'), 'hello world\n', 'utf8');
    // The file the sentence describes genuinely exists. The criterion still is not
    // verifiable, so it must be inconclusive — not passed.
    const summary = await verifier.verify(['hello.txt exists'], root);
    expect(summary.passed).toBe(false);
    expect(summary.inconclusive).toBe(true);
    expect(summary.results[0].outcome).toBe('inconclusive');
  });

  it('treats an unknown check name as inconclusive, not passed', async () => {
    const summary = await verifier.verify(['looks_good:hello.txt'], root);
    expect(summary.passed).toBe(false);
    expect(summary.results[0].outcome).toBe('inconclusive');
    expect(summary.results[0].detail).toMatch(/Unknown acceptance check/);
  });

  it('does not report success when a task declares no criteria at all', async () => {
    const summary = await verifier.verify([], root);
    expect(summary.passed).toBe(false);
    expect(summary.inconclusive).toBe(true);
    expect(summary.reason).toMatch(/no acceptance criteria/i);
  });

  it('refuses a path that escapes the workspace', async () => {
    const summary = await verifier.verify(['file_exists:../../etc/passwd'], root);
    expect(summary.passed).toBe(false);
    expect(summary.results[0].outcome).toBe('inconclusive');
    expect(summary.results[0].detail).toMatch(/escapes the workspace/);
  });

  it('refuses an absolute path', async () => {
    const summary = await verifier.verify(['file_exists:/etc/passwd'], root);
    expect(summary.passed).toBe(false);
    expect(summary.results[0].outcome).toBe('inconclusive');
    expect(summary.results[0].detail).toMatch(/absolute/i);
  });

  it('a failing criterion fails the whole verification even if others pass', async () => {
    writeFileSync(join(root, 'a.txt'), 'a', 'utf8');
    const summary = await verifier.verify(['file_exists:a.txt', 'file_exists:b.txt'], root);
    expect(summary.passed).toBe(false);
    expect(summary.results[0].outcome).toBe('passed');
    expect(summary.results[1].outcome).toBe('failed');
  });

  it('an inconclusive criterion blocks a pass even if others pass', async () => {
    writeFileSync(join(root, 'a.txt'), 'a', 'utf8');
    const summary = await verifier.verify(['file_exists:a.txt', 'it worked'], root);
    expect(summary.passed).toBe(false);
    expect(summary.inconclusive).toBe(true);
  });

  it('checks negative assertions in both directions', async () => {
    writeFileSync(join(root, 'clean.txt'), 'nothing sensitive here', 'utf8');
    const ok = await verifier.verify(['file_not_contains:clean.txt::password'], root);
    expect(ok.passed).toBe(true);

    const bad = await verifier.verify(['file_not_contains:clean.txt::sensitive'], root);
    expect(bad.passed).toBe(false);
  });

  it('runs a real command and reports its exit status', async () => {
    writeFileSync(join(root, 'marker.txt'), 'x', 'utf8');
    const passing = await verifier.verify(['command_succeeds:node -e "process.exit(0)"'], root);
    expect(passing.passed).toBe(true);

    const failing = await verifier.verify(['command_succeeds:node -e "process.exit(1)"'], root);
    expect(failing.passed).toBe(false);
    expect(failing.results[0].outcome).toBe('failed');
  });

  it('reports a timed-out command as inconclusive rather than failed or passed', async () => {
    const summary = await verifier.verify(
      ['command_succeeds:node -e "setTimeout(()=>{}, 5000)"'],
      root,
      { commandTimeoutMs: 100 },
    );
    expect(summary.passed).toBe(false);
    expect(summary.results[0].outcome).toBe('inconclusive');
    expect(summary.results[0].detail).toMatch(/budget/);
  });

  it('records a duration for each criterion', async () => {
    const summary = await verifier.verify(['file_exists:x.txt'], root);
    expect(summary.results[0].durationMs).toBeGreaterThanOrEqual(0);
  });
});
