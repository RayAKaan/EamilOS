import { randomUUID } from 'crypto';
import type { ResourceRef } from '../coordination/types.js';
import { CoordinationEngine } from '../coordination/CoordinationEngine.js';
import { MissionEngine } from '../mission/MissionEngine.js';
import { CandidateSelector } from './CandidateSelector.js';
import { ResourceGate } from './ResourceGate.js';
import { ExecutionStore } from './ExecutionStore.js';
import { ExecutionSupervisor } from './ExecutionSupervisor.js';
import { HarnessRegistry } from './HarnessRegistry.js';
import {
  getFailureRecoveryDecision,
} from './FailurePolicy.js';
import type {
  ExecutionCheckpoint,
  ExecutionFailure,
  ExecutionRecord,
  HarnessExecutionRequest,
  HarnessExecutionResult,
} from './types.js';

export interface ScheduleExecutionOptions {
  prompt?: string;
  /**
   * EAM-P08 CP-06 — rendered skill section for this attempt. Placed in the request context by the scheduler and
   * emitted by each adapter ahead of the task instruction.
   */
  assignedSkills?: string;
  workingDir?: string;
  timeoutMs?: number;
  preferredHarnessId?: string;
  readSet?: ResourceRef[];
  writeSet?: ResourceRef[];
  environment?: Record<string, string>;
  policy?: Record<string, unknown>;
  onOutput?: (harnessId: string, chunk: string) => void;
  /**
   * EAM-P04 CP-11 — when present, the resource router gates every dispatch. When absent, behaviour
   * is exactly Phase 03's, which is what keeps the inherited suite meaningful.
   */
  resourceGate?: ResourceGate;
  /**
   * EAM-P07 CP-08 — the workspace isolator.
   *
   * When present, every attempt is launched in its own Git worktree rather than in the mission's
   * shared directory. When absent, behaviour is exactly Phase 03's: one directory, no isolation.
   * That default keeps the inherited suite meaningful and makes the CP-08 counterfactual a real
   * configuration difference rather than a code edit.
   */
  workspaceIsolator?: import('../workspace/GitWorkspaceIsolator.js').GitWorkspaceIsolator;
  /**
   * The attempt identity this execution runs as (P07-D-21).
   *
   * Supplied by a caller that has already acquired an isolated workspace for this attempt, so the
   * scheduler can recognise the workspace as belonging to this attempt instead of creating a second
   * one. Omitted by callers that let the scheduler allocate the attempt itself.
   */
  attemptId?: string;
  /**
   * EAM-P07 CP-22 (P07-AC-322) — told of the attempt's identity the moment it exists.
   *
   * Exact cancellation ("cancel THIS task, leave the others running") needs the harness execution id,
   * which is generated here and previously never left the scheduler. Without this hook the only
   * cancellation reachable from outside was `MissionEngine.cancel()` — mission-wide, and therefore
   * unable to preserve unrelated execution.
   */
  onExecution?: (info: { taskId: string; harnessId: string; executionId: string; attempt: number }) => void;
}

export interface ScheduleExecutionResult {
  completed: boolean;
  validationRequired: boolean;
  attempts: number;
  finalResult: HarnessExecutionResult;
  executions: ExecutionRecord[];
}

export class ResourceAdmissionRefused extends Error {}

export class HarnessScheduler {
  private readonly selector = new CandidateSelector();
  private readonly supervisor = new ExecutionSupervisor();

  constructor(
    private readonly missions: MissionEngine,
    private readonly coordination: CoordinationEngine,
    private readonly registry: HarnessRegistry,
    private readonly store: ExecutionStore = new ExecutionStore(),
    /**
     * P07-AC-160 — the engineering memory authority, when one is configured.
     *
     * Optional so that a scheduler constructed without one behaves exactly as before: no memory is
     * retrieved and the prompt is unchanged. A scheduler that invented a memory store would be a second
     * authority for the same facts.
     */
    private readonly memory: { select(options: { missionId: string; workspaceId: string; taskId?: string }): { text: string } } | null = null,
  ) {}

