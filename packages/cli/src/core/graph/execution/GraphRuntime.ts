/**
 * Graph runtime — the production bridge from a pinned revision to real execution.
 *
 * ## The one rule this module exists to respect
 *
 * The graph does not execute anything. It compiles intent into the mission runtime and then *asks* the mission
 * runtime to run. Every process that starts is started by `MissionRuntimeDriver.execute` → `MissionTaskDispatcher`
 * → `HarnessScheduler` → a harness adapter, exactly as it was before Phase 08 existed.
 *
 * This is not a stylistic preference. EamilOS has already shipped mission-creation paths that never reached the
 * harness dispatcher, producing missions that looked started and did nothing. A graph runtime that launched
 * processes itself would recreate that defect one layer up, and would be far harder to notice because the graph
 * would show activity.
 *
 * ## Start is idempotent on purpose
 *
 * A `Start` request carries a key. The same key resolves to the same execution; a different key starts a different
 * one. Collapsing distinct requests is as much a bug as duplicating a repeated one, so the key — and only the key —
 * decides.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { GraphStore } from '../GraphStore.js';
import { GraphExecutionStore, type GraphExecutionRecord, type GraphExecutionState } from './GraphExecutionStore.js';
import { compileRevision, type ExecutionPlan } from '../GraphCompiler.js';
import { validateGraph } from '../GraphValidator.js';
import type { Diagnostic } from '../GraphValidator.js';
import { SkillStore } from '../skills/SkillStore.js';
import { resolveSkills, renderSkillSection, describeDelivery } from '../skills/SkillResolver.js';
import { MissionEngine } from '../../mission/MissionEngine.js';
import { MissionRuntimeDriver } from '../../runtime/MissionRuntimeDriver.js';
import { statePath } from '../../stateRoot.js';

export interface StartGraphOptions {
  readonly revisionId: string;
  /** Distinguishes repeated starts from distinct ones. Required: guessing an identity is how duplicates happen. */
  readonly idempotencyKey: string;
  readonly workspaceRoot: string;
  /** Passed to each attempt as its working directory when the node has no workspace policy of its own. */
  readonly workingDir?: string;
  readonly resourceGate?: import('../../execution/ResourceGate.js').ResourceGate;
  readonly maxPasses?: number;
  readonly timeoutMs?: number;
}

export interface StartResult {
  readonly accepted: boolean;
  readonly graphExecutionId: string;
  readonly missionId?: string;
  readonly planFingerprint?: string;
  readonly state: GraphExecutionState;
  /** Present on refusal: what stopped it, in actionable terms. */
  readonly refusal?: { readonly code: string; readonly reason: string; readonly detail: readonly string[] };
  /** True when this call returned an existing execution rather than creating one. */
  readonly idempotentReplay?: boolean;
}

export interface GraphRunSummary {
  readonly graphExecutionId: string;
  readonly missionId: string;
  readonly state: GraphExecutionState;
  readonly passes: number;
  readonly tasks: ReadonlyArray<{
    readonly nodeId: string;
    readonly taskId: string;
    readonly state: string;
    readonly harnessId?: string;
    readonly exitCode?: number;
    readonly durationMs?: number;
  }>;
  readonly blockedReason?: string;
  readonly skillDeliveries: Readonly<Record<string, string[]>>;
}

export interface GraphRuntimeOptions {
  readonly graphRoot?: string;
  /**
   * Harness registry used for dispatch.
   *
   * Injected so a caller composes the harness authority once and both the graph runtime and any other entry point
   * see the same adapters. Absent, the driver constructs its default registry — identical to pre-Phase-08
   * behaviour.
   */
  readonly harnessRegistry?: import('../../execution/HarnessRegistry.js').HarnessRegistry;
  readonly resourceGate?: import('../../execution/ResourceGate.js').ResourceGate;
  readonly executionRoot?: string;
  readonly skillRoot?: string;
  readonly missions?: MissionEngine;
}

export class GraphRuntime {
  private readonly graphs: GraphStore;
  private readonly executions: GraphExecutionStore;
  private readonly skills: SkillStore;
  private readonly missions: MissionEngine;
  private readonly harnessRegistry?: import('../../execution/HarnessRegistry.js').HarnessRegistry;
  /** Optional admission authority, forwarded to the driver when present. */
  private readonly resourceGate?: import('../../execution/ResourceGate.js').ResourceGate;

