/**
 * EAM-P06 CP-17 — durable attempt ownership, so duplicate execution cannot be laundered by a restart.
 *
 * ## The hole this closes
 *
 * `RecoveryRegistry.registerAttempt()` enforces *"at most one active attempt per mission"* (`P05-AC-184`)
 * in a `Map`. The map lives in the process. Kill the process — a crash, a `Ctrl-C`, a reboot the
 * founder has not yet tested — and the guard is gone, while the attempt it was guarding may still be
 * running. The next start finds an empty map, sees no conflict, and launches a second process for the
 * same mission.
 *
 * That is precisely the duplicate-execution outcome §G-23/24 exist to prevent, and CP-12/14/16 could
 * not close it: they prove *unknown ownership blocks replacement* within a process lifetime.
 *
 * ## Why this is a composition, not a new authority (§D.4)
 *
 * `TaskStore` already persists per-task state to `.eamilos/tasks.json`, including `status` and
 * `attempts`. Building a second durable store for attempt ownership would create the second
 * authority §D.4 forbids — two records that can disagree about whether an attempt is active, with no
 * rule for which wins. So this class **wraps `TaskStore`** and adds only the two things it lacks:
 *
 *   1. a mission-scoped view (an attempt is "active for a mission", which `TaskStore` does not model,
 *      because a task there is a unit of work, not an ownership claim), and
 *   2. the reconciliation rule — a persisted `running` attempt whose liveness is **unobserved** is
 *      not treated as dead, it is reported as `unknown` and blocks replacement.
 *
 * ## What it deliberately does not do
 *
 * It never deletes or rewrites a stale attempt. A record saying "attempt A was running" is evidence;
 * silently clearing it would destroy the only trace that a second process may exist. Attempts are
 * closed by *observation*, never by assumption.
 */

import { TaskStore } from '../distributed/TaskStore.js';
import type { PersistedTask } from '../distributed/types.js';

/** The liveness of a persisted attempt, as far as anyone has actually observed. */
export type AttemptLiveness = 'live' | 'ended' | 'unknown';

export interface PersistedAttempt {
  readonly missionId: string;
  readonly attemptId: string;
  readonly recordedAt: number;
  readonly attempts: number;
  /**
   * EAM-P07 MD-012 (P07-D-12) — the process that holds this attempt, if one was recorded.
   *
   * Without this a later invocation has nothing to observe: it can see that "attempt-A" claims the
   * mission but not WHICH process that is, so `livenessOf` could only ever answer 'unknown' and a dead
   * attempt's claim was unreleasable. Absent for legacy records and for attempts that never launched a
   * process, and its absence is reported rather than guessed at.
   */
  readonly processIdentity?: {
    readonly pid: number;
    readonly startTime?: string;
    readonly bootId?: string;
    readonly host?: string;
  };
}

export interface AttemptClaim {
  readonly accepted: boolean;
  /** The attempt that holds the mission, whether or not this claim was accepted. */
  readonly heldBy: string;
  /**
   * Set when the claim was refused. One of the two distinct reasons, never a generic failure:
   * a different attempt is recorded as active, or the existing attempt's liveness is unobserved.
   */
  readonly refusal?: 'held_by_other_attempt' | 'ownership_unknown';
  readonly detail: string;
}

/**
 * Mission ids are mapped onto `TaskStore`'s flat task-id namespace with a reserved prefix, so an
 * attempt record can never collide with a real task. Reserved prefixes are how this store says
 * "this is not work, it is an ownership claim" without a second file.
 */
const ATTEMPT_PREFIX = 'eamilos.attempt.';

function taskIdFor(missionId: string, attemptId: string): string {
  return `${ATTEMPT_PREFIX}${missionId}.${attemptId}`;
}

export class DurableAttemptRegistry {
  private readonly store: TaskStore;

  constructor(options: { readonly persistPath?: string } = {}) {
    this.store = new TaskStore(
      options.persistPath === undefined ? {} : { persistPath: options.persistPath },
    );
  }

