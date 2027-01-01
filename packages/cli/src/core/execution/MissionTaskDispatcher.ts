import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { DEFAULT_FAIRNESS, rankReady, type FairnessPolicy } from './SchedulingOptimization.js';
import { HarnessScheduler, ResourceAdmissionRefused, type ScheduleExecutionResult } from '../execution/HarnessScheduler.js';
import type { WorkerRegistry } from '../distributed/WorkerRegistry.js';
import { HarnessRegistry } from '../execution/HarnessRegistry.js';
import type { MissionEngine } from '../mission/MissionEngine.js';

/**
 * Mission task dispatch — the seam that was missing.
 *
 * EAM-P02-DEF-202 (P0): `run --mission` created a mission, started an autonomous
 * loop, and the loop ran to exhaustion reporting `executions: 0`. Root causes,
 * both verified against source:
 *
 *   1. `AutonomousLoopEngine` only reaches its `execute` branch when the
 *      interpretation's action is EXECUTE/RETRY/REASSIGN. That action comes from
 *      a *strategic decision* produced by the intelligence layer (`decide` in
 *      `AutonomousLoopFactory`). With no intelligence provider configured the
 *      decision never becomes EXECUTE, and `plan` returns `planned: false`,
 *      which `continue`s the loop without executing.
 *   2. Even when it does execute, `HarnessScheduler.execute` is reached per task,
 *      but nothing dispatched READY tasks deterministically.
 *
 * So mission orchestration had no path to a harness unless an optional AI
 * planner said so. That violates MD-002 §L.5 ("simple execution must remain
 * simple") and §L.8 (intelligence is advisory and must not gate direct work).
 *
 * Design constraints honoured (founder decision, 2026-12-10):
 *   - Reuse `HarnessScheduler`, `HarnessRegistry`, `CoordinationEngine` and
 *     `MissionEngine`. No new execution engine, no second process manager.
 *   - Do **not** couple `MissionEngine` to individual harnesses: this class
 *     holds no harness implementation and no adapter logic. It asks the
 *     registry what is available and delegates every attempt to the scheduler.
 *   - Deterministic: works with zero intelligence providers configured.
 *   - Never consume meaningless iterations: when no harness is eligible it
 *     returns a blocked state with an actionable reason rather than looping.
 *   - Does not claim success: the scheduler leaves a completed task at
 *     VALIDATING, and this class never transitions it to COMPLETED.
 */
export interface DispatchOptions {
  /**
   * Ordering policy applied to the ready set (CP-18's `FairnessPolicy`). Omitted ⇒ `DEFAULT_FAIRNESS`,
   * which reproduces the previous `TaskGraph.ready()` order exactly.
   */
  readonly fairness?: FairnessPolicy;
  /** Maximum number of tasks to dispatch in one call. Defaults to all ready tasks. */
  maxTasks?: number;
  /**
   * Restrict dispatch to these task ids (P07-D-19).
   *
   * A caller that has already decided which task to run must be able to say so. Without this the
   * dispatcher re-derives its own candidate list, and any disagreement between the caller's ordering
   * and the dispatcher's silently runs a different task than the one requested.
   */
  taskIds?: readonly string[];
  /** Prefer a specific harness (e.g. a user selection). */
  preferredHarnessId?: string;
  /**
   * EAM-P08 CP-06 — the composed prompt for this dispatch.
   *
   * The dispatcher has always been able to pass a prompt to the scheduler; nothing ever supplied one, so every
   * attempt ran on `task.description`. Callers that compose a fuller brief (for example a graph node carrying
   * assigned methodology) set it here. Omitted, behaviour is exactly as before.
   */
  prompt?: string;
  /** EAM-P08 CP-06 — rendered skill section, forwarded to the scheduler's request context. */
  assignedSkills?: string;
  /**
   * EAM-P07 MD-012 (Workstream C) — the worker authority.
   *
   * `WorkerRegistry` participated in placement and leasing, but this dispatcher never consulted it, so
   * the component that decides whether a worker may accept work was absent from the path that actually
   * assigns it. Supplying the registry here checks every task against it BEFORE a harness is chosen.
   * Omitting it leaves behaviour exactly as before, so the inherited suite keeps its meaning and this is
   * a configuration difference rather than a silent change.
   *
   * Not a second dispatcher: the registry answers eligibility and the existing scheduler still executes.
   */
  workerRegistry?: WorkerRegistry;
  /** Working directory override; defaults to the mission's workingDir. */
  workingDir?: string;
  /** Per-attempt timeout passed through to the scheduler. */
  timeoutMs?: number;
  /** Streamed output callback, passed through unchanged. */
  onOutput?: (harnessId: string, chunk: string) => void;
  /**
   * EAM-P07 CP-07 — how many attempts may run at once.
   *
   * Defaults to 1, which is exactly the previous behaviour: strictly sequential, one task at a time.
   * That default is deliberate — concurrency is a capability a caller opts into, and a mission that
   * never asked for it must not suddenly start running several harnesses at once. With a limit
   * above 1 the dispatch below genuinely overlaps attempts.
   */
  maxConcurrency?: number;
  /**
   * EAM-P05 CP-01 — the resource authority for this dispatch.
   *
   * Mission execution is not exempt from FD-004 item 4 ("CLI and mission execution"): a mission task
   * that could pick a metered harness under Free Only would be the same defect in a different
   * wrapper. Passing it through to the scheduler is what makes the gate authoritative here.
   */
  resourceGate?: import('./ResourceGate.js').ResourceGate;
  /**
   * EAM-P07 CP-08 — when present, each attempt runs in its own Git worktree.
   *
   * Passed through from the production driver. Absent it, every attempt shares the mission's
   * directory — the pre-CP-08 behaviour, retained as the honest default for callers that have no
   * repository (a non-Git workspace cannot be isolated, and pretending otherwise would be worse).
   */
  workspaceIsolator?: import('../workspace/GitWorkspaceIsolator.js').GitWorkspaceIsolator;
}