  constructor(options: GraphRuntimeOptions = {}) {
    this.graphs = new GraphStore(options.graphRoot === undefined ? {} : { root: options.graphRoot });
    this.executions = new GraphExecutionStore(
      options.executionRoot === undefined ? {} : { root: options.executionRoot },
    );
    this.skills = new SkillStore(options.skillRoot === undefined ? {} : { root: options.skillRoot });
    this.missions = options.missions ?? new MissionEngine();
    this.harnessRegistry = options.harnessRegistry;
    this.resourceGate = options.resourceGate;
  }

  /**
   * Validate the pinned revision, compile it, persist the mapping, and create the mission.
   *
   * Returns only after the execution record is durable. A caller that sees `accepted: true` can be certain the
   * revision, the plan and the mission agree — which is what makes recovery possible later.
   */
  async start(options: StartGraphOptions): Promise<StartResult> {
    if (options.idempotencyKey.trim().length === 0) {
      return {
        accepted: false,
        graphExecutionId: '',
        state: 'FAILED',
        refusal: {
          code: 'missing_idempotency_key',
          reason: 'an idempotency key is required so a repeated start cannot duplicate a mission',
          detail: [],
        },
      };
    }

    // 1. Idempotent replay.
    const existing = this.executions.findByIdempotencyKey(options.idempotencyKey);
    if (existing !== undefined) {
      return {
        accepted: true,
        graphExecutionId: existing.id,
        missionId: existing.missionId,
        planFingerprint: existing.planFingerprint,
        state: existing.state,
        idempotentReplay: true,
      };
    }

    // 2. Load and verify the pinned revision. Never compile the editable draft.
    let revision;
    try {
      revision = this.graphs.loadRevision(options.revisionId);
    } catch (error) {
      return {
        accepted: false,
        graphExecutionId: '',
        state: 'FAILED',
        refusal: {
          code: 'revision_unavailable',
          reason: `graph revision ${options.revisionId} could not be loaded`,
          detail: [error instanceof Error ? error.message : String(error)],
        },
      };
    }

    // 3. Compile. A graph that does not validate has no plan.
    let plan: ExecutionPlan;
    try {
      // Validate first: aggregation and ordering are compile concerns, but "is this graph legal" belongs to the
      // validator, and its diagnostics are what an author can act on.
      const validation = validateGraph(revision.document);
      if (!validation.valid) {
        return {
          accepted: false,
          graphExecutionId: '',
          state: 'FAILED',
          refusal: {
            code: 'validation_failed',
            reason: `graph revision ${revision.id.slice(0, 16)}… does not validate, so it cannot be compiled`,
            detail: validation.diagnostics
              .filter((d: Diagnostic) => d.severity === 'error')
              .map((d: Diagnostic) => `${d.code} @ ${d.nodeId ?? '<graph>'}: ${d.message}${d.corrective === undefined ? '' : ` — ${d.corrective}`}`),
          },
        };
      }
      plan = compileRevision(revision);
    } catch (error) {
      const diagnostics =
        error !== null && typeof error === 'object' && 'diagnostics' in error
          ? (error as { diagnostics: Array<{ code: string; message: string; corrective?: string }> }).diagnostics
          : [];
      return {
        accepted: false,
        graphExecutionId: '',
        state: 'FAILED',
        refusal: {
          code: 'compile_failed',
          reason: error instanceof Error ? error.message : String(error),
          detail: diagnostics.map((d) => `${d.code}: ${d.message}${d.corrective === undefined ? '' : ` — ${d.corrective}`}`),
        },
      };
    }

    // 4. Resolve every required skill BEFORE creating anything. A graph whose skills cannot be delivered must not
    //    produce a mission that then fails node by node.
    const pins = plan.tasks.flatMap((task) =>
      task.skills.map((binding) => ({
        nodeId: task.nodeId,
        skillId: binding.skillId,
        revision: binding.revision,
        activation: binding.activation,
      })),
    );
    const blocking: string[] = [];
    for (const task of plan.tasks) {
      const resolution = resolveSkills(task.skills, this.skills);
      if (!resolution.ok) {
        blocking.push(`${task.name}: ${resolution.detail.join('; ')}`);
      }
    }
    if (blocking.length > 0) {
      return {
        accepted: false,
        graphExecutionId: '',
        state: 'FAILED',
        refusal: {
          code: 'required_skill_unresolved',
          reason: 'the graph pins skills that cannot be resolved, so it must not start',
          detail: blocking,
        },
      };
    }

    // 5. Create the mission and its tasks through the existing mission runtime.
    const mission = this.missions.createMission({
      goal: `graph:${revision.document.name}`,
      workingDir: options.workspaceRoot,
      metadata: { graphId: revision.graphId, revisionId: revision.id, planFingerprint: plan.fingerprint },
    });

    const nodeToTask: Record<string, string> = {};
    const taskToNode: Record<string, string> = {};

    // Tasks are added in dependency order so every dependency already exists when it is referenced.
    for (const taskId of plan.order) {
      const compiled = plan.tasks.find((t) => t.nodeId === taskId);
      if (compiled === undefined) continue;
      const created = this.missions.addTask(mission.id, {
        title: compiled.title,
        description: compiled.description,
        dependencies: [...compiled.dependencies],
        ...(compiled.requiredCapabilities.length === 0
          ? {}
          : { requiredCapabilities: [...compiled.requiredCapabilities] }),
        acceptanceCriteria: [...compiled.acceptanceCriteria],
        maxAttempts: compiled.maxAttempts,
        // Plan-derived ids make recompiling idempotent at the mission layer too.
        id: compiled.taskId,
        idempotencyKey: `${options.idempotencyKey}:${compiled.nodeId}`,
      });
      nodeToTask[compiled.nodeId] = created.id;
      taskToNode[created.id] = compiled.nodeId;
    }

    // 6. Persist the mapping BEFORE execution. Recovery reads this, not the current draft.
    const id = `gexec_${randomUUID()}`;
    const now = new Date().toISOString();
    const record: GraphExecutionRecord = {
      id,
      graphId: revision.graphId,
      revisionId: revision.id,
      planFingerprint: plan.fingerprint,
      missionId: mission.id,
      nodeToTask,
      taskToNode,
      skillPins: pins,
      approvalRequired: plan.tasks.some((t) => t.nodeType === 'human.approval'),
      createdAt: now,
      updatedAt: now,
      state: 'ACCEPTED',
      idempotencyKey: options.idempotencyKey,
    };
    this.executions.save(record);

    return {
      accepted: true,
      graphExecutionId: id,
      missionId: mission.id,
      planFingerprint: plan.fingerprint,
      state: 'ACCEPTED',
    };
  }

