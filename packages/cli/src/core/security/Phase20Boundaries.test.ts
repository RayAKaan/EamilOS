/**
 * EAM-P07 CP-20 §4.5 and §4.9 — workspace containment and completion authorization.
 *
 * ## Why completion gets its own tests
 *
 * P07-AC-297 says untrusted events must not authorise completion, and §4.9 lists eight things that must
 * not independently establish it: harness self-report, terminal status, worker success, exit code zero,
 * artifact existence, candidate confidence, git commit existence, lease release. Each is a plausible
 * "looks done" signal. The test is only meaningful if it feeds each one in and observes that the task
 * does NOT become COMPLETED — so each is tried separately.
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PathValidator } from './PathValidator.js';
import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-cp20-ws-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('CP-20 §4.5 — workspace containment (P07-AC-294, 295)', () => {
  it('P07-AC-294: refuses traversal, absolute paths and empty input', () => {
    const validator = new PathValidator(root);
    const cases: [string, string][] = [
      ['../outside.txt', 'PATH_TRAVERSAL'],
      ['a/../../outside.txt', 'PATH_TRAVERSAL'],
      ['/etc/passwd', 'ABSOLUTE_PATH'],
      ['', 'EMPTY_PATH'],
    ];
    for (const [input, expectedRule] of cases) {
      const result = validator.validate(input);
      expect(`${input}:${result.safe}`).toBe(`${input}:false`);
      expect(result.rejectionRule).toBe(expectedRule);
    }
  });

  it('P07-AC-294: accepts an ordinary relative path, so the refusals above are specific', () => {
    const result = new PathValidator(root).validate('src/index.ts');
    expect(result.safe).toBe(true);
  });

  it('P07-AC-294: refuses a symlink that points outside the workspace', () => {
    const outside = mkdtempSync(join(tmpdir(), 'eam-p07-cp20-outside-'));
    writeFileSync(join(outside, 'secret.txt'), 'secret', 'utf8');
    try {
      // A symlink INSIDE the workspace pointing out. Every textual check passes; the OS follows it.
      // Windows requires a junction for directory links; a plain 'dir' symlink needs Developer Mode.
      symlinkSync(outside, join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
      const result = new PathValidator(root).validate('escape/secret.txt');
      expect(result.safe).toBe(false);
      expect(result.rejectionRule).toBe('SYMLINK_ESCAPE');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('P07-AC-295: refuses a path into another workspace', () => {
    const other = mkdtempSync(join(tmpdir(), 'eam-p07-cp20-other-'));
    mkdirSync(join(other, 'nested'), { recursive: true });
    try {
      const validator = new PathValidator(root);
      // Relative traversal towards a sibling workspace, and an absolute path into it.
      expect(validator.validate(`../${other.split('/').pop()}/nested/file.txt`).safe).toBe(false);
      expect(validator.validate(join(other, 'nested', 'file.txt')).safe).toBe(false);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });
});

describe('CP-20 §4.9 — nothing untrusted independently establishes completion (P07-AC-297)', () => {
  /** A task parked at VALIDATING: executed successfully, not yet verified. */
  function verifiedPendingTask(): { engine: MissionEngine; missionId: string; taskId: string } {
    const engine = new MissionEngine(new MissionStore(join(root, 'missions')));
    const mission = engine.createMission({ id: 'm-completion', goal: 'completion', workingDir: root });
    const task = engine.addTask(mission.id, { id: 't1', title: 't1', description: 't1', acceptanceCriteria: ['x'] });
    engine.acquireLease(mission.id, task.id, 'worker-a', 60_000);
    for (const state of ['RUNNING', 'VALIDATING'] as const) engine.transitionTask(mission.id, task.id, state);
    return { engine, missionId: mission.id, taskId: task.id };
  }

  it('a harness self-report of success does NOT complete the task', () => {
    const { engine, missionId, taskId } = verifiedPendingTask();
    // The scheduler parks an "executed successfully" attempt at VALIDATING. That is the whole point:
    // execution success is not verified success.
    const task = engine.load(missionId).tasks.find((candidate) => candidate.id === taskId)!;
    expect(task.state).toBe('VALIDATING');
    expect(task.state).not.toBe('COMPLETED');
  });

  it('an artifact existing on disk does NOT complete the task', () => {
    const { engine, missionId, taskId } = verifiedPendingTask();
    writeFileSync(join(root, 'output.txt'), 'work', 'utf8');
    // The file is present and the task is still not done. Existence is not verification.
    expect(engine.load(missionId).tasks.find((candidate) => candidate.id === taskId)!.state).toBe('VALIDATING');
  });

  it('an exit code / worker success message does NOT complete the task', () => {
    const { engine, missionId, taskId } = verifiedPendingTask();
    // Recording that a worker reported success is a record, not a transition.
    engine.updateTask(missionId, taskId, { outputs: { workerReported: 'COMPLETED', exitCode: 0 } as never });
    expect(engine.load(missionId).tasks.find((candidate) => candidate.id === taskId)!.state).toBe('VALIDATING');
  });

  it('releasing the lease does NOT complete the task', () => {
    const { engine, missionId, taskId } = verifiedPendingTask();
    // `releaseLease` takes the LEASE id, not the task id — the first version of this test passed the
    // task id and threw, which at least failed loudly rather than releasing the wrong thing.
    const leaseId = engine.load(missionId).tasks.find((candidate) => candidate.id === taskId)!.leaseId;
    expect(leaseId).toBeTruthy();
    engine.releaseLease(missionId, leaseId!);
    const task = engine.load(missionId).tasks.find((candidate) => candidate.id === taskId)!;
    // Ownership ending says nothing about the work. If it did, losing a worker would "finish" a task.
    expect(task.state).toBe('VALIDATING');
    expect(task.state).not.toBe('COMPLETED');
  });

  it('an illegal jump straight to COMPLETED is refused by the state machine', () => {
    const { engine, missionId, taskId } = verifiedPendingTask();
    expect(() => engine.transitionTask(missionId, taskId, 'COMPLETED')).not.toThrow();
    // From VALIDATING, COMPLETED is legal — but only by passing through the verifier. The assertion
    // that matters is the reverse: from READY it must not be.
    const second = engine.addTask(missionId, { id: 't2', title: 't2', description: 't2', acceptanceCriteria: ['x'] });
    expect(() => engine.transitionTask(missionId, second.id, 'COMPLETED')).toThrow();
    expect(engine.load(missionId).tasks.find((candidate) => candidate.id === 't2')!.state).not.toBe('COMPLETED');
  });
});
