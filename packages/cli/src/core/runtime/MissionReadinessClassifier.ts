import type { MissionEngine } from '../mission/MissionEngine.js';

/**
 * EAM-P02 CP-03 / CP-04 — mission readiness classification.
 *
 * An operator looking at a mission needs to know *why* it is or is not running.
 * Six different situations were previously indistinguishable — they all surfaced as
 * either "active" or as an autonomous-loop escalation:
 *
 *   - a new mission with no plan yet
 *   - a mission whose single task can just run
 *   - a mission with work queued
 *   - a mission that cannot run because no harness is available
 *   - a mission waiting on an approval
 *   - a mission whose dependencies are unsatisfiable
 *
 * Collapsing them is what made an empty task graph look like progress. This
 * classifier states each one explicitly, and it never reports a terminal success
 * state for a mission that has executed nothing.
 */

export type MissionReadiness =
  /** The mission definition itself is unusable (no goal, no working directory). */
  | 'INVALID'
  /** Newly created and awaiting planning; no tasks exist yet. */
  | 'AWAITING_PLANNING'
  /** Exactly one executable task: this can run directly, without decomposition. */
  | 'DIRECT_SINGLE_TASK'
  /** One or more tasks are executable now. */
  | 'EXECUTABLE'
  /** Executable tasks exist but no harness is eligible to perform them. */
  | 'BLOCKED_RESOURCES'
  /** Work exists but an approval gate has not been cleared. */
  | 'AWAITING_APPROVAL'
  /** Tasks exist but cannot become ready because a dependency will never resolve. */
  | 'UNRESOLVED_DEPENDENCIES'
  /** Every task reached verified completion and the mission is complete. */
  | 'ALL_TASKS_VERIFIED';

export interface ReadinessReport {
  readiness: MissionReadiness;
  /** True only for ALL_TASKS_VERIFIED. Never true for an empty graph. */
  complete: boolean;
  /** Operator-facing explanation. Always present. */
  reason: string;
  /** Actionable next step, when there is one. */
  action?: string;
  counts: {
    tasks: number;
    ready: number;
    running: number;
    validating: number;
    completed: number;
    failed: number;
    blocked: number;
    recoverable: number;
    pending: number;
  };
}

export interface ClassifyOptions {
  /** Result of asking the harness registry whether anything is eligible. */
  hasEligibleHarness?: boolean;
  /** True when a mission-level approval is outstanding. */
  awaitingApproval?: boolean;
  /** Ids of tasks an approval gate covers. */
  approvedTaskIds?: readonly string[];
}

export class MissionReadinessClassifier {
  constructor(private readonly missions: MissionEngine) {}

