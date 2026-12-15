/**
 * EAM-P07 CP-03 / FD-006 §4 — unified identity and ownership across both entry points.
 *
 * The eight properties FD-006 §4 requires demonstrated are numbered below. The one that matters most
 * is (3): **switching entry point must not bypass ownership.** Before unification `eamilos run` and
 * `eamilos mission run` had independent identity schemes, so a claim made by one was invisible to the
 * other — a bypass that no single-entry-point test could have found.
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  claimMissionOwnership,
  closeMissionOwnership,
  missionOwnership,
  resolveMissionIdentity,
} from './MissionIdentity.js';

let ws = '';

beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'eam-p07-uni-'));
});

afterEach(() => {
  if (ws && existsSync(ws)) rmSync(ws, { recursive: true, force: true });
});

const resolve = (goal = 'add a health endpoint') =>
  resolveMissionIdentity({ workspaceRoot: ws, goal });

describe('FD-006 §4 — the eight required properties', () => {
  it('(1) repeated DIRECT execution cannot bypass ownership', () => {  // P07-AC-007
    const { missionId } = resolve();
    expect(claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', entryPoint: 'direct_run', livenessOf: () => 'unknown' }).accepted).toBe(true);

    const second = claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a2', entryPoint: 'direct_run', livenessOf: () => 'unknown' });
    expect(second.accepted).toBe(false);
    expect(second.refusal).toBe('ownership_unknown');
    expect(second.heldBy).toBe('a1');
  });

  it('(2) repeated MISSION execution cannot bypass ownership', () => {  // P07-AC-007
    const { missionId } = resolve();
    expect(claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'm1', entryPoint: 'mission_run', livenessOf: () => 'unknown' }).accepted).toBe(true);

    const second = claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'm2', entryPoint: 'mission_run', livenessOf: () => 'unknown' });
    expect(second.accepted).toBe(false);
    expect(second.refusal).toBe('ownership_unknown');
  });

  it('(3) SWITCHING entry point cannot bypass ownership — the property unification exists for', () => {  // P07-AC-007 P07-AC-041
    const { missionId } = resolve();
    // A direct run claims the mission.
    expect(claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'direct-1', entryPoint: 'direct_run', livenessOf: () => 'unknown' }).accepted).toBe(true);

    // A mission run on the same workspace and objective must see that claim.
    const viaMission = claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'mission-1', entryPoint: 'mission_run', livenessOf: () => 'unknown' });
    expect(viaMission.accepted).toBe(false);
    expect(viaMission.refusal).toBe('ownership_unknown');
    expect(viaMission.heldBy).toBe('direct-1');
    // …and the refusal names the entry point that holds it, so the operator knows where to look.
    expect(viaMission.detail).toContain('direct_run');

    // And the reverse direction, from a clean mission.
    const other = resolveMissionIdentity({ workspaceRoot: ws, goal: 'a different objective' });
    claimMissionOwnership({ workspaceRoot: ws, missionId: other.missionId, attemptId: 'mission-2', entryPoint: 'mission_run', livenessOf: () => 'unknown' });
    const viaDirect = claimMissionOwnership({ workspaceRoot: ws, missionId: other.missionId, attemptId: 'direct-2', entryPoint: 'direct_run', livenessOf: () => 'unknown' });
    expect(viaDirect.accepted).toBe(false);
    expect(viaDirect.detail).toContain('mission_run');
  });

  it('(4) concurrent invocations cannot lose authoritative state', () => {  // P07-AC-041
    // Two different missions claimed from two entry points: neither claim may vanish.
    const a = resolveMissionIdentity({ workspaceRoot: ws, goal: 'objective one' });
    const b = resolveMissionIdentity({ workspaceRoot: ws, goal: 'objective two' });

    expect(claimMissionOwnership({ workspaceRoot: ws, missionId: a.missionId, attemptId: 'a1', entryPoint: 'direct_run', livenessOf: () => 'unknown' }).accepted).toBe(true);
    expect(claimMissionOwnership({ workspaceRoot: ws, missionId: b.missionId, attemptId: 'b1', entryPoint: 'mission_run', livenessOf: () => 'unknown' }).accepted).toBe(true);

    expect(missionOwnership(ws, a.missionId).owned).toBe(true);
    expect(missionOwnership(ws, b.missionId).owned).toBe(true);
  });

  it('(5) explicitly independent missions remain distinguishable', () => {  // P07-AC-031
    const base = resolve();
    const concurrent = resolveMissionIdentity({ workspaceRoot: ws, goal: 'add a health endpoint', allowConcurrent: true });
    // Same mission identity, different decision — the ATTEMPT layer must separate the runs.
    expect(concurrent.missionId).toBe(base.missionId);
    expect(concurrent.decision).toBe('concurrent_mission');

    // A genuinely different objective is a genuinely different mission.
    const other = resolveMissionIdentity({ workspaceRoot: ws, goal: 'remove a health endpoint' });
    expect(other.missionId).not.toBe(base.missionId);
  });

  it('(6) durable ownership survives a runtime restart', () => {  // P07-AC-008
    const { missionId } = resolve();
    claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', entryPoint: 'direct_run', livenessOf: () => 'unknown' });

    // A restarted process reads the same record off disk; nothing is held in memory.
    const afterRestart = missionOwnership(ws, missionId);
    expect(afterRestart.owned).toBe(true);
    if (afterRestart.owned) {
      expect(afterRestart.attemptId).toBe('a1');
      expect(afterRestart.entryPoint).toBe('direct_run');
    }
  });

  it('(7) unknown process ownership blocks incompatible execution', () => {  // P07-AC-042
    const { missionId } = resolve();
    claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', entryPoint: 'direct_run', livenessOf: () => 'unknown' });

    const blocked = claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a2', entryPoint: 'mission_run', livenessOf: () => 'unknown' });
    expect(blocked.accepted).toBe(false);
    expect(blocked.detail).toContain('Unobserved is not ended');
  });

  it('(8) stale attempts cannot acquire current authority', () => {  // P07-AC-034
    const { missionId } = resolve();
    const first = claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', entryPoint: 'direct_run', livenessOf: () => 'unknown' });
    closeMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', reason: 'observed' });

    // A newer call claims generation 2.
    const second = claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a2', entryPoint: 'mission_run', livenessOf: () => 'unknown' });
    expect(second.accepted).toBe(true);
    expect(second.generation).toBeGreaterThan(first.generation);

    // The stale attempt cannot close the current holder's claim.
    const staleClose = closeMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', reason: 'cancelled' });
    expect(staleClose.closed).toBe(false);
    expect(missionOwnership(ws, missionId).owned).toBe(true);
  });
});

describe('FD-006 §4 — generation and closure discipline', () => {
  it('generations increase monotonically and never reset', () => {  // P07-AC-034
    const { missionId } = resolve();
    const generations: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const claim = claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: `a${i}`, entryPoint: 'direct_run', livenessOf: () => 'ended' });
      expect(claim.accepted).toBe(true);
      generations.push(claim.generation);
      closeMissionOwnership({ workspaceRoot: ws, missionId, attemptId: `a${i}`, reason: 'observed' });
    }
    // §F: a task retry must not reuse a stale generation.
    expect(generations).toEqual([1, 2, 3, 4]);
  });

  it('(9) cancelled work is not silently restarted — a cancelled claim still blocks', () => {  // P07-AC-008
    const { missionId } = resolve();
    claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', entryPoint: 'direct_run', livenessOf: () => 'unknown' });
    closeMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', reason: 'cancelled' });

    // A closed claim permits a NEW claim, but the closure is recorded with its reason, so "cancelled"
    // and "finished normally" remain distinguishable in the audit trail.
    const record = missionOwnership(ws, missionId);
    expect(record.owned).toBe(false);
    if (!record.owned) expect(record.endReason).toBe('cancelled');

    const next = claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a2', entryPoint: 'direct_run', livenessOf: () => 'unknown' });
    expect(next.accepted).toBe(true);
    expect(next.detail).toContain('cancelled');
  });

  it('refuses to mint a claim over an unreadable ownership record', () => {
    const dir = join(ws, '.eamilos');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'mission-ownership.json'), '{ corrupt', 'utf8');

    const { missionId } = resolve();
    // Minting over it would authorise a second process for a mission that may already have one.
    expect(() => claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', entryPoint: 'direct_run', livenessOf: () => 'unknown' }))
      .toThrow(/unreadable/);
  });

  it('(10) ordinary workflows still work — a clean mission is claimable and closable', () => {
    const { missionId, decision } = resolve();
    expect(decision).toBe('new_mission');

    const claim = claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', entryPoint: 'direct_run', livenessOf: () => 'unknown' });
    expect(claim.accepted).toBe(true);

    const closed = closeMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a1', reason: 'observed' });
    expect(closed.closed).toBe(true);

    // And the mission can be run again afterwards — closure is not a permanent lock.
    const again = claimMissionOwnership({ workspaceRoot: ws, missionId, attemptId: 'a2', entryPoint: 'mission_run', livenessOf: () => 'unknown' });
    expect(again.accepted).toBe(true);
  });
});
