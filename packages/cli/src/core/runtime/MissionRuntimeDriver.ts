import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionTaskDispatcher } from '../execution/MissionTaskDispatcher.js';
import { HarnessRegistry } from '../execution/HarnessRegistry.js';
import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { AcceptanceVerifier } from '../verification/AcceptanceVerifier.js';
import type {
  RuntimeDriver,
  RuntimeExecutionResult,
  RuntimeValidationResult,
} from '../runtime/types.js';
import type { MissionEvidence } from '../mission/types.js';

/**
 * EAM-P02 CP-03 / CP-07 / CP-09 — the production `RuntimeDriver`.
 *
 * This is the missing implementation of an interface that already existed and was
 * only ever implemented by a test mock. It does not add a state machine: the one in
 * `RuntimeController` is authoritative and already gates completion behind
 * `validate()`. This class supplies the six operations that machine needs, and
 * delegates every one of them to infrastructure that already exists:
 *
 *   plan      → the mission's own task graph (planning is not introduced here)
 *   schedule  → MissionEngine.readyTasks
 *   execute   → MissionTaskDispatcher → HarnessScheduler → harness adapter
 *   validate  → AcceptanceVerifier, against the real workspace
 *   recover   → re-reads the mission graph after a restart
 *   isComplete→ CompletionEngine (via MissionEngine.evaluateCompletion)
 *
 * Authority rules enforced here:
 *  - `execute()` never returns a status above what the harness actually reported,
 *    and never marks a task COMPLETED. A harness reporting success is an *input* to
 *    validation, not a verdict.
 *  - `validate()` is the only path to COMPLETED. It writes evidence, then asks the
 *    authoritative transition table to move VALIDATING → COMPLETED. If verification
 *    fails or is inconclusive, the task is moved to a non-success state instead.
 *  - Nothing here requires an intelligence provider.
 */
export class MissionRuntimeDriver implements RuntimeDriver {
  private readonly verifier: AcceptanceVerifier;
  /** EAM-P05 CP-01 — passed to every dispatch so mission tasks are routed like every other task. */
  private resourceGate?: import('../execution/ResourceGate.js').ResourceGate;

  constructor(
    private readonly missions: MissionEngine,
    private readonly dispatcher: MissionTaskDispatcher,
    options: { verifier?: AcceptanceVerifier } = {},
  ) {
    this.verifier = options.verifier ?? new AcceptanceVerifier();
  }

  /**
   * Convenience factory so callers do not have to assemble the existing pieces.
   * Reuses the same dispatcher the mission control path uses — there is one
   * execution boundary, not two.
   */
  static create(
    missions: MissionEngine,
    registry?: HarnessRegistry,
    options: { resourceGate?: import('../execution/ResourceGate.js').ResourceGate } = {},
  ): MissionRuntimeDriver {
    const dispatcher = new MissionTaskDispatcher(
      missions,
      registry ?? new HarnessRegistry(),
      new CoordinationEngine(missions),
    );
    const driver = new MissionRuntimeDriver(missions, dispatcher);
    // EAM-P05 CP-01 — stored, not consulted here; `drive` is the only caller that dispatches.
    driver.resourceGate = options.resourceGate;
    return driver;
  }

  /**
   * Planning is not performed here. A mission is executable when it already has
   * tasks; deriving tasks from a goal requires the planning architecture and is
   * reported as unplanned rather than faked.
   */
  async plan(missionId: string): Promise<{ planned: boolean; replanned?: boolean; message?: string }> {
    const snapshot = this.missions.snapshot(missionId);
    if (snapshot.tasks.length > 0) {
      return { planned: true, message: `Mission already has ${snapshot.tasks.length} task(s).` };
    }
    return {
      planned: false,
      message:
        'Mission has no tasks. A goal alone is not executable work; task decomposition requires the planning architecture.',
    };
  }