  classify(missionId: string, options: ClassifyOptions = {}): ReadinessReport {
    const snapshot = this.missions.snapshot(missionId);
    const mission = snapshot.mission;
    const tasks = snapshot.tasks;

    const counts = {
      tasks: tasks.length,
      ready: tasks.filter((task) => task.state === 'READY').length,
      running: tasks.filter((task) => task.state === 'RUNNING' || task.state === 'CLAIMED').length,
      validating: tasks.filter((task) => task.state === 'VALIDATING').length,
      completed: tasks.filter((task) => task.state === 'COMPLETED').length,
      failed: tasks.filter((task) => task.state === 'FAILED').length,
      blocked: tasks.filter((task) => task.state === 'BLOCKED').length,
      recoverable: tasks.filter((task) => task.state === 'RECOVERABLE').length,
      pending: tasks.filter((task) => task.state === 'PENDING').length,
    };

    // 1. Invalid definition. Checked first: nothing else is meaningful if the
    //    mission cannot describe its own workspace.
    if (!mission.goal?.trim()) {
      return this.report('INVALID', false, 'Mission has no goal.', 'Recreate the mission with a goal.', counts);
    }
    if (!mission.workingDir?.trim()) {
      return this.report('INVALID', false, 'Mission has no working directory.', 'Recreate the mission with a working directory.', counts);
    }

    if (['cancelled', 'failed'].includes(mission.status)) {
      return this.report(
        mission.status === 'cancelled' ? 'INVALID' : 'INVALID',
        false,
        `Mission is ${mission.status}.`,
        'Start a new mission.',
        counts,
      );
    }

    // 2. No tasks at all. This is NOT idle success and NOT completion.
    if (tasks.length === 0) {
      return this.report(
        'AWAITING_PLANNING',
        false,
        'Mission has not been planned: no tasks exist, so there is nothing to execute.',
        'Decompose the goal into tasks, or add a single task to run directly.',
        counts,
      );
    }

    // 3. Approval gate.
    if (options.awaitingApproval) {
      return this.report(
        'AWAITING_APPROVAL',
        false,
        'Mission work is waiting for an approval decision.',
        'Approve or reject the pending request.',
        counts,
      );
    }

    // 4. Verified completion. Requires a non-empty graph and the authoritative
    //    CompletionEngine verdict — not merely "no task is running".
    const anyExecutable = counts.ready + counts.running + counts.recoverable + counts.validating + counts.pending;
    if (counts.completed === tasks.length && tasks.length > 0) {
      const verdict = this.missions.evaluateCompletion(missionId);
      if (verdict.complete) {
        return this.report('ALL_TASKS_VERIFIED', true, 'Every task reached verified completion.', undefined, counts);
      }
      return this.report(
        'UNRESOLVED_DEPENDENCIES',
        false,
        `All tasks are COMPLETED but the mission verdict is not complete: ${verdict.reasons.join('; ') || 'completion criteria unsatisfied'}.`,
        'Satisfy the outstanding mission completion criteria.',
        counts,
      );
    }

    // 5. Work is available but no harness can take it.
    if (counts.ready > 0 && options.hasEligibleHarness === false) {
      return this.report(
        'BLOCKED_RESOURCES',
        false,
        `${counts.ready} ready task(s) cannot run: no eligible harness is available.`,
        'Install or authenticate a harness, or assign one explicitly.',
        counts,
      );
    }

    // 6. Straightforward execution.
    if (counts.ready === 1 && tasks.length === 1) {
      return this.report('DIRECT_SINGLE_TASK', false, 'One executable task; it can run directly.', 'Run the mission.', counts);
    }
    if (counts.ready > 0) {
      return this.report('EXECUTABLE', false, `${counts.ready} task(s) are ready to execute.`, 'Run the mission.', counts);
    }

    // 7. In flight.
    if (counts.running > 0 || counts.validating > 0 || counts.recoverable > 0) {
      return this.report(
        'EXECUTABLE',
        false,
        `${counts.running} running, ${counts.validating} awaiting validation, ${counts.recoverable} recoverable.`,
        'Await completion or recover the interrupted work.',
        counts,
      );
    }

    // 8. Nothing ready, nothing running, nothing completed: the graph cannot
    //    progress. Say so instead of looping.
    if (anyExecutable === 0 && counts.completed < tasks.length) {
      const failing = counts.failed + counts.blocked;
      return this.report(
        'UNRESOLVED_DEPENDENCIES',
        false,
        failing > 0
          ? `${failing} task(s) are failed or blocked and no other work can proceed.`
          : 'No task can become ready: dependencies cannot be satisfied.',
        failing > 0 ? 'Inspect the failed tasks and retry or repair them.' : 'Inspect the task dependency graph.',
        counts,
      );
    }

    return this.report('UNRESOLVED_DEPENDENCIES', false, 'Mission state could not be classified.', 'Inspect the mission graph.', counts);
  }

  private report(
    readiness: MissionReadiness,
    complete: boolean,
    reason: string,
    action: string | undefined,
    counts: ReadinessReport['counts'],
  ): ReadinessReport {
    return { readiness, complete, reason, ...(action ? { action } : {}), counts };
  }
}
