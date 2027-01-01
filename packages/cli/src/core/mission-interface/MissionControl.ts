import { GraphBuilder, GraphQueryEngine, GraphValidator } from '../cognitive-graph/index.js';
import { diagTrace } from '../diagnostics/DiagTrace.js';
import { MissionEngine } from '../mission/MissionEngine.js';
import { createAutonomousLoopRuntime } from '../loop/AutonomousLoopFactory.js';
import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { HarnessRegistry } from '../execution/HarnessRegistry.js';
import { MissionTaskDispatcher, type DispatchSummary } from '../execution/MissionTaskDispatcher.js';
import { MissionRuntimeDriver } from '../runtime/MissionRuntimeDriver.js';
import { MissionReadinessClassifier } from '../runtime/MissionReadinessClassifier.js';
import { recoverInterruptedMissions, type StartupRecoveryReport } from '../continuity/StartupRecovery.js';
import { loadResourceAuthority } from '../resources/ResourceAuthority.js';
import { GitWorkspaceIsolator } from '../workspace/GitWorkspaceIsolator.js';
import type { HarnessDiscoverySignal } from '../resources/ResourceReadiness.js';
import type { AutonomousLoopEngine, LoopInterpretation } from '../loop/index.js';
import { LoopStateStore } from '../loop/LoopStateStore.js';
import { LoopEventLog } from '../loop/LoopEventLog.js';
import { defaultIntelligenceConfig } from '../intelligence/IntelligenceEngine.js';
import type { IntelligenceConfig } from '../intelligence/types.js';
import { ApprovalStore } from './ApprovalStore.js';
import { MissionPolicyStore } from './MissionPolicyStore.js';
import { buildMissionReport, type MissionReport } from './MissionReport.js';
import { decideDirectExecution, directTaskInput } from './DirectExecution.js';
import {
  MissionPolicySchema,
  type ApprovalRequest,
  type MissionAskResult,
  type MissionControlAction,
  type MissionHistoryEntry,
  type MissionPolicy,
  type MissionLifecycleRecord,
  type MissionRunResult,
  type MissionStartResult,
  type MissionStatusView,
  type MissionWhyResult,
} from './types.js';

const LOOP_ACTION_TO_CONTROL: Partial<Record<LoopInterpretation['action'], MissionControlAction>> = {
  PLAN: 'PLAN', EXECUTE: 'EXECUTE', RETRY: 'RETRY', REASSIGN: 'REASSIGN',
  REPLAN: 'REPLAN', VERIFY: 'VERIFY', COMPLETE: 'COMPLETE',
  ESCALATE: 'ESCALATE', ABORT: 'ABORT', RECOVER: 'RETRY',
};

export class MissionControl {
  readonly missions: MissionEngine;
  readonly policies: MissionPolicyStore;
  readonly approvals: ApprovalStore;
  private readonly runtimeFactory?: (missions: MissionEngine, policy: MissionPolicy) => AutonomousLoopEngine;
  private dispatcher?: MissionTaskDispatcher;
  private runtimeDriver?: MissionRuntimeDriver;
  /**
   * The terminal backend, when one has been resolved for this process.
   *
   * Injected rather than discovered inside `handoffAuthorityFor` because discovery is asynchronous
   * and this class's construction is not. `null` is a legitimate value: an installation without
   * herdr-core still runs, and its handoffs report `no_terminal_backend` instead of launching.
   */
  private terminalBackend?:
    | (import('../terminal/backend/TerminalBackendContract.js').TerminalBackend &
        import('../continuity/ProductionRecoveryHandoff.js').TerminalObserver)
    | null;
  /**
   * Why no handoff authority could be composed, when one could not.
   *
   * Recorded rather than returned as a bare `null`: "no resource registry is configured" and "the
   * registry failed validation" are different problems with different fixes, and a caller that only
   * sees `null` can report neither.
   */
  private handoffUnavailableReason: string | null = null;
  /** Discovery signals for resource routing, when a caller has established them. */
  private discoverySignals?: ReadonlyArray<import('../resources/ResourceReadiness.js').HarnessDiscoverySignal>;
  /**
   * EAM-P07 CP-07 — attempts per dispatch wave.
   *
   * Held here rather than read inside `driverFor` so the value is recorded once and reported, rather
   * than re-derived at each construction.
   */
  private concurrencyLimit = 1;
  private readonly readinessClassifier: MissionReadinessClassifier;
  private readonly executeThroughHarnesses: boolean;

  constructor(
    missions = new MissionEngine(),
    policies = new MissionPolicyStore(),
    approvals = new ApprovalStore(),
    runtimeFactory?: (missions: MissionEngine, policy: MissionPolicy) => AutonomousLoopEngine,
    options: { executeThroughHarnesses?: boolean } = {},
  ) {
    this.missions = missions;
    this.policies = policies;
    this.approvals = approvals;
    this.runtimeFactory = runtimeFactory;
    // EAM-P02-DEF-202: when enabled, mission work is dispatched deterministically
    // to harnesses through HarnessScheduler instead of depending on an optional
    // intelligence provider to emit an EXECUTE decision. Off by default so
    // existing callers and tests are unaffected.
    this.executeThroughHarnesses = options.executeThroughHarnesses ?? false;
    this.readinessClassifier = new MissionReadinessClassifier(this.missions);
  }