  /**
   * Claim a mission for an attempt.
   *
   * `livenessOf` is required rather than optional: the whole point is that a refusal to *guess* is
   * what protects the user. A caller that cannot observe the previous attempt must say so, and then
   * the claim is refused as `ownership_unknown` — not accepted because "it is probably dead".
   */
  claim(
    missionId: string,
    attemptId: string,
    livenessOf: (persisted: PersistedAttempt) => AttemptLiveness,
    /**
     * The process identity to record against this attempt (P07-D-12).
     *
     * Recorded at claim time because that is the only moment the caller knows which process will hold
     * the attempt. A later invocation reads it back and can therefore actually observe the previous
     * holder instead of declaring it unobservable.
     */
    processIdentity?: PersistedAttempt['processIdentity'],
  ): AttemptClaim {
    const active = this.activeAttemptsFor(missionId);

    if (active.length === 0) {
      this.record(missionId, attemptId, 1, processIdentity);
      return {
        accepted: true,
        heldBy: attemptId,
        detail: `mission '${missionId}' claimed by '${attemptId}'; no prior attempt is recorded`,
      };
    }

    // More than one active attempt on disk is itself a defect — it means the guard failed at some
    // point. Report it instead of picking a winner and hiding it.
    const others = active.filter((attempt) => attempt.attemptId !== attemptId);
    if (others.length === 0) {
      // Re-claiming an attempt that already owns the mission is idempotent, not a duplicate.
      return {
        accepted: true,
        heldBy: attemptId,
        detail: `attempt '${attemptId}' already holds mission '${missionId}'; the claim is idempotent`,
      };
    }

    const heldBy = others[0]!.attemptId;

    if (others.length > 1) {
      return {
        accepted: false,
        heldBy,
        refusal: 'ownership_unknown',
        detail:
          `${others.length} attempts are recorded as active for mission '${missionId}' ` +
          `(${others.map((a) => a.attemptId).join(', ')}). The single-owner invariant is already broken; ` +
          'refusing to add another until the records are reconciled.',
      };
    }

    const liveness = livenessOf(others[0]!);
    if (liveness === 'ended') {
      // The previous attempt is observed to be over: superseding it is legitimate, and the record of
      // it is kept rather than deleted.
      //
      // The prior attempt MUST be closed here. The first version of this branch recorded the new
      // attempt and left the old one `running`, so superseding produced exactly the two-active-records
      // state that `claim()` refuses elsewhere — the guard would have blocked the very next attempt
      // as `ownership_unknown`, having itself created the ambiguity. Writing the end down is not an
      // assumption: the caller has just observed it.
      this.markEnded(missionId, heldBy);
      this.record(missionId, attemptId, 1, processIdentity);
      return {
        accepted: true,
        heldBy: attemptId,
        detail:
          `prior attempt '${heldBy}' was OBSERVED to end, so mission '${missionId}' is claimed by ` +
          `'${attemptId}'; the ended attempt's record is retained`,
      };
    }

    if (liveness === 'unknown') {
      return {
        accepted: false,
        heldBy,
        refusal: 'ownership_unknown',
        detail:
          `attempt '${heldBy}' is recorded as active for mission '${missionId}' and its liveness could ` +
          'not be observed. Unobserved is not ended: a replacement started now could run a second ' +
          'process beside a live one (§G-24).',
      };
    }

    return {
      accepted: false,
      heldBy,
      refusal: 'held_by_other_attempt',
      detail:
        `attempt '${heldBy}' is recorded as active AND observed live for mission '${missionId}'; ` +
        `'${attemptId}' cannot start beside it`,
    };
  }

  /** Every attempt persisted as active for a mission, newest first. */
  activeAttemptsFor(missionId: string): PersistedAttempt[] {
    const all = this.store.loadAll();
    return Object.values(all)
      .filter((task: PersistedTask) => {
        if (task.status !== 'running' && task.status !== 'pending') return false;
        return task.agentId.startsWith(`${ATTEMPT_PREFIX}${missionId}.`);
      })
      .map((task: PersistedTask) => ({
        missionId,
        attemptId: task.agentId.slice(`${ATTEMPT_PREFIX}${missionId}.`.length),
        recordedAt: task.timestamp,
        attempts: task.attempts,
        /*
         * EAM-P07 MD-012 (P07-D-12) — the identity MUST be carried through here.
         *
         * The first version of the fix recorded `processIdentity` at claim time but this projection
         * dropped it, so `livenessOf` received a record with no identity and could only answer
         * 'unknown' — the exact permanent-block defect, reintroduced one layer down. The counterfactual
         * test is what caught it: the observation path was refused for a genuinely dead holder.
         */
        ...(task.processIdentity === undefined ? {} : { processIdentity: task.processIdentity }),
      }))
      .sort((a, b) => b.recordedAt - a.recordedAt);
  }

  /**
   * Mark an attempt as observed to have ended.
   *
   * Only ever called with an observation. There is no `assumeEnded()` and there must never be one:
   * every route to duplicate execution goes through some version of "it is probably finished by now".
   */
  markEnded(missionId: string, attemptId: string): void {
    const existing = this.store.get(taskIdFor(missionId, attemptId));
    this.store.save({
      taskId: taskIdFor(missionId, attemptId),
      agentId: `${ATTEMPT_PREFIX}${missionId}.${attemptId}`,
      model: 'n/a',
      status: 'completed',
      assignedNode: 'local',
      timestamp: existing?.timestamp ?? Date.now(),
      attempts: existing?.attempts ?? 1,
      // The closed record keeps the identity it held, so the history remains attributable.
      ...(existing?.processIdentity === undefined ? {} : { processIdentity: existing.processIdentity }),
    });
  }

  private record(
    missionId: string,
    attemptId: string,
    attempts: number,
    processIdentity?: PersistedAttempt['processIdentity'],
  ): void {
    this.store.save({
      taskId: taskIdFor(missionId, attemptId),
      agentId: `${ATTEMPT_PREFIX}${missionId}.${attemptId}`,
      model: 'n/a',
      status: 'running',
      assignedNode: 'local',
      timestamp: Date.now(),
      attempts,
      // Stored so a later invocation can OBSERVE this holder rather than assume it is gone.
      processIdentity,
    });
  }
}
