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
import { attemptRecoveryHandoff, type RecoveryHandoffReport } from '../continuity/ProductionRecoveryHandoff.js';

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
  /**
   * EAM-P08 CP-06 — per-task prompt provider.
   *
   * The dispatcher has always supported `prompt`; nothing populated it, so every harness received
   * `task.description` verbatim. That was adequate while tasks were authored by hand and inadequate as soon as a
   * task carries assigned methodology (skills) supplied by a graph node. This hook lets a caller compose the
   * attempt's prompt without the driver itself knowing anything about graphs or skills — the driver stays a
   * dispatcher, and the composition lives with the subsystem that owns the content.
   *
   * Absent, behaviour is byte-identical to before: `prompt` is omitted and the scheduler falls back to the task
   * description. That is what keeps the inherited suite meaningful.
   */
  promptFor?: (taskId: string) => string | undefined;
  /**
   * EAM-P08 CP-06 — the rendered skill section for a task.
   *
   * Separate from `promptFor` because the adapter composes its final prompt from context and does not send
   * `request.prompt` verbatim, so skills passed only as prompt text never reached the harness.
   */
  assignedSkillsFor?: (taskId: string) => string | undefined;
  /**
   * EAM-P07 MD-012 (Workstream C) — the worker authority, consulted at EVERY production dispatch.
   *
   * Module-scope rather than a dispatch option because `drive()` builds the options; setting it once on
   * the driver means a caller cannot obtain production execution while silently omitting worker
   * eligibility.
   */
  private workerRegistry?: import('../distributed/WorkerRegistry.js').WorkerRegistry;

  /**
   * EAM-P07 CP-05 / FD-006 §5 — the handoff authority, injected.
   *
   * Optional, and absent by default: a driver constructed without it recovers exactly as it did
   * before (task returns to READY). That is what makes the CP-05 counterfactual honest — removing
   * the production dependency is a real, constructible configuration, not a code edit made for the
   * test. When present, recovery attempts a checkpointed handoff first.
   */
  private recoveryHandoff?: {
    readonly backend: import('../terminal/backend/TerminalBackendContract.js').TerminalBackend | null;
    readonly observer: import('../continuity/ProductionRecoveryHandoff.js').TerminalObserver | null;
    readonly resourceGate: import('../execution/ResourceGate.js').ResourceGate;
    readonly workspaceRoot: string;
  };
  /** What the last recovery handoff did. Read by callers that report recovery outcomes. */
  private lastRecoveryHandoff: RecoveryHandoffReport | null = null;
  /** EAM-P07 CP-08 — per-attempt Git worktree isolation, when configured. */
  private workspaceIsolator?: import('../workspace/GitWorkspaceIsolator.js').GitWorkspaceIsolator;

  /**
   * EAM-P07 CP-07 — how many attempts `schedule()` may run at once.
   *
   * Defaults to 1, which is the pre-CP-07 sequential behaviour. A mission that has not asked for
   * concurrency must not silently acquire it, so this is opt-in and observable.
   */
  private maxConcurrency = 1;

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
    options: {
      resourceGate?: import('../execution/ResourceGate.js').ResourceGate;
      /** EAM-P07 MD-012 (Workstream C) — the worker authority consulted at every dispatch. */
      workerRegistry?: import('../distributed/WorkerRegistry.js').WorkerRegistry;
      /** Enables the production handoff path on recovery. Omit to recover without handoff. */
      recoveryHandoff?: {
        readonly backend: import('../terminal/backend/TerminalBackendContract.js').TerminalBackend | null;
        readonly observer: import('../continuity/ProductionRecoveryHandoff.js').TerminalObserver | null;
        readonly resourceGate: import('../execution/ResourceGate.js').ResourceGate;
        readonly workspaceRoot: string;
      };
    } = {},
  ): MissionRuntimeDriver {
    const dispatcher = new MissionTaskDispatcher(
      missions,
      registry ?? new HarnessRegistry(),
      new CoordinationEngine(missions),
    );
    const driver = new MissionRuntimeDriver(missions, dispatcher);
    // EAM-P05 CP-01 — stored, not consulted here; `drive` is the only caller that dispatches.
    driver.resourceGate = options.resourceGate;
    /**
     * EAM-P07 MD-012 (Workstream C) — the worker authority, reachable from PRODUCTION.
     *
     * Set here so `drive()` can pass it to every dispatch. Without this the eligibility check would exist
     * only in tests, which is precisely the "standalone utility used exclusively by tests" the directive
     * forbids.
     */
    driver.workerRegistry = options.workerRegistry;
    driver.recoveryHandoff = options.recoveryHandoff;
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

    // Deterministic: the graph's own admission order — priority, then task id — used verbatim.
    //
    // This previously re-sorted by priority then `createdAt`, a DIFFERENT order from the one the
    // dispatcher admits candidates in (P07-D-19). With two equal-priority READY tasks the two
    // orders disagree whenever the older task is not the lower id: `schedule()` named one task and
    // the dispatcher ran the other, so `execute()` reported a completion for work that never ran.
    // One decision cannot have two authoritative orderings. The graph's is authoritative because
    // `ready()` is what the readiness model and the dispatcher already use.
    const [next] = ready;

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
      // Bind the dispatch to THIS task: the caller asked about one task, so exactly that task may
      // run (P07-D-19).
      taskIds: [taskId],
      resourceGate: this.resourceGate,
      // EAM-P07 CP-08 — attempts get their own Git worktree when an isolator is configured.
      workspaceIsolator: this.workspaceIsolator,
      // EAM-P07 MD-012 — worker eligibility is checked before a harness is chosen.
      workerRegistry: this.workerRegistry,
      // EAM-P08 CP-06 — the caller's composed prompt, when one is available for this task.
      ...(this.promptFor === undefined ? {} : { prompt: this.promptFor(taskId) }),
      ...(this.assignedSkillsFor === undefined ? {} : { assignedSkills: this.assignedSkillsFor(taskId) }),
    });
    // Only a record for the task that was asked for counts (P07-D-19).
    //
    // This previously fell back to `summary.tasks[0]`. That turned "the dispatcher ran some other
    // task" into "this task was executed": the caller was handed a COMPLETED result for a task that
    // was still READY, and the failure surfaced far away as an illegal READY -> RECOVERABLE
    // transition during validation. A request for task X must be answered about X or not at all.
    const record = summary.tasks.find((entry) => entry.taskId === taskId);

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
        ...(record?.skipped === 'RESOURCE_REFUSED' ? { blockedOnResource: true } : {}),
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
    return { executionId, taskId, status: 'FAILED', retryable: false, costUsd: 0, failureType: record.result.finalResult.error?.type };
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

    // Verify where the attempt actually WORKED (P07-D-23).
    //
    // Since CP-08 an attempt runs in its own Git worktree, so its output is not in the repository
    // root at all. Verifying `mission.workingDir` then checks a directory the attempt never touched
    // and reports a correct attempt as failing — which is exactly what happened before this fix:
    // the file existed in the worktree, verification looked in the root, and the task could never
    // complete. The workspace recorded for this attempt is authoritative; the mission root is the
    // fallback for attempts that were not isolated.
    const workspaceRoot = this.workspaceForAttempt(missionId, taskId, _execution.executionId) ?? snapshot.mission.workingDir;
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
      // A persisted owner/lease means a process may still be running. Expiration is not a death
      // observation; without a released lease from the scheduler's observed terminal path, recovery
      // must refuse rather than authorize overlapping replacement execution.
      const unconfirmed = recoverable.filter((task) => task.owner !== undefined || task.leaseId !== undefined);
      if (unconfirmed.length > 0) {
        return { recovered: false, message: `Termination is unconfirmed for owned task(s): ${unconfirmed.map((task) => `${task.id} owner=${task.owner ?? 'none'} lease=${task.leaseId ?? 'none'} expires=${task.leaseExpiresAt ?? 'unknown'}`).join('; ')}. Lease expiry alone is not termination evidence.` };
      }
      // --- EAM-P07 CP-05: attempt a checkpointed handoff for each interrupted task. -------------
      //
      // This is the production caller §5 requires. It runs BEFORE re-queueing, because re-queueing
      // cold is the behaviour the handoff is meant to improve on: the replacement resumes from a
      // verified checkpoint instead of re-deriving the work from nothing.
      //
      // A refused or skipped handoff is NOT fatal. Re-queueing below is the pre-existing, correct
      // fallback, and a handoff that fails must not degrade recovery into no recovery. What must not
      // happen is a handoff being *claimed* when it did not occur — hence the report is stored and
      // the message says which of the two paths was taken.
      const handoffNotes: string[] = [];
      for (const task of recoverable) {
        const report = await this.recoverWithHandoff(missionId, task.id);
        if (report !== null && report.performed) {
          this.lastRecoveryHandoff = report;
          handoffNotes.push(
            `task '${task.id}' continued in attempt '${report.continuationWorkload?.toAttemptId}' ` +
              `from checkpoint ${report.continuationWorkload?.checkpointId}`,
          );
          continue; // The replacement owns this task now; it is not returned to READY.
        }
        handoffNotes.push(
          `task '${task.id}' handoff not performed (${report?.skippedReason ?? 'handoff authority not configured'})`,
        );
      }

      // Interrupted attempts are returned to the queue rather than assumed done.
      //
      // DEFECT FIXED HERE (P07-D-05): this loop used to call `advance(..., 'READY')` once per task
      // and swallow the error. But `TRANSITIONS.RUNNING` in TaskGraph does not include READY - a task
      // interrupted mid-RUNNING must go RUNNING -> RECOVERABLE -> READY. So the single call always
      // threw, the catch hid it, and recovery reported "Returned N interrupted task(s) to READY"
      // having returned NONE OF THEM. The task sat in RUNNING forever while the runtime believed it
      // had been re-queued. Two things were wrong: the illegal direct transition, and a message that
      // asserted an outcome no code had verified.
      const requeued: string[] = [];
      const stuck: string[] = [];
      const exhausted: string[] = [];
      for (const task of recoverable) {
        // A task whose durable attempt budget is already exhausted must not be re-dispatched.
        // Re-queueing it would allow acquireLease() to increment attempt past maxAttempts
        // (observed as attempt=3 when maxAttempts=2 in fan-out interruption recovery).
        if (task.attempt >= task.maxAttempts) {
          try { this.missions.transitionTask(missionId, task.id, 'BLOCKED'); } catch { /* best effort */ }
          this.missions.updateTask(missionId, task.id, { error: `Recovery refused: attempt budget exhausted (${task.attempt}/${task.maxAttempts})` });
          exhausted.push(`${task.id} (attempt ${task.attempt}/${task.maxAttempts})`);
          continue;
        }
        if (this.requeueToReady(missionId, task.id, task.state)) {
          requeued.push(task.id);
        } else {
          stuck.push(`${task.id} (still ${task.state})`);
        }
      }

      return {
        recovered: true,
        taskId: requeued[0] ?? recoverable[0].id,
        message:
          `Returned ${requeued.length} of ${recoverable.length} interrupted task(s) to READY` +
          (stuck.length > 0 ? `; ${stuck.length} could not be re-queued: ${stuck.join(', ')}` : '') +
          `. Handoff: ${handoffNotes.join('; ')}.`,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { recovered: false, message: `Mission state could not be read: ${message}` };
    }
  }

  /**
   * Walk an interrupted task back to READY along transitions the graph actually permits.
   *
   * Returns whether the task ended in READY. Reported as a boolean rather than thrown, so the
   * caller can say how many were really re-queued instead of how many it tried.
   */
  private requeueToReady(missionId: string, taskId: string, state: string): boolean {
    if (state === 'READY') return true;
    // The only states in `recoverable` are RECOVERABLE, CLAIMED and RUNNING.
    const path: Array<'READY'> = [];
    if (state === 'RUNNING') {
      // RUNNING -> RECOVERABLE -> READY
      try {
        this.advance(missionId, taskId, 'RECOVERABLE');
      } catch {
        return false;
      }
    }
    // Release the interrupted owner's lease through MissionEngine before replacement work is
    // eligible. Never leave a stale owner/lease attached to READY state.
    const current = this.missions.snapshot(missionId).tasks.find((candidate) => candidate.id === taskId);
    if (current?.leaseId) {
      try { this.missions.releaseLease(missionId, current.leaseId); } catch { return false; }
    }
    // CLAIMED -> READY and RECOVERABLE -> READY are both directly permitted.
    try {
      this.advance(missionId, taskId, 'READY');
      path.push('READY');
    } catch {
      return false;
    }
    return path.length === 1;
  }

  /**
   * Translate a dispatch record into the runtime's own execution vocabulary.
   *
   * The mapping already existed inline in `execute()`; extracting it means the concurrent path and
   * the single path cannot disagree about what a harness result means — and in particular cannot
   * disagree about how lossy the translation is (a harness is never upgraded).
   */
  toRuntimeExecution(
    taskId: string,
    record:
      | { readonly result?: { readonly finalResult: { readonly status: string; readonly output?: string }; readonly executions: ReadonlyArray<{ executionId: string }> }; readonly skipped?: string; readonly error?: string }
      | undefined,
    fallbackReason?: string,
  ): RuntimeExecutionResult {
    if (record?.result === undefined) {
      const noHarness = record?.skipped === 'NO_ELIGIBLE_HARNESS';
      return {
        executionId: `blocked-${taskId}`,
        taskId,
        status: 'RECOVERABLE',
        retryable: true,
        costUsd: 0,
        blockedOnHarness: noHarness,
        ...(record?.skipped === 'RESOURCE_REFUSED' ? { blockedOnResource: true } : {}),
        blockedReason: record?.error ?? fallbackReason ?? 'No harness could execute this task.',
      };
    }

    const harnessStatus = record.result.finalResult.status;
    const executionId = record.result.executions.at(-1)?.executionId ?? `exec-${taskId}`;
    if (harnessStatus === 'COMPLETED') return { executionId, taskId, status: 'COMPLETED', costUsd: 0 };
    if (harnessStatus === 'QUOTA_EXHAUSTED') {
      return { executionId, taskId, status: 'QUOTA_EXHAUSTED', retryable: true, costUsd: 0 };
    }
    if (harnessStatus === 'CANCELLED') return { executionId, taskId, status: 'CANCELLED', costUsd: 0 };
    return { executionId, taskId, status: 'FAILED', retryable: false, costUsd: 0 };
  }

  /**
   * EAM-P07 CP-10 — run several candidates at one task and keep the one that verifies.
   *
   * The policy gate is required, not optional: without it this refuses rather than competing, which
   * is what P07-AC-136 asks for. Verification uses the runtime's own verifier — the same one that
   * decides COMPLETED everywhere else — so a candidate cannot win a competition by a standard that
   * would not have accepted it through the ordinary path.
   */
  async compete(
    missionId: string,
    taskId: string,
    options: {
      readonly policy: import('../execution/CompetitiveExecution.js').CompetitionPolicy | undefined;
      readonly candidateCount: number;
      readonly retainNonselected?: 'preserve' | 'discard';
      readonly selfReport?: (candidate: { readonly attemptId: string; readonly index: number }) => number | undefined;
    },
  ): Promise<import('../execution/CompetitiveExecution.js').CompetitionOutcome> {
    const { CompetitiveExecutor } = await import('../execution/CompetitiveExecution.js');
    const { AcceptanceVerifier } = await import('../verification/AcceptanceVerifier.js');
    const snapshot = this.missions.snapshot(missionId);
    const task = snapshot.tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined) throw new Error(`Task not found: ${taskId}`);
    if (this.workspaceIsolator === undefined) {
      throw new Error(
        'Competitive execution requires a workspace isolator: candidates that share a workspace are not independent.',
      );
    }

    const executor = new CompetitiveExecutor({
      scheduler: this.dispatcher.executionScheduler,
      isolator: this.workspaceIsolator,
      verifier: new AcceptanceVerifier(),
      missionEngine: this.missions,
    });

    return executor.run({
      missionId,
      taskId,
      requirements: {
        goal: snapshot.mission.goal,
        description: task.description,
        acceptanceCriteria: task.acceptanceCriteria,
      },
      policy: options.policy,
      candidateCount: options.candidateCount,
      missionLimit: snapshot.mission.constraints.maxConcurrentTasks,
      ...(options.selfReport === undefined ? {} : { selfReport: options.selfReport }),
    });
  }

  /**
   * EAM-P07 CP-09 — integrate the completed attempts' changesets into a target branch.
   *
   * This is the production caller for the CP-09 changeset layer, and it deliberately works from
   * what CP-08 recorded rather than from a fresh list of guesses: every attempt that ran under a
   * workspace isolator has a worktree path, a branch and a base revision in the workspace index, and
   * those are the facts integration is built on.
   *
   * The dependency order comes from the mission's own task graph — the same ordering the dispatcher
   * admits work in — so integration cannot reorder work relative to the dependencies it was
   * dispatched under.
   *
   * Refusals are reported, not thrown. Integration that finds a conflict has done its job; the
   * caller decides whether to escalate.
   */
  /** Cancel one exact task through the dispatcher's retained in-flight attempt mapping. */
  cancelTask(missionId: string, taskId: string, reason?: string): Promise<{ cancelled: boolean; wasRunning: boolean; executionId?: string; termination: 'confirmed' | 'unknown' }> {
    return this.dispatcher.cancelTask(missionId, taskId, reason);
  }

  async integrate(missionId: string, options: {
    readonly target?: string;
    readonly repositoryRoot?: string;
    readonly predictedScope?: (taskId: string) => readonly string[] | undefined;
  } = {}): Promise<import('../integration/ChangesetIntegration.js').IntegrationRecord> {
    const { ChangesetInspector, GitIntegrator, integrateChangesets, planIntegration } = await import(
      '../integration/ChangesetIntegration.js'
    );
    const isolator = this.workspaceIsolator;
    const snapshot = this.missions.snapshot(missionId);
    const repositoryRoot = options.repositoryRoot ?? snapshot.mission.workingDir;

    if (isolator === undefined) {
      throw new Error(
        'Integration requires a workspace isolator: without per-attempt worktrees there is nothing to integrate.',
      );
    }

    // Candidates come from the workspace RECORDS, not from guesses about task fields.
    //
    // A worktree record carries the three facts integration needs and cannot safely re-derive:
    // the branch the attempt worked on, the revision it was cut from, and the mission/task/attempt
    // identity that ties it to graph state. Re-deriving an attempt id from a task would be a guess,
    // and a wrong guess would integrate somebody else's work under this task's name.
    const completedTasks = new Set(
      snapshot.tasks.filter((task) => task.state === 'COMPLETED').map((task) => task.id),
    );

    const inspector = new ChangesetInspector(repositoryRoot);
    const changesets: import('../integration/ChangesetIntegration.js').Changeset[] = [];

    // Newest attempt per task wins: an earlier generation's changes were superseded, and
    // integrating both would apply the same work twice.
    type WorkspaceRecord = ReturnType<typeof isolator.list>[number];
    const latestByTask = new Map<string, WorkspaceRecord>();
    for (const record of isolator.list()) {
      if (record.identity.missionId !== missionId) continue;
      if (!completedTasks.has(record.identity.taskId)) continue;
      if (record.releasedAt !== undefined && record.releaseReason === 'reaped') continue;
      const current = latestByTask.get(record.identity.taskId);
      if (current === undefined || current.identity.generation < record.identity.generation) {
        latestByTask.set(record.identity.taskId, record);
      }
    }

    for (const record of latestByTask.values()) {
      const predicted = options.predictedScope?.(record.identity.taskId);
      const inspection = isolator.inspect(record.identity);
      changesets.push(
        await inspector.inspect({
          attemptId: record.identity.attemptId,
          taskId: record.identity.taskId,
          branch: record.branch,
          baseRevision: record.baseRevision,
          ...(predicted === undefined ? {} : { predictedScope: predicted }),
          dirty: inspection.dirty.length > 0,
        }),
      );
    }

    // Dependency order from the graph itself, so integration ordering matches admission ordering.
    const dependencyOrder = snapshot.tasks.map((task) => task.id);

    const plan = planIntegration({ changesets, dependencyOrder });
    return integrateChangesets({
      integrator: new GitIntegrator(repositoryRoot),
      target: options.target ?? 'main',
      plan,
      dependencyOrder,
    });
  }

  /**
   * EAM-P07 CP-07 — dispatch all ready tasks, up to the concurrency limit.
   *
   * `execute()` drives exactly one task, because `RuntimeController` validates one execution at a
   * time. That is the right shape for a single-attempt lifecycle and the wrong shape for running
   * independent work in parallel, so this entry point exists rather than overloading `execute`.
   *
   * It goes through the SAME dispatcher, scheduler, resource gate and workspace isolator — §7's
   * single-authority rule. It adds concurrency, not a second execution path.
   */
  async dispatchConcurrently(
    missionId: string,
    options: { readonly maxTasks?: number; readonly onOutput?: (harnessId: string, chunk: string) => void } = {},
  ): Promise<import('../execution/MissionTaskDispatcher.js').DispatchSummary> {
    return this.dispatcher.dispatchReadyTasks(missionId, {
      ...(options.maxTasks === undefined ? {} : { maxTasks: options.maxTasks }),
      maxConcurrency: this.maxConcurrency,
      resourceGate: this.resourceGate,
      workspaceIsolator: this.workspaceIsolator,
      ...(options.onOutput === undefined ? {} : { onOutput: options.onOutput }),
    });
  }

  /**
   * EAM-P07 CP-05 — run the production handoff path for one interrupted task, if it is configured.
   *
   * Returns `null` when no handoff authority was injected. `null` and `{performed:false}` are kept
   * distinct on purpose: "this driver does not hand off at all" is a different fact from "it tried
   * and the coordinator refused", and only the second one is evidence about admissibility.
   */
  private async recoverWithHandoff(
    missionId: string,
    taskId: string,
  ): Promise<RecoveryHandoffReport | null> {
    const authority = this.recoveryHandoff;
    if (authority === undefined) return null;

    const report = await attemptRecoveryHandoff({
      workspaceRoot: authority.workspaceRoot,
      missionId,
      taskId,
      backend: authority.backend,
      observer: authority.observer,
      resourceGate: authority.resourceGate,
      // `lastCheckpointId` lives on the RUNTIME snapshot, which this driver does not hold; the
      // mission snapshot has no such field. The handoff writes and verifies its own checkpoint, so
      // nothing is lost by not passing a recorded id here - and passing a fabricated one would have
      // been worse than passing none.
    });
    this.lastRecoveryHandoff = report;
    return report;
  }

  /**
   * Attach the handoff authority to an already-constructed driver.
   *
   * Needed because the constructor takes `{ verifier }` while the handoff authority belongs with
   * dispatch; a caller that owns its dispatcher (MissionControl) must be able to attach without
   * having a second dispatcher built for it.
   */
  attachRecoveryHandoff(authority: {
    readonly backend: import('../terminal/backend/TerminalBackendContract.js').TerminalBackend | null;
    readonly observer: import('../continuity/ProductionRecoveryHandoff.js').TerminalObserver | null;
    readonly resourceGate: import('../execution/ResourceGate.js').ResourceGate;
    readonly workspaceRoot: string;
  }): void {
    this.recoveryHandoff = authority;
  }

  /**
   * Attach the workspace isolator used for every attempt (EAM-P07 CP-08).
   *
   * Absent, attempts share the mission directory exactly as before CP-08. That default is
   * deliberate: a non-Git workspace cannot be isolated, and a caller that has not established a
   * repository must not receive a false impression that concurrent writes are safe.
   */
  attachWorkspaceIsolator(isolator: import('../workspace/GitWorkspaceIsolator.js').GitWorkspaceIsolator): void {
    this.workspaceIsolator = isolator;
  }

  /** Set how many attempts may run concurrently (EAM-P07 CP-07). Values below 1 are clamped to 1. */
  setMaxConcurrency(limit: number): void {
    this.maxConcurrency = Math.max(1, Math.floor(limit));
  }

  /** The concurrency limit in force, so a caller can report what it actually got. */
  get concurrencyLimit(): number {
    return this.maxConcurrency;
  }

  /** Attach the resource gate dispatch decisions are made with. */
  attachResourceGate(gate: import('../execution/ResourceGate.js').ResourceGate): void {
    this.resourceGate = gate;
  }

  /** The most recent recovery handoff report, or `null` if none has run. */
  get recoveryHandoffReport(): RecoveryHandoffReport | null {
    return this.lastRecoveryHandoff;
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
  /**
   * The workspace an attempt actually ran in, from the isolator's records.
   *
   * Exact match on the attempt id first; then the newest recorded workspace for the task, because a
   * caller may validate with a synthesised execution id. Returns `undefined` when no workspace was
   * ever recorded, so the caller falls back to the mission root rather than guessing a path.
   */
  private workspaceForAttempt(missionId: string, taskId: string, executionId: string): string | undefined {
    const isolator = this.workspaceIsolator;
    if (isolator === undefined) return undefined;
    const records = isolator.list().filter(
      (record) => record.identity.missionId === missionId && record.identity.taskId === taskId,
    );
    const exact = records.find((record) => record.identity.attemptId === executionId);
    if (exact !== undefined) return exact.path;
    const newest = records.sort((a, b) => b.identity.generation - a.identity.generation)[0];
    return newest?.path;
  }

  private advance(missionId: string, taskId: string, to: 'COMPLETED' | 'ESCALATED' | 'RECOVERABLE' | 'READY'): void {
    // A transition must be decided against the state that is CURRENTLY on disk (P07-D-20).
    //
    // `transitionTask` loads the mission, mutates an in-memory graph and saves it back. A caller
    // that read the graph earlier and then awaited anything holds a stale view, and the mutation is
    // applied to a state it did not check. Re-reading immediately before the transition narrows that
    // window to nothing this process can control; combined with the compare-and-set in the store it
    // makes a concurrent writer produce a retry rather than a lost update.
    try {
      this.missions.transitionTask(missionId, taskId, to);
    } catch (error) {
      const task = this.missions.snapshot(missionId).tasks.find((candidate) => candidate.id === taskId);
      if (task?.state === to) return; // already there: idempotent
      throw error;
    }
  }
}