  /**
   * Lazily built so a mission that never executes pays nothing. Shares the same
   * MissionEngine, so there is one authoritative state owner (CP-04).
   */
  private driverFor(workspaceRoot?: string): MissionRuntimeDriver {
    if (!this.runtimeDriver) {
      // FD-006 §5 / CP-05 — the driver must be able to hand off, or the production caller exists
      // only in tests. Without the `recoveryHandoff` authority this driver recovers by re-queueing
      // and never attempts a checkpointed continuation, which is exactly the gap P07-AC-011 named.
      // Handoff authority is attached AFTER construction: the constructor's options are
      // `{ verifier }` only, and the factory that takes a resource gate also builds its own
      // dispatcher. Building the driver here and attaching is what keeps ONE dispatcher (the one
      // `dispatcherFor` owns) rather than a second one created behind this method's back.
      const driver = new MissionRuntimeDriver(this.missions, this.dispatcherFor());
      driver.setMaxConcurrency(this.concurrencyLimit);
      if (workspaceRoot !== undefined) {
        /**
         * P07-AC-011 / FD-006 §5 — the attached discovery signals must actually reach the authority.
         *
         * `mission run` collects them with `collectDiscoverySignals()` and stores them through
         * `attachDiscoverySignals()`, but this call never passed them on: `this.discoverySignals` was
         * written and never read. The authority was therefore composed with no facts, left
         * `authentication` at `not_probed`, and refused EVERY resource with "authentication has not
         * been probed" — so no discovered harness could be dispatched, however healthy.
         *
         * Found by running the installed binary: the capability stage passed once facts existed, and
         * the rejection simply moved one stage later to the availability gate.
         */
        const handoff = this.handoffAuthorityFor(workspaceRoot, this.discoverySignals);
        if (handoff !== null) {
          driver.attachRecoveryHandoff(handoff.recoveryHandoff);
          driver.attachResourceGate(handoff.recoveryHandoff.resourceGate);
        }
        // CP-08: isolation is attached only when the workspace is a real repository. A non-Git
        // workspace falls through to the unisolated path, whose limitation the isolator itself
        // reports as `not_a_repository` rather than silently appearing safe.
        driver.attachWorkspaceIsolator(
          new GitWorkspaceIsolator({ repositoryRoot: workspaceRoot }),
        );
      }
      this.runtimeDriver = driver;
    }
    return this.runtimeDriver;
  }

  /**
   * Compose the handoff authority from the product's own components for a workspace.
   *
   * A missing resource authority is NOT an error here. `loadResourceAuthority` refuses when no
   * registry is configured, which is the honest answer for an installation that has not bound any
   * resource — and the handoff then refuses with `no resource authority is configured` rather than
   * routing on invented facts. Reporting BLOCKED beats fabricating eligibility (§C.4).
   */
  private handoffAuthorityFor(
    workspaceRoot: string,
    discovery?: ReadonlyArray<HarnessDiscoverySignal>,
  ): {
    recoveryHandoff: {
      backend: import('../terminal/backend/TerminalBackendContract.js').TerminalBackend | null;
      observer: import('../continuity/ProductionRecoveryHandoff.js').TerminalObserver | null;
      resourceGate: import('../execution/ResourceGate.js').ResourceGate;
      workspaceRoot: string;
    };
    resourceGate?: import('../execution/ResourceGate.js').ResourceGate;
  } | null {
    // Discovery facts come from the caller, exactly as `run.ts` does it. Without them the router
    // leaves `authentication` at `not_probed` and correctly refuses every resource - safe, and it
    // means no continuation can ever happen. Supplying them is the production wiring; inventing
    // them would be the substitution FD-006 §5 forbids.
    const loaded = loadResourceAuthority({
      workingDir: workspaceRoot,
      ...(discovery === undefined ? {} : { discovery }),
    });
    if (!loaded.available) {
      this.handoffUnavailableReason = loaded.reason;
      return null;
    }
    this.handoffUnavailableReason = null;

    // The terminal backend is resolved synchronously from discovery; an absent core leaves it null
    // and every handoff reports `no_terminal_backend` rather than pretending to launch.
    const backend = this.terminalBackend ?? null;

    return {
      resourceGate: loaded.authority.gate,
      recoveryHandoff: {
        backend,
        observer: backend,
        resourceGate: loaded.authority.gate,
        workspaceRoot,
      },
    };
  }

  /**
   * Attach the terminal backend this process should use for handoffs.
   *
   * Called by the command layer after discovery, because discovery is asynchronous and
   * construction is not. Without it, handoffs report `no_terminal_backend` — honest, and useless,
   * which is why the command layer performs the discovery before recovery runs.
   */
  attachTerminalBackend(
    backend:
      | (import('../terminal/backend/TerminalBackendContract.js').TerminalBackend &
          import('../continuity/ProductionRecoveryHandoff.js').TerminalObserver)
      | null,
  ): void {
    this.terminalBackend = backend;
    // A driver built earlier without a handoff authority must pick it up now, otherwise the first
    // call order would decide whether handoff works.
    this.runtimeDriver = undefined;
  }

  /**
   * EAM-P07 CP-10 — run candidates at one task and keep the one that verifies.
   *
   * Competition is opt-in and requires the caller to state the candidate count, so nothing competes
   * unless someone asked for it.
   */
  async compete(
    missionId: string,
    taskId: string,
    options: { readonly candidates: number; readonly policy?: 'competitive' },
  ): Promise<import('../execution/CompetitiveExecution.js').CompetitionOutcome> {
    const snapshot = this.missions.snapshot(missionId);
    const driver = this.driverFor(snapshot.mission.workingDir);
    // An unrecognised policy name is not silently treated as authorisation for competition.
    const authorised =
      options.policy === undefined
        ? undefined
        : options.policy === 'competitive'
          ? ({ enabled: true, maxCandidates: options.candidates, retainNonselected: 'preserve' } as const)
          : undefined;
    return driver.compete(missionId, taskId, {
      policy: authorised,
      candidateCount: options.candidates,
    });
  }

