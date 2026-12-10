import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { MissionEngine } from '../core/mission/MissionEngine.js';
import { MissionStore } from '../core/mission/MissionStore.js';
import { MissionControlPlane } from '../core/mission-control/MissionControl.js';
import { MissionControl } from '../core/mission-interface/MissionControl.js';

/**
 * EAM-P02-DEF-203 — two mission control surfaces, one authoritative state.
 *
 * Both surfaces share a `MissionEngine`, which is the authority. `MissionControlPlane`
 * additionally keeps a DURABLE PROJECTION of mission records in its own store so it
 * can list and query across missions efficiently.
 *
 * A projection is legitimate. A projection that answers queries from its own copy
 * after the authority has moved is not — that is a second truth. These tests pin the
 * boundary: queries must reflect the engine, and reconciliation must not be the
 * caller's responsibility.
 */
describe('EAM-P02-DEF-203: the mission control projection cannot diverge from the engine', () => {
  let root: string;
  let engine: MissionEngine;
  let plane: MissionControlPlane;
  let control: MissionControl;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'eamilos-203-'));
    engine = new MissionEngine(new MissionStore(root));
    plane = new MissionControlPlane(engine);
    // The operator plane and the coordination plane share the same engine: this is
    // the real production topology, so a change made through one must be visible
    // through the other.
    control = new MissionControl(engine);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('does not report a cancelled mission as active', async () => {
    const mission = plane.create({ goal: 'g', workingDir: join(root, 'ws') });
    plane.start(mission.id);
    expect(plane.list({ status: 'active' }).map((m) => m.missionId)).toContain(mission.id);

    // Cancelled through the operator surface, on the same engine.
    await control.cancel(mission.id);

    // The projection must not keep claiming it is active.
    const active = plane.list({ status: 'active' }).map((m) => m.missionId);
    expect(active).not.toContain(mission.id);
  });

  it('reports the engine status, not the last snapshot taken at registration', async () => {
    const mission = plane.create({ goal: 'g', workingDir: join(root, 'ws') });
    const before = plane.get(mission.id);
    expect(before?.status).toBe('created');

    plane.start(mission.id);
    expect(plane.get(mission.id)?.status).toBe('active');

    plane.pause(mission.id);
    expect(plane.get(mission.id)?.status).toBe('paused');
  });

  it('reflects completion reached outside the plane', async () => {
    const mission = plane.create({ goal: 'g', workingDir: join(root, 'ws') });
    plane.start(mission.id);

    // Drive the engine directly, as the runtime lifecycle does.
    engine.addTask(mission.id, { title: 't', description: 'd' });
    const [task] = engine.snapshot(mission.id).tasks;
    engine.transitionTask(mission.id, task.id, 'CLAIMED');
    engine.transitionTask(mission.id, task.id, 'RUNNING');
    engine.transitionTask(mission.id, task.id, 'VALIDATING');
    engine.transitionTask(mission.id, task.id, 'COMPLETED');

    const summary = plane.get(mission.id);
    expect(summary?.totalTaskCount).toBe(1);
    expect(summary?.status).toBe(engine.snapshot(mission.id).mission.status);
  });

  it('drops missions the engine no longer knows about instead of serving ghosts', () => {
    const mission = plane.create({ goal: 'g', workingDir: join(root, 'ws') });
    expect(plane.list()).toHaveLength(1);

    // Simulate the engine losing the mission (fresh state root / failed recovery).
    const fresh = new MissionEngine(new MissionStore(mkdtempSync(join(tmpdir(), 'eamilos-203-empty-'))));
    const planeOverFresh = new MissionControlPlane(fresh, { store: plane.store });

    const listed = planeOverFresh.list();
    expect(listed.find((m) => m.missionId === mission.id)).toBeUndefined();
  });
});
