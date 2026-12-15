/**
 * EAM-P07 CP-19 — the operator-facing execution view.
 *
 * ## What this is for
 *
 * `MissionControl.status()` reports counts: 4 ready, 2 running, 1 failed. That is enough to see that
 * something is happening and not enough to decide anything. An operator facing a stuck mission needs
 * to know *which* task is ready and why, *what* it is waiting for, *which* worker or harness holds it,
 * and *where* its terminal is.
 *
 * This module composes those answers from the existing authorities. It introduces no new authority:
 * readiness comes from the mission engine's own graph, ownership from `OwnershipRegistry`, workers from
 * `WorkerRegistry`, resource waiting from the resource router's decision, terminals from the Herdr
 * backend. Where a fact cannot be established it says `unknown` rather than guessing — the same rule
 * that runs through CP-14 to CP-18.
 *
 * ## Why composition lives here rather than in each caller
 *
 * The CLI, the TUI and the headless JSON output must not each compute their own answer: three
 * implementations of "is this task ready" disagree the first time a rule changes. One view, three
 * renderers.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { TaskNode } from '../mission/types.js';
import { TaskGraph } from '../mission/TaskGraph.js';
import { OwnershipRegistry } from '../distributed/FencedOwnership.js';
import { WorkerRegistry, type WorkerRegistration } from '../distributed/WorkerRegistry.js';

/** Why a task is not running, in the operator's terms rather than the scheduler's. */
export type TaskBlocker =
  | { readonly kind: 'dependency'; readonly detail: string; readonly waitingOn: readonly string[] }
  | { readonly kind: 'resource'; readonly detail: string; readonly resourceKey?: string }
  | { readonly kind: 'capacity'; readonly detail: string }
  | { readonly kind: 'approval'; readonly detail: string; readonly approvalId?: string }
  | { readonly kind: 'ownership_unknown'; readonly detail: string }
  | { readonly kind: 'failed_prerequisite'; readonly detail: string; readonly failed: readonly string[] }
  | { readonly kind: 'none'; readonly detail: string };

export interface TaskView {
  readonly taskId: string;
  readonly title: string;
  readonly state: TaskNode['state'];
  readonly priority: TaskNode['priority'];
  readonly dependencies: readonly string[];
  /** Whether every dependency is COMPLETED, as the graph itself computes it. */
  readonly dependencyReady: boolean;
  readonly blocker: TaskBlocker;
  /** The harness and worker that would run — or are running — this task. */
  readonly assignment: {
    readonly harnessId: string | null;
    readonly workerId: string | null;
    readonly workerIncarnationId: string | null;
    readonly generation: number | null;
  };
  /** Set when an attempt holds a live lease; `null` when nothing owns the task. */
  readonly ownership: {
    readonly holder: string | null;
    readonly state: 'ACTIVE' | 'EXPIRED' | 'RELEASED' | null;
    readonly expiresAt: string | null;
  };
  /** The terminal this attempt is running in, when one is known and still live. */
  readonly terminal: {
    readonly address: string | null;
    readonly state: 'live' | 'finished' | 'unknown';
    readonly detail: string;
  };
}

export interface ExecutionView {
  readonly missionId: string;
  readonly goal: string;
  readonly status: string;
  readonly tasks: readonly TaskView[];
  /** Tasks the graph considers ready right now, in the order the scheduler would take them. */
  readonly readyNow: readonly string[];
  /** Workers that could accept work, with their real capacity. */
  readonly workers: readonly {
    readonly workerId: string;
    readonly incarnationId: string;
    readonly state: string;
    readonly authorized: boolean;
    readonly slots: { readonly used: number; readonly total: number };
    readonly detail: string;
  }[];
  /** Everything that is waiting, in one list, so it cannot be missed among the counts. */
  readonly waiting: readonly { readonly taskId: string; readonly reason: string }[];
  /**
   * What this view could NOT establish. Present so that "no blockers" is distinguishable from
   * "no information", which is the difference between a green mission and a blind one.
   */
  readonly unknowns: readonly string[];
}

/** A recorded attempt→terminal association, written when an attempt is launched into a terminal. */
export interface TerminalAssociation {
  readonly missionId: string;
  readonly taskId: string;
  readonly attemptId: string;
  readonly address: string;
  readonly recordedAt: string;
}