  /**
   * Drive an accepted execution through the mission runtime until it is idle or complete.
   *
   * The prompt for each attempt is built here — with the node's resolved skills — and handed to the driver, which
   * passes it to the scheduler, which passes it to the harness. Skill delivery therefore happens on the same path
   * as every other prompt, not on a parallel one.
   */
  async run(graphExecutionId: string, options: { maxPasses?: number; timeoutMs?: number; workingDir?: string } = {}): Promise<GraphRunSummary> {
    const record = this.executions.require(graphExecutionId);
    const revision = this.graphs.loadRevision(record.revisionId);
    const plan = compileRevision(revision);

    this.executions.update(record.id, { state: 'RUNNING', reason: 'driven by graph runtime' });

    const deliveries: Record<string, string[]> = {};
    let passes = 0;
    let blockedReason: string | undefined;

    const driver = MissionRuntimeDriver.create(
      this.missions,
      this.harnessRegistry,
      // No resource gate or worker registry by default: the graph must not silently impose admission policy that
      // the rest of the product does not. A caller that has one passes it.
      this.resourceGate === undefined ? {} : { resourceGate: this.resourceGate },
    );

    /**
     * Compose each attempt's prompt from its node's pinned skills.
     *
     * The driver calls this at dispatch time, so the prompt reaches the harness through `HarnessScheduler` —
     * the same path every other prompt takes. Skill delivery is not a second mechanism beside execution; it is
     * part of the execution.
     */
    const prompts = new Map<string, string>();
    const skillSections = new Map<string, string>();
    for (const compiled of plan.tasks) {
      const resolution = resolveSkills(compiled.skills, this.skills);
      if (!resolution.ok) {
        blockedReason = `${compiled.name}: ${resolution.reason} (${resolution.detail.join('; ')})`;
        continue;
      }
      deliveries[compiled.name] = describeDelivery(resolution.skills);
      const section = renderSkillSection(resolution.skills);
      const taskId = record.nodeToTask[compiled.nodeId];
      if (taskId === undefined) continue;
      // The adapter composes the final prompt from context, so the skill section travels in the request context
      // (`assignedSkills`) while `prompt` carries only the node's own instruction. Sending the section in both
      // would duplicate it.
      prompts.set(taskId, compiled.description);
      if (section.length > 0) skillSections.set(taskId, section);
    }

    if (blockedReason !== undefined) {
      this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
      return {
        graphExecutionId: record.id,
        missionId: record.missionId,
        state: 'BLOCKED',
        passes: 0,
        tasks: [],
        blockedReason,
        skillDeliveries: deliveries,
      };
    }

    driver.promptFor = (taskId) => prompts.get(taskId);
    driver.assignedSkillsFor = (taskId) => skillSections.get(taskId);

    // One pass = dispatch everything currently ready, then re-check. Bounded so a control-flow bug cannot spin.
    const maxPasses = options.maxPasses ?? 20;
    let lastReadySignature = '';
    for (let pass = 0; pass < maxPasses; pass += 1) {
      const ready = this.missions.readyTasks(record.missionId);
      if (ready.length === 0) break;

      /**
       * No-progress guard.
       *
       * When no harness can take a task, the task legitimately stays READY. Re-dispatching it changes nothing, so
       * an unbounded loop would burn every pass and report a timeout-shaped failure instead of the actual cause.
       * Observable progress means the ready set changed; if it did not, stop and say so.
       */
      const signature = ready.map((t) => t.id).sort().join('|');
      if (signature === lastReadySignature) {
        blockedReason = `${ready.length} task(s) remain READY but no eligible harness accepted them`;
        break;
      }
      lastReadySignature = signature;
      passes += 1;

      let stopThisPass = false;
      for (const task of ready) {
        // Skip tasks that are not graph nodes (there should be none, but a mismatch must not crash the run).
        const nodeId = record.taskToNode[task.id];
        if (nodeId === undefined) continue;

        const compiled = plan.tasks.find((t) => t.nodeId === nodeId);
        if (compiled === undefined) continue;

        // The prompt — including this node's resolved skills — is supplied by `driver.promptFor` above, so the
        // harness receives it through the ordinary scheduler path.
        const execution = await driver.execute(record.missionId, task.id);

        /**
         * Do not validate work that did not run.
         *
         * When no harness can take the task, `execute()` returns without moving it, and the task is still READY.
         * Validation then checks the acceptance criteria against the mission workspace — where a criterion like
         * `dir_exists:.` passes trivially — and the runtime would record COMPLETED for a node that never
         * executed. That is the exact defect this codebase has been bitten by before (a record that says work
         * happened while nothing happened), so execution failure stops the pass here.
         */
        if (execution.blockedOnHarness === true || execution.blockedReason !== undefined || execution.status === 'FAILED') {
          blockedReason = `${compiled.name}: ${execution.blockedReason ?? `execution reported ${execution.status}`}`;
          stopThisPass = true;
          break;
        }

        /**
         * Execute, then validate.
         *
         * `execute()` deliberately stops at VALIDATING: a harness reporting success is an input to verification,
         * not a verdict. Nothing downstream can move while the task sits there, so the graph runtime — like the
         * RuntimeController — must close the loop itself. Skipping this produced a graph that ran a node and
         * then stalled with every dependent PENDING, which looks like slow progress rather than a bug.
         */
        const validation = await driver.validate(record.missionId, task.id, execution);
        if (!validation.passed) {
          const failedChecks = validation.checks.filter((c) => !c.passed).map((c) => `${c.name}${c.details === undefined ? '' : `: ${c.details}`}`);
          blockedReason = `${compiled.name}: validation did not pass (${failedChecks.join('; ') || 'no checks reported'})`;
          stopThisPass = true;
          break;
        }

        // `driver.execute` never marks COMPLETED; validation is the only path there. We therefore only report what
        // actually happened to the task's own state.
      }
      if (stopThisPass) break;
    }

    const snapshot = this.missions.snapshot(record.missionId);
    const tasks = snapshot.tasks.map((task) => ({
      nodeId: record.taskToNode[task.id] ?? task.id,
      taskId: task.id,
      state: task.state,
    }));

    const allComplete = tasks.length > 0 && tasks.every((t) => t.state === 'COMPLETED');
    const anyFailed = tasks.some((t) => t.state === 'FAILED');
    const state: GraphExecutionState = allComplete
      ? 'VERIFIED_COMPLETE'
      : anyFailed
        ? 'FAILED'
        : blockedReason !== undefined
          ? 'BLOCKED'
          : 'WAITING';

    this.executions.update(record.id, {
      state,
      ...(blockedReason === undefined ? {} : { reason: blockedReason }),
    });

    return {
      graphExecutionId: record.id,
      missionId: record.missionId,
      state,
      passes,
      tasks,
      ...(blockedReason === undefined ? {} : { blockedReason }),
      skillDeliveries: deliveries,
    };
  }

  get(graphExecutionId: string): GraphExecutionRecord | undefined {
    return this.executions.get(graphExecutionId);
  }

  list(): GraphExecutionRecord[] {
    return this.executions.list();
  }
}