  /**
   * EAM-P07 CP-09 — integrate a mission's completed work into a branch.
   *
   * The ordinary entry point: `mission integrate` calls this, and it goes through the same driver
   * the runtime uses, so the worktrees it integrates are the ones the attempts actually worked in.
   */
  /**
   * MD-014 WP-07 — integration is an approval-gated action.
   *
   * `integrate` merged every completed attempt into a branch and never consulted the approval store, so a
   * mission whose policy said `requireApprovalFor: ['PUSH']` still wrote to `main`. Integration is precisely
   * the moment work leaves the mission's own worktree and becomes shared history, which is what `PUSH`
   * governs; the gate therefore reuses `ensureControlApproval` rather than introducing a second approval
   * authority.
   *
   * Refusal returns the pending request instead of throwing after a partial merge: nothing is integrated
   * until the approval exists, so a refused call leaves the repository untouched.
   */
  async integrate(
    missionId: string,
    options: { readonly target?: string } = {},
  ): Promise<
    | import('../integration/ChangesetIntegration.js').IntegrationRecord
    | { readonly approvalRequired: { readonly id: string; readonly action: string; readonly reason: string } }
  > {
    const snapshot = this.missions.snapshot(missionId);
    const policy = await this.getPolicy(missionId);
    const pending = await this.ensureControlApproval(
      missionId,
      policy,
      'PUSH',
      undefined,
      `Human approval required before integrating ${missionId} into ${options.target ?? 'main'}.`,
    );
    if (pending) {
      return { approvalRequired: { id: pending.id, action: pending.action, reason: pending.reason } };
    }
    const driver = this.driverFor(snapshot.mission.workingDir);
    return driver.integrate(missionId, {
      repositoryRoot: snapshot.mission.workingDir,
      ...(options.target === undefined ? {} : { target: options.target }),
    });
  }

  /**
   * Set how many independent attempts may run at once (EAM-P07 CP-07).
   *
   * Defaults to 1 — strictly sequential — and is opt-in, so a mission that never asked for
   * concurrency does not silently acquire it.
   */
  setConcurrencyLimit(limit: number): void {
    this.concurrencyLimit = Math.max(1, Math.floor(limit));
    // Rebuild so the driver picks the value up; the driver is lazily constructed.
    this.runtimeDriver = undefined;
  }

  /** The concurrency limit in force, for reporting rather than guessing. */
  get concurrency(): number {
    return this.concurrencyLimit;
  }

  /**
   * EAM-P07 — startup recovery: continue missions that were left interrupted by a previous process.
   *
   * This is the ordinary entry point. `mission run` calls it before starting new work, so an
   * interrupted mission is continued by the next invocation of the same command a user already runs —
   * no separate repair command, no manual checkpoint selection, no hand-supplied reservation.
   */
  /**
   * Supply harness discovery facts for resource routing.
   *
   * Called by the command layer with `collectDiscoverySignals()`, the same source `run.ts` uses.
   * Recorded before the driver is built so the authority is composed with the facts rather than
   * being rebuilt afterwards.
   */
  attachDiscoverySignals(
    signals: ReadonlyArray<import('../resources/ResourceReadiness.js').HarnessDiscoverySignal>,
  ): void {
    this.discoverySignals = signals;
    this.runtimeDriver = undefined;
  }

  async recoverOnStartup(
    workspaceRoot: string,
    options: { onlyMissionIds?: readonly string[] } = {},
  ): Promise<StartupRecoveryReport> {
    // Compose first, so an unavailable authority is reported BEFORE the scan rather than
    // discovered afterwards as an unexplained absence of handoffs.
    this.driverFor(workspaceRoot);
    const report = await recoverInterruptedMissions({
      workspaceRoot,
      missions: this.missions,
      driverFor: (root) => this.driverFor(root),
      ...(options.onlyMissionIds === undefined ? {} : { onlyMissionIds: options.onlyMissionIds }),
    });
    if (this.handoffUnavailableReason === null) return report;
    return {
      ...report,
      handoffUnavailableReason: this.handoffUnavailableReason,
      summary:
        `${report.summary} Handoff unavailable: ${this.handoffUnavailableReason}. ` +
        'Interrupted tasks were re-queued cold rather than continued.',
    };
  }

  /** Lazily built on first use so a mission that never executes pays nothing. */
  private dispatcherFor(): MissionTaskDispatcher {
    if (!this.dispatcher) {
      const registry = new HarnessRegistry();
      const coordination = new CoordinationEngine(this.missions);
      this.dispatcher = new MissionTaskDispatcher(this.missions, registry, coordination);
    }
    return this.dispatcher;
  }

