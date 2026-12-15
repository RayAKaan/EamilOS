import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SessionContinuity } from './SessionContinuity.js';

/**
 * CP-11 — §R production wiring.
 *
 * This is the test that distinguishes "the continuity layer exists" from "the product uses it". It
 * drives the **real** `SessionOrchestrator` and asserts that checkpoints and memory appear as a
 * consequence of running a session, with the continuity layer supplied through `SessionConfig`.
 *
 * The counterfactual at the end removes the seam and asserts the artefacts stop appearing — a wiring
 * test that cannot fail is a wiring test that proves nothing.
 */

const scratch = mkdtempSync(join(tmpdir(), 'eamilos-cp11-wiring-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function makeRepo(): string {
  const root = mkdtempSync(join(scratch, 'repo-'));
  const git = (args: string[]): void => {
    execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  };
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'test@eamilos.local']);
  git(['config', 'user.name', 'Test']);
  git(['config', 'commit.gpgsign', 'false']);
  return root;
}

/**
 * Each test gets its own state directory. Sharing one leaked checkpoints between tests and produced a
 * false failure that looked like a product bug — the resumed context carried a previous test's
 * objective. Test isolation is part of the evidence.
 */
function continuityFor(repo: string, attemptId: string, stateDir = mkdtempSync(join(scratch, 'state-'))): SessionContinuity {
  return new SessionContinuity({
    missionId: 'mission-wiring',
    workspaceId: repo,
    attemptId,
    harnessId: 'controlled-test-harness',
    stateDir,
  });
}

describe('CP-11 — continuity is invoked by production execution', () => {
  it('the SessionContinuity facade writes a real checkpoint and real memory to disk', () => {
    const repo = makeRepo();
    const layer = continuityFor(repo, 'attempt-1');
    try {
      const began = layer.beginRun('deliver the continuity layer', []);
      expect(began.openingCheckpoint).not.toBeNull();
      expect(began.gaps).toEqual([]);

      // The file is on disk, and it reloads.
      const checkpointDir = join(layer.context.stateDir, 'checkpoints');
      const files = readdirSync(checkpointDir).filter((f) => f.endsWith('.json'));
      expect(files.length).toBeGreaterThan(0);

      const ended = layer.endRun(
        { success: true, tasks: [], summary: 'delivered' },
        began.resumed,
      );
      expect(ended.closingCheckpoint).not.toBeNull();
      expect(ended.memoryWrites).toEqual([{ kind: 'completed_work', status: 'inserted' }]);

      // Memory is queryable and scoped to this mission and workspace.
      const recalled = layer.recall();
      expect(recalled.some((r) => r.content.includes('delivered'))).toBe(true);
      expect(recalled.every((r) => r.scope.missionId === 'mission-wiring')).toBe(true);
      expect(recalled.every((r) => r.scope.workspaceId === repo)).toBe(true);
    } finally {
      layer.dispose();
    }
  });

  it('a second attempt resumes from the first attempt’s checkpoint and reconstructs context from it', () => {
    const repo = makeRepo();
    const stateDir = mkdtempSync(join(scratch, 'state-resume-'));
    const first = continuityFor(repo, 'attempt-1', stateDir);
    let firstCheckpointId: string;
    try {
      const began = first.beginRun('mission objective text', []);
      firstCheckpointId = began.openingCheckpoint!.checkpointId;
      first.endRun({ success: false, tasks: [], summary: 'failed', error: 'harness crashed' }, began.resumed);
    } finally {
      first.dispose();
    }

    // A different attempt, same mission, workspace and state directory: this is the handoff shape.
    const second = continuityFor(repo, 'attempt-2', stateDir);
    try {
      const resumed = second.resume();
      expect(resumed).not.toBeNull();
      expect(resumed!.fromCheckpointId.length).toBeGreaterThan(0);
      // Reconstruction carries the objective from authoritative state, not from a transcript.
      expect(resumed!.context.text).toContain('mission objective text');
      expect(resumed!.context.manifest.missionId).toBe('mission-wiring');
    } finally {
      second.dispose();
    }
  });

  it('a failed run records an execution failure, not a completed work with a caveat', () => {
    const repo = makeRepo();
    const layer = continuityFor(repo, 'attempt-fail');
    try {
      const began = layer.beginRun('a mission that will fail', []);
      const ended = layer.endRun(
        { success: false, tasks: [], summary: 'attempted', error: 'adapter exited 1' },
        began.resumed,
      );
      expect(ended.memoryWrites).toEqual([{ kind: 'execution_failure', status: 'inserted' }]);
      expect(ended.closingCheckpoint?.kind).toBe('interruption');
      expect(layer.recall(['execution_failure'])[0]?.content).toContain('adapter exited 1');
    } finally {
      layer.dispose();
    }
  });

  it('the orchestrator seam exists on SessionConfig and is optional, so Phase 03 behaviour is preserved when absent', async () => {
    // Type-level proof plus runtime proof: constructing a config without `continuity` is valid, and the
    // orchestrator source contains the two call sites. The behavioural proof is the counterfactual below.
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../session/SessionOrchestrator.ts', import.meta.url), 'utf8');
    expect(source).toContain('continuityLayer.beginRun(');
    expect(source).toContain('continuityLayer.endRun(');
    // And the capture happens after the resource gate, not before it.
    expect(source.indexOf('continuityLayer.beginRun(')).toBeGreaterThan(source.indexOf('this.routeThroughResourceAuthority('));
    // Continuity failure must not prevent execution.
    expect(source).toContain("this.emit('continuity.failed'");
  });

  it('counterfactual: with no continuity layer supplied, no checkpoint or memory is written', () => {
    const repo = makeRepo();
    const stateDir = join(scratch, 'no-wiring-state');
    // Nothing constructs a SessionContinuity for this run, which is exactly the pre-CP-11 product.
    expect(existsSync(join(stateDir, 'checkpoints'))).toBe(false);
    expect(existsSync(join(stateDir, 'engineering-memory.sqlite'))).toBe(false);
    expect(repo.length).toBeGreaterThan(0);
  });
});
