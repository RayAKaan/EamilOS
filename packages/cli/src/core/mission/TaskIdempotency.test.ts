/**
 * MD-014 WP-07 — a repeated idempotency key must not silently lose work.
 *
 * Two defects, both reproduced here against the behaviour before the fix:
 *
 * 1. `addTask` returned any task bearing the same idempotency key and DISCARDED the caller's input. A planner
 *    re-entering a mission with the same key was told its task existed while the new title and description
 *    were thrown away — the returned object was the old task, indistinguishable from success.
 * 2. `addTasks` did not dedupe within the batch at all, so two inputs carrying one key in a single call
 *    created two tasks. The same key therefore meant two different things on two paths.
 *
 * The rule now: a repeated key returns the existing task; a repeated key whose request DIFFERS is reported on
 * the result; an identical retry stays silent, because that is what idempotency is for.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MissionEngine } from './MissionEngine.js';
import { MissionStore } from './MissionStore.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function engine(): MissionEngine {
  const root = mkdtempSync(join(tmpdir(), 'p07idem-'));
  roots.push(root);
  return new MissionEngine(new MissionStore(join(root, 'missions')));
}

function mission(e: MissionEngine) {
  const root = roots[roots.length - 1] as string;
  return e.createMission({ goal: 'idempotency', workingDir: join(root, 'workspace') });
}

describe('WP-07 task idempotency', () => {
  it('returns the existing task for a repeated key rather than creating a second one', () => {  // P07-AC-032
    const e = engine();
    const m = mission(e);
    const key = `direct:${m.id}`;

    const first = e.addTask(m.id, { title: 'Do the work', description: 'as planned', idempotencyKey: key });
    const second = e.addTask(m.id, { title: 'Do the work', description: 'as planned', idempotencyKey: key });

    expect(second.id).toBe(first.id);
    expect(e.load(m.id).tasks).toHaveLength(1);
    // An identical retry is genuinely idempotent and carries no complaint.
    expect(second.idempotencyDivergence).toBeUndefined();
  });

  it('reports a divergence instead of silently discarding a different request under the same key', () => {  // P07-AC-032
    const e = engine();
    const m = mission(e);
    const key = `direct:${m.id}`;

    e.addTask(m.id, { title: 'First title', description: 'first', idempotencyKey: key });
    const conflicting = e.addTask(m.id, { title: 'Second title', description: 'second', idempotencyKey: key });

    // The stored task is not duplicated...
    expect(e.load(m.id).tasks).toHaveLength(1);
    // ...and the caller is told, by name, what it asked for and did not get.
    expect(conflicting.idempotencyDivergence).toBeDefined();
    expect(conflicting.idempotencyDivergence).toContain('First title');
    expect(conflicting.idempotencyDivergence).toContain('Second title');
  });

  it('does not create two tasks from one key inside a single batched call', () => {  // P07-AC-032
    const e = engine();
    const m = mission(e);
    const key = `batch:${m.id}`;

    const created = e.addTasks(m.id, [
      { title: 'Batch first', description: 'one', idempotencyKey: key },
      { title: 'Batch second', description: 'two', idempotencyKey: key },
    ]);

    expect(e.load(m.id).tasks).toHaveLength(1);
    expect(created).toHaveLength(2);
    // The second entry is the same task, and says why it is not the one that was asked for.
    expect(created[1]?.id).toBe(created[0]?.id);
    expect(created[1]?.idempotencyDivergence).toBeDefined();
  });

  it('still creates every task when the keys are distinct', () => {
    const e = engine();
    const m = mission(e);
    const created = e.addTasks(m.id, [
      { title: 'One', description: 'a', idempotencyKey: 'k1' },
      { title: 'Two', description: 'b', idempotencyKey: 'k2' },
      { title: 'Three', description: 'c', idempotencyKey: 'k3' },
    ]);
    expect(created).toHaveLength(3);
    expect(e.load(m.id).tasks).toHaveLength(3);
    expect(new Set(created.map((task) => task.id)).size).toBe(3);
  });

  it('the batched and single paths agree on what a key means', () => {
    const single = engine();
    const singleMission = mission(single);
    const viaSingle = single.addTask(singleMission.id, { title: 'X', description: 'a', idempotencyKey: 'same' });
    const singleSecond = single.addTask(singleMission.id, { title: 'X', description: 'a', idempotencyKey: 'same' });

    const batched = engine();
    const batchedMission = mission(batched);
    const viaBatch = batched.addTasks(batchedMission.id, [
      { title: 'X', description: 'a', idempotencyKey: 'same' },
      { title: 'X', description: 'a', idempotencyKey: 'same' },
    ]);

    expect(single.load(singleMission.id).tasks).toHaveLength(1);
    expect(batched.load(batchedMission.id).tasks).toHaveLength(1);
    expect(singleSecond.id).toBe(viaSingle.id);
    expect(viaBatch[1]?.id).toBe(viaBatch[0]?.id);
  });

  it('two DIFFERENT tasks that happen to share a title are both created', () => {  // P07-AC-032
    const e = engine();
    const m = mission(e);
    // A shared title is not an identity collision: only the key decides identity.
    const a = e.addTask(m.id, { title: 'Run the tests', description: 'unit' });
    const b = e.addTask(m.id, { title: 'Run the tests', description: 'integration' });
    expect(a.id).not.toBe(b.id);
    expect(e.load(m.id).tasks).toHaveLength(2);
    expect(e.load(m.id).tasks.map((task) => task.description)).toEqual(['unit', 'integration']);
  });
});