  async create(input: {
    goal: string;
    /**
     * FD-006 §4 — an explicit, stable mission id.
     *
     * Without this, `createMission` mints `mission_<uuid>` and the mission path has an identity
     * scheme of its own, unrelated to the one `eamilos run` uses. Two schemes means ownership can be
     * bypassed by switching entry point.
     */
    id?: string;
    workingDir?: string;
    autonomy?: MissionPolicy['autonomy'];
    requireApprovalFor?: MissionPolicy['requireApprovalFor'];
    constraints?: Parameters<MissionEngine['createMission']>[0]['constraints'];
    requirements?: Parameters<MissionEngine['createMission']>[0]['requirements'];
    metadata?: Record<string, unknown>;
    /**
     * EAM-P03 CP-11 §P.3: direct execution intent.
     *  - 'direct'       create a single task now, no planner needed
     *  - 'explicit'     planning was asked for; never fall back to one task
     *  - 'unspecified'  create a direct task only when no planner is configured
     */
    planningIntent?: 'direct' | 'explicit' | 'unspecified';
    /** Whether an intelligence provider/planner is available to this host. */
    plannerAvailable?: boolean;
    /** Whether any harness is currently eligible to run work. */
    harnessAvailable?: boolean;
    /** Verifiable acceptance criteria for the direct task (§P.3). */
    acceptanceCriteria?: string[];
  }) {
    if (!input.goal.trim()) throw new Error('Mission goal cannot be empty.');
    const policy = this.resolvePolicy({ autonomy: input.autonomy, requireApprovalFor: input.requireApprovalFor });
    const mission = this.missions.createMission({
      goal: input.goal.trim(),
      // The caller's stable identity, when supplied. createMission only mints a uuid when absent.
      ...(input.id === undefined ? {} : { id: input.id }),
      workingDir: input.workingDir ?? process.cwd(),
      constraints: input.constraints,
      requirements: input.requirements,
      metadata: {
        ...input.metadata,
        eamilos: { interfaceVersion: 1, autonomy: policy.autonomy },
      },
    });
    await this.policies.save(mission.id, policy);

    // EAM-P03 CP-11 §P.3: a goal with no intelligence provider used to sit at
    // AWAITING_PLANNING forever and execute nothing. When the caller did not ask for
    // planning, create the single deterministic task so the Phase 02 execution and
    // verification pipeline can actually run. This is not a planner: the decision is a
    // pure function of intent, existing tasks and provider availability.
    const decision = decideDirectExecution({
      goal: input.goal,
      existingTaskCount: this.missions.snapshot(mission.id).tasks.length,
      planningIntent: input.planningIntent ?? 'unspecified',
      plannerAvailable: input.plannerAvailable ?? false,
      harnessAvailable: input.harnessAvailable ?? true,
    });
    if (decision.create) {
      const task = directTaskInput(input.goal, input.acceptanceCriteria ?? []);
      this.missions.addTask(mission.id, {
        title: task.title,
        description: task.description,
        acceptanceCriteria: task.acceptanceCriteria,
        requiredCapabilities: task.requiredCapabilities,
        idempotencyKey: `direct:${mission.id}`,
      });
    }
    return Object.assign(mission, {
      directExecution: { created: decision.create, reason: decision.reason, message: decision.message },
    });
  }

  async getPolicy(missionId: string): Promise<MissionPolicy> {
    return (await this.policies.load(missionId)) ?? MissionPolicySchema.parse({});
  }

  async setPolicy(missionId: string, updates: Partial<MissionPolicy>): Promise<MissionPolicy> {
    const current = await this.getPolicy(missionId);
    const next = MissionPolicySchema.parse({ ...current, ...updates });
    const status = this.missions.snapshot(missionId).mission.status;
    if (status === 'active') throw new Error('Pause the mission before changing its control policy.');
    await this.policies.save(missionId, next);
    return next;
  }

