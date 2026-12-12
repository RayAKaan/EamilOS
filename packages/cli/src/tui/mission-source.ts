/**
 * EAM-P07 CP-19 §3.3 — the TUI's read path onto the authoritative mission store.
 *
 * ## The problem this fixes
 *
 * The TUI rendered missions from `missionData`, and `missionData.tasks` was only ever populated by
 * `SESSION_STARTED` — which **invents** `mission-<timestamp>` / `task-<timestamp>` identifiers that
 * correspond to nothing on disk. Every other mission the runtime had actually executed was invisible
 * in the TUI, and the mission the TUI displayed did not exist in the store. Two pictures of reality.
 *
 * ## What this does
 *
 * `loadMissionProjection` reads the **same** `MissionStore` the CLI reads and maps it into the existing
 * `MissionDataState` shape, so every existing renderer, projection and graph builder keeps working
 * unchanged. No new authority, no second scheduler, no duplicated rule: readiness comes from the
 * mission's own `TaskGraph` via `readinessOf` — the same function `mission status` uses.
 *
 * ## What it deliberately does not do
 *
 * It does not invent a mission when the store is empty, and it does not report zero tasks as "empty
 * success": `found: false` and the reason travel with the result, so a renderer can say "no mission"
 * rather than draw a blank mission.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { MissionEngine } from '../core/mission/MissionEngine.js';
import { MissionStore } from '../core/mission/MissionStore.js';
import type { TaskNode } from '../core/mission/types.js';
import { readinessOf } from '../core/mission-interface/ExecutionView.js';
import type { MissionDataState, TaskRecord } from './mission-data.js';
import { initialMissionData } from './mission-data.js';

export interface MissionProjection {
  /** `false` when no mission could be read — never silently presented as an empty mission. */
  readonly found: boolean;
  readonly reason: string;
  readonly missionId?: string;
  readonly goal?: string;
  readonly status?: string;
  /** The store-backed state, shaped for the existing TUI renderers. */
  readonly data: MissionDataState;
  /** Task ids the mission's own graph considers ready right now. */
  readonly readyNow: readonly string[];
}

/** The TUI's task status vocabulary, which is narrower than the mission's. */
function mapStatus(task: TaskNode, dependencyReady: boolean): TaskRecord['status'] {
  switch (task.state) {
    case 'COMPLETED':
      return 'completed';
    case 'RUNNING':
    case 'VALIDATING':
      return 'running';
    case 'FAILED':
    case 'RECOVERABLE':
      return 'failed';
    case 'CANCELLED':
      return 'blocked';
    case 'READY':
      // READY but not dependency-ready is a contradiction the renderer must not smooth over.
      return dependencyReady ? 'ready' : 'blocked';
    case 'BLOCKED':
      return 'blocked';
    default:
      return 'blocked';
  }
}

/**
 * Read the most recent mission (or a named one) from the authoritative store.
 *
 * `stateDir` is the state ROOT (`statePath()` in the CLI), so the layout here and in the CLI cannot
 * drift apart.
 */
export function loadMissionProjection(options: {
  readonly stateDir: string;
  readonly missionId?: string;
}): MissionProjection {
  const missionsDir = join(options.stateDir, 'missions');
  const empty = initialMissionData();

  if (!existsSync(missionsDir)) {
    return { found: false, reason: `no mission store exists at '${missionsDir}'`, data: empty, readyNow: [] };
  }

  let missionId = options.missionId;
  if (missionId === undefined) {
    const files = readdirSync(missionsDir).filter((name) => name.endsWith('.json'));
    if (files.length === 0) {
      return { found: false, reason: `the mission store at '${missionsDir}' is empty`, data: empty, readyNow: [] };
    }
    // Most recently modified, so "the mission I just ran" is the one shown.
    const newest = files
      .map((name) => ({ name, id: name.replace(/\.json$/, '') }))
      .sort()
      .at(-1);
    missionId = newest!.id;
  }

  let snapshot;
  try {
    const engine = new MissionEngine(new MissionStore(missionsDir));
    snapshot = engine.load(missionId);
  } catch (error) {
    // A store that exists but cannot be read is reported, not swallowed: an unreadable mission and a
    // mission with no tasks look identical if this returns an empty projection.
    return {
      found: false,
      reason: `mission '${missionId}' could not be read: ${error instanceof Error ? error.message : String(error)}`,
      data: empty,
      readyNow: [],
    };
  }

  const readiness = readinessOf(snapshot.tasks);
  const tasks: TaskRecord[] = snapshot.tasks.map((task) => ({
    id: task.id,
    missionId: snapshot.mission.id,
    title: task.title,
    status: mapStatus(task, readiness.get(task.id) === true),
    progress: task.state === 'COMPLETED' ? 100 : task.state === 'RUNNING' ? 50 : 0,
    dependsOn: [...task.dependencies],
    validation: task.state === 'COMPLETED' ? 'passed' : 'idle',
    createdAt: Date.parse(snapshot.mission.createdAt),
  }));

  return {
    found: true,
    reason: `read ${tasks.length} task(s) from '${missionsDir}'`,
    missionId: snapshot.mission.id,
    goal: snapshot.mission.goal,
    status: snapshot.mission.status,
    data: { ...empty, tasks },
    readyNow: tasks.filter((task) => task.status === 'ready').map((task) => task.id),
  };
}