export interface TaskDispatchRecord {
  taskId: string;
  /** Scheduler outcome for this task, when an attempt was made. */
  result?: ScheduleExecutionResult;
  /** Set when the task was not attempted. */
  skipped?: 'RESOURCE_REFUSED' | 'NO_ELIGIBLE_HARNESS' | 'NO_ELIGIBLE_WORKER' | 'DISPATCH_ERROR' | 'LIMIT_REACHED' | 'CANCELLED';
  error?: string;
}

export interface DispatchSummary {
  missionId: string;
  /** True when at least one attempt ran to a completed harness result. */
  anyCompleted: boolean;
  /** True when at least one attempt was made. */
  anyAttempted: boolean;
  /** True when work remains that could not be dispatched. */
  blocked: boolean;
  /** Actionable explanation when `blocked` is true. */
  blockedReason?: string;
  tasks: TaskDispatchRecord[];
  /** Task ids that are READY and were not attempted because the limit was hit. */
  deferredTaskIds: string[];
  /**
   * True when the mission has no executable work at all (no READY or RECOVERABLE
   * task). Distinct from `blocked`: nothing is waiting on a harness, the mission
   * simply has nothing to do — which is not the same as being unable to proceed.
   */
  idle?: boolean;
}

export class MissionTaskDispatcher {
  /**
   * The scheduler every attempt goes through.
   *
   * Exposed read-only because features composed on top of dispatch — competitive execution being the
   * first — must use the SAME scheduler to produce the same evidence. A second scheduler constructed
   * alongside this one would apply a different registry, a different lease authority and a different
   * resource gate, and its results would not be comparable with ordinary dispatch.
   */
  private readonly scheduler: HarnessScheduler;

  /**
   * EAM-P07 CP-22 (P07-AC-322) — exact cancellation.
   *
   * Before this, the only cancellation available was `MissionEngine.cancel()`, which cancels the whole
   * MISSION: every task in flight stops, including ones the caller never asked about. A requirement to
   * "preserve unrelated execution" could not be satisfied by a mission-wide switch, so the test written
   * against it passed while proving the opposite of what it claimed.
   *
   * `cancelledTasks` is keyed by `${missionId}\u0000${taskId}` so a task id that exists in two missions is
   * not conflated. `inFlight` remembers the harness execution id of the attempt currently running, which
   * is what `HarnessAdapter.cancel(executionId)` needs — cancelling by task id would be a guess.
   */
  private readonly cancelledTasks = new Set<string>();
  private readonly inFlight = new Map<string, { harnessId: string; executionId: string }>();

