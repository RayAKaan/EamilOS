/**
 * EAM-P06 CP-18 — one claim, two records, a defined order.
 *
 * CP-17 ended with two ownership authorities standing: `RecoveryRegistry` (in-process, dies with the
 * process) and `DurableAttemptRegistry` (on disk, survives). Two records that can disagree, with no
 * rule for which wins, is the second-authority problem §D.4 exists to prevent — named there rather
 * than hidden, and closed here.
 *
 * The rule these tests pin:
 *
 *   1. memory first (cheap, catches same-process duplicates the durable read-then-write can miss),
 *   2. durable second and **authoritative** (it survives the process),
 *   3. a refusal anywhere is a refusal everywhere, and **leaves no residue**.
 *
 * Point 3 is the one that is easy to get wrong and expensive to get wrong: a rolled-back *claim* that
 * leaves its reservation behind turns into a permanent block on a mission nobody owns.
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DurableAttemptRegistry } from './DurableAttemptRegistry.js';
import { claimMissionAttempt } from './ProductionContinuity.js';
import { RecoveryRegistry } from './RestartRecovery.js';

let dir = '';
let memory: RecoveryRegistry;
let durable: DurableAttemptRegistry;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eam-p06-cp18-'));
  memory = new RecoveryRegistry();
  durable = new DurableAttemptRegistry({ persistPath: dir });
});

afterEach(() => {
  if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
});

describe('CP-18 — the durable record is authoritative', () => {
  it('accepts when both records agree, and says which one decided', () => {
    const outcome = claimMissionAttempt(
      { missionId: 'm-1', attemptId: 'a-1', livenessOf: () => 'unknown' },
      { memory, durable },
    );
    expect(outcome.accepted).toBe(true);
    expect(outcome.decidedBy).toBe('durable');
    expect(outcome.detail).toContain('no prior attempt');
  });

  it('refuses in-memory duplicates before touching disk', () => {
    claimMissionAttempt({ missionId: 'm-2', attemptId: 'a-1', livenessOf: () => 'unknown' }, { memory, durable });

    const second = claimMissionAttempt(
      { missionId: 'm-2', attemptId: 'a-2', livenessOf: () => 'unknown' },
      { memory, durable },
    );
    expect(second.accepted).toBe(false);
    expect(second.refusal).toBe('duplicate_in_process');
    expect(second.decidedBy).toBe('memory');
    expect(second.heldBy).toBe('a-1');
  });

  it('lets the durable record win when only it knows about a prior attempt', () => {
    // A prior attempt exists on DISK but not in this process's memory — exactly what a restart looks
    // like. The durable record must be the one that refuses.
    durable.claim('m-3', 'a-old', () => 'unknown');

    const address = claimMissionAttempt(
      { missionId: 'm-3', attemptId: 'a-new', livenessOf: () => 'unknown' },
      { memory, durable },
    );

    expect(address.accepted).toBe(false);
    expect(address.decidedBy).toBe('durable');
    expect(address.refusal).toBe('ownership_unknown');
    expect(address.heldBy).toBe('a-old');
  });
});

describe('CP-18 — a refusal leaves no residue', () => {
  it('rolls back the in-memory reservation when the durable record refuses', () => {
    durable.claim('m-4', 'a-old', () => 'unknown');

    const refused = claimMissionAttempt(
      { missionId: 'm-4', attemptId: 'a-new', livenessOf: () => 'unknown' },
      { memory, durable },
    );
    expect(refused.accepted).toBe(false);

    // The in-memory registry must NOT still believe 'a-new' holds the mission. If it did, the next
    // legitimate attempt would be refused with a duplicate that never existed.
    const retryAfterObservation = claimMissionAttempt(
      { missionId: 'm-4', attemptId: 'a-new', livenessOf: () => 'ended' },
      { memory, durable },
    );
    expect(retryAfterObservation.accepted).toBe(true);
  });

  it('leaves the mission claimable by a different attempt after a refusal', () => {
    durable.claim('m-5', 'a-old', () => 'unknown');
    claimMissionAttempt({ missionId: 'm-5', attemptId: 'a-x', livenessOf: () => 'unknown' }, { memory, durable });

    // Once the prior attempt is observed to have ended, ANY attempt may claim — the refusal above
    // must not have poisoned the mission.
    const fresh = claimMissionAttempt(
      { missionId: 'm-5', attemptId: 'a-fresh', livenessOf: () => 'ended' },
      { memory, durable },
    );
    expect(fresh.accepted).toBe(true);
    expect(fresh.decidedBy).toBe('durable');
  });
});

describe('CP-18 — the observation is passed through, never invented', () => {
  it('asks the caller about the actual prior attempt, not a made-up one', () => {
    durable.claim('m-6', 'a-prior', () => 'unknown');

    const observed: string[] = [];
    claimMissionAttempt(
      {
        missionId: 'm-6',
        attemptId: 'a-new',
        livenessOf: (attempt) => {
          observed.push(attempt.attemptId);
          return 'live';
        },
      },
      { memory, durable },
    );

    expect(observed).toEqual(['a-prior']);
  });

  it('reports a live prior attempt as held, not as unknown', () => {
    durable.claim('m-7', 'a-prior', () => 'unknown');
    const outcome = claimMissionAttempt(
      { missionId: 'm-7', attemptId: 'a-new', livenessOf: () => 'live' },
      { memory, durable },
    );
    expect(outcome.refusal).toBe('held_by_other_attempt');
    expect(outcome.detail).toContain('observed live');
  });
});

describe('CP-18 — the same attempt re-claiming is idempotent across both records', () => {
  it('does not treat a retry by the owner as a duplicate', () => {
    const first = claimMissionAttempt(
      { missionId: 'm-8', attemptId: 'a-1', livenessOf: () => 'unknown' },
      { memory, durable },
    );
    expect(first.accepted).toBe(true);

    const again = claimMissionAttempt(
      { missionId: 'm-8', attemptId: 'a-1', livenessOf: () => 'unknown' },
      { memory, durable },
    );
    expect(again.accepted).toBe(true);

    // Exactly one active attempt on disk after two claims by the same owner.
    expect(durable.activeAttemptsFor('m-8').map((a) => a.attemptId)).toEqual(['a-1']);
  });
});