  /** Begin a dispatch wave, so harness detection happens once for it (P07-D-18). */
  beginDetectionWave(): void {
    this.registry.beginWave();
  }

  async execute(
    missionId: string,
    taskId: string,
    options: ScheduleExecutionOptions = {},
  ): Promise<ScheduleExecutionResult> {
    const mission = this.missions.snapshot(missionId).mission;
    const initialTask = this.missions.snapshot(missionId).tasks.find((task) => task.id === taskId);

    if (!initialTask) throw new Error(`Task not found: ${taskId}`);
    if (!['READY', 'RECOVERABLE'].includes(initialTask.state)) {
      throw new Error(`Task ${taskId} is not executable from ${initialTask.state}`);
    }

    // One detection per dispatch WAVE, not one per execution (P07-D-18).
    const pin = mission.metadata?.requiredHarnessId;
    if (pin !== undefined) {
      if (typeof pin !== 'string' || !pin.trim() || !this.registry.get(pin)) {
        throw new Error(`No compatible harness: unknown required agent ${String(pin)}`);
      }
      await this.registry.refresh(pin);
    } else {
      await this.registry.refreshOncePerWave();
    }

    const excludedHarnesses = new Set<string>();
    const executions: ExecutionRecord[] = [];
    let checkpoint: ExecutionCheckpoint | undefined;
    let lastResult: HarnessExecutionResult | undefined;
    let retrySameHarness = false;
    let preferredHarness = options.preferredHarnessId;

    const maxAttempts = Math.max(1, initialTask.maxAttempts);
    // Respect attempts already consumed by a previous interrupted run. Without this, a fresh
    // scheduler call after recovery can re-dispatch beyond the durable budget (attempt > maxAttempts).
    const alreadyAttempted = Math.max(0, initialTask.attempt ?? 0);
    const remainingAttempts = Math.max(0, maxAttempts - alreadyAttempted);
    if (remainingAttempts === 0) {
      throw new Error(`Task ${taskId} has exhausted its attempt budget (${alreadyAttempted}/${maxAttempts})`);
    }

    for (let attempt = alreadyAttempted + 1; attempt <= maxAttempts; attempt += 1) {
      const task = this.missions.snapshot(missionId).tasks.find((candidate) => candidate.id === taskId)!;

      const discovered = this.registry.available().filter((h) => pin === undefined || h.id === pin);
      if (pin !== undefined && discovered.length === 0) {
        throw new Error(`No compatible harness: required agent ${pin} unavailable. Check installation and authentication.`);
      }
      let candidate: { harnessId: string; workerId: string } | null;

      if (options.resourceGate !== undefined && options.resourceGate.active) {
        // V.1 — the resource router decides what may run. The scheduler only dispatches.
        const gate = options.resourceGate.decide({
          task,
          harnesses: discovered,
          excludedHarnesses: retrySameHarness ? new Set<string>() : excludedHarnesses,
          preferredHarnessId: preferredHarness,
          retrySameHarness,
        });
        candidate = gate.harnessId === null ? null : { harnessId: gate.harnessId, workerId: 'routed' };
        if (gate.harnessId === null) {
          // A resource-policy refusal is a decision, not a compatibility accident, and the message
          // must say which one it was.
          throw new ResourceAdmissionRefused(`Resource policy refused to dispatch task ${taskId}: ${gate.reason}`);
        }
      } else {
        candidate = this.selector.select({
          task,
          harnesses: discovered,
          excludedHarnesses: retrySameHarness ? new Set<string>() : excludedHarnesses,
          preferredHarnessId: preferredHarness,
        });
      }

      if (candidate && pin !== undefined && candidate.harnessId !== pin) {
        throw new Error(`No compatible harness: routing did not authorize required agent ${pin}`);
      }
      if (!candidate) {
        if (lastResult) {
          return {
            completed: false,
            validationRequired: false,
            attempts: executions.length,
            finalResult: lastResult,
            executions,
          };
        }
        throw new Error(`No compatible harness is available for task ${taskId}`);
      }

      const adapter = this.registry.get(candidate.harnessId);
      if (!adapter) throw new Error(`Harness '${candidate.harnessId}' is not registered`);

      const executionId = `execution_${randomUUID()}`;
      // Announce the attempt before it runs, so a caller can cancel exactly this one.
      options.onExecution?.({ taskId, harnessId: candidate.harnessId, executionId, attempt });
      const owner = `execution:${executionId}`;
      const lease = this.missions.acquireLease(missionId, taskId, owner);
      let reservationId: string | undefined;
      /** Set when CP-08 isolation could not be established for this attempt. */
      let workspaceRefusal: import('../workspace/GitWorkspaceIsolator.js').WorkspaceRefusal | null = null;

      try {
        const resources = [
          ...(options.readSet ?? []),
          ...(options.writeSet ?? []),
        ];
        if (resources.length > 0) {
          const reservation = this.coordination.reserveTaskResources(
            missionId,
            taskId,
            candidate.harnessId,
            resources.map((resource) => `${resource.kind}:${resource.id}`),
          );
          reservationId = reservation.id;
        }

        this.missions.transitionTask(missionId, taskId, 'RUNNING');

        const now = new Date().toISOString();
        const record: ExecutionRecord = {
          executionId,
          missionId,
          taskId,
          harnessId: candidate.harnessId,
          nodeId: candidate.workerId,
          state: 'RUNNING',
          attempts: attempt,
          startedAt: now,
          updatedAt: now,
        };
        this.store.saveExecution(record);

        // --- EAM-P07 CP-08: give this attempt its OWN workspace. ------------------------------
        //
        // Previously this line handed `options.workingDir ?? mission.workingDir` to every attempt,
        // so two concurrent attempts on one mission wrote to the same files. Isolation is acquired
        // here, before the launch, and a refusal aborts the attempt rather than falling back to the
        // shared directory — falling back would silently reintroduce the collision.
        let workingDir = options.workingDir ?? mission.workingDir;
        let isolated: import('../workspace/GitWorkspaceIsolator.js').IsolatedWorkspace | null = null;
        const isolator = options.workspaceIsolator;
        // A caller may already OWN an isolated workspace for this attempt (P07-D-21).
        //
        // Competitive execution acquires one workspace per candidate up front, so that each
        // candidate's identity, branch and evidence are fixed before it runs. The scheduler used to
        // acquire unconditionally whenever an isolator was supplied, which silently replaced that
        // workspace with a fresh one keyed on its own execution id: the candidate worked in a
        // directory nobody was watching, and verification ran against an empty one. When the caller
        // supplies a directory AND the isolator already records a workspace for this attempt, that
        // workspace is authoritative and is reused rather than re-created.
        const callerOwnedWorkspace =
          isolator !== undefined && options.workingDir !== undefined
            ? isolator.inspect({ missionId, taskId, attemptId: options.attemptId ?? executionId, generation: attempt })
            : null;
        const reuseCallerWorkspace =
          callerOwnedWorkspace !== null &&
          callerOwnedWorkspace.recorded &&
          callerOwnedWorkspace.path === options.workingDir;
        if (isolator !== undefined && !reuseCallerWorkspace) {
          // ASYNC acquisition: `git worktree add` is a real process spawn, and running it
          // synchronously blocked the event loop for every concurrent attempt, serialising exactly
          // the setup that parallelism depends on (P07-D-17).
          const acquired = await isolator.acquireAsync({
            missionId,
            taskId,
            attemptId: executionId,
            generation: attempt,
          });
          if (!acquired.ok) {
            workspaceRefusal = acquired.refusal;
          } else {
            isolated = acquired.workspace;
            workingDir = acquired.workspace.path;
          }
        }

        if (workspaceRefusal !== null) {
          // Refuse the attempt. The task goes back to RECOVERABLE by the caller's failure policy;
          // what must not happen is running it unsafely in the shared directory.
          this.store.saveExecution({ ...record, state: 'FAILED' });
          // A complete result object, not a cast. `WORKSPACE` is not an `ExecutionFailure` member, so
          // it is reported as `PERMISSION_DENIED` — the attempt was not permitted to run — with the
          // workspace code kept verbatim in the message where it is actionable.
          lastResult = {
            executionId,
            missionId,
            taskId,
            harnessId: candidate.harnessId,
            nodeId: candidate.workerId,
            status: 'FAILED' as const,
            output: '',
            artifacts: [],
            fileChanges: [],
            evidence: [
              `workspace isolation refused (${workspaceRefusal.code}): ${workspaceRefusal.detail}`,
            ],
            error: {
              type: 'PERMISSION_DENIED' as const,
              message:
                `workspace isolation refused (${workspaceRefusal.code}): ${workspaceRefusal.detail}`,
              retryable: false,
              fallbackEligible: false,
            },
            metrics: { startedAt: new Date().toISOString() },
          };
          break;
        }

        // Retrieval is scoped to (mission, workspace, task); `select()` enforces that, so a record from
        // another mission is unreachable rather than filtered.
        const memoryText = this.memory === null
          ? ''
          : this.memory.select({ missionId, workspaceId: workingDir, taskId }).text;

        const request: HarnessExecutionRequest = {
          executionId,
          missionId,
          taskId,
          harnessId: candidate.harnessId,
          nodeId: candidate.workerId,
          workingDir,
          prompt: options.prompt ?? task.description,
          context: {
            missionGoal: mission.goal,
            taskObjective: task.description,
            acceptanceCriteria: task.acceptanceCriteria,
            relevantFiles: task.inputs.relevantFiles instanceof Array
              ? task.inputs.relevantFiles.filter((item): item is string => typeof item === 'string')
              : [],
            dependencies: task.dependencies,
            checkpoint,
            // P07-AC-160 / MD-013 §12 — prior engineering memory reaches the harness through the same
            // request as every other piece of context. Empty when nothing applies or no store is wired,
            // in which case the prompt is exactly what it was before this change.
            ...(memoryText.length === 0 ? {} : { engineeringMemory: memoryText }),
            // EAM-P08 CP-06 — assigned methodology travels with the request, not inside `prompt`, because the
            // adapter rebuilds `prompt` from context. See the schema comment in types.ts.
            ...(options.assignedSkills === undefined || options.assignedSkills.length === 0
              ? {}
              : { assignedSkills: options.assignedSkills }),
          },
          resources: {
            readSet: options.readSet ?? [],
            writeSet: options.writeSet ?? [],
          },
          timeoutMs: options.timeoutMs ?? 300_000,
          environment: options.environment ?? {},
          policy: options.policy ?? {},
        };

        const result = await this.supervisor.run(
          adapter,
          request,
          (chunk) => options.onOutput?.(candidate.harnessId, chunk),
        );

        lastResult = result;

        const failureForResult = result.error?.type ?? this.failureFromResult(result);
        if (result.status === 'COMPLETED') {
          this.registry.markSuccess(candidate.harnessId);
        } else if (failureForResult !== 'UNKNOWN') {
          const recoveryPreview = getFailureRecoveryDecision(failureForResult);
          if (!recoveryPreview.retrySameHarness) {
            this.registry.markFailure(
              candidate.harnessId,
              failureForResult === 'QUOTA_EXHAUSTED' ? 'QUOTA_EXHAUSTED' :
                failureForResult === 'AUTH_FAILED' || failureForResult === 'AUTH_REQUIRED' ? 'AUTH_FAILED' :
                  'UNAVAILABLE',
              failureForResult,
            );
          }
        }

        const finalState = result.status === 'COMPLETED'
          ? 'VALIDATING'
          : result.status === 'TIMED_OUT'
            ? 'RECOVERABLE'
            : result.status === 'QUOTA_EXHAUSTED'
              ? 'RECOVERABLE'
              : result.status === 'AUTH_FAILED'
                ? 'RECOVERABLE'
                : result.status === 'RECOVERABLE'
                  ? 'RECOVERABLE'
                  : 'FAILED';

        if (result.status === 'COMPLETED') {
          this.missions.updateTask(missionId, taskId, {
            outputs: { output: result.output ?? '' },
            artifacts: result.artifacts.map((artifact) => artifact.path),
            error: undefined,
          });
        } else {
          this.missions.updateTask(missionId, taskId, {
            error: result.error?.message ?? 'Harness execution failed',
          });
        }

        const updatedRecord: ExecutionRecord = {
          ...record,
          state: finalState,
          completedAt: result.metrics.completedAt,
          checkpointId: result.checkpoint?.id,
          failure: result.error?.type,
          result,
          updatedAt: new Date().toISOString(),
        };
        this.store.saveExecution(updatedRecord);
        executions.push(updatedRecord);

        if (result.status === 'COMPLETED') {
          /**
           * The AUTHORITATIVE transition is `finalState`, not a literal.
           *
           * This previously hardcoded 'VALIDATING' while `finalState` — computed above and recorded on the
           * execution record — independently said the same thing. Two sources of truth that happened to
           * agree, which is why the counterfactual (change `finalState` to 'COMPLETED') stayed GREEN: the
           * state the mission actually moved to came from the literal and was unaffected. A protection a
           * test cannot distinguish from its absence is not being tested.
           */
          this.missions.transitionTask(missionId, taskId, finalState);
          this.missions.releaseLease(missionId, lease.id);
          if (reservationId) {
            this.coordination.releaseReservation(missionId, reservationId);
            reservationId = undefined;
          }
          return {
            completed: false,
            validationRequired: true,
            attempts: executions.length,
            finalResult: result,
            executions,
          };
        }

        const failure = failureForResult;
        const recovery = getFailureRecoveryDecision(failure);

        if (recovery.checkpointBeforeRecovery) {
          checkpoint = this.syntheticCheckpoint(request, result, failure);
          this.store.saveCheckpoint(checkpoint);
        }

        if (recovery.requiresUser) {
          this.missions.transitionTask(missionId, taskId, 'ESCALATED');
          this.missions.releaseLease(missionId, lease.id);
          return {
            completed: false,
            validationRequired: false,
            attempts: executions.length,
            finalResult: result,
            executions,
          };
        }

        this.missions.transitionTask(missionId, taskId, 'RECOVERABLE');
        this.missions.releaseLease(missionId, lease.id);

        if (reservationId) {
          this.coordination.releaseReservation(missionId, reservationId);
          reservationId = undefined;
        }

        if (recovery.fallbackToAnotherHarness) {
          excludedHarnesses.add(candidate.harnessId);
        }

        retrySameHarness = recovery.retrySameHarness && !excludedHarnesses.has(candidate.harnessId);
        preferredHarness = retrySameHarness ? candidate.harnessId : undefined;
      } catch (error) {
        if (reservationId) {
          try { this.coordination.releaseReservation(missionId, reservationId); } catch { /* cleanup */ }
        }

        try {
          this.missions.releaseLease(missionId, lease.id);
        } catch {
          // The lease may already have expired or been released.
        }

        throw error;
      }
    }

    if (!lastResult) {
      throw new Error(`Task ${taskId} produced no execution result`);
    }

    return {
      completed: false,
      validationRequired: false,
      attempts: executions.length,
      finalResult: lastResult,
      executions,
    };
  }

  private syntheticCheckpoint(
    request: HarnessExecutionRequest,
    result: HarnessExecutionResult,
    failure: ExecutionFailure,
  ): ExecutionCheckpoint {
    return {
      id: `checkpoint_${randomUUID()}`,
      missionId: request.missionId,
      taskId: request.taskId,
      executionId: request.executionId,
      harnessId: request.harnessId,
      nodeId: request.nodeId,
      createdAt: new Date().toISOString(),
      progress: {
        completedSteps: [],
        remainingSteps: [request.context.taskObjective],
      },
      output: result.output ?? '',
      artifacts: result.artifacts,
      resumeContext: `Execution interrupted by ${failure}. Continue from the recorded output and artifacts without repeating completed work.`,
      metadata: {
        failure,
      },
    };
  }

  private failureFromResult(result: HarnessExecutionResult): ExecutionFailure {
    if (result.status === 'TIMED_OUT') return 'TIMEOUT';
    if (result.status === 'QUOTA_EXHAUSTED') return 'QUOTA_EXHAUSTED';
    if (result.status === 'AUTH_FAILED') return 'AUTH_FAILED';
    return 'UNKNOWN';
  }
}
