/**
 * EAM-P07 CP-19 §3.1 — an arbitrary address cannot become an authoritative association.
 *
 * Every test here is a NEGATIVE: the happy path is one case, and the interesting ones are the ways an
 * association could be manufactured. A store that accepts everything passes the happy path and fails
 * every one of these.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import {
  isValidTerminalAddress,
  readAssociations,
  recordAssociation,
  type AssociationResult,
} from './TerminalAssociation.js';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-cp19-assoc-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function seed(options: { settleTask?: boolean } = {}): { missionId: string; taskId: string; otherMissionId: string; otherTaskId: string } {
  const engine = new MissionEngine(new MissionStore(join(root, 'missions')));
  const mission = engine.createMission({ id: 'm-assoc', goal: 'association fixture', workingDir: root });
  const task = engine.addTask(mission.id, { id: 't-a', title: 'a', description: 'a', acceptanceCriteria: ['x'] });
  if (options.settleTask === true) {
    // Drive the task through its legal path to a terminal state, rather than forcing the end state:
    // the state machine refuses illegal jumps, which is what makes the fixture trustworthy.
    engine.acquireLease(mission.id, task.id, 'fixture', 60_000);
    for (const state of ['RUNNING', 'VALIDATING', 'COMPLETED'] as const) {
      engine.transitionTask(mission.id, task.id, state);
    }
  }
  const other = engine.createMission({ id: 'm-other', goal: 'other', workingDir: root });
  const otherTask = engine.addTask(other.id, { id: 't-other', title: 'o', description: 'o', acceptanceCriteria: ['x'] });
  return { missionId: mission.id, taskId: task.id, otherMissionId: other.id, otherTaskId: otherTask.id };
}

async function record(input: Parameters<typeof recordAssociation>[0]): Promise<AssociationResult> {
  return await recordAssociation(input);
}

describe('CP-19 §3.1 — address validation', () => {
  it('accepts herdr addresses and refuses names and free text', () => {
    expect(isValidTerminalAddress('t7')).toBe(true);
    expect(isValidTerminalAddress('t3n')).toBe(true);
    expect(isValidTerminalAddress('machine/t7')).toBe(true);
    for (const bad of ['', 'eamilos-repl-1', 'T7', 't', '7', 't7; rm -rf /', '../t7', 'a b']) {
      expect(`${bad}:${isValidTerminalAddress(bad)}`).toBe(`${bad}:false`);
    }
  });

  it('refuses a malformed address before touching the store', async () => {
    const { missionId, taskId } = seed();
    const result = await record({ stateRoot: root, missionId, taskId, attemptId: 'a1', address: 'not-an-address' });
    expect(result.accepted).toBe(false);
    expect(result.refusal?.code).toBe('address_malformed');
    // Nothing was written: a refusal must leave no trace that reads as evidence.
    expect(existsSync(join(root, 'terminals'))).toBe(false);
  });
});

describe('CP-19 §3.1 — the mission must corroborate what is being claimed', () => {
  it('refuses an association for a mission that does not exist', async () => {
    const result = await record({ stateRoot: root, missionId: 'm-nope', taskId: 't-a', attemptId: 'a1', address: 't7' });
    expect(result.accepted).toBe(false);
    expect(result.refusal?.code).toBe('mission_unknown');
  });

  it('refuses a task that is not part of the mission — cross-mission association', async () => {
    const { missionId, otherTaskId } = seed();
    const result = await record({ stateRoot: root, missionId, taskId: otherTaskId, attemptId: 'a1', address: 't7' });
    expect(result.accepted).toBe(false);
    // This is the dangerous case: attaching another mission's real task to this mission's view.
    expect(result.refusal?.code).toBe('task_unknown');
    expect(result.refusal?.detail).toContain(missionId);
  });

  it('refuses an association for a settled task', async () => {
    const { missionId, taskId } = seed({ settleTask: true });
    const result = await record({ stateRoot: root, missionId, taskId, attemptId: 'a1', address: 't7' });
    expect(result.accepted).toBe(false);
    expect(result.refusal?.code).toBe('attempt_settled');
  });
});

describe('CP-19 §3.1 — uniqueness and duplicate-execution prevention', () => {
  it('refuses a second attempt claiming a terminal already associated', async () => {
    const { missionId, taskId } = seed();
    const first = await record({ stateRoot: root, missionId, taskId, attemptId: 'a1', address: 't7' });
    expect(first.accepted).toBe(true);

    const second = await record({ stateRoot: root, missionId, taskId, attemptId: 'a2', address: 't7' });
    expect(second.accepted).toBe(false);
    // One live attempt per terminal: two attempts in `t7` is the duplicate-process condition.
    expect(second.refusal?.code).toBe('terminal_claimed');
    expect(second.refusal?.detail).toContain('a1');
  });

  it('refuses a second terminal for an attempt that already has one', async () => {
    const { missionId, taskId } = seed();
    expect((await record({ stateRoot: root, missionId, taskId, attemptId: 'a1', address: 't7' })).accepted).toBe(true);
    const moved = await record({ stateRoot: root, missionId, taskId, attemptId: 'a1', address: 't8' });
    expect(moved.accepted).toBe(false);
    // A re-select must REUSE the existing association, not silently add a second.
    expect(moved.refusal?.code).toBe('attempt_already_associated');
  });

  it('is idempotent for the identical association', async () => {
    const { missionId, taskId } = seed();
    await record({ stateRoot: root, missionId, taskId, attemptId: 'a1', address: 't7' });
    const again = await record({ stateRoot: root, missionId, taskId, attemptId: 'a1', address: 't7' });
    expect(again.accepted).toBe(true);
    // Two identical records would be two "facts"; the store must not accumulate them.
    expect(readAssociations(root, missionId).filter((entry) => entry.address === 't7')).toHaveLength(1);
  });
});

describe('CP-19 §3.1 — honesty about what was and was not observed', () => {
  it('records an unobservable terminal as unknown, never as live', async () => {
    const { missionId, taskId } = seed();
    const result = await record({
      stateRoot: root,
      missionId,
      taskId,
      attemptId: 'a1',
      address: 't7',
      observeTerminal: async () => undefined,
    });
    expect(result.accepted).toBe(true);
    expect(result.association?.observedLive).toBeUndefined();
  });

  it('records an observed-finished terminal as finished', async () => {
    const { missionId, taskId } = seed();
    const result = await record({
      stateRoot: root,
      missionId,
      taskId,
      attemptId: 'a1',
      address: 't7',
      observeTerminal: async () => ({ state: 'finished' }),
    });
    expect(result.association?.observedLive).toBe(false);
  });

  it('marks an attempt corroborated only when the mission holds the matching lease', async () => {
    const { missionId, taskId } = seed();

    // No lease held: the mission cannot corroborate the id, and the record must say so.
    const uncorroborated = await record({ stateRoot: root, missionId, taskId, attemptId: 'a1', address: 't7' });
    expect(uncorroborated.association?.corroborated).toBe(false);

    // Give the task a lease, then claim a different attempt: refused.
    const engine = new MissionEngine(new MissionStore(join(root, 'missions')));
    engine.updateTask(missionId, taskId, { leaseId: 'lease-1' } as never);
    const mismatch = await record({ stateRoot: root, missionId, taskId, attemptId: 'a2', address: 't8' });
    expect(mismatch.accepted).toBe(false);
    expect(mismatch.refusal?.code).toBe('attempt_unknown');

    const matched = await record({ stateRoot: root, missionId, taskId, attemptId: 'lease-1', address: 't8' });
    expect(matched.accepted).toBe(true);
    expect(matched.association?.corroborated).toBe(true);
  });

  it('persists associations durably and atomically', async () => {
    const { missionId, taskId } = seed();
    await record({ stateRoot: root, missionId, taskId, attemptId: 'a1', address: 't7' });
    const path = join(root, 'terminals', `${missionId}.json`);
    expect(existsSync(path)).toBe(true);
    // A reader in another process sees exactly what was written.
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown[];
    expect(parsed).toHaveLength(1);
    // No temp file left behind by the rename.
    expect(existsSync(`${path}.${process.pid}.tmp`)).toBe(false);
  });
});

describe('CP-19 §3.1 — recording launches nothing', () => {
  it('has no process-launching dependency at all', async () => {
    // The strongest available assertion: the module's own source contains no spawn/exec/kill path.
    const source = readFileSync(join(process.cwd(), 'src', 'core', 'mission-interface', 'TerminalAssociation.ts'), 'utf8');
    for (const forbidden of ['child_process', 'spawn(', 'execFile', 'execSync', 'process.kill']) {
      expect(`${forbidden}:${source.includes(forbidden)}`).toBe(`${forbidden}:false`);
    }
  });
});