  async schedule(missionId: string): Promise<{ scheduled: boolean; taskId?: string; message?: string }> {
    const snapshot = this.missions.snapshot(missionId);

    // Never hand out work for a mission that has been cancelled or already failed.
    if (['cancelled', 'failed', 'completed'].includes(snapshot.mission.status)) {
      return { scheduled: false, message: `Mission is ${snapshot.mission.status}.` };
    }

    const ready = this.missions.readyTasks(missionId);
    if (ready.length === 0) {
      return { scheduled: false, message: 'No READY task is available.' };
    }

    // Deterministic: highest priority first, then oldest, so two runs of the same
    // graph schedule the same work in the same order.
    const priorityRank: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    const [next] = [...ready].sort((a, b) => {
      const byPriority = (priorityRank[a.priority] ?? 2) - (priorityRank[b.priority] ?? 2);
      if (byPriority !== 0) return byPriority;
      return a.createdAt.localeCompare(b.createdAt);
    });

    return { scheduled: true, taskId: next.id };
  }

  async execute(missionId: string, taskId: string): Promise<RuntimeExecutionResult> {
    const task = this.missions.snapshot(missionId).tasks.find((candidate) => candidate.id === taskId);
    if (!task) {
      return { executionId: `missing-${taskId}`, taskId, status: 'FAILED' };
    }

    // One task per dispatch so the controller's EXECUTING → VALIDATING step maps to
    // exactly one attempt. Dispatching the whole graph here would let the controller
    // validate one task while others ran unsupervised.
    const summary = await this.dispatcher.dispatchReadyTasks(missionId, {
      maxTasks: 1,
      resourceGate: this.resourceGate,
    });
    const record = summary.tasks.find((entry) => entry.taskId === taskId) ?? summary.tasks[0];

    if (!record || !record.result) {
      // No harness could run this task. That is a resource condition, not a task
      // failure, and it must not be reported as a completed execution. The reason is
      // surfaced explicitly so the caller can distinguish "waiting for a harness"
      // from any other retryable outcome.
      const noHarness = record?.skipped === 'NO_ELIGIBLE_HARNESS';
      return {
        executionId: `blocked-${taskId}`,
        taskId,
        status: 'RECOVERABLE',
        retryable: true,
        costUsd: 0,
        blockedOnHarness: noHarness,
        blockedReason: record?.error ?? summary.blockedReason ?? 'No harness could execute this task.',
      };
    }

    const harnessStatus = record.result.finalResult.status;
    const executionId = record.result.executions.at(-1)?.executionId ?? `exec-${taskId}`;

    // Map the harness outcome onto the runtime's vocabulary. The mapping is
    // deliberately lossy downward: a harness is never upgraded to a better status
    // than it reported.
    if (harnessStatus === 'COMPLETED') {
      return { executionId, taskId, status: 'COMPLETED', costUsd: 0 };
    }
    if (harnessStatus === 'QUOTA_EXHAUSTED') {
      return { executionId, taskId, status: 'QUOTA_EXHAUSTED', retryable: true, costUsd: 0 };
    }
    if (harnessStatus === 'CANCELLED') {
      return { executionId, taskId, status: 'CANCELLED', costUsd: 0 };
    }
    if (harnessStatus === 'RECOVERABLE' || harnessStatus === 'TIMED_OUT' || harnessStatus === 'INTERRUPTED') {
      return { executionId, taskId, status: 'RECOVERABLE', retryable: true, costUsd: 0 };
    }
    return { executionId, taskId, status: 'FAILED', retryable: false, costUsd: 0 };
  }

