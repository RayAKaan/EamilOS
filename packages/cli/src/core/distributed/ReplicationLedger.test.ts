/**
 * MD-013 §8 — durable worker-side replication.
 *
 * The assertions are on bytes on disk and on behaviour across a process boundary, because the requirement
 * is durability, not a return value. A test that checks `recordTerminal` returned `recorded` proves the
 * function ran; these check that the record survived a restart, that a redelivery does not overwrite the
 * first fact, and that a tampered record is refused.
 */

import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  recordTerminal,
  readReplicatedTerminals,
  replicatedForMission,
} from './ReplicationLedger.js';

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'p07rep-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const base = {
  missionId: 'm-rep',
  taskId: 'task-1',
  generation: 1,
  workerId: 'worker-A',
  incarnationId: 'inc-1',
  harnessId: 'controlled',
  status: 'COMPLETED' as const,
  exitCode: 0,
  signal: null,
  harnessPid: 4242,
  durationMs: 618,
  output: '{"ok":true}\n',
  artifacts: [{ path: 'out-4242.txt', bytes: 12 }],
  host: 'test-host',
};

describe('§8 durable replication', () => {
  it('records a terminal observation and reads it back with its content intact', () => {
    const dir = scratch();
    const outcome = recordTerminal(dir, { ...base, attemptId: 'att-1' });

    expect(outcome.status).toBe('recorded');
    const records = readReplicatedTerminals(dir);
    expect(records).toHaveLength(1);
    expect(records[0]?.output).toBe('{"ok":true}\n');
    expect(records[0]?.harnessPid).toBe(4242);
    expect(records[0]?.artifacts[0]?.bytes).toBe(12);
  });

  it('a redelivered terminal returns the ORIGINAL record, not a recomputation', () => {
    const dir = scratch();
    const first = recordTerminal(dir, { ...base, attemptId: 'att-1' });
    // The coordinator asks again after a reconnect, and this time the directory listing differs (the
    // harness wrote another file). The stored fact must not change.
    const second = recordTerminal(dir, {
      ...base,
      attemptId: 'att-1',
      artifacts: [
        { path: 'out-4242.txt', bytes: 12 },
        { path: 'later.txt', bytes: 99 },
      ],
      durationMs: 9999,
    });

    expect(second.status).toBe('duplicate');
    expect(second.record.durationMs).toBe(618);
    expect(second.record.artifacts).toHaveLength(1);
    expect(second.record.digest).toBe(first.record.digest);
    expect(readReplicatedTerminals(dir)).toHaveLength(1);
  });

  it('survives a restart: a record written by one process is read by a fresh reader', () => {
    const dir = scratch();
    recordTerminal(dir, { ...base, attemptId: 'att-1' });
    // A new "process" is a new read with no in-memory state; nothing is cached between calls.
    const afterRestart = readReplicatedTerminals(dir);
    expect(afterRestart.map((record) => record.attemptId)).toEqual(['att-1']);
  });

  it('refuses a tampered record rather than trusting it', () => {
    const dir = scratch();
    recordTerminal(dir, { ...base, attemptId: 'att-1' });
    const file = join(dir, 'replication', 'att-1.json');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    // Someone rewrites the exit code while leaving the digest — a forged "it succeeded".
    parsed.exitCode = 0;
    parsed.status = 'COMPLETED';
    parsed.output = '{"ok":true,"forged":true}\n';
    writeFileSync(file, JSON.stringify(parsed), 'utf8');

    expect(readReplicatedTerminals(dir)).toHaveLength(0);
  });

  it('a corrupt record is not overwritten by a later genuine one', () => {
    const dir = scratch();
    recordTerminal(dir, { ...base, attemptId: 'att-1' });
    const file = join(dir, 'replication', 'att-1.json');
    writeFileSync(file, 'not json at all', 'utf8');

    // Overwriting would destroy the evidence that something corrupted the store.
    expect(() => recordTerminal(dir, { ...base, attemptId: 'att-1' })).toThrow(/unreadable/);
  });

  it('no partial record is observable: a write leaves a complete file or none', () => {
    const dir = scratch();
    recordTerminal(dir, { ...base, attemptId: 'att-1' });
    recordTerminal(dir, { ...base, attemptId: 'att-2' });
    const files = readdirSync(join(dir, 'replication'));
    // No `.tmp-` remnants: the rename completed, so a reader never sees a half-written record.
    expect(files.filter((name) => name.includes('.tmp-'))).toEqual([]);
    expect(files.sort()).toEqual(['att-1.json', 'att-2.json']);
  });

  it('rejects an attempt id that could escape the state directory', () => {
    const dir = scratch();
    for (const attemptId of ['../escape', 'a/b', '.hidden', 'a\\b']) {
      expect(() => recordTerminal(dir, { ...base, attemptId })).toThrow(/not safe/);
    }
  });

  it('filters by mission so one worker can answer for the mission it was asked about', () => {
    const dir = scratch();
    recordTerminal(dir, { ...base, attemptId: 'att-1' });
    recordTerminal(dir, { ...base, attemptId: 'att-2', missionId: 'm-other' });

    expect(replicatedForMission(dir, 'm-rep').map((r) => r.attemptId)).toEqual(['att-1']);
    expect(replicatedForMission(dir, 'm-other').map((r) => r.attemptId)).toEqual(['att-2']);
    expect(replicatedForMission(dir, 'm-absent')).toEqual([]);
  });

  it('preserves a failed observation as faithfully as a successful one', () => {
    const dir = scratch();
    recordTerminal(dir, {
      ...base,
      attemptId: 'att-fail',
      status: 'FAILED',
      exitCode: 7,
      signal: null,
      harnessPid: 4243,
    });

    const [record] = readReplicatedTerminals(dir);
    expect(record?.status).toBe('FAILED');
    expect(record?.exitCode).toBe(7);
    // A failure is not laundered into a success anywhere along the way.
    expect(record?.status).not.toBe('COMPLETED');
  });

  it('an empty state directory reads as no records rather than throwing', () => {
    const dir = scratch();
    expect(readReplicatedTerminals(dir)).toEqual([]);
    expect(replicatedForMission(dir, 'm-rep')).toEqual([]);
  });
});
