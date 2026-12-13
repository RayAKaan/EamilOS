/**
 * EAM-P07 CP-01 §B.4 — mission identity is stable, so the ownership guard can actually refuse.
 *
 * ## The property under test
 *
 * `deriveMissionId` is a **pure function** of (workspace root, normalized objective). Two invocations
 * with the same pair produce the same id. That is what turns the durable claim from an inert check
 * into a guard: previously every invocation minted a fresh id, so `claimMissionAttempt` always saw a
 * different mission and could never refuse.
 *
 * ## What is deliberately NOT done
 *
 * §B.4 forbids identifying a mission solely by prompt text or solely by directory name. The tests
 * below pin both failures:
 *
 * - same text in a **different** workspace must be a **different** mission;
 * - different text in the **same** workspace must be a **different** mission.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  deriveMissionId,
  digestObjective,
  normalizeObjective,
  resolveMissionIdentity,
} from './MissionIdentity.js';
import { DurableAttemptRegistry } from '../continuity/DurableAttemptRegistry.js';
import { claimMissionAttempt } from '../continuity/ProductionContinuity.js';
import { RecoveryRegistry } from '../continuity/RestartRecovery.js';

let wsA = '';
let wsB = '';

beforeEach(() => {
  wsA = mkdtempSync(join(tmpdir(), 'eam-p07-identa-'));
  wsB = mkdtempSync(join(tmpdir(), 'eam-p07-identb-'));
});

afterEach(() => {
  for (const dir of [wsA, wsB]) {
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

describe('CP-01 §B.4 — stable identity', () => {
  it('gives the same id for a repeated invocation in the same workspace', () => {  // P07-AC-031
    const first = resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Add a health endpoint' });
    const second = resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Add a health endpoint' });

    expect(second.missionId).toBe(first.missionId);
    expect(first.decision).toBe('new_mission');
    expect(second.decision).toBe('continue_existing');
    expect(second.previouslySeen).toBe(true);
  });

  it('is insensitive to whitespace and case, which are not different objectives', () => {
    const a = resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Add a health endpoint' });
    const b = resolveMissionIdentity({ workspaceRoot: wsA, goal: '  add   a HEALTH endpoint ' });
    expect(b.missionId).toBe(a.missionId);
  });

  it('does NOT merge the same objective across different workspaces', () => {
    const a = resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Add a health endpoint' });
    const b = resolveMissionIdentity({ workspaceRoot: wsB, goal: 'Add a health endpoint' });
    expect(b.missionId).not.toBe(a.missionId);
  });

  it('does NOT merge different objectives in the same workspace', () => {
    const a = resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Add a health endpoint' });
    const b = resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Remove the health endpoint' });
    expect(b.missionId).not.toBe(a.missionId);
  });

  it('records an explicit new mission as a revision, not a fresh unrelated id', () => {  // P07-AC-031
    const first = resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Add a health endpoint' });
    const second = resolveMissionIdentity({
      workspaceRoot: wsA,
      goal: 'Add a health endpoint',
      forceNewMission: true,
    });

    expect(second.missionId).toBe(first.missionId);
    expect(second.decision).toBe('new_mission');
    expect(second.objectiveRevision).toBe(2);
    expect(second.reasoning).toContain('revision');
  });

  it('distinguishes an authorised concurrent mission from a continuation', () => {  // P07-AC-031 P07-AC-041
    resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Add a health endpoint' });
    const concurrent = resolveMissionIdentity({
      workspaceRoot: wsA,
      goal: 'Add a health endpoint',
      allowConcurrent: true,
    });

    expect(concurrent.decision).toBe('concurrent_mission');
    // Sharing the mission id is intended: the ATTEMPT layer must distinguish the two runs, and if it
    // cannot, the duplicate guard refuses — which is the correct outcome.
    expect(concurrent.reasoning).toContain('attempt layer must distinguish');
  });

  it('refuses to mint an identity over a corrupt index', () => {  // P07-AC-031
    const dir = join(wsA, '.eamilos');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'mission-identity.json'), '{ not json', 'utf8');

    // Minting a new identity here would silently bypass ownership for every mission already recorded.
    expect(() => resolveMissionIdentity({ workspaceRoot: wsA, goal: 'anything' }))
      .toThrow(/unreadable/);
    // And the damaged file is preserved for inspection rather than overwritten.
    expect(readFileSync(join(dir, 'mission-identity.json'), 'utf8')).toBe('{ not json');
  });

  it('normalizes only case and whitespace — never semantics', () => {
    expect(normalizeObjective('  Fix   the BUG ')).toBe('fix the bug');
    // Stemming or stop-word removal would collide genuinely different objectives.
    expect(digestObjective('fix bug')).not.toBe(digestObjective('fix the bug'));
  });

  it('derives the id purely, with no filesystem dependence', () => {
    // Same inputs, same answer, on a path that does not exist.
    const a = deriveMissionId('/does/not/exist', 'objective');
    const b = deriveMissionId('/does/not/exist', 'objective');
    expect(a).toBe(b);
    expect(a).toMatch(/^m-[0-9a-f]{16}$/);
  });
});

describe('CP-01 §B.4 — the counterfactual: a repeated invocation cannot evade ownership', () => {
  it('a second run of the same mission is REFUSED by the durable guard', () => {
    const memory = new RecoveryRegistry();
    const durable = new DurableAttemptRegistry({ persistPath: join(wsA, '.eamilos') });

    // Run 1: identity resolves, attempt claims.
    const first = resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Add a health endpoint' });
    const claim1 = claimMissionAttempt(
      { missionId: first.missionId, attemptId: 'attempt-1', livenessOf: () => 'unknown' },
      { memory, durable },
    );
    expect(claim1.accepted).toBe(true);

    // Run 2: SAME workspace, SAME objective. Before this fix the ids differed and this passed.
    const second = resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Add a health endpoint' });
    expect(second.missionId).toBe(first.missionId);

    const claim2 = claimAttemptInFreshProcess(second.missionId, 'attempt-2', wsA);
    expect(claim2.accepted).toBe(false);
    // Unobserved liveness of the first attempt blocks the second — §G-24, now reachable.
    expect(claim2.refusal).toBe('ownership_unknown');
    expect(claim2.heldBy).toBe('attempt-1');
  });

  it('would have passed silently if identity were regenerated per invocation (the old defect)', () => {
    const durable = new DurableAttemptRegistry({ persistPath: join(wsA, '.eamilos') });

    // Simulate the OLD behaviour: an id that changes every call.
    const freshId = () => `m-${Math.random().toString(16).slice(2, 18)}`;
    const claimA = claimAttemptInFreshProcess(freshId(), 'attempt-1', wsA);
    const claimB = claimAttemptInFreshProcess(freshId(), 'attempt-2', wsA);

    // Both accepted — which is exactly why the guard was inert. This assertion documents the defect
    // by reproducing it; it is not a property to preserve.
    expect(claimA.accepted).toBe(true);
    expect(claimB.accepted).toBe(true);
  });

  it('allows a retry once the prior attempt is OBSERVED to have ended', () => {
    const durable = new DurableAttemptRegistry({ persistPath: join(wsA, '.eamilos') });
    const memory = new RecoveryRegistry();

    const mission = resolveMissionIdentity({ workspaceRoot: wsA, goal: 'Add a health endpoint' });
    claimMissionAttempt(
      { missionId: mission.missionId, attemptId: 'attempt-1', livenessOf: () => 'unknown' },
      { memory, durable },
    );

    // A refreshed process observes the prior exit.
    const retry = claimMissionAttempt(
      { missionId: mission.missionId, attemptId: 'attempt-2', livenessOf: () => 'ended' },
      { memory: new RecoveryRegistry(), durable: new DurableAttemptRegistry({ persistPath: join(wsA, '.eamilos') }) },
    );
    expect(retry.accepted).toBe(true);
  });
});

/** Claim from a fresh in-memory registry, as a newly started process would. */
function claimAttemptInFreshProcess(missionId: string, attemptId: string, workspaceRoot: string) {
  return claimMissionAttempt(
    { missionId, attemptId, livenessOf: () => 'unknown' },
    {
      memory: new RecoveryRegistry(),
      durable: new DurableAttemptRegistry({ persistPath: join(workspaceRoot, '.eamilos') }),
    },
  );
}