/**
 * Resolve readiness with the graph's own logic.
 *
 * Deliberately constructs a `TaskGraph` from the same tasks the mission holds and calls
 * `refreshReadiness()`, rather than re-deriving the dependency rule here. A second implementation of
 * "is it ready" is a second authority, and the CP-04 defect (P07-D-15/16) was exactly that.
 */
export function readinessOf(tasks: readonly TaskNode[]): Map<string, boolean> {
  const graph = new TaskGraph([...tasks]);
  graph.refreshReadiness();
  const refreshed = new Map(graph.all().map((task) => [task.id, task]));
  const readiness = new Map<string, boolean>();
  for (const task of tasks) {
    const current = refreshed.get(task.id) ?? task;
    readiness.set(task.id, current.state === 'READY');
  }
  return readiness;
}

/**
 * Build the operator view.
 *
 * `terminalFacts` is injected rather than imported: the backend is a live IPC dependency, and a view
 * builder that could not be called without a running Herdr core would be untestable and unusable
 * exactly when it is most needed — when the core is down.
 */
export async function buildExecutionView(input: {
  readonly missionId: string;
  readonly goal: string;
  readonly status: string;
  readonly tasks: readonly TaskNode[];
  readonly stateDir?: string;
  readonly workers?: readonly WorkerRegistration[];
  /** Recorded attempt→terminal associations for this mission. */
  readonly terminals?: readonly TerminalAssociation[];
  /** Fresh facts for one terminal address, or `undefined` when it cannot be observed. */
  readonly terminalFacts?: (address: string) => Promise<{ readonly state: 'live' | 'finished'; readonly pid: number | null } | undefined>;
  /** Resource waiting reasons the router produced, keyed by task id. */
  readonly waitingReasons?: Readonly<Record<string, string>>;
  /** Approvals still pending, keyed by task id. */
  readonly pendingApprovals?: Readonly<Record<string, string>>;
  /** Harness the mission prefers for a task, when the policy names one. */
  readonly preferredHarness?: string;
}): Promise<ExecutionView> {
  const unknowns: string[] = [];
  const readiness = readinessOf(input.tasks);
  const byId = new Map(input.tasks.map((task) => [task.id, task]));

  // Ownership is read-only here: this view observes, it never claims or releases.
  let ownership: OwnershipRegistry | undefined;
  if (input.stateDir !== undefined) {
    const ownershipDir = join(input.stateDir, 'ownership');
    if (existsSync(ownershipDir)) {
      ownership = new OwnershipRegistry({ stateDir: ownershipDir });
    } else {
      unknowns.push(`no ownership records exist yet at '${ownershipDir}'`);
    }
  } else {
    unknowns.push('no state directory was supplied, so ownership could not be read');
  }

  const workers = input.workers ?? [];
  if (workers.length === 0) {
    unknowns.push('no workers are registered, so no task can be placed on one');
  }

  const terminalByTask = new Map<string, TerminalAssociation>();
  for (const association of input.terminals ?? []) terminalByTask.set(association.taskId, association);

  const tasks: TaskView[] = [];
  for (const task of input.tasks) {
    const dependencyReady = readiness.get(task.id) === true;
    const failedDeps = task.dependencies.filter((dependency) => {
      const state = byId.get(dependency)?.state;
      return state === 'FAILED' || state === 'CANCELLED' || state === 'RECOVERABLE';
    });
    const unfinishedDeps = task.dependencies.filter((dependency) => byId.get(dependency)?.state !== 'COMPLETED');

    let blocker: TaskBlocker;
    if (task.state === 'COMPLETED') {
      blocker = { kind: 'none', detail: 'completed' };
    } else if (failedDeps.length > 0) {
      blocker = {
        kind: 'failed_prerequisite',
        detail: `depends on ${failedDeps.join(', ')}, which did not complete`,
        failed: failedDeps,
      };
    } else if (unfinishedDeps.length > 0) {
      blocker = {
        kind: 'dependency',
        detail: `waiting for ${unfinishedDeps.join(', ')}`,
        waitingOn: unfinishedDeps,
      };
    } else if (input.pendingApprovals?.[task.id] !== undefined) {
      blocker = {
        kind: 'approval',
        detail: 'waiting for a human decision',
        approvalId: input.pendingApprovals[task.id],
      };
    } else if (input.waitingReasons?.[task.id] !== undefined) {
      blocker = { kind: 'resource', detail: input.waitingReasons[task.id] };
    } else if (task.state === 'READY' && !dependencyReady) {
      // The graph says not ready while the task says READY: report the disagreement rather than
      // picking one. Two sources disagreeing is information, not noise.
      blocker = {
        kind: 'dependency',
        detail: 'the task records READY but its dependencies are not satisfied',
        waitingOn: unfinishedDeps,
      };
    } else {
      blocker = { kind: 'none', detail: dependencyReady ? 'ready to run' : `state is ${task.state}` };
    }

    // Ownership: read the durable record, never infer from a task field. `task.leaseId` is a cached
    // copy and can outlive the record it was copied from.
    let ownershipView: TaskView['ownership'] = { holder: null, state: null, expiresAt: null };
    let generation: number | null = null;
    if (ownership !== undefined) {
      try {
        const record = ownership.inspect(task.id);
        if (record.lease !== undefined) {
          ownershipView = {
            holder: record.lease.ownerId,
            state: record.effectiveState ?? null,
            expiresAt: record.lease.expiresAt,
          };
          generation = record.lease.generation;
        }
      } catch (error) {
        unknowns.push(
          `ownership record for '${task.id}' could not be read: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const assignedWorker = ownershipView.holder === null
      ? null
      : workers.find((worker) => worker.workerId === ownershipView.holder) ?? null;

    // Terminal: only a LIVE terminal counts as a place the attempt is running. A recorded address
    // whose process has finished is reported as finished, not as the active terminal.
    const association = terminalByTask.get(task.id);
    let terminal: TaskView['terminal'] = { address: null, state: 'unknown', detail: 'this task has no recorded terminal' };
    if (association !== undefined) {
      if (input.terminalFacts === undefined) {
        terminal = { address: association.address, state: 'unknown', detail: 'terminal facts could not be observed' };
      } else {
        const facts = await input.terminalFacts(association.address).catch(() => undefined);
        terminal =
          facts === undefined
            ? { address: association.address, state: 'unknown', detail: 'the terminal core could not be reached' }
            : { address: association.address, state: facts.state, detail: facts.state === 'live' ? `pid ${facts.pid ?? 'unknown'}` : 'the terminal has finished' };
      }
    }

    tasks.push({
      taskId: task.id,
      title: task.title,
      state: task.state,
      priority: task.priority,
      dependencies: task.dependencies,
      dependencyReady,
      blocker,
      assignment: {
        harnessId: input.preferredHarness ?? null,
        workerId: assignedWorker?.workerId ?? ownershipView.holder,
        workerIncarnationId: assignedWorker?.incarnationId ?? null,
        generation,
      },
      ownership: ownershipView,
      terminal,
    });
  }

  const readyNow = input.tasks.filter((task) => task.state === 'READY' && readiness.get(task.id) === true).map((task) => task.id);
  const waiting = tasks
    .filter((task) => task.blocker.kind !== 'none' && task.state !== 'COMPLETED')
    .map((task) => ({ taskId: task.taskId, reason: `${task.blocker.kind}: ${task.blocker.detail}` }));

  return {
    missionId: input.missionId,
    goal: input.goal,
    status: input.status,
    tasks,
    readyNow,
    workers: workers.map((worker) => ({
      workerId: worker.workerId,
      incarnationId: worker.incarnationId,
      state: worker.state,
      authorized: worker.authenticated && worker.authorizedMissions.includes(input.missionId),
      slots: { used: worker.capacity.usedSlots, total: worker.capacity.taskSlots },
      detail:
        !worker.authenticated
          ? 'not authenticated'
          : !worker.authorizedMissions.includes(input.missionId)
            ? `not authorised for ${input.missionId}`
            : `${worker.capacity.usedSlots}/${worker.capacity.taskSlots} slots used`,
    })),
    waiting,
    unknowns,
  };
}