  async start(missionId: string): Promise<MissionStartResult> {
    diagTrace('control.entry', { executeThroughHarnesses: this.executeThroughHarnesses });
    const policy = await this.getPolicy(missionId);
    const approval = await this.ensureControlApproval(missionId, policy, 'START', undefined, 'Start autonomous execution of this mission.');
    if (approval) return { started: false, missionId, approval };

    const mission = this.missions.snapshot(missionId).mission;
    if (mission.metadata?.requiredHarnessId !== undefined && !this.executeThroughHarnesses) {
      throw new Error('Pinned missions require harness dispatch. Unset EAMILOS_MISSION_DISPATCH=off.');
    }
    if (mission.status === 'created') this.missions.start(missionId);
    else if (mission.status === 'paused') this.missions.resume(missionId);
    else if (mission.status !== 'active') throw new Error(`Mission ${missionId} cannot start from ${mission.status}`);

    // EAM-P02-DEF-202: deterministic dispatch first. This is the path a user
    // reaches via `run --mission`. It must not depend on an optional strategic
    // planner to decide that READY work should be executed, and it must not
    // burn loop iterations when there is nothing to do or no harness to do it.
    if (this.executeThroughHarnesses) {
      // EAM-P02 CP-03: drive the *full* lifecycle, not just dispatch. Dispatching a
      // task is not completing it; the driver executes, then independently verifies,
      // and only verification may produce COMPLETED. Bounded so a pathological graph
      // cannot spin.
      const driver = this.driverFor();
      const lifecycle: MissionLifecycleRecord[] = [];
      const maxSteps = Math.max(1, this.missions.snapshot(missionId).tasks.length * 3 + 3);
      const dispatchSummaries: DispatchSummary[] = [];
      let blockedOnHarness = false;

      for (let step = 0; step < maxSteps; step += 1) {
        const readiness = this.readinessClassifier.classify(missionId);
        if (readiness.complete) {
          lifecycle.push({ step, outcome: 'VERIFIED_COMPLETE', detail: readiness.reason });
          break;
        }

        // --- EAM-P07 CP-07: dispatch a WAVE of independent tasks when concurrency is enabled. ---
        //
        // With the limit at 1 this reduces to the previous behaviour exactly: one task is scheduled
        // and executed per step. Above 1, every ready independent task in the wave is dispatched
        // before any is validated, which is what makes the mission genuinely parallel.
        if (driver.concurrencyLimit > 1) {
          const wave = await driver.dispatchConcurrently(missionId, { maxTasks: driver.concurrencyLimit });
          const attempted = wave.tasks.filter((entry) => entry.skipped === undefined);
          for (const entry of wave.tasks) {
            lifecycle.push({
              step,
              outcome:
                entry.skipped !== undefined
                  ? `SKIPPED_${entry.skipped}`
                  : `EXECUTED_${entry.result?.finalResult.status ?? 'UNKNOWN'}`,
              detail: entry.error ?? `task ${entry.taskId}`,
            });
          }
          if (attempted.length === 0) {
            lifecycle.push({
              step,
              outcome: 'NOTHING_SCHEDULABLE',
              detail: wave.blockedReason ?? readiness.reason,
            });
            break;
          }
          // Validate what was dispatched, one at a time: validation is the gate to COMPLETED and is
          // deliberately NOT parallelised, because it decides completion.
          for (const entry of attempted) {
            const execution = driver.toRuntimeExecution(entry.taskId, entry, wave.blockedReason);
            const validation = await driver.validate(missionId, entry.taskId, execution);
            lifecycle.push({
              step,
              outcome: validation.passed ? 'VALIDATED' : 'VALIDATION_FAILED',
              detail: validation.checks.map((check) => check.name).join(','),
            });
          }
          continue;
        }

        const scheduled = await driver.schedule(missionId);
        if (!scheduled.scheduled || !scheduled.taskId) {
          lifecycle.push({ step, outcome: 'NOTHING_SCHEDULABLE', detail: readiness.reason });
          break;
        }

        const execution = await driver.execute(missionId, scheduled.taskId);
        lifecycle.push({
          step,
          outcome: `EXECUTED_${execution.status}`,
          taskId: scheduled.taskId,
          detail: execution.blockedReason ?? `attempt ${execution.executionId}${execution.failureType ? " (" + execution.failureType + ")" : ""}`,
        });

        if (execution.status === 'COMPLETED') {
          const validation = await driver.validate(missionId, scheduled.taskId, execution);
          lifecycle.push({
            step,
            outcome: validation.passed ? 'VALIDATION_PASSED' : 'VALIDATION_FAILED',
            taskId: scheduled.taskId,
            detail: validation.checks.map((check) => `${check.name}: ${check.passed ? 'pass' : 'fail'}`).join('; '),
          });
          if (!validation.passed) break;
          continue;
        }

        if (execution.blockedOnHarness) blockedOnHarness = true;

        // RECOVERABLE / QUOTA_EXHAUSTED are resource conditions; FAILED / CANCELLED
        // mean no progress is possible on this task. Neither should be retried blindly.
        break;
      }

      const attempted = lifecycle.some((entry) => entry.outcome.startsWith('EXECUTED_'));
      const completed = this.missions.snapshot(missionId).mission.status === 'completed';
      const validationFailed = lifecycle.some((entry) => entry.outcome === 'VALIDATION_FAILED');
      // Resource availability is knowledge the dispatcher has and the classifier does
      // not; pass it through so BLOCKED_RESOURCES is reported instead of misreading a
      // stalled mission as merely executable.
      const finalReadiness = this.readinessClassifier.classify(missionId, {
        ...(blockedOnHarness ? { hasEligibleHarness: false } : {}),
      });

      // If nothing could be dispatched, report an actionable blocked state and
      // do not run the autonomous loop over an empty graph. Running it would
      // only produce meaningless iterations and false signs of progress.
      // A mission that could not proceed because no harness exists is blocked whether
      // or not a dispatch attempt was recorded: an attempt that never reached a
      // harness is not progress, and must not be reported as a completed run.
      if (finalReadiness.readiness === 'BLOCKED_RESOURCES' && !completed) {
        return {
          started: true,
          missionId,
          result: {
            missionId,
            status: this.missions.snapshot(missionId).mission.status,
            dispatch: dispatchSummaries,
            lifecycle,
            readiness: finalReadiness.readiness,
            blocked: true,
            blockedReason:
              finalReadiness.reason ||
              'No eligible harness is available for the mission\'s ready tasks. Install or authenticate a harness, or assign one explicitly.',
          },
        };
      }

      // Nothing to do at all: the mission has no executable work. Do not hand an
      // empty graph to the autonomous loop — it can only burn iterations and
      // report stagnation as if it were attempted progress.
      if (finalReadiness.readiness === 'AWAITING_PLANNING') {
        return {
          started: true,
          missionId,
          result: {
            missionId,
            status: this.missions.snapshot(missionId).mission.status,
            dispatch: dispatchSummaries,
            lifecycle,
            readiness: finalReadiness.readiness,
            idle: true,
            blocked: false,
            blockedReason:
              'The mission has no executable tasks. Mission work is created as tasks; a goal alone is not executable work.',
          },
        };
      }

      return {
        started: true,
        missionId,
        result: {
          missionId,
          status: this.missions.snapshot(missionId).mission.status,
          dispatch: dispatchSummaries,
          lifecycle,
          readiness: finalReadiness.readiness,
          completed,
          verificationFailed: validationFailed,
          blocked: false,
          blockedReason: validationFailed
            ? 'Acceptance verification failed or was inconclusive for a task; the mission is not complete.'
            : undefined,
        },
      };
    }

    // Opt-in lifecycle trace (default off). stderr/file only, so machine-readable stdout is preserved.
    // Enable with EAMILOS_DIAG=1 to diagnose the dispatch-off legacy loop path.
    diagTrace('runtime.start', { hasRuntimeFactory: Boolean(this.runtimeFactory) });
    const runtime = this.runtimeFor(policy);
    diagTrace('runtime.end', {});
    diagTrace('loop.start', { executeThroughHarnesses: this.executeThroughHarnesses });
    const loopResult = await runtime.run(missionId, 'USER_REQUESTED');
    diagTrace('loop.end', { status: loopResult.status, iterations: loopResult.iterations });
    diagTrace('control.return', { started: true, status: loopResult.status });
    return {
      started: true,
      missionId,
      result: { missionId, status: this.missions.snapshot(missionId).mission.status, loop: loopResult },
    };
  }