  /**
   * The verdict authority. Nothing else in the system may move a task out of
   * VALIDATING with success.
   */
  async validate(
    missionId: string,
    taskId: string,
    _execution: RuntimeExecutionResult,
  ): Promise<RuntimeValidationResult> {
    const snapshot = this.missions.snapshot(missionId);
    const task = snapshot.tasks.find((candidate) => candidate.id === taskId);
    if (!task) {
      return {
        passed: false,
        checks: [{ name: 'task_exists', passed: false, details: `Task ${taskId} is not in the mission graph.` }],
      };
    }

    const workspaceRoot = snapshot.mission.workingDir;
    const summary = await this.verifier.verify(task.acceptanceCriteria, workspaceRoot);

    const checks = summary.results.map((result) => ({
      name: result.criterion,
      passed: result.outcome === 'passed',
      details: `${result.outcome}: ${result.detail}`,
    }));

    // Evidence is recorded whatever the outcome. A failed or inconclusive
    // verification is itself evidence, and losing it would make a failure
    // unexplainable later.
    this.recordVerificationEvidence(missionId, taskId, summary);

    if (summary.passed) {
      this.advance(missionId, taskId, 'COMPLETED');
      return { passed: true, checks };
    }

    // Inconclusive is kept distinct from failed: the difference is whether the
    // operator needs to fix the work or fix the criteria.
    //
    // It is parked in ESCALATED rather than BLOCKED on purpose. `refreshReadiness()`
    // re-queues any BLOCKED task whose dependencies are satisfied — correct for
    // dependency blocking, but it would silently re-run a task whose *verification*
    // was inconclusive, over and over. ESCALATED is only left by an explicit
    // decision, which is what "a human must look at this" should mean.
    if (summary.inconclusive) {
      if (summary.results.length === 0) {
        checks.push({
          name: 'acceptance_criteria_present',
          passed: false,
          details: summary.reason ?? 'No acceptance criteria were declared.',
        });
      }
      this.advance(missionId, taskId, 'ESCALATED');
      return { passed: false, checks };
    }

    this.advance(missionId, taskId, 'RECOVERABLE');
    return { passed: false, checks };
  }

  async recover(missionId: string): Promise<{ recovered: boolean; taskId?: string; message?: string }> {
    // Recovery is a re-derivation from persisted state, not an in-memory guess.
    // If the mission is gone, recovery genuinely cannot proceed.
    try {
      const snapshot = this.missions.snapshot(missionId);
      const recoverable = snapshot.tasks.filter(
        (task) => task.state === 'RECOVERABLE' || task.state === 'CLAIMED' || task.state === 'RUNNING',
      );
      if (recoverable.length === 0) {
        return { recovered: true, message: 'No interrupted task needed recovery.' };
      }
      // Interrupted attempts are returned to the queue rather than assumed done.
      for (const task of recoverable) {
        try {
          this.advance(missionId, task.id, 'READY');
        } catch {
          // A task already past the point of recovery is left as it is rather than
          // forced into a state the transition table forbids.
        }
      }
      return {
        recovered: true,
        taskId: recoverable[0].id,
        message: `Returned ${recoverable.length} interrupted task(s) to READY.`,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { recovered: false, message: `Mission state could not be read: ${message}` };
    }
  }

  async isComplete(missionId: string): Promise<boolean> {
    const snapshot = this.missions.snapshot(missionId);

    // An empty graph is never completion. This is the specific confusion that let a
    // goal-only mission report a terminal outcome with nothing executed.
    if (snapshot.tasks.length === 0) return false;

    const result = this.missions.evaluateCompletion(missionId);
    return result.complete;
  }

  /** Record verification evidence through the authoritative mission API. */
  private recordVerificationEvidence(
    missionId: string,
    taskId: string,
    summary: ReturnType<AcceptanceVerifier['verify']> extends Promise<infer T> ? T : never,
  ): void {
    const passedCount = summary.results.filter((result) => result.outcome === 'passed').length;
    const evidence: Omit<MissionEvidence, 'createdAt'> & { createdAt?: string } = {
      id: `evidence_${taskId}_${Date.now()}`,
      type: 'validation',
      description: `Acceptance verification for task ${taskId}: ${passedCount}/${summary.results.length} passed`,
      reference: JSON.stringify(
        summary.results.map((result) => ({
          criterion: result.criterion,
          outcome: result.outcome,
          detail: result.detail,
        })),
      ),
      passed: summary.passed,
      metadata: { taskId, inconclusive: summary.inconclusive, reason: summary.reason },
    };
    this.missions.recordEvidence(missionId, evidence);
  }

  /**
   * Move a task using the authoritative transition table, writing the mission
   * touch and event in the same call. A transition the table forbids is swallowed
   * only for terminal idempotency; everything else propagates, because a silent
   * refusal to transition is how a task gets stranded in VALIDATING forever.
   */
  private advance(missionId: string, taskId: string, to: 'COMPLETED' | 'ESCALATED' | 'RECOVERABLE' | 'READY'): void {
    try {
      this.missions.transitionTask(missionId, taskId, to);
    } catch (error) {
      const task = this.missions.snapshot(missionId).tasks.find((candidate) => candidate.id === taskId);
      if (task?.state === to) return; // already there: idempotent
      throw error;
    }
  }
}