  /** Key that cannot collide across missions, unlike a bare task id. */
  private key(missionId: string, taskId: string): string {
    return `${missionId}\u0000${taskId}`;
  }

  /**
   * Cancel exactly one task's in-flight attempt and no other.
   *
   * Returns what happened rather than a boolean, because "cancelled", "was not running" and "the
   * harness refused" are different outcomes and a caller deciding whether work was preserved needs to
   * tell them apart.
   */
  async cancelTask(missionId: string, taskId: string, reason = 'cancelled by caller'): Promise<{ cancelled: boolean; wasRunning: boolean; executionId?: string; termination: 'confirmed' | 'unknown' }> {
    const key = this.key(missionId, taskId);
    const running = this.inFlight.get(key);
    if (!running) return { cancelled: false, wasRunning: false, termination: 'unknown' };

    const adapter = this.registry.get(running.harnessId);
    if (!adapter) return { cancelled: false, wasRunning: true, executionId: running.executionId, termination: 'unknown' };

    try {
      if (!adapter.cancelObserved) {
        await adapter.cancel(running.executionId); // request only; absence of observation remains UNKNOWN
        return { cancelled: false, wasRunning: true, executionId: running.executionId, termination: 'unknown' };
      }
      const observation = await adapter.cancelObserved(running.executionId);
      if (!observation.terminated && !observation.alreadyExited) return { cancelled: false, wasRunning: true, executionId: running.executionId, termination: 'unknown' };
      this.cancelledTasks.add(key);
      void reason;
      return { cancelled: true, wasRunning: true, executionId: running.executionId, termination: 'confirmed' };
    } catch {
      return { cancelled: false, wasRunning: true, executionId: running.executionId, termination: 'unknown' };
    }
  }

  /** Whether this task has been cancelled, so a caller can explain why nothing ran. */
  isCancelled(missionId: string, taskId: string): boolean {
    return this.cancelledTasks.has(this.key(missionId, taskId));
  }

  /** Names of tasks in flight right now, for evidence that a cancellation was exact. */
  inFlightTaskIds(): string[] {
    return [...this.inFlight.keys()].map((key) => key.split('\u0000')[1] ?? key);
  }

  /**
   * Decide whether any registered worker may accept this task's mission.
   *
   * Uses `WorkerRegistry.discover()` rather than `canAccept()` on a guessed worker id: discovery is the
   * authority's own notion of "who could take this", so the dispatcher does not reimplement the rules.
   * `refusals` is preserved so the operator learns WHY nothing was eligible instead of seeing a silent
   * no-op — the difference between "no worker exists" and "workers exist but all refused" is exactly what
   * makes a stuck mission diagnosable.
   */
  private checkWorkerEligibility(
    registry: WorkerRegistry | undefined,
    missionId: string,
    taskId: string,
  ): { eligible: true; workerId?: string } | { eligible: false; detail: string } {
    // No registry supplied: the caller has not opted into worker placement. Behaviour is unchanged.
    if (registry === undefined) return { eligible: true };

    const discovery = registry.discover(missionId);
    if (discovery.available.length > 0) {
      return { eligible: true, workerId: discovery.available[0]!.workerId };
    }
    const reasons = discovery.refused
      .map((entry) => `${entry.workerId}: ${entry.refusal.code}`)
      .join(', ');
    return {
      eligible: false,
      detail:
        `no registered worker may accept task '${taskId}' for mission '${missionId}'` +
        (reasons.length > 0 ? ` (${reasons})` : '') +
        '. Eligibility is mandatory: an unestablished worker is not an available worker.',
    };
  }

  /** Read-only access to the scheduler for features composed on top of dispatch (EAM-P07 CP-10). */
  get executionScheduler(): HarnessScheduler {
    return this.scheduler;
  }

  /** Retained so exact cancellation can reach the harness that is running the attempt. */
  private readonly registry: HarnessRegistry;

  constructor(
    private readonly missions: MissionEngine,
    registry: HarnessRegistry,
    coordination: CoordinationEngine,
    scheduler?: HarnessScheduler,
  ) {
    this.registry = registry;
    // Reuse the existing scheduler rather than reimplementing dispatch,
    // leasing, resource reservation, retry classification or transitions.
    this.scheduler = scheduler ?? new HarnessScheduler(missions, coordination, registry);
  }