  async pause(missionId: string): Promise<MissionStatusView> {
    const stateStore = new LoopStateStore();
    const state = await stateStore.load(missionId);
    if (state && !['PAUSED', 'COMPLETED', 'ABORTED', 'FAILED', 'ESCALATED'].includes(state.status)) {
      state.status = 'PAUSED';
      state.terminationReason = 'Mission paused by user.';
      state.updatedAt = new Date().toISOString();
      await stateStore.save(state);
      await new LoopEventLog().append({
        missionId, iteration: state.iteration, phase: state.phase,
        type: 'loop.paused', payload: { reason: state.terminationReason },
      });
    }
    const mission = this.missions.snapshot(missionId).mission;
    if (mission.status === 'active') this.missions.pause(missionId);
    return this.status(missionId);
  }

  async resume(missionId: string): Promise<MissionStartResult> {
    const policy = await this.getPolicy(missionId);
    const approval = await this.ensureControlApproval(missionId, policy, 'START', undefined, 'Resume autonomous execution of this mission.');
    if (approval) return { started: false, missionId, approval };

    const mission = this.missions.snapshot(missionId).mission;
    if (mission.status === 'paused') this.missions.resume(missionId);
    else if (mission.status !== 'active') throw new Error(`Mission ${missionId} cannot resume from ${mission.status}`);
    const loopResult = await this.runtimeFor(policy).run(missionId, 'USER_REQUESTED');
    return {
      started: true,
      missionId,
      result: { missionId, status: this.missions.snapshot(missionId).mission.status, loop: loopResult },
    };
  }

  async cancel(missionId: string): Promise<MissionStatusView> {
    const policy = await this.getPolicy(missionId);
    const approval = await this.ensureControlApproval(missionId, policy, 'ABORT', undefined, 'Cancel and abort this mission.');
    if (approval) return this.status(missionId);

    const stateStore = new LoopStateStore();
    const loopState = await stateStore.load(missionId);
    if (loopState && !['COMPLETED', 'ABORTED', 'FAILED', 'ESCALATED'].includes(loopState.status)) {
      loopState.status = 'ABORTED';
      loopState.terminationReason = 'Mission cancelled by user.';
      loopState.updatedAt = new Date().toISOString();
      await stateStore.save(loopState);
      await new LoopEventLog().append({
        missionId, iteration: loopState.iteration, phase: loopState.phase,
        type: 'loop.aborted', payload: { reason: loopState.terminationReason },
      });
    }
    const status = this.missions.snapshot(missionId).mission.status;
    if (!['cancelled', 'completed'].includes(status)) this.missions.cancel(missionId);
    return this.status(missionId);
  }

  async replan(missionId: string): Promise<MissionStartResult> {
    const policy = await this.getPolicy(missionId);
    const approval = await this.ensureControlApproval(missionId, policy, 'REPLAN', undefined, 'Request a new strategic plan for the mission.');
    if (approval) return { started: false, missionId, approval };
    if (!policy.allowReplanning) throw new Error('Replanning is disabled by the mission policy.');
    const mission = this.missions.snapshot(missionId).mission;
    if (mission.status === 'paused') this.missions.resume(missionId);
    if (this.missions.snapshot(missionId).mission.status === 'created') this.missions.start(missionId);
    const loopResult = await this.runtimeFor(policy).run(missionId, 'USER_REQUESTED');
    return {
      started: true,
      missionId,
      result: { missionId, status: this.missions.snapshot(missionId).mission.status, loop: loopResult },
    };
  }

  async status(missionId: string): Promise<MissionStatusView> {
    const snapshot = this.missions.snapshot(missionId);
    const policy = await this.getPolicy(missionId);
    const graph = new GraphBuilder().build(snapshot);
    const health = new GraphValidator().validate(graph);
    const loop = await new LoopStateStore().load(missionId);
    const approvals = await this.approvals.list(missionId);
    const completed = snapshot.tasks.filter(task => task.state === 'COMPLETED').length;
    return {
      missionId, goal: snapshot.mission.goal, status: snapshot.mission.status, autonomy: policy.autonomy,
      progress: {
        totalTasks: snapshot.tasks.length,
        completedTasks: completed,
        runningTasks: snapshot.tasks.filter(task => task.state === 'RUNNING').length,
        readyTasks: snapshot.tasks.filter(task => task.state === 'READY').length,
        blockedTasks: snapshot.tasks.filter(task => task.state === 'BLOCKED').length,
        failedTasks: snapshot.tasks.filter(task => task.state === 'FAILED').length,
        completionRatio: snapshot.tasks.length ? completed / snapshot.tasks.length : 0,
      },
      loop,
      graph: { version: graph.version, stateHash: graph.stateHash, consistent: health.consistent, nodes: graph.nodes.length, edges: graph.edges.length },
      approvals,
    };
  }

