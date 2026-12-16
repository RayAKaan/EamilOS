import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MissionEngine } from '../core/mission/MissionEngine.js';
import { MissionControl } from '../core/mission-interface/MissionControl.js';
import type { AutonomousLoopEngine } from '../core/loop/AutonomousLoopEngine.js';

/**
 * EAM-P02-DEF-202 (P0), user-visible half.
 *
 * `run --mission` used to run the autonomous loop for 10 iterations with zero
 * executions and escalate. With no eligible harness the product must instead
 * report an actionable blocked state and must NOT consume loop iterations.
 *
 * The loop is replaced by a counting stub: if the blocked path ever calls it,
 * the count moves and the test fails. That is the point of the test.
 */
const withoutHarnesses = (control: MissionControl) => {
  const dispatcher = (control as unknown as { dispatcherFor: () => unknown }).dispatcherFor() as {
    scheduler: { registry: { list: () => Array<{ id: string }>; unregister: (id: string) => boolean } };
  };
  for (const descriptor of dispatcher.scheduler.registry.list()) {
    dispatcher.scheduler.registry.unregister(descriptor.id);
  }
};

describe('EAM-P02-DEF-202: blocked missions do not burn loop iterations', () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), 'eamilos-blocked-'));
    const missions = new MissionEngine();
    const mission = missions.createMission({ goal: 'create hello.txt', workingDir: join(root, 'ws') });
    missions.addTask(mission.id, {
      title: 'write hello.txt',
      description: 'Create hello.txt',
      acceptanceCriteria: ['hello.txt exists'],
    });
    missions.start(mission.id);
    const calls = { loopRuns: 0 };
    const control = new MissionControl(
      missions,
      undefined,
      undefined,
      (() => ({
        run: async () => {
          calls.loopRuns += 1;
          return { status: 'ESCALATED', iterations: 10 };
        },
      })) as unknown as (missions: MissionEngine) => AutonomousLoopEngine,
      { executeThroughHarnesses: true },
    );
    withoutHarnesses(control);
    return { root, missions, missionId: mission.id, calls, control };
  };

  it('reports blocked with an actionable reason instead of escalating silently', async () => {
    const { root, control, missionId } = setup();
    try {
      // No harness is installed or authenticated in this environment.
      const outcome = await control.start(missionId);
      const result = outcome.result;

      expect(result).toBeDefined();
      expect(result?.blocked).toBe(true);
      expect(result?.blockedReason).toBeTruthy();
      expect(String(result?.blockedReason)).toMatch(/harness/i);
      // The failure must be legible: not a bare "something went wrong".
      expect(String(result?.blockedReason)).not.toMatch(/^Something went wrong/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not run the autonomous loop when nothing could be dispatched', async () => {
    const { root, calls, control, missionId } = setup();
    try {
      await control.start(missionId);
      // The gate: a blocked mission must not spend iterations pretending to work.
      expect(calls.loopRuns).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a goal-only mission is reported idle with an explanation, not run through the loop', async () => {
    const root = mkdtempSync(join(tmpdir(), 'eamilos-idle-'));
    try {
      const missions = new MissionEngine();
      // Exactly what `eamilos run --mission "<goal>"` creates: a goal, no tasks.
      const mission = missions.createMission({ goal: 'write a hello world function', workingDir: join(root, 'ws') });
      const calls = { loopRuns: 0 };
      const control = new MissionControl(
        missions, undefined, undefined,
        (() => ({
          run: async () => { calls.loopRuns += 1; return { status: 'ESCALATED', iterations: 10 }; },
        })) as unknown as (missions: MissionEngine) => AutonomousLoopEngine,
        { executeThroughHarnesses: true },
      );
      withoutHarnesses(control);

      const outcome = await control.start(mission.id);

      expect(outcome.result?.idle).toBe(true);
      expect(outcome.result?.blocked).toBe(false);
      expect(String(outcome.result?.blockedReason)).toMatch(/no executable tasks/i);
      // The regression: an empty graph must not be handed to the autonomous loop.
      expect(calls.loopRuns).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