  /**
   * Dispatch the mission's READY (and RECOVERABLE) tasks to eligible harnesses.
   *
   * Deterministic and intelligence-independent: this is the path a user reaches
   * via `run --mission` and it must not depend on Jev, Laya or any provider.
   */
  async dispatchReadyTasks(missionId: string, options: DispatchOptions = {}): Promise<DispatchSummary> {
    const ready = this.missions.readyTasks(missionId);
    const recoverable = this.missions
      .snapshot(missionId)
      .tasks
      .filter((task) => task.state === 'RECOVERABLE');

    // RECOVERABLE first: it is retry work that was already started.
    const wanted = options.taskIds === undefined ? undefined : new Set(options.taskIds);
    /**
     * EAM-P07 CP-19 — the fairness policy is now EXERCISED, not merely implemented.
     *
     * CP-18 built `rankReady` and no production path called it (recorded as a gap, not implied done).
     * It is applied here, at the dispatcher boundary, because that is where the choice of "which task
     * next" is actually made. `TaskGraph.ready()` is deliberately untouched: its ordering is CP-06's
     * contract and other callers depend on it.
     *
     * RECOVERABLE is still dispatched first — retry work that already started outranks new work — and
     * each group is ranked independently so the policy cannot reorder across that boundary. With the
     * default policy the resulting order is identical to the previous one; a test asserts that, so this
     * is a behaviour-preserving change rather than a silent scheduling change.
     */
    const policy = options.fairness ?? DEFAULT_FAIRNESS;
    const allTasks = this.missions.snapshot(missionId).tasks;
    const rankedReady = rankReady({ ready, all: allTasks, policy }).ranked.map((entry) => entry.task);
    const rankedRecoverable = rankReady({ ready: recoverable, all: allTasks, policy }).ranked.map((entry) => entry.task);
    const candidates = [...rankedRecoverable, ...rankedReady].filter(
      (task) => wanted === undefined || wanted.has(task.id),
    );
    const limit = options.maxTasks ?? candidates.length;
    const selected = candidates.slice(0, limit);
    const deferredTaskIds = candidates.slice(limit).map((task) => task.id);

    const tasks: TaskDispatchRecord[] = [];
    let anyCompleted = false;
    let anyAttempted = false;
    let blockedReason: string | undefined;

    /**
     * EAM-P07 CP-07 — bounded concurrent dispatch.
     *
     * The loop below previously `await`ed each task inside a `for`, so "dispatch several ready
     * tasks" was strictly sequential: the second task could not start until the first finished.
     * Every measurement of parallel execution was therefore measuring the sum of the parts.
     *
     * Attempts are now started up to `maxConcurrency` at a time. Order is fixed by the ready-task
     * sort (priority, then id), so which tasks are admitted is deterministic; only their overlap
     * varies with runtime.
     */
    const concurrency = Math.max(1, options.maxConcurrency ?? 1);

    // Start a detection wave: availability is probed once for the whole dispatch rather than once
    // per execution, which is what made a "parallel" dispatch take the sum of its parts (P07-D-18).
    this.scheduler.beginDetectionWave();

    const dispatchOne = async (task: (typeof selected)[number]): Promise<TaskDispatchRecord> => {
      /**
       * EAM-P07 MD-012 (Workstream C) — worker eligibility is checked BEFORE a harness is selected.
       *
       * Placement that is decided after the harness is chosen is not placement, it is a veto at the last
       * moment — and a veto that runs after resource reservation has already had side effects. So the
       * worker authority is consulted first, and an UNKNOWN answer blocks: a worker whose eligibility
       * cannot be established is not a worker that may be used.
       */
      const eligibility = this.checkWorkerEligibility(options.workerRegistry, missionId, task.id);
      if (!eligibility.eligible) {
        return { taskId: task.id, skipped: 'NO_ELIGIBLE_WORKER', error: eligibility.detail };
      }

      // Cancelled before it started: do not launch a process we would immediately have to kill.
      if (this.cancelledTasks.has(this.key(missionId, task.id))) {
        return { taskId: task.id, skipped: 'CANCELLED', error: 'cancelled before dispatch' };
      }
      const key = this.key(missionId, task.id);
      try {
        const result = await this.scheduler.execute(missionId, task.id, {
          preferredHarnessId: options.preferredHarnessId,
          workingDir: options.workingDir,
          timeoutMs: options.timeoutMs,
          onOutput: options.onOutput,
          resourceGate: options.resourceGate,
          workspaceIsolator: options.workspaceIsolator,
          ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
          ...(options.assignedSkills === undefined ? {} : { assignedSkills: options.assignedSkills }),
          // The harness records which execution it started, so cancelTask() can address THAT attempt
          // instead of guessing at a task id.
          onExecution: (info) => {
            this.inFlight.set(key, { harnessId: info.harnessId, executionId: info.executionId });
          },
        });
        this.inFlight.delete(key);
        // A cancelled task's result must not be credited as completion, whatever the harness reported.
        if (this.cancelledTasks.has(key)) {
          return { taskId: task.id, skipped: 'CANCELLED', error: 'cancelled during execution' };
        }
        return { taskId: task.id, result };
      } catch (error) {
        this.inFlight.delete(this.key(missionId, task.id));
        const message = error instanceof Error ? error.message : String(error);
        const noHarness = /No compatible harness/i.test(message);
        if (noHarness) blockedReason = message;
        return {
          taskId: task.id,
          skipped: error instanceof ResourceAdmissionRefused ? 'RESOURCE_REFUSED' : noHarness ? 'NO_ELIGIBLE_HARNESS' : 'DISPATCH_ERROR',
          error: message,
        };
      }
    };

    for (let index = 0; index < selected.length; index += concurrency) {
      const wave = selected.slice(index, index + concurrency);
      // All attempts in a wave are STARTED before any is awaited - the whole point of the change.
      const recruited = await Promise.all(wave.map(dispatchOne));
      for (const record of recruited) {
        if (record.skipped === undefined) {
          anyAttempted = true;
          if (record.result?.finalResult.status === 'COMPLETED') anyCompleted = true;
        }
        tasks.push(record);
      }
    }

    if (deferredTaskIds.length > 0 && !blockedReason) {
      blockedReason = `${deferredTaskIds.length} ready task(s) deferred by dispatch limit`;
    } else if (deferredTaskIds.length > 0) {
      blockedReason += `; ${deferredTaskIds.length} more task(s) deferred`;
    }

    const blocked = !anyAttempted && (candidates.length > 0 || Boolean(blockedReason));
    // EAM-P02-DEF-202: an empty mission is idle, not blocked. Reporting it as
    // blocked would send the caller looking for a harness that it does not need;
    // reporting it as neither is what let the caller fall through into the
    // autonomous loop and spend iterations on an empty graph.
    const idle = !anyAttempted && candidates.length === 0 && !blockedReason;

    return {
      missionId,
      anyCompleted,
      anyAttempted,
      idle,
      blocked,
      blockedReason,
      tasks,
      deferredTaskIds,
    };
  }