  async verify(missionId: string) {
    const snapshot = this.missions.snapshot(missionId);
    const graph = new GraphBuilder().build(snapshot);
    const health = new GraphValidator().validate(graph);
    const loopEvents = await new LoopEventLog().all(missionId);
    const loopIntegrity = await new LoopEventLog().verify(missionId);
    return { missionId, graph: health, loopIntegrity, loopEvents: loopEvents.length };
  }

  async approve(missionId: string, approvalId: string, resolvedBy = 'user'): Promise<ApprovalRequest> {
    return this.approvals.resolve(missionId, approvalId, true, resolvedBy);
  }

  async deny(missionId: string, approvalId: string, resolvedBy = 'user'): Promise<ApprovalRequest> {
    return this.approvals.resolve(missionId, approvalId, false, resolvedBy);
  }

  async report(missionId: string): Promise<MissionReport> {
    const snapshot = this.missions.snapshot(missionId);
    const decisions = snapshot.events.filter(event =>
      event.type === 'TASK_REASSIGNED' || event.data?.source === 'intelligence',
    ).length;
    return buildMissionReport(snapshot, decisions);
  }

  async history(missionId: string): Promise<MissionHistoryEntry[]> {
    const snapshot = this.missions.snapshot(missionId);
    const missionEvents: MissionHistoryEntry[] = snapshot.events.map(event => ({
      timestamp: event.timestamp,
      source: 'MISSION',
      type: event.type,
      id: event.id,
      taskId: event.taskId,
      data: event.data,
    }));
    const loopEvents = (await new LoopEventLog().all(missionId)).map(event => ({
      timestamp: event.timestamp,
      source: 'LOOP' as const,
      type: event.type,
      id: event.eventId,
      iteration: event.iteration,
      phase: event.phase,
      data: event.payload,
    }));
    return [...missionEvents, ...loopEvents].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }

  async why(missionId: string, taskId: string): Promise<MissionWhyResult> {
    const graph = new GraphBuilder().build(this.missions.snapshot(missionId));
    const query = new GraphQueryEngine(graph);
    const task = query.getNode(taskId);
    if (!task || task.type !== 'TASK') throw new Error(`Task not found in graph: ${taskId}`);
    const executions = query.getNodesByType('EXECUTION').filter(node =>
      query.findDependencies(node.id).some(node => node.id === taskId) ||
      node.attributes.taskId === taskId,
    );
    const decisions = query.getNodesByType('DECISION').filter(node =>
      node.attributes.taskId === taskId || node.attributes.targetTaskId === taskId,
    );
    return {
      missionId, taskId, task,
      dependencies: query.findDependencies(taskId),
      blockers: query.findBlockers(taskId),
      failures: query.findFailures(taskId),
      executions, decisions,
    };
  }

  async blockers(missionId: string) {
    const graph = new GraphBuilder().build(this.missions.snapshot(missionId));
    const query = new GraphQueryEngine(graph);
    return graph.nodes.filter(node => node.type === 'TASK')
      .filter(node => query.findBlockers(node.id).length > 0)
      .map(node => ({
        taskId: node.id,
        title: String(node.attributes.title ?? node.id),
        blockers: query.findBlockers(node.id).map(blocker => blocker.id),
      }));
  }

  async ask(missionId: string, text: string): Promise<MissionAskResult> {
    const raw = text.trim();
    const input = raw.toLowerCase();
    if (!input) return { intent: 'HELP', message: this.helpText() };

    if (input === 'status' || input.includes('what is the status')) {
      return { intent: 'STATUS', message: 'Mission status retrieved.', data: await this.status(missionId) };
    }
    if (input === 'pause' || input.includes('pause the mission')) return { intent: 'PAUSE', message: 'Mission paused.', data: await this.pause(missionId) };
    if (input === 'resume' || input.includes('resume the mission') || input.includes('continue')) return { intent: 'RESUME', message: 'Mission resumed.', data: await this.resume(missionId) };
    if (input === 'cancel' || input === 'stop' || input.includes('cancel the mission')) return { intent: 'CANCEL', message: 'Mission cancellation requested.', data: await this.cancel(missionId) };
    if (input === 'replan' || input.includes('replan')) return { intent: 'REPLAN', message: 'Mission replanning requested.', data: await this.replan(missionId) };
    if (input === 'verify' || input.includes('verify the mission')) return { intent: 'VERIFY', message: 'Mission integrity verified.', data: await this.verify(missionId) };
    if (input === 'blockers' || input.includes('what is blocking')) return { intent: 'BLOCKERS', message: 'Mission blockers retrieved.', data: await this.blockers(missionId) };
    if (input === 'report' || input.includes('show me the result') || input.includes('what happened')) return { intent: 'REPORT', message: 'Mission report retrieved.', data: await this.report(missionId) };
    if (input === 'history' || input.includes('what changed')) return { intent: 'HISTORY', message: 'Mission history retrieved.', data: await this.history(missionId) };
    const why = raw.match(/^why(?: is| did)?s+(?:tasks+)?([a-z0-9_-]+)(?:s+(?:blocked|running|failed))?$/i);
    if (why) return { intent: 'WHY', message: `Reasoning trace retrieved for task ${why[1]}.`, data: await this.why(missionId, why[1]) };
    if (input === 'help' || input.includes('what can i do')) return { intent: 'HELP', message: this.helpText() };

    const approve = raw.match(/^(?:approve|allow)s+([a-z0-9_-]+)$/i);
    if (approve) return { intent: 'APPROVE', message: `Approval ${approve[1]} granted.`, data: await this.approve(missionId, approve[1]) };
    const deny = raw.match(/^(?:deny|reject)s+([a-z0-9_-]+)$/i);
    if (deny) return { intent: 'DENY', message: `Approval ${deny[1]} denied.`, data: await this.deny(missionId, deny[1]) };

    return {
      intent: 'UNKNOWN',
      message: 'Unsupported control request. Use status, pause, resume, replan, blockers, report, history, verify, why <taskId>, approve <approvalId>, deny <approvalId>, or help.',
    };
  }

