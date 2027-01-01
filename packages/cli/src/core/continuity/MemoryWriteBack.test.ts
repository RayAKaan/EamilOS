/**
 * Behavioral coverage for `MemoryWriteBack`.
 *
 * The module is small but it is the only door through which a runtime observation becomes collaborative
 * memory, so what it refuses matters more than what it records. These tests drive the real store rather
 * than a double: the authority guard, the deterministic identity and the durable retrieval are the very
 * things under test, and a fake would let a broken one pass.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EngineeringMemoryStore, MemoryAuthorityViolation } from './EngineeringMemory.js';
import { recordAttemptOutcome, recordHarnessClaim } from './MemoryWriteBack.js';

const NOW = '2026-12-10T10:00:00.000Z';
const MISSION = 'mission_wb';
const WORKSPACE = 'ws_wb';

let dir: string;
let path: string;
let store: EngineeringMemoryStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wb-'));
  path = join(dir, 'memory.db');
  store = new EngineeringMemoryStore(path);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('MemoryWriteBack', () => {
  it('records a completed attempt as observed execution, not as an assertion by the harness', () => {
    const out = recordAttemptOutcome({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_1',
      role: 'implementation',
      harnessId: 'controlled',
      terminal: { status: 'COMPLETED', exitCode: 0, durationMs: 1200 },
      now: NOW,
    });

    const observation = store.query({ missionId: MISSION, workspaceId: WORKSPACE, kinds: ['completed_work'] });
    expect(observation).toHaveLength(1);
    expect(observation[0].provenance.authority).toBe('observed_execution');
    expect(observation[0].evidenceRef).toBe('attempt:att_1');
    expect(observation[0].content).toContain('exited 0 after 1200ms');
    expect(out.recorded.some((r) => r.kind === 'completed_work')).toBe(true);
  });

  it('refuses to promote a bare successful exit into verified work', () => {
    const out = recordAttemptOutcome({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_1',
      role: 'implementation',
      harnessId: 'controlled',
      terminal: { status: 'COMPLETED', exitCode: 0, durationMs: 900 },
      now: NOW,
    });

    // The withheld list is the evidence that the promotion was considered and declined, rather than the
    // verification simply being absent from the code path.
    expect(out.withheld).toContainEqual(
      expect.objectContaining({ kind: 'verified_work' }),
    );
    expect(store.query({ missionId: MISSION, workspaceId: WORKSPACE, kinds: ['verified_work'] })).toHaveLength(0);
  });

  it('records verification as verified_work only when verification actually ran', () => {
    recordAttemptOutcome({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_1',
      role: 'implementation',
      harnessId: 'controlled',
      terminal: { status: 'COMPLETED', exitCode: 0, durationMs: 900 },
      verification: { passed: true, detail: 'tests green', evidenceRef: 'run:s1' },
      now: NOW,
    });

    const verified = store.query({ missionId: MISSION, workspaceId: WORKSPACE, kinds: ['verified_work'] });
    expect(verified).toHaveLength(1);
    expect(verified[0].provenance.authority).toBe('observed_execution');
    expect(verified[0].evidenceRef).toBe('run:s1');
  });

  it('records a failed verification as unverified_work rather than dropping it', () => {
    recordAttemptOutcome({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_1',
      role: 'implementation',
      harnessId: 'controlled',
      terminal: { status: 'COMPLETED', exitCode: 0, durationMs: 900 },
      verification: { passed: false, detail: 'assertion failed' },
      now: NOW,
    });

    const unverified = store.query({ missionId: MISSION, workspaceId: WORKSPACE, kinds: ['unverified_work'] });
    expect(unverified).toHaveLength(1);
    expect(unverified[0].content).toContain('FAILED');
    expect(store.query({ missionId: MISSION, workspaceId: WORKSPACE, kinds: ['verified_work'] })).toHaveLength(0);
  });

  it('is idempotent: re-observing the same attempt is not a second fact', () => {
    const input = {
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_1',
      role: 'implementation' as const,
      harnessId: 'controlled',
      terminal: { status: 'COMPLETED' as const, exitCode: 0, durationMs: 900 },
      now: NOW,
    };
    const first = recordAttemptOutcome(input);
    const second = recordAttemptOutcome(input);

    expect(first.recorded[0].status).toBe('inserted');
    expect(second.recorded[0].status).toBe('duplicate');
    expect(second.recorded[0].id).toBe(first.recorded[0].id);
    expect(store.count(MISSION, WORKSPACE)).toBe(1);
  });

  it('records a harness claim as unverified_work even when the claim is a success claim', () => {
    const rec = recordHarnessClaim({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_1',
      harnessId: 'controlled',
      claim: 'all tests pass and the feature is complete',
      now: NOW,
    });

    expect(rec.kind).toBe('unverified_work');
    const stored = store.get(rec.id);
    expect(stored?.provenance.authority).toBe('harness_claim');
  });

  it('keeps a harness claim below observation, so a later role cannot read it as established fact', () => {
    recordHarnessClaim({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_1',
      harnessId: 'controlled',
      claim: 'verified: everything works',
      now: NOW,
    });

    // The strong kinds are authority-owned; a claim must not be able to occupy them. This is the property
    // that makes "unverified claims cannot become verified knowledge" true by construction.
    expect(() =>
      store.ingest({
        kind: 'verified_work',
        scope: { missionId: MISSION, workspaceId: WORKSPACE, taskId: 'task_1', attemptId: 'att_1' },
        content: 'self-declared verification',
        provenance: { authority: 'harness_claim', harnessId: 'controlled', at: NOW },
        classification: 'internal',
        now: NOW,
      }),
    ).toThrow(MemoryAuthorityViolation);
  });
});

describe('collaborative memory across roles', () => {
  it('carries an implementation through verification to review to remediation and survives a restart', () => {
    // 1. Implementation role produces work and claims success.
    recordAttemptOutcome({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_impl',
      role: 'implementation',
      harnessId: 'controlled',
      terminal: { status: 'COMPLETED', exitCode: 0, durationMs: 1500 },
      now: NOW,
    });
    recordHarnessClaim({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_impl',
      harnessId: 'controlled',
      claim: 'implemented the parser and it works',
      now: NOW,
    });

    // 2. Independent verification runs and establishes what actually happened.
    recordAttemptOutcome({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_verify',
      role: 'verification',
      harnessId: 'controlled',
      terminal: { status: 'COMPLETED', exitCode: 0, durationMs: 800 },
      verification: { passed: false, detail: 'parser rejects trailing commas' },
      now: NOW,
    });

    // 3. Review role retrieves: the failure outranks the harness claim for the same task.
    const reviewView = store.query({ missionId: MISSION, workspaceId: WORKSPACE, taskId: 'task_1' });
    expect(reviewView.some((r) => r.kind === 'verified_work')).toBe(false);
    expect(reviewView.some((r) => r.kind === 'unverified_work')).toBe(true);
    const ranking = reviewView.map((r) => r.provenance.authority);
    expect(ranking.indexOf('observed_execution')).toBeLessThan(ranking.indexOf('harness_claim'));

    // 4. Review records its own finding, under the review role.
    recordAttemptOutcome({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_review',
      role: 'review',
      harnessId: 'controlled',
      terminal: { status: 'FAILED', exitCode: 1, durationMs: 400 },
      now: NOW,
    });

    // 5. Remediation retrieves the review findings and corrects the work.
    const remediationView = store.query({ missionId: MISSION, workspaceId: WORKSPACE, taskId: 'task_1' });
    expect(remediationView.length).toBeGreaterThanOrEqual(4);
    recordAttemptOutcome({
      store,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      taskId: 'task_1',
      attemptId: 'att_rem',
      role: 'remediation',
      harnessId: 'controlled',
      terminal: { status: 'COMPLETED', exitCode: 0, durationMs: 700 },
      verification: { passed: true, detail: 'trailing comma case now accepted' },
      now: NOW,
    });

    // 6. Final independent verification records the now-verified outcome.
    const current = store.query({ missionId: MISSION, workspaceId: WORKSPACE, taskId: 'task_1' });
    const verified = current.filter((r) => r.kind === 'verified_work');
    expect(verified).toHaveLength(1);
    expect(verified[0].content).toContain('trailing comma case now accepted');

    // 7. Persistence across runtime restart: a fresh store over the same file sees the same history.
    const before = current.map((r) => `${r.kind}:${r.id}`).sort();
    store.close();
    const reopened = new EngineeringMemoryStore(path);
    const after = reopened
      .query({ missionId: MISSION, workspaceId: WORKSPACE, taskId: 'task_1' })
      .map((r) => `${r.kind}:${r.id}`)
      .sort();
    expect(after).toEqual(before);
    expect(reopened.count(MISSION, WORKSPACE)).toBeGreaterThanOrEqual(5);
    reopened.close();
    store = new EngineeringMemoryStore(path); // restored for afterEach
  });
});