  /**
   * Run a mission to idle: dispatch ready work until nothing is dispatchable.
   *
   * Used by the mission execution path so a mission actually performs work
   * without an intelligence provider. Bounded so a pathological graph cannot
   * spin: the number of passes is capped and no pass is allowed to do nothing
   * while claiming progress.
   */
  async runToIdle(missionId: string, options: DispatchOptions & { maxPasses?: number } = {}): Promise<{
    passes: number;
    summaries: DispatchSummary[];
    finalBlocked: boolean;
    finalIdle: boolean;
    blockedReason?: string;
  }> {
    const maxPasses = options.maxPasses ?? 10;
    const summaries: DispatchSummary[] = [];
    let lastBlocked = false;
    let lastIdle = false;
    let blockedReason: string | undefined;

    for (let pass = 0; pass < maxPasses; pass += 1) {
      const summary = await this.dispatchReadyTasks(missionId, options);
      summaries.push(summary);
      lastBlocked = summary.blocked;
      lastIdle = summary.idle === true;
      blockedReason = summary.blockedReason ?? blockedReason;

      // Stop when nothing was attempted (blocked or genuinely idle).
      if (!summary.anyAttempted) break;

      // Continue only while new work is still ready AND the graph can progress.
      const nextReady = this.missions.readyTasks(missionId).length;
      if (nextReady === 0) break;
    }

    return {
      passes: summaries.length,
      summaries,
      finalBlocked: lastBlocked,
      finalIdle: lastIdle,
      blockedReason,
    };
  }
}