  private runtimeFor(policy: MissionPolicy): AutonomousLoopEngine {
    if (this.runtimeFactory) return this.runtimeFactory(this.missions, policy);
    const config = defaultIntelligenceConfig();
    const intelligenceConfig: IntelligenceConfig = {
      ...config,
      policies: {
        ...config.policies,
        allowAutonomousExecution: policy.autonomy === 'AUTONOMOUS' && policy.allowExecution,
        allowReplanning: policy.allowReplanning,
        allowTaskCreation: policy.allowTaskCreation,
        allowTaskCancellation: policy.allowTaskCancellation,
      },
      loop: {
        ...config.loop,
        maxIterations: policy.maxIterations,
        maxReplans: policy.maxReplans,
        stagnationThreshold: policy.stagnationThreshold,
      },
    };
    return createAutonomousLoopRuntime({
      missions: this.missions,
      config: intelligenceConfig,
      policy: {
        maxIterations: policy.maxIterations,
        maxExecutions: policy.maxExecutions,
        maxValidations: policy.maxValidations,
        maxRecoveries: policy.maxRecoveries,
        maxReplans: policy.maxReplans,
        maxWallTimeMs: policy.maxWallTimeMs,
        allowAutonomousExecution: policy.autonomy === 'AUTONOMOUS' && policy.allowExecution,
      },
      authorize: async (id, interpretation) => {
        const action = LOOP_ACTION_TO_CONTROL[interpretation.action];
        if (!action) return { allowed: true, reason: 'No human approval is required for this action.' };
        const currentPolicy = await this.getPolicy(id);
        if (['EXECUTE', 'RETRY', 'REASSIGN'].includes(action) && !currentPolicy.allowExecution) {
          const approved = await this.approvals.consumeApproved(id, action, interpretation.taskIds[0]);
          if (!approved) {
            const request = await this.approvals.request({ missionId: id, action, taskId: interpretation.taskIds[0], reason: 'Mission policy does not allow autonomous execution without human approval.' });
            return { allowed: false, reason: `Human approval required for ${action}.`, approvalId: request.id };
          }
        }
        if (currentPolicy.requireApprovalFor.includes(action)) {
          const approved = await this.approvals.consumeApproved(id, action, interpretation.taskIds[0]);
          if (!approved) {
            const request = await this.approvals.request({ missionId: id, action, taskId: interpretation.taskIds[0], reason: `Human approval required before ${action}.` });
            return { allowed: false, reason: `Human approval required for ${action}.`, approvalId: request.id };
          }
        }
        return { allowed: true, reason: 'Action authorized by mission policy.' };
      },
    });
  }

  private async ensureControlApproval(
    missionId: string,
    policy: MissionPolicy,
    action: MissionControlAction,
    taskId: string | undefined,
    reason: string,
  ): Promise<ApprovalRequest | undefined> {
    if (!policy.requireApprovalFor.includes(action)) return undefined;
    const approved = await this.approvals.consumeApproved(missionId, action, taskId);
    if (approved) return undefined;
    return this.approvals.request({ missionId, action, taskId, reason });
  }

  private resolvePolicy(input: Partial<Pick<MissionPolicy, 'autonomy' | 'requireApprovalFor'>>): MissionPolicy {
    const autonomy = input.autonomy ?? 'AUTONOMOUS';
    const defaults: Record<MissionPolicy['autonomy'], MissionPolicy['requireApprovalFor']> = {
      ASSISTED: ['EXECUTE', 'RETRY', 'REASSIGN', 'REPLAN'],
      PLANNED: ['EXECUTE', 'RETRY', 'REASSIGN'],
      AUTONOMOUS: [],
    };
    return MissionPolicySchema.parse({
      autonomy,
      requireApprovalFor: input.requireApprovalFor ?? defaults[autonomy],
      allowExecution: true,
      allowReplanning: true,
      allowTaskCreation: true,
      allowTaskCancellation: true,
      maxIterations: 100,
      maxExecutions: 100,
      maxValidations: 100,
      maxRecoveries: 10,
      maxReplans: 10,
      stagnationThreshold: 5,
    });
  }

  private helpText(): string {
    return 'Controls: status | pause | resume | replan | blockers | report | history | verify | why <taskId> | approve <approvalId> | deny <approvalId> | help.';
  }
}
