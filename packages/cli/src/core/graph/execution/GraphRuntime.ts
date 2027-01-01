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
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { GraphStore } from '../GraphStore.js';
import { GraphExecutionStore, type ExpansionRecord, type GraphExecutionRecord, type GraphExecutionState } from './GraphExecutionStore.js';
import { compileRevision, type CompiledTask, type ExecutionPlan } from '../GraphCompiler.js';
import { validateGraph } from '../GraphValidator.js';
import type { Diagnostic } from '../GraphValidator.js';
import { SkillStore } from '../skills/SkillStore.js';
import { resolveSkills, renderSkillSection, describeDelivery, materializeSkillPackage } from '../skills/SkillResolver.js';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { MissionEngine } from '../../mission/MissionEngine.js';
import { MissionRuntimeDriver } from '../../runtime/MissionRuntimeDriver.js';
import { evaluate, evaluateCondition, parseExpression } from '../expression.js';
import { canonicalJson, sha256 } from '../types.js';
import { AcceptanceVerifier } from '../../verification/AcceptanceVerifier.js';
import { admitArtifact, materializeArtifactContent, sha256OfFile } from '../../integration/ArtifactAdmission.js';
import { getTerminalSessionManager } from '../../terminal/TerminalSessionManager.js';
import { ApprovalController } from '../../approvals/ApprovalController.js';
import { SqliteApprovalStore, type ApprovalStore } from '../../approvals/ApprovalStore.js';
import { statePath } from '../../stateRoot.js';
import { dirname, join } from 'node:path';

const ELEVATED_INTERPRETERS = new Set([
  'sh', 'bash', 'dash', 'zsh', 'fish', 'ksh', 'csh', 'tcsh',
  'cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe',
  'python', 'python2', 'python3', 'python.exe', 'python3.exe', 'node', 'node.exe',
  'deno', 'bun', 'ruby', 'perl', 'php', 'lua', 'rscript', 'julia', 'java', 'jshell',
]);

function requiresElevatedCommandConsent(executable: string): boolean {
  const leaf = executable.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? executable.toLowerCase();
  return ELEVATED_INTERPRETERS.has(leaf) || /^python(?:3?\.\d+)?(?:\.exe)?$/.test(leaf);
}

export interface StartGraphOptions {
  readonly revisionId: string;
  /** Distinguishes repeated starts from distinct ones. Required: guessing an identity is how duplicates happen. */
  readonly idempotencyKey: string;
  readonly workspaceRoot: string;
  readonly inputs?: Readonly<Record<string, unknown>>;
  readonly resourcePolicy?: Readonly<Record<string, unknown>>;
  readonly permissions?: readonly string[];
  readonly executionConstraints?: Readonly<Record<string, unknown>>;
  /** Passed to each attempt as its working directory when the node has no workspace policy of its own. */
  readonly workingDir?: string;
  readonly resourceGate?: import('../../execution/ResourceGate.js').ResourceGate;
  readonly maxPasses?: number;
  readonly timeoutMs?: number;
  /** Internal pinned-child lineage; ordinary callers should not set these. */
  readonly parentExecutionId?: string;
  readonly invocationNodeId?: string;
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
  readonly waitingReason?: string;
  readonly waitingNodeId?: string;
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
  readonly approvalStore?: ApprovalStore;
  readonly workspaceIsolator?: import('../../workspace/GitWorkspaceIsolator.js').GitWorkspaceIsolator;
}

export class GraphRuntime {
  private readonly graphs: GraphStore;
  private readonly executions: GraphExecutionStore;
  private readonly skills: SkillStore;
  private readonly missions: MissionEngine;
  private readonly harnessRegistry?: import('../../execution/HarnessRegistry.js').HarnessRegistry;
  /** Optional admission authority, forwarded to the driver when present. */
  private readonly resourceGate?: import('../../execution/ResourceGate.js').ResourceGate;
  private readonly approvalStore: ApprovalStore;
  private readonly approvalController: ApprovalController;
  private readonly workspaceIsolator?: import('../../workspace/GitWorkspaceIsolator.js').GitWorkspaceIsolator;
  private readonly activeDrivers = new Map<string, MissionRuntimeDriver>();

  constructor(options: GraphRuntimeOptions = {}) {
    this.graphs = new GraphStore(options.graphRoot === undefined ? {} : { root: options.graphRoot });
    this.executions = new GraphExecutionStore(
      options.executionRoot === undefined ? {} : { root: options.executionRoot },
    );
    this.skills = new SkillStore(options.skillRoot === undefined ? {} : { root: options.skillRoot });
    this.missions = options.missions ?? new MissionEngine();
    this.harnessRegistry = options.harnessRegistry;
    this.resourceGate = options.resourceGate;
    const approvalPath = statePath('approvals.sqlite');
    mkdirSync(dirname(approvalPath), { recursive: true });
    this.approvalStore = options.approvalStore ?? new SqliteApprovalStore({ filename: approvalPath });
    this.approvalController = new ApprovalController({ store: this.approvalStore });
    this.workspaceIsolator = options.workspaceIsolator;
  }

  private replayResult(existing: GraphExecutionRecord, requestFingerprint: string): StartResult {
    if (existing.requestFingerprint !== requestFingerprint) {
      return {
        accepted: false,
        graphExecutionId: existing.id,
        missionId: existing.missionId,
        planFingerprint: existing.planFingerprint,
        state: existing.state,
        refusal: {
          code: 'idempotency_conflict',
          reason: 'this idempotency key is already bound to a different normalized execution request',
          detail: [`existing=${existing.requestFingerprint}`, `requested=${requestFingerprint}`],
        },
      };
    }
    return {
      accepted: true,
      graphExecutionId: existing.id,
      missionId: existing.missionId,
      planFingerprint: existing.planFingerprint,
      state: existing.state,
      idempotentReplay: true,
    };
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

    const cap = options.resourcePolicy?.maxConcurrentTasks;
    if (cap !== undefined && (typeof cap !== 'number' || !Number.isSafeInteger(cap) || cap < 1)) {
      return {
        accepted: false, graphExecutionId: '', state: 'FAILED',
        refusal: { code: 'invalid_resource_policy', reason: 'maxConcurrentTasks must be a positive safe integer', detail: [] },
      };
    }
    const normalizedKey = options.idempotencyKey.trim();
    const requestFingerprint = sha256(canonicalJson({
      revisionId: options.revisionId,
      workspaceRoot: resolve(options.workspaceRoot),
      workingDir: options.workingDir === undefined ? undefined : resolve(options.workingDir),
      inputs: options.inputs ?? {},
      resourcePolicy: options.resourcePolicy ?? {},
      permissions: [...(options.permissions ?? [])].sort(),
      executionConstraints: options.executionConstraints ?? {},
      maxPasses: options.maxPasses ?? 20,
      timeoutMs: options.timeoutMs ?? null,
      parentExecutionId: options.parentExecutionId ?? null,
      invocationNodeId: options.invocationNodeId ?? null,
    }));

    // A same-process concurrent call may arrive after the first synchronous transaction has published its record
    // but before its `finally` releases the filesystem lock. Replay directly in that case instead of blocking the
    // Node event loop that must release the lock.
    const alreadyCommitted = this.executions.findByIdempotencyKey(normalizedKey);
    if (alreadyCommitted !== undefined) return this.replayResult(alreadyCommitted, requestFingerprint);

    const releaseKey = this.executions.acquireIdempotencyLock(normalizedKey);
    try {
      return await this.startWithIdentity(options, normalizedKey, requestFingerprint);
    } finally {
      releaseKey();
    }
  }

  private async startWithIdentity(
    options: StartGraphOptions,
    normalizedKey: string,
    requestFingerprint: string,
  ): Promise<StartResult> {
    // 1. An idempotency key is bound to one normalized request. It cannot silently authorize a different
    // workspace, input, policy, permission or constraint set.
    const existing = this.executions.findByIdempotencyKey(normalizedKey);
    if (existing !== undefined) return this.replayResult(existing, requestFingerprint);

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
      metadata: { graphId: revision.graphId, revisionId: revision.id, planFingerprint: plan.fingerprint, requestFingerprint },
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
        ...(compiled.nodeType === 'control.join' && ['all_settled', 'required_subset'].includes(String(compiled.configuration.mode))
          ? { dependencyPolicy: 'all_settled' as const }
          : {}),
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
      requestFingerprint,
      inputs: options.inputs ?? {},
      permissions: [...new Set(options.permissions ?? [])].sort(),
      authorizedCommandInvocations: plan.tasks.flatMap((task) => {
        if (task.nodeType !== 'command.run' || typeof task.configuration.command !== 'string'
          || !(options.permissions ?? []).includes(`command.run:${task.configuration.command}`)
          || (requiresElevatedCommandConsent(task.configuration.command)
            && !(options.permissions ?? []).includes(`command.run:elevated:${task.configuration.command}`))) return [];
        const args = Array.isArray(task.configuration.args) ? task.configuration.args : [];
        if (args.some((arg) => typeof arg !== 'string')) return [];
        return [{ nodeId: task.nodeId, executable: task.configuration.command, argumentFingerprint: sha256(canonicalJson(args)) }];
      }),
      missionId: mission.id,
      ...(options.parentExecutionId === undefined ? {} : { parentExecutionId: options.parentExecutionId }),
      ...(options.invocationNodeId === undefined ? {} : { invocationNodeId: options.invocationNodeId }),
      nodeToTask,
      taskToNode,
      skillPins: pins,
      branchDecisions: [],
      resumedNodeIds: [],
      approvalRequired: plan.tasks.some((t) => t.nodeType === 'human.approval'),
      createdAt: now,
      updatedAt: now,
      state: 'ACCEPTED',
      idempotencyKey: normalizedKey,
      ...(options.resourcePolicy === undefined ? {} : { resourcePolicy: options.resourcePolicy }),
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

  private skipUnselectedTasks(
    executionId: string,
    missionId: string,
    document: import('../types.js').GraphDocument,
    plan: ExecutionPlan,
    taskToNode: Readonly<Record<string, string>>,
  ): void {
    let changed = true;
    while (changed) {
      changed = false;
      const snapshot = this.missions.snapshot(missionId);
      const execution = this.executions.require(executionId);
      for (const task of snapshot.tasks) {
        if (!['PENDING', 'READY'].includes(task.state)) continue;
        const nodeId = taskToNode[task.id];
        const compiled = plan.tasks.find((candidate) => candidate.nodeId === nodeId);
        if (nodeId === undefined || compiled === undefined || compiled.nodeType === 'control.join') continue;
        const inbound = document.edges.filter((edge) => edge.to.nodeId === nodeId);
        let skipReason: string | undefined;
        for (const edge of inbound) {
          const sourceTaskId = execution.nodeToTask[edge.from.nodeId];
          const sourceTask = snapshot.tasks.find((candidate) => candidate.id === sourceTaskId);
          const sourceNode = document.nodes.find((node) => node.id === edge.from.nodeId);
          if (sourceNode?.type === 'control.condition' && sourceTask?.state === 'COMPLETED' && ['true', 'false'].includes(edge.from.port)) {
            const decision = execution.branchDecisions.find((entry) => entry.conditionNodeId === edge.from.nodeId);
            if (decision !== undefined && edge.from.port !== decision.selectedPort) {
              skipReason = `unselected ${edge.from.port} branch; condition ${edge.from.nodeId} selected ${decision.selectedPort}`;
              break;
            }
          }
          if (sourceTask?.state === 'SKIPPED') {
            skipReason = `predecessor ${edge.from.nodeId} was skipped`;
            break;
          }
        }
        if (skipReason !== undefined) {
          this.missions.updateTask(missionId, task.id, { error: `SKIPPED: ${skipReason}` });
          this.missions.transitionTask(missionId, task.id, 'SKIPPED');
          changed = true;
        }
      }
    }
  }

  /**
   * Drive an accepted execution through the mission runtime until it is idle or complete.
   *
   * The prompt for each attempt is built here — with the node's resolved skills — and handed to the driver, which
   * passes it to the scheduler, which passes it to the harness. Skill delivery therefore happens on the same path
   * as every other prompt, not on a parallel one.
   */
  private reconcileExpansions(graphExecutionId: string): string | undefined {
    const record = this.executions.require(graphExecutionId);
    for (const expansion of record.expansions ?? []) {
      const snapshot = this.missions.snapshot(record.missionId);
      const parent = snapshot.tasks.find((task) => task.id === expansion.parentTaskId);
      if (!parent || !['CLAIMED', 'RUNNING'].includes(parent.state)) continue;
      const children = expansion.instances.map((instance) => snapshot.tasks.find((task) => task.id === instance.taskId));
      if (children.some((child) => child === undefined)) continue;
      const actual = children as NonNullable<typeof children[number]>[];
      const failed = actual.find((child) => ['FAILED', 'BLOCKED', 'ESCALATED', 'CANCELLED'].includes(child.state));
      if (failed) {
        if (parent.state === 'CLAIMED') this.missions.transitionTask(record.missionId, parent.id, 'RUNNING');
        this.missions.updateTask(record.missionId, parent.id, { error: `fan-out instance ${failed.id} settled as ${failed.state}` });
        this.missions.transitionTask(record.missionId, parent.id, 'BLOCKED');
        const reason = `fan-out ${expansion.fanoutNodeId} has unsuccessful instance ${failed.id} (${failed.state}: ${failed.error ?? 'no task error detail'})`;
        this.executions.update(record.id, { state: 'BLOCKED', reason });
        return reason;
      }
      if (actual.every((child) => child.state === 'COMPLETED')) {
        const results = expansion.instances.map((instance, index) => ({
          itemKey: instance.itemKey,
          item: instance.item,
          runtimeNodeId: instance.runtimeNodeId,
          taskId: instance.taskId,
          result: actual[index]?.outputs.result ?? actual[index]?.outputs,
        }));
        this.missions.updateTask(record.missionId, parent.id, { outputs: { results } });
        if (parent.state === 'CLAIMED') this.missions.transitionTask(record.missionId, parent.id, 'RUNNING');
        this.missions.transitionTask(record.missionId, parent.id, 'VALIDATING');
        this.missions.transitionTask(record.missionId, parent.id, 'COMPLETED');
      }
    }
    return undefined;
  }

  async run(graphExecutionId: string, options: { maxPasses?: number; maxConcurrency?: number; timeoutMs?: number; workingDir?: string } = {}): Promise<GraphRunSummary> {
    const record = this.executions.require(graphExecutionId);
    const revision = this.graphs.loadRevision(record.revisionId);
    const plan = compileRevision(revision);

    this.executions.update(record.id, { state: 'RUNNING', reason: 'driven by graph runtime' });

    const inherited = record.resourcePolicy?.maxConcurrentTasks;
    const policyCap = typeof inherited === 'number' && Number.isSafeInteger(inherited) && inherited > 0 ? inherited : 64;
    const deliveries: Record<string, string[]> = {};
    const stagedSkillRoots: string[] = [];
    let passes = 0;
    let blockedReason: string | undefined;
    let waitingReason: string | undefined;
    let waitingNodeId: string | undefined;

    const driver = MissionRuntimeDriver.create(
      this.missions,
      this.harnessRegistry,
      // No resource gate or worker registry by default: the graph must not silently impose admission policy that
      // the rest of the product does not. A caller that has one passes it.
      this.resourceGate === undefined ? {} : { resourceGate: this.resourceGate },
    );
    if (this.workspaceIsolator) driver.attachWorkspaceIsolator(this.workspaceIsolator);
    this.activeDrivers.set(record.id, driver);

    // Reconcile persisted in-flight mission attempts before deriving graph readiness. Recovery is owned
    // by MissionRuntimeDriver/MissionEngine; a graph restart must never treat a stale RUNNING parent as
    // completed or dispatch around it. Only interrupted CLAIMED/RUNNING/RECOVERABLE work is requeued.
    const recovery = await driver.recover(record.missionId!);
    if (!recovery.recovered) {
      const reason = recovery.message ?? 'mission recovery refused';
      this.executions.update(record.id, { state: 'BLOCKED', reason });
      this.activeDrivers.delete(record.id);
      return { graphExecutionId: record.id, missionId: record.missionId!, state: 'BLOCKED', passes: 0, tasks: this.missions.snapshot(record.missionId!).tasks.map((task) => ({ nodeId: record.taskToNode[task.id] ?? task.parentTaskId ?? task.id, taskId: task.id, state: task.state })), skillDeliveries: {}, blockedReason: reason };
    }

    /**
     * Compose each attempt's prompt from its node's pinned skills.
     *
     * The driver calls this at dispatch time, so the prompt reaches the harness through `HarnessScheduler` —
     * the same path every other prompt takes. Skill delivery is not a second mechanism beside execution; it is
     * part of the execution.
     */
    const prompts = new Map<string, string>();
    const skillSections = new Map<string, string>();
    try {
      for (const compiled of plan.tasks) {
      const resolution = resolveSkills(compiled.skills, this.skills);
      if (!resolution.ok) {
        blockedReason = `${compiled.name}: ${resolution.reason} (${resolution.detail.join('; ')})`;
        continue;
      }
      deliveries[compiled.name] = describeDelivery(resolution.skills);
      let section = renderSkillSection(resolution.skills);
      if ((compiled.executionMode === 'harness' || compiled.nodeType === 'parallel.fanout') && resolution.skills.length > 0) {
        try {
          const materialized = materializeSkillPackage(resolution.skills, this.skills);
          stagedSkillRoots.push(materialized.root);
          const paths = Object.entries(materialized.directories)
            .map(([identity, path]) => `  - ${identity}: ${path}`)
            .join('\n');
          section = `${section}\n\nPinned skill packages materialized for this attempt (read-only inputs):\n${paths}`;
        } catch (error) {
          blockedReason = `${compiled.name}: skill package could not be materialized: ${error instanceof Error ? error.message : String(error)}`;
          continue;
        }
      }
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
      const expansionFailure = this.reconcileExpansions(record.id);
      if (expansionFailure !== undefined) { blockedReason = expansionFailure; break; }
      this.skipUnselectedTasks(record.id, record.missionId, revision.document, plan, record.taskToNode);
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

      // Independent harness nodes in one ready wave may overlap, but all launches still pass through the
      // same MissionRuntimeDriver → MissionTaskDispatcher → HarnessScheduler and its admission authorities.
      // The default remains serial; callers must explicitly opt into bounded parallelism.
      const globalConcurrencyLimit = Math.max(1, Math.min(policyCap, 64, Math.floor(options.maxConcurrency ?? 1)));
      const harnessReady = ready.filter((candidate) => {
        const current = this.executions.require(record.id);
        const instance = (current.expansions ?? []).flatMap((expansion) => expansion.instances).find((item) => item.taskId === candidate.id);
        const nodeId = record.taskToNode[candidate.id] ?? instance?.runtimeNodeId;
        return instance !== undefined || plan.tasks.some((compiled) => compiled.nodeId === nodeId && compiled.executionMode === 'harness');
      });
      const expansionCap = harnessReady.length === 0 ? globalConcurrencyLimit : Math.min(...harnessReady.map((candidate) => {
        const current = this.executions.require(record.id);
        return (current.expansions ?? []).find((expansion) => expansion.instances.some((item) => item.taskId === candidate.id))?.maxConcurrency ?? globalConcurrencyLimit;
      }));
      const waveIsExplicitFanout = harnessReady.length === ready.length && harnessReady.length > 0 && harnessReady.every((candidate) =>
        this.executions.require(record.id).expansions?.some((expansion) => expansion.instances.some((instance) => instance.taskId === candidate.id)) === true);
      const requestedConcurrency = options.maxConcurrency === undefined && waveIsExplicitFanout ? expansionCap : globalConcurrencyLimit;
      // Only prelaunch when the entire ready wave consists of independently eligible harness nodes. A
      // deterministic/runtime refusal must not occur after we have already launched a sibling process.
      const maxConcurrency = harnessReady.length === ready.length ? Math.min(policyCap, requestedConcurrency, expansionCap) : 1;
      const prefetchedExecutions = new Map<string, Awaited<ReturnType<typeof driver.execute>>>();
      for (let offset = 0; offset < harnessReady.length; offset += maxConcurrency) {
        const wave = harnessReady.slice(offset, offset + maxConcurrency);
        const results = await Promise.all(wave.map(async (candidate) => ({
          taskId: candidate.id,
          execution: await driver.execute(record.missionId, candidate.id),
        })));
        for (const result of results) prefetchedExecutions.set(result.taskId, result.execution);
      }

      let stopThisPass = false;
      let continueScheduling = false;
      for (const task of ready) {
        const currentRecord = this.executions.require(record.id);
        const dynamicInstance = (currentRecord.expansions ?? []).flatMap((expansion) => expansion.instances).find((item) => item.taskId === task.id);
        // Skip tasks that are not graph nodes or persisted fan-out instances.
        const nodeId = record.taskToNode[task.id] ?? dynamicInstance?.runtimeNodeId;
        if (nodeId === undefined) continue;

        const staticCompiled = plan.tasks.find((candidate) => candidate.nodeId === nodeId)
          ?? (dynamicInstance === undefined ? undefined : plan.tasks.find((candidate) => candidate.nodeId === currentRecord.expansions?.find((expansion) => expansion.instances.some((item) => item.taskId === task.id))?.fanoutNodeId));
        if (staticCompiled === undefined) continue;
        const compiled: CompiledTask = dynamicInstance === undefined ? staticCompiled : {
          ...staticCompiled,
          taskId: task.id,
          nodeId: dynamicInstance.runtimeNodeId,
          nodeType: 'harness.execute',
          name: `${staticCompiled.name} item ${dynamicInstance.itemKey.slice(0, 12)}`,
          title: dynamicInstance.objective.slice(0, 200),
          description: dynamicInstance.objective,
          dependencies: [...task.dependencies],
          executionMode: 'harness',
          configuration: { ...staticCompiled.configuration, objective: dynamicInstance.objective, role: 'implementation' },
          maxAttempts: task.maxAttempts,
        };

        // Deterministic nodes are canonical mission tasks too, but they do not consume a harness or provider
        // reservation. Their operation is evaluated by this bounded runtime dispatcher and their result is
        // persisted on the authoritative MissionEngine task before the valid lifecycle is closed.
        if (compiled.executionMode === 'deterministic') {
          try {
            const snapshotBefore = this.missions.snapshot(record.missionId);
            const sourceEdges = revision.document.edges.filter((edge) => edge.to.nodeId === compiled.nodeId);
            const scope: Record<string, unknown> = {};
            const incoming: Record<string, unknown> = {};
            const sourceTaskIds: string[] = [];
            for (const edge of sourceEdges) {
              const sourceTaskId = record.nodeToTask[edge.from.nodeId];
              const sourceTask = snapshotBefore.tasks.find((candidate) => candidate.id === sourceTaskId);
              if (sourceTask === undefined) throw new Error(`required predecessor ${edge.from.nodeId} is missing`);
              sourceTaskIds.push(sourceTask.id);
              if (compiled.nodeType === 'control.join' && sourceTask.state === 'SKIPPED') continue;
              const allSettledJoin = compiled.nodeType === 'control.join' && ['all_settled', 'required_subset'].includes(String(compiled.configuration.mode));
              if (allSettledJoin && ['FAILED', 'BLOCKED', 'ESCALATED', 'CANCELLED'].includes(sourceTask.state)) continue;
              if (sourceTask.state !== 'COMPLETED') {
                throw new Error(`required predecessor ${edge.from.nodeId} is ${sourceTask.state}, not COMPLETED`);
              }
              const value = sourceTask.outputs[edge.from.port];
              if (value === undefined) throw new Error(`required output ${edge.from.port} is absent`);
              incoming[edge.to.port] = value;
              scope[edge.from.port] = value;
              scope[edge.from.nodeId] = sourceTask.outputs;
              if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
                Object.assign(scope, value);
              }
            }

            let outputs: Record<string, unknown>;
            switch (compiled.nodeType) {
              case 'input.collection': {
                const configured = compiled.configuration.values;
                const configuredItems = configured !== null && typeof configured === 'object' && !Array.isArray(configured)
                  ? (configured as Record<string, unknown>).items
                  : undefined;
                const suppliedItems = record.inputs.collection;
                const items = Array.isArray(suppliedItems) ? suppliedItems : configuredItems;
                if (!Array.isArray(items)) throw new Error('finite collection input must resolve to an array');
                if (items.length > 1000) throw new Error('finite collection input exceeds the absolute 1000-item compilation/runtime ceiling');
                outputs = { items };
                break;
              }
              case 'input.objective': {
                const defaults = compiled.configuration.variables;
                const supplied = record.inputs.variables;
                outputs = {
                  objective: typeof record.inputs.objective === 'string' ? record.inputs.objective : compiled.configuration.objective,
                  variables: {
                    ...(defaults !== null && typeof defaults === 'object' && !Array.isArray(defaults) ? defaults as Record<string, unknown> : {}),
                    ...(supplied !== null && typeof supplied === 'object' && !Array.isArray(supplied) ? supplied as Record<string, unknown> : {}),
                  },
                };
                break;
              }
              case 'data.transform': {
                const mapping = compiled.configuration.mapping;
                if (mapping === null || typeof mapping !== 'object' || Array.isArray(mapping)) {
                  throw new Error('mapping must be a record of restricted scalar expressions');
                }
                const result: Record<string, unknown> = {};
                for (const [key, expression] of Object.entries(mapping as Record<string, unknown>)) {
                  if (typeof expression !== 'string') throw new Error(`mapping '${key}' must be an expression string`);
                  result[key] = evaluate(parseExpression(expression), scope);
                }
                outputs = { result };
                break;
              }
              case 'control.condition': {
                const expression = compiled.configuration.expression;
                if (typeof expression !== 'string') throw new Error('condition expression is missing');
                const selected = evaluateCondition(expression, scope);
                outputs = { true: selected, false: !selected, selected };
                break;
              }
              case 'control.join': {
                const mode = compiled.configuration.mode;
                const predecessorStates = sourceTaskIds.map((sourceTaskId) => ({
                  task: snapshotBefore.tasks.find((candidate) => candidate.id === sourceTaskId)!,
                  nodeId: record.taskToNode[sourceTaskId],
                }));
                const completed = predecessorStates.filter((entry) => entry.task.state === 'COMPLETED');
                if (mode === 'all_succeeded') {
                  const selected = predecessorStates.filter((entry) => entry.task.state !== 'SKIPPED');
                  if (selected.length === 0) throw new Error('all_succeeded join has no selected predecessor');
                  const unsuccessful = selected.filter((entry) => entry.task.state !== 'COMPLETED');
                  if (unsuccessful.length > 0) {
                    throw new Error(`all_succeeded join predecessor(s) did not succeed: ${unsuccessful.map((entry) => `${entry.nodeId}:${entry.task.state}`).join(', ')}`);
                  }
                }
                if (mode === 'all_settled') {
                  const settled = new Set(['COMPLETED', 'SKIPPED', 'FAILED', 'BLOCKED', 'ESCALATED', 'CANCELLED']);
                  const pending = predecessorStates.filter((entry) => !settled.has(entry.task.state));
                  if (pending.length > 0) {
                    throw new Error(`all_settled join predecessor(s) are not terminal: ${pending.map((entry) => `${entry.nodeId}:${entry.task.state}`).join(', ')}`);
                  }
                }
                if (mode === 'required_subset') {
                  const required = compiled.configuration.required;
                  if (!Array.isArray(required) || required.length === 0 || required.some((id) => typeof id !== 'string')) {
                    throw new Error('required_subset join needs a non-empty required node id list');
                  }
                  const missing = (required as string[]).filter((nodeId) =>
                    !predecessorStates.some((entry) => entry.nodeId === nodeId && entry.task.state === 'COMPLETED'),
                  );
                  if (missing.length > 0) throw new Error(`required join predecessor(s) did not succeed: ${missing.join(', ')}`);
                }
                outputs = {
                  joined: {
                    values: incoming,
                    mode,
                    completedNodeIds: completed.map((entry) => entry.nodeId),
                    skippedNodeIds: predecessorStates.filter((entry) => entry.task.state === 'SKIPPED').map((entry) => entry.nodeId),
                    settledStatuses: Object.fromEntries(predecessorStates.map((entry) => [entry.nodeId, entry.task.state])),
                  },
                };
                break;
              }
              case 'artifact.publish': {
                const relativePath = compiled.configuration.path;
                const sourceEdge = sourceEdges.find((edge) => edge.to.port === 'source');
                if (typeof relativePath !== 'string' || relativePath.trim() === '' || sourceEdge === undefined) {
                  throw new Error('artifact admission requires a relative path and an actual source-record edge');
                }
                if (isAbsolute(relativePath)) throw new Error('artifact paths must be relative to the execution workspace');
                const sourceNodeId = sourceEdge.from.nodeId;
                const sourceTaskId = record.nodeToTask[sourceNodeId];
                const sourceTask = snapshotBefore.tasks.find((candidate) => candidate.id === sourceTaskId);
                if (!sourceTask || sourceTask.state !== 'COMPLETED' || incoming[sourceEdge.to.port] === undefined) {
                  throw new Error(`artifact producer task and source output must be completed and attributable (state=${sourceTask?.state ?? 'missing'}, output=${incoming.source === undefined ? 'missing' : 'present'})`);
                }
                const workspaceRoot = realpathSync(resolve(snapshotBefore.mission.workingDir));
                const artifactPath = resolve(workspaceRoot, relativePath);
                const lexicalRelative = relative(workspaceRoot, artifactPath);
                if (lexicalRelative === '' || lexicalRelative === '..' || lexicalRelative.startsWith(`..${sep}`) || isAbsolute(lexicalRelative)) {
                  throw new Error('artifact path escapes the execution workspace');
                }
                const actualPath = realpathSync(artifactPath);
                const actualRelative = relative(workspaceRoot, actualPath);
                if (actualRelative === '..' || actualRelative.startsWith(`..${sep}`) || isAbsolute(actualRelative)) {
                  throw new Error('artifact symlink resolves outside the execution workspace');
                }
                const fileStats = statSync(actualPath);
                if (!fileStats.isFile() || fileStats.size > 10 * 1024 * 1024) throw new Error('artifact must be a regular file no larger than 10 MiB');
                const admitted = admitArtifact({
                  path: actualPath,
                  taskId: sourceTask.id,
                  attemptId: `${sourceTask.id}:attempt:${sourceTask.attempt}`,
                  missionId: record.missionId,
                });
                if (!admitted.ok) throw new Error(`${admitted.refusal.code}: ${admitted.refusal.detail}`);
                const contentObject = materializeArtifactContent({
                  sourcePath: actualPath,
                  expectedSha256: admitted.value.sha256,
                  root: statePath('artifact-objects'),
                });
                outputs = { artifact: {
                  artifactId: admitted.value.artifactId,
                  contentObjectPath: contentObject.path,
                  graphExecutionId: record.id,
                  graphRevisionId: record.revisionId,
                  producerNodeId: sourceNodeId,
                  producerTaskId: admitted.value.taskId,
                  producerAttemptId: admitted.value.attemptId,
                  workspace: workspaceRoot,
                  relativePath: actualRelative,
                  sha256: admitted.value.sha256,
                  bytes: admitted.value.bytes,
                  admittedAt: admitted.value.admittedAt,
                  integrityVerified: true,
                } };
                break;
              }
              case 'subworkflow.invoke': {
                const revisionId = compiled.configuration.revisionId;
                if (typeof revisionId !== 'string' || revisionId.trim() === '') throw new Error('subworkflow requires an immutable revisionId');
                const childRevision = this.graphs.loadRevision(revisionId as import('../types.js').GraphRevisionId);
                if (childRevision.graphId === revision.graphId) throw new Error('recursive subworkflow invocation is not supported');
                if (childRevision.document.nodes.length > 64) throw new Error('subworkflow exceeds the 64-node invocation bound');
                if (childRevision.document.nodes.some((candidate) => candidate.type === 'subworkflow.invoke')) {
                  throw new Error('nested subworkflow invocation exceeds the supported depth of one');
                }
                const declaredChildInputs = new Map(childRevision.document.inputs.map((port) => [port.name, port]));
                const rawParentInputs = incoming.inputs;
                if (rawParentInputs !== undefined && (rawParentInputs === null || typeof rawParentInputs !== 'object' || Array.isArray(rawParentInputs))) {
                  throw new Error('subworkflow input port must contain a record');
                }
                const parentInputRecord = (rawParentInputs ?? {}) as Record<string, unknown>;
                const configuredInputMap = compiled.configuration.inputMapping;
                const childInputs: Record<string, unknown> = {};
                const acceptsPortType = (port: (typeof childRevision.document.inputs)[number], value: unknown): boolean => port.type === 'text' ? typeof value === 'string'
                  : port.type === 'boolean' ? typeof value === 'boolean'
                    : port.type === 'number' ? typeof value === 'number' && Number.isFinite(value)
                      : port.type === 'record' ? value !== null && typeof value === 'object' && !Array.isArray(value)
                        : port.type === 'collection' ? Array.isArray(value) : true;
                if (configuredInputMap !== undefined) {
                  if (configuredInputMap === null || typeof configuredInputMap !== 'object' || Array.isArray(configuredInputMap)) throw new Error('subworkflow inputMapping must be a record');
                  for (const [childName, parentName] of Object.entries(configuredInputMap as Record<string, unknown>)) {
                    const port = declaredChildInputs.get(childName);
                    if (!port || typeof parentName !== 'string' || !(parentName in parentInputRecord)) throw new Error(`subworkflow input mapping '${childName}' must target a declared child input and present parent field`);
                    const value = parentInputRecord[parentName];
                    if (!acceptsPortType(port, value)) throw new Error(`subworkflow input '${childName}' does not match declared type ${port.type}`);
                    childInputs[childName] = value;
                  }
                } else {
                  for (const port of childRevision.document.inputs) {
                    if (!(port.name in parentInputRecord)) continue;
                    const value = parentInputRecord[port.name];
                    if (!acceptsPortType(port, value)) throw new Error(`subworkflow input '${port.name}' does not match declared type ${port.type}`);
                    childInputs[port.name] = value;
                  }
                }
                const unmappedRequired = childRevision.document.inputs.filter((port) => port.required && !(port.name in childInputs));
                if (unmappedRequired.length > 0) throw new Error(`subworkflow required input(s) are unmapped: ${unmappedRequired.map((port) => port.name).join(', ')}`);
                // A broken result binding must never launch a side-effecting child.
                const configuredOutputMap = compiled.configuration.outputMapping;
                if (configuredOutputMap !== undefined) {
                  if (configuredOutputMap === null || typeof configuredOutputMap !== 'object' || Array.isArray(configuredOutputMap)) throw new Error('subworkflow outputMapping must be a record');
                  for (const [name, id] of Object.entries(configuredOutputMap)) {
                    if (typeof id !== 'string' || !childRevision.document.nodes.some((node) => node.type === 'output.result' && node.id === id)) {
                      throw new Error(`subworkflow output mapping '${name}' must reference a child output node id`);
                    }
                  }
                }
                const childStart = await this.start({
                  revisionId: childRevision.id,
                  idempotencyKey: `subworkflow:${record.id}:${compiled.nodeId}:${childRevision.id}`,
                  workspaceRoot: resolve(snapshotBefore.mission.workingDir),
                  inputs: childInputs,
                  workingDir: options.workingDir ?? snapshotBefore.mission.workingDir,
                  permissions: record.permissions,
                  resourcePolicy: record.resourcePolicy,
                  parentExecutionId: record.id,
                  invocationNodeId: compiled.nodeId,
                  ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
                });
                if (!childStart.accepted) throw new Error(`pinned subworkflow refused: ${childStart.refusal?.reason ?? childStart.state}`);
                this.missions.updateTask(record.missionId, task.id, { outputs: { subworkflowInvocation: { graphExecutionId: childStart.graphExecutionId, missionId: childStart.missionId, revisionId: childRevision.id, parentExecutionId: record.id, invocationNodeId: compiled.nodeId } } });
                const childSummary = await this.run(childStart.graphExecutionId, options);
                if (childSummary.state !== 'VERIFIED_COMPLETE') throw new Error(`pinned subworkflow ended ${childSummary.state}: ${childSummary.blockedReason ?? childSummary.waitingReason ?? 'not verified complete'}`);
                const childTasks = this.missions.snapshot(childStart.missionId!).tasks;
                const resultTasks = childRevision.document.nodes.filter((candidate) => candidate.type === 'output.result').map((candidate) => {
                  const childTaskId = `gt_${childRevision.graphId}_${candidate.id}`;
                  const resultTask = childTasks.find((candidateTask) => candidateTask.id === childTaskId);
                  if (resultTask?.state !== 'COMPLETED') throw new Error(`pinned subworkflow output '${candidate.name}' is not completed`);
                  return resultTask.outputs.result;
                });
                const mappedOutputs: Record<string, unknown> = {};
                if (configuredOutputMap !== undefined) {
                  if (configuredOutputMap === null || typeof configuredOutputMap !== 'object' || Array.isArray(configuredOutputMap)) throw new Error('subworkflow outputMapping must be a record');
                  for (const [parentName, childNodeId] of Object.entries(configuredOutputMap as Record<string, unknown>)) {
                    if (typeof childNodeId !== 'string') throw new Error(`subworkflow output mapping '${parentName}' must reference a child output node id`);
                    const childNode = childRevision.document.nodes.find((candidate) => candidate.id === childNodeId && candidate.type === 'output.result');
                    if (!childNode) throw new Error(`subworkflow output mapping '${parentName}' references a missing output node '${childNodeId}'`);
                    const childTask = childTasks.find((candidateTask) => candidateTask.id === `gt_${childRevision.graphId}_${childNodeId}`);
                    if (childTask?.state !== 'COMPLETED') throw new Error(`pinned subworkflow mapped output '${childNode.name}' is not completed`);
                    mappedOutputs[parentName] = childTask.outputs.result;
                  }
                }
                outputs = { outputs: { revisionId: childRevision.id, graphExecutionId: childStart.graphExecutionId, parentExecutionId: record.id, invocationNodeId: compiled.nodeId, results: resultTasks, ...(configuredOutputMap === undefined ? {} : { mapped: mappedOutputs }) } };
                break;
              }
              case 'output.result':
                outputs = { result: { ...incoming } };
                break;
              default:
                throw new Error(`no deterministic executor is registered for ${compiled.nodeType}`);
            }

            this.missions.transitionTask(record.missionId, task.id, 'CLAIMED');
            this.missions.transitionTask(record.missionId, task.id, 'RUNNING');
            this.missions.updateTask(record.missionId, task.id, {
              outputs,
              ...(compiled.nodeType === 'artifact.publish' && outputs.artifact !== null && typeof outputs.artifact === 'object'
                && typeof (outputs.artifact as Record<string, unknown>).artifactId === 'string'
                ? { artifacts: [...task.artifacts, (outputs.artifact as Record<string, unknown>).artifactId as string] }
                : {}),
            });
            this.missions.transitionTask(record.missionId, task.id, 'VALIDATING');
            if (compiled.nodeType === 'control.condition') {
              const selected = outputs.selected;
              const expression = compiled.configuration.expression;
              if (typeof selected !== 'boolean' || typeof expression !== 'string') throw new Error('condition result lacks durable decision evidence');
              this.executions.appendBranchDecision(record.id, {
                conditionNodeId: compiled.nodeId,
                conditionTaskId: task.id,
                expression,
                selected,
                selectedPort: selected ? 'true' : 'false',
                sourceTaskIds: [...sourceTaskIds].sort(),
                sourceDigest: sha256(canonicalJson(scope)),
                evaluatedAt: new Date().toISOString(),
              });
            }
            this.missions.transitionTask(record.missionId, task.id, 'COMPLETED');
            continue;
          } catch (error) {
            blockedReason = `${compiled.name}: deterministic operation refused: ${error instanceof Error ? error.message : String(error)}`;
            const current = this.missions.snapshot(record.missionId).tasks.find((candidate) => candidate.id === task.id);
            if (current !== undefined && !['COMPLETED', 'FAILED', 'CANCELLED', 'BLOCKED'].includes(current.state)) {
              try {
                this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
              } catch {
                // Keep the operation failure authoritative; the task's existing lifecycle state remains inspectable.
              }
            }
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            // A blocked predecessor is terminal for all_settled dependents. Revisit readiness on the
            // next bounded pass; ordinary dependents remain blocked by TaskGraph's default policy.
            continueScheduling = true;
            stopThisPass = true;
            break;
          }
        }

        if (compiled.nodeType === 'control.wait') {
          const resumeKey = compiled.configuration.resumeKey;
          if (typeof resumeKey !== 'string' || resumeKey.trim().length === 0) {
            blockedReason = `${compiled.name}: wait node requires a non-empty resumeKey`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          const delayMs = compiled.configuration.delayMs ?? 0;
          if (typeof delayMs !== 'number' || !Number.isInteger(delayMs) || delayMs < 0 || delayMs > 86_400_000) {
            blockedReason = `${compiled.name}: delayMs must be an integer from 0 to 86400000`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          this.executions.setWaitDeadline(record.id, compiled.nodeId, delayMs);
          const deadline = Date.parse(this.executions.require(record.id).waitDeadlines?.[compiled.nodeId] ?? '');
          if (!(record.resumedNodeIds ?? []).includes(compiled.nodeId)) {
            waitingNodeId = compiled.nodeId;
            waitingReason = `${compiled.name}: waiting for explicit resume at node ${compiled.nodeId}${deadline > Date.now() ? ` until ${new Date(deadline).toISOString()}` : ''}`;
            stopThisPass = true;
            break;
          }
          if (Number.isFinite(deadline) && Date.now() < deadline) {
            blockedReason = `${compiled.name}: resume refused until persisted wait deadline ${new Date(deadline).toISOString()}`;
            this.executions.update(record.id, { state: 'WAITING', reason: blockedReason });
            waitingNodeId = compiled.nodeId;
            waitingReason = blockedReason;
            stopThisPass = true;
            break;
          }
          this.missions.transitionTask(record.missionId, task.id, 'CLAIMED');
          this.missions.transitionTask(record.missionId, task.id, 'RUNNING');
          this.missions.updateTask(record.missionId, task.id, { outputs: { resumed: { resumeKey, nodeId: compiled.nodeId } } });
          this.missions.transitionTask(record.missionId, task.id, 'VALIDATING');
          this.missions.transitionTask(record.missionId, task.id, 'COMPLETED');
          continue;
        }

        if (compiled.nodeType === 'git.integrate') {
          const target = compiled.configuration.targetBranch ?? 'main';
          const requireApproval = compiled.configuration.requireApproval !== false;
          if (compiled.configuration.strategy !== 'merge') {
            blockedReason = `${compiled.name}: only the existing Git authority's verified merge strategy is supported`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          if (typeof target !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(target)
            || target.includes('..') || target.endsWith('.lock') || target.endsWith('/')) {
            blockedReason = `${compiled.name}: target branch name is invalid`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          if (!requireApproval && !(record.permissions ?? []).includes(`git.integrate:${target}`)) {
            blockedReason = `${compiled.name}: disabling approval requires explicit git.integrate:${target} permission`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          if (requireApproval) {
            const approvalEdge = revision.document.edges.find((edge) => edge.to.nodeId === compiled.nodeId && edge.to.port === 'approval');
            const approvalTaskId = approvalEdge === undefined ? undefined : record.nodeToTask[approvalEdge.from.nodeId];
            const approvalTask = this.missions.snapshot(record.missionId).tasks.find((candidate) => candidate.id === approvalTaskId);
            const approval = approvalTask?.outputs.approval as Record<string, unknown> | undefined;
            if (!approvalTask || approvalTask.state !== 'COMPLETED' || typeof approval?.approvalId !== 'string'
              || typeof approval.decisionBy !== 'string' || typeof approval.action !== 'string' || !approval.action.toLowerCase().includes('integrat')
              || typeof approval.scope !== 'string' || !approval.scope.includes(target)) {
              blockedReason = `${compiled.name}: integration requires a completed human approval explicitly scoped to target '${target}'`;
              this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
              this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
              stopThisPass = true;
              break;
            }
          }
          this.missions.transitionTask(record.missionId, task.id, 'CLAIMED');
          this.missions.transitionTask(record.missionId, task.id, 'RUNNING');
          try {
            const mission = this.missions.snapshot(record.missionId).mission;
            const integration = await driver.integrate(record.missionId, { target, repositoryRoot: mission.workingDir });
            if (integration.conflicts.length > 0 || integration.skipped.length > 0 || integration.integrated.length === 0) {
              throw new Error(`integration did not safely complete (${integration.integrated.length} integrated, ${integration.skipped.length} skipped, ${integration.conflicts.length} conflicts)`);
            }
            this.missions.updateTask(record.missionId, task.id, { outputs: { revision: {
              target: integration.target,
              integrated: integration.integrated,
              order: integration.order,
              recordedAt: integration.recordedAt,
              requiresDownstreamVerification: true,
            } } });
            this.missions.transitionTask(record.missionId, task.id, 'VALIDATING');
            this.missions.transitionTask(record.missionId, task.id, 'COMPLETED');
            continue;
          } catch (error) {
            blockedReason = `${compiled.name}: protected Git integration refused: ${error instanceof Error ? error.message : String(error)}`;
            this.missions.updateTask(record.missionId, task.id, { error: blockedReason });
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            continueScheduling = true;
            stopThisPass = true;
            break;
          }
        }

        if (compiled.nodeType === 'command.run') {
          const command = compiled.configuration.command;
          const args = compiled.configuration.args ?? [];
          const expectedExitCode = compiled.configuration.expectExitCode ?? 0;
          const commandTimeoutMs = compiled.configuration.timeoutMs ?? 30_000;
          if (typeof command !== 'string' || command.trim().length === 0 || !Array.isArray(args)
            || args.some((arg) => typeof arg !== 'string') || typeof expectedExitCode !== 'number' || !Number.isInteger(expectedExitCode)
            || typeof commandTimeoutMs !== 'number' || !Number.isInteger(commandTimeoutMs) || commandTimeoutMs < 1 || commandTimeoutMs > 300_000) {
            blockedReason = `${compiled.name}: command configuration is invalid`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            continueScheduling = true;
            stopThisPass = true;
            break;
          }
          const commandArgumentFingerprint = sha256(canonicalJson(args));
          if (requiresElevatedCommandConsent(command)
            && !(record.permissions ?? []).includes(`command.run:elevated:${command}`)) {
            blockedReason = `${compiled.name}: execution refused; broad shell/interpreter execution requires a separate elevated consent grant`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            continueScheduling = true;
            stopThisPass = true;
            break;
          }
          const invocationAuthorized = (record.authorizedCommandInvocations ?? []).some((grant) =>
            grant.nodeId === compiled.nodeId && grant.executable === command && grant.argumentFingerprint === commandArgumentFingerprint);
          if (!invocationAuthorized) {
            blockedReason = `${compiled.name}: execution refused; caller did not authorize this exact executable and argument vector`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            continueScheduling = true;
            stopThisPass = true;
            break;
          }
          this.missions.transitionTask(record.missionId, task.id, 'CLAIMED');
          this.missions.transitionTask(record.missionId, task.id, 'RUNNING');
          try {
            const mission = this.missions.snapshot(record.missionId).mission;
            const terminal = getTerminalSessionManager();
            const session = await terminal.createSession(
              `graph_${record.id}_${compiled.nodeId}`,
              command,
              args as string[],
              mission.workingDir,
              'execution',
              {},
              64 * 1024,
            );
            const finished = await terminal.waitForExit(session.id, commandTimeoutMs);
            const passed = finished.exitCode === expectedExitCode;
            const outputs = {
              exitCode: finished.exitCode ?? -1,
              stdout: finished.stdout.slice(0, 64 * 1024),
              result: {
                command, args, exitCode: finished.exitCode ?? -1, expectedExitCode, passed,
                stdout: finished.stdout.slice(0, 64 * 1024), stderr: finished.stderr.slice(0, 64 * 1024),
                stdoutTruncated: finished.stdoutTruncated ?? false,
                stderrTruncated: finished.stderrTruncated ?? false,
                sessionId: finished.id,
              },
            };
            this.missions.updateTask(record.missionId, task.id, { outputs });
            if (!passed) {
              blockedReason = `${compiled.name}: command exited ${finished.exitCode ?? 'unknown'}; expected ${expectedExitCode}`;
              this.missions.updateTask(record.missionId, task.id, { error: blockedReason });
              this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
              this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
              continueScheduling = true;
              stopThisPass = true;
              break;
            }
            this.missions.transitionTask(record.missionId, task.id, 'VALIDATING');
            this.missions.transitionTask(record.missionId, task.id, 'COMPLETED');
            continue;
          } catch (error) {
            blockedReason = `${compiled.name}: command execution failed: ${error instanceof Error ? error.message : String(error)}`;
            this.missions.updateTask(record.missionId, task.id, { error: blockedReason });
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            continueScheduling = true;
            stopThisPass = true;
            break;
          }
        }

        if (compiled.nodeType === 'human.approval') {
          const action = compiled.configuration.action;
          const scope = compiled.configuration.scope;
          if (typeof action !== 'string' || action.trim() === '' || typeof scope !== 'string' || scope.trim() === '') {
            blockedReason = `${compiled.name}: approval action and scope must be explicit`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          const requestFingerprint = sha256(canonicalJson({
            graphExecutionId: record.id, revisionId: record.revisionId, nodeId: compiled.nodeId,
            taskId: task.id, action, scope, requestFingerprint: record.requestFingerprint,
          }));
          const approvalId = `approval_${requestFingerprint}`;
          let approval = this.approvalStore.get(approvalId);
          if (!approval) {
            approval = this.approvalStore.create({
              approvalId,
              missionId: record.missionId,
              taskId: task.id,
              executionId: record.id,
              requestId: record.requestFingerprint,
              policyId: `graph-action:${requestFingerprint}`,
              scope: 'task',
              requestedBy: 'graph-runtime',
              reason: `${action} (${scope}) requires human approval`,
              evidence: [
                { kind: 'execution_context', name: 'graphRevision', value: record.revisionId },
                { kind: 'execution_context', name: 'nodeId', value: compiled.nodeId },
                { kind: 'execution_context', name: 'action', value: action },
                { kind: 'execution_context', name: 'scope', value: scope },
                { kind: 'policy', name: 'requestFingerprint', value: requestFingerprint },
              ],
              createdAt: new Date().toISOString(),
            });
          }
          if (approval.policyId !== `graph-action:${requestFingerprint}` || approval.taskId !== task.id) {
            blockedReason = `${compiled.name}: persisted approval does not match the pinned action scope`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          if (approval.status === 'pending') {
            waitingReason = `${compiled.name}: awaiting approval ${approval.approvalId}`;
            waitingNodeId = compiled.nodeId;
            stopThisPass = true;
            break;
          }
          if (approval.status !== 'approved' && approval.status !== 'consumed') {
            blockedReason = `${compiled.name}: approval ${approval.approvalId} resolved as ${approval.status}`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          const consumed = approval.status === 'approved'
            ? this.approvalController.consume(approval.approvalId, approval.revision).approval
            : approval;
          this.missions.transitionTask(record.missionId, task.id, 'CLAIMED');
          this.missions.transitionTask(record.missionId, task.id, 'RUNNING');
          this.missions.updateTask(record.missionId, task.id, { outputs: { approval: { approvalId: consumed.approvalId, decisionBy: consumed.decisionBy, decisionAt: consumed.decisionAt, action, scope, requestFingerprint } } });
          this.missions.transitionTask(record.missionId, task.id, 'VALIDATING');
          this.missions.transitionTask(record.missionId, task.id, 'COMPLETED');
          continue;
        }

        if (compiled.nodeType === 'parallel.fanout') {
          const maxItems = compiled.configuration.maxItems ?? 25;
          const maxFanoutConcurrency = compiled.configuration.maxConcurrency ?? 4;
          const objectiveTemplate = compiled.configuration.objectiveTemplate;
          const fanoutChecks = compiled.configuration.checks;
          const sourceEdge = revision.document.edges.find((edge) => edge.to.nodeId === compiled.nodeId && edge.to.port === 'collection');
          if (typeof maxItems !== 'number' || !Number.isInteger(maxItems) || maxItems < 1 || maxItems > 100
            || typeof maxFanoutConcurrency !== 'number' || !Number.isInteger(maxFanoutConcurrency) || maxFanoutConcurrency < 1 || maxFanoutConcurrency > 16
            || typeof objectiveTemplate !== 'string' || objectiveTemplate.trim() === ''
            || !Array.isArray(fanoutChecks) || fanoutChecks.length === 0 || fanoutChecks.some((check) => typeof check !== 'string')
            || sourceEdge === undefined) {
            blockedReason = `${compiled.name}: fan-out requires collection input, objectiveTemplate, maxItems 1–100 and maxConcurrency 1–16`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          if (Math.min(policyCap, maxFanoutConcurrency, options.maxConcurrency ?? maxFanoutConcurrency) > 1 && !this.workspaceIsolator) {
            blockedReason = `${compiled.name}: concurrent fan-out refused because no shared workspace-isolation authority is attached`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          const snapshot = this.missions.snapshot(record.missionId);
          const sourceTaskId = record.nodeToTask[sourceEdge.from.nodeId];
          const sourceTask = snapshot.tasks.find((candidate) => candidate.id === sourceTaskId);
          const collection = sourceTask?.outputs[sourceEdge.from.port];
          if (!sourceTask || sourceTask.state !== 'COMPLETED' || !Array.isArray(collection)) {
            blockedReason = `${compiled.name}: collection source must be a completed task output containing a finite array`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          // The invocation ceiling includes actual expanded tasks, once per
          // persisted slot. Replaying this node must not count its own slots twice.
          const otherSlots = (currentRecord.expansions ?? []).reduce((sum, expansion) =>
            sum + (expansion.fanoutNodeId === compiled.nodeId ? 0 : expansion.instances.length), 0);
          if (record.parentExecutionId && plan.tasks.length + otherSlots + collection.length > 64) {
            blockedReason = `${compiled.name}: subworkflow exceeds the 64-node invocation bound after expansion`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            stopThisPass = true;
            break;
          }
          if (collection.length > maxItems || collection.length > 100 || Buffer.byteLength(canonicalJson(collection), 'utf8') > 1024 * 1024) {
            blockedReason = `${compiled.name}: collection exceeds its declared item, absolute item or 1 MiB input bound`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          const collectionFingerprint = sha256(canonicalJson({ sourceTaskId, sourcePort: sourceEdge.from.port, collection }));
          const existingExpansion = this.executions.require(record.id).expansions?.find((expansion) => expansion.fanoutNodeId === compiled.nodeId);
          let expansion: ExpansionRecord;
          if (existingExpansion) {
            if (existingExpansion.collectionFingerprint !== collectionFingerprint || existingExpansion.maxItems !== maxItems
              || existingExpansion.maxConcurrency !== maxFanoutConcurrency) {
              throw new Error(`fan-out node ${compiled.nodeId} no longer matches its durable collection/configuration fingerprint`);
            }
            expansion = existingExpansion;
          } else {
            const instances = collection.map((item, index) => {
              const itemFingerprint = sha256(canonicalJson(item));
              const itemKey = `${index}-${itemFingerprint.slice(0, 16)}`;
              const runtimeNodeId = `fan_${compiled.nodeId}_${itemKey}`;
              const itemJson = canonicalJson(item);
              const objective = objectiveTemplate.replaceAll('{item}', itemJson).slice(0, 16_000);
              return { runtimeNodeId, taskId: `gt_${record.graphId}_${runtimeNodeId}`, itemKey, item, objective };
            });
            expansion = {
              fanoutNodeId: compiled.nodeId,
              parentTaskId: task.id,
              sourceNodeId: sourceEdge.from.nodeId,
              sourcePort: sourceEdge.from.port,
              collectionFingerprint,
              maxItems,
              maxConcurrency: maxFanoutConcurrency,
              instances,
              createdAt: new Date().toISOString(),
            };
            this.executions.appendExpansion(record.id, expansion);
          }
          this.missions.addTasks(record.missionId, expansion.instances.map((instance) => ({
            id: instance.taskId,
            idempotencyKey: `${record.id}:${compiled.nodeId}:${instance.itemKey}`,
            parentTaskId: task.id,
            dependencies: [...compiled.dependencies],
            title: instance.objective.slice(0, 200),
            description: instance.objective,
            requiredCapabilities: ['nonInteractiveExecution'],
            acceptanceCriteria: fanoutChecks as string[],
            inputs: { item: instance.item, itemKey: instance.itemKey, runtimeNodeId: instance.runtimeNodeId },
            maxAttempts: compiled.maxAttempts,
          })));
          const assignedSection = skillSections.get(task.id);
          for (const instance of expansion.instances) {
            prompts.set(instance.taskId, instance.objective);
            if (assignedSection) skillSections.set(instance.taskId, assignedSection);
          }
          if (task.state === 'READY') this.missions.transitionTask(record.missionId, task.id, 'CLAIMED');
          const latestParent = this.missions.snapshot(record.missionId).tasks.find((candidate) => candidate.id === task.id);
          if (latestParent?.state === 'CLAIMED') this.missions.transitionTask(record.missionId, task.id, 'RUNNING');
          continue;
        }

        // Verification uses the existing AcceptanceVerifier authority against the caller's bounded workspace.
        // It is a separate graph task: an agent's self-report can never satisfy this node.
        if (compiled.nodeType === 'verification.check') {
          const checks = compiled.configuration.checks;
          if (!Array.isArray(checks) || checks.length === 0 || checks.some((criterion) => typeof criterion !== 'string')) {
            blockedReason = `${compiled.name}: verification requires a non-empty list of typed acceptance criteria`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          if (options.workingDir === undefined) {
            blockedReason = `${compiled.name}: verification requires an explicit bounded workingDir`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          const workspace = resolve(options.workingDir);
          let artifactStage: string | undefined;
          let artifactRelativePath: string | undefined;
          const subjectEdge = revision.document.edges.find((edge) => edge.to.nodeId === compiled.nodeId && edge.to.port === 'subject');
          if (subjectEdge) {
            const sourceTaskId = record.nodeToTask[subjectEdge.from.nodeId];
            const missionSnapshot = this.missions.snapshot(record.missionId);
            const sourceTask = missionSnapshot.tasks.find((candidate) => candidate.id === sourceTaskId);
            const artifact = sourceTask?.outputs[subjectEdge.from.port] as Record<string, unknown> | undefined;
            const relativePath = artifact?.relativePath;
            const digest = artifact?.sha256;
            const producerNodeId = artifact?.producerNodeId;
            const producerTaskId = typeof producerNodeId === 'string' ? record.nodeToTask[producerNodeId] : undefined;
            const producerTask = missionSnapshot.tasks.find((candidate) => candidate.id === producerTaskId);
            if (!sourceTask || sourceTask.state !== 'COMPLETED' || !artifact || typeof relativePath !== 'string' || typeof digest !== 'string'
              || artifact.graphExecutionId !== record.id || artifact.graphRevisionId !== record.revisionId
              || artifact.producerTaskId !== producerTaskId || producerNodeId !== record.taskToNode[artifact.producerTaskId as string]
              || artifact.producerAttemptId !== `${producerTaskId}:attempt:${producerTask?.attempt ?? -1}`
              || artifact.workspace !== realpathSync(resolve(missionSnapshot.mission.workingDir))) {
              blockedReason = `${compiled.name}: artifact reference is missing, unattributed or not pinned to this execution`;
              this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
              this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
              stopThisPass = true;
              break;
            }
            // Compare canonical paths: the admitted workspace and the verification workspace can be
            // the same directory named differently (macOS /var vs /private/var), and a raw string
            // comparison would refuse valid verification as if it were a different workspace.
            const canonicalWorkspace = (() => { try { return realpathSync.native(resolve(workspace)); } catch { return resolve(workspace); } })();
            const canonicalArtifactWorkspace = (() => { try { return realpathSync.native(resolve(artifact.workspace)); } catch { return resolve(artifact.workspace); } })();
            if (canonicalWorkspace !== canonicalArtifactWorkspace) {
              blockedReason = `${compiled.name}: verification workspace differs from the admitted artifact workspace`;
              this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
              this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
              stopThisPass = true;
              break;
            }
            const contentObjectPath = artifact.contentObjectPath;
            if (typeof contentObjectPath !== 'string' || !existsSync(contentObjectPath)
              || sha256OfFile(contentObjectPath) !== digest) {
              blockedReason = `${compiled.name}: immutable artifact content object is missing or corrupt`;
              this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
              this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
              stopThisPass = true;
              break;
            }
            const posixRelative = relativePath.replace(/\\/g, '/');
            const segments = posixRelative.split('/');
            if (posixRelative === '' || isAbsolute(relativePath) || /^[A-Za-z]:/.test(posixRelative)
              || segments.some((segment) => segment === '' || segment === '..' || segment === '.')) {
              blockedReason = `${compiled.name}: artifact path is not a safe relative path`;
              this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
              this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
              stopThisPass = true;
              break;
            }
            const normalizedRelative = posixRelative;
            artifactStage = mkdtempSync(join(tmpdir(), 'eamilos-artifact-verify-'));
            artifactRelativePath = normalizedRelative;
            const stagedPath = resolve(artifactStage, normalizedRelative);
            mkdirSync(dirname(stagedPath), { recursive: true });
            writeFileSync(stagedPath, readFileSync(contentObjectPath), { flag: 'wx', mode: 0o400 });
          }
          const verifier = new AcceptanceVerifier();
          const checksResults = await Promise.all((checks as string[]).map(async (criterion) => {
            const separatorIndex = criterion.indexOf(':');
            const argument = separatorIndex < 0 ? '' : criterion.slice(separatorIndex + 1).trim();
            const checkPath = argument.split('::', 1)[0];
            const checkUsesArtifact = artifactStage !== undefined && artifactRelativePath !== undefined
              && checkPath.replace(/\\/g, '/') === artifactRelativePath.replace(/\\/g, '/');
            return verifier.verify([criterion], checkUsesArtifact ? artifactStage! : workspace);
          }));
          const allResults = checksResults.flatMap((verdict) => verdict.results);
          const verdict = {
            passed: checksResults.every((entry) => entry.passed),
            inconclusive: checksResults.some((entry) => entry.inconclusive),
            results: allResults,
          };
          if (artifactStage !== undefined) rmSync(artifactStage, { recursive: true, force: true });
          const results = verdict.results.map((result) => ({ criterion: result.criterion, outcome: result.outcome, detail: result.detail }));
          this.missions.transitionTask(record.missionId, task.id, 'CLAIMED');
          this.missions.transitionTask(record.missionId, task.id, 'RUNNING');
          this.missions.updateTask(record.missionId, task.id, { outputs: { result: { passed: verdict.passed, inconclusive: verdict.inconclusive, results } } });
          this.missions.transitionTask(record.missionId, task.id, 'VALIDATING');
          if (!verdict.passed) {
            blockedReason = `${compiled.name}: independent criteria did not all pass`;
            this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
            stopThisPass = true;
            break;
          }
          this.missions.transitionTask(record.missionId, task.id, 'COMPLETED');
          continue;
        }

        // Only registered agent-execution nodes may use the harness dispatcher. Command, approval, Git and
        // subworkflow nodes still require their own existing-authority adapters; refuse rather than simulating them.
        if (compiled.executionMode !== 'harness') {
          blockedReason = `${compiled.name}: no production runtime adapter is registered for ${compiled.nodeType}`;
          const current = this.missions.snapshot(record.missionId).tasks.find((candidate) => candidate.id === task.id);
          if (current?.state === 'READY') this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
          this.executions.update(record.id, { state: 'BLOCKED', reason: blockedReason });
          stopThisPass = true;
          break;
        }

        // Agent nodes alone reach the harness dispatcher. Deterministic work above does not request a provider.
        const execution = prefetchedExecutions.get(task.id) ?? await driver.execute(record.missionId, task.id);

        /**
         * Do not validate work that did not run.
         *
         * When no harness can take the task, `execute()` returns without moving it, and the task is still READY.
         * Validation then checks the acceptance criteria against the mission workspace — where a criterion like
         * `dir_exists:.` passes trivially — and the runtime would record COMPLETED for a node that never
         * executed. That is the exact defect this codebase has been bitten by before (a record that says work
         * happened while nothing happened), so execution failure stops the pass here.
         */
        // Admission consumes no attempt. Re-enter through run() so the gate must
        // authorize the work again, including after a process restart.
        if (execution.blockedOnResource) {
          waitingReason = execution.blockedReason ?? 'Waiting for resource admission';
          waitingNodeId = nodeId;
          stopThisPass = true;
          continue;
        }
        if (execution.blockedOnHarness === true || execution.blockedReason !== undefined || ['FAILED', 'BLOCKED', 'ESCALATED', 'CANCELLED', 'RECOVERABLE', 'INTERRUPTED', 'TIMED_OUT'].includes(execution.status)) {
          blockedReason = `${compiled.name}: ${execution.blockedReason ?? `execution reported ${execution.status}`}`;
          this.missions.updateTask(record.missionId, task.id, { error: blockedReason });
          stopThisPass = true;
          // Other members of a concurrent wave have already executed and must still be reconciled below.
          continue;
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
        if (validation.passed) blockedReason = undefined;
        if (!validation.passed) {
          const failedChecks = validation.checks.filter((c) => !c.passed).map((c) => `${c.name}${c.details === undefined ? '' : `: ${c.details}`}`);
          this.missions.updateTask(record.missionId, task.id, { error: failedChecks.join('; ') || 'independent validation failed without a criterion detail' });
          const retry = this.missions.retryTask(record.missionId, task.id);
          if (retry !== undefined) {
            // A retry changes attempt identity while preserving the same pinned graph and task. Reset the no-progress
            // guard so the bounded outer scheduler can dispatch the requeued attempt exactly once per pass.
            lastReadySignature = '';
            blockedReason = `${compiled.name}: attempt ${retry.attempt}/${retry.maxAttempts} queued after verification failure (${failedChecks.join('; ') || 'no checks reported'})`;
            continueScheduling = true;
          } else {
            blockedReason = `${compiled.name}: validation did not pass and the bounded attempt budget is exhausted (${failedChecks.join('; ') || 'no checks reported'})`;
            // VALIDATING is not terminal. Persist exhaustion as BLOCKED so all_settled joins can observe it,
            // and allow the scheduler to re-evaluate readiness on the next bounded pass.
            const failedTask = this.missions.snapshot(record.missionId).tasks.find((candidate) => candidate.id === task.id);
            if (failedTask?.state === 'VALIDATING' || failedTask?.state === 'RUNNING') this.missions.transitionTask(record.missionId, task.id, 'BLOCKED');
            continueScheduling = true;
          }
          stopThisPass = true;
          // Continue reconciling every already-launched task in this wave; the outer pass decides whether
          // to requeue or block after all in-flight siblings have reached an authoritative state.
          continue;
        }

        // Publish an observed structured result only after authoritative validation passed. Downstream nodes read
        // this value from the MissionEngine record; the harness's self-report alone is not treated as verified.
        this.missions.updateTask(record.missionId, task.id, {
          outputs: {
            result: {
              executionId: execution.executionId,
              status: execution.status,
              verified: true,
            },
          },
        });

        // `driver.execute` never marks COMPLETED; validation is the only path there. We therefore only report what
        // actually happened to the task's own state.
      }
      if (stopThisPass && !continueScheduling) break;
    }

    const snapshot = this.missions.snapshot(record.missionId);
    const tasks = snapshot.tasks.map((task) => ({
      nodeId: record.taskToNode[task.id] ?? task.id,
      taskId: task.id,
      state: task.state,
    }));

    const allComplete = tasks.length > 0 && tasks.every((t) => t.state === 'COMPLETED' || t.state === 'SKIPPED');
    const anyFailed = tasks.some((t) => t.state === 'FAILED');
    const state: GraphExecutionState = allComplete
      ? 'VERIFIED_COMPLETE'
      : anyFailed
        ? 'FAILED'
        : waitingReason !== undefined && blockedReason === undefined
          ? 'WAITING'
          : blockedReason !== undefined
            ? 'BLOCKED'
            : 'WAITING';

    this.executions.update(record.id, {
      state,
      ...((blockedReason ?? waitingReason) === undefined ? {} : { reason: blockedReason ?? waitingReason }),
    });

    return {
      graphExecutionId: record.id,
      missionId: record.missionId,
      state,
      passes,
      tasks,
      ...(blockedReason === undefined ? {} : { blockedReason }),
      ...(waitingReason === undefined ? {} : { waitingReason }),
      ...(waitingNodeId === undefined ? {} : { waitingNodeId }),
      skillDeliveries: deliveries,
    };
    } finally {
      this.activeDrivers.delete(record.id);
      for (const root of stagedSkillRoots) rmSync(root, { recursive: true, force: true });
    }
  }

  /** Persist an explicit continuation decision for one pinned wait node, then continue through the same runtime. */
  async resume(graphExecutionId: string, nodeId: string, options: { workingDir?: string; maxPasses?: number } = {}): Promise<GraphRunSummary> {
    const record = this.executions.require(graphExecutionId);
    const revision = this.graphs.loadRevision(record.revisionId);
    const node = revision.document.nodes.find((candidate) => candidate.id === nodeId);
    if (node?.type !== 'control.wait') throw new Error(`node ${nodeId} is not a wait node in pinned revision ${record.revisionId}`);
    const taskId = record.nodeToTask[nodeId];
    if (taskId === undefined) throw new Error(`wait node ${nodeId} has no persisted mission task`);
    const task = this.missions.snapshot(record.missionId).tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined || !['READY', 'PENDING'].includes(task.state)) throw new Error(`wait node ${nodeId} cannot resume from ${task?.state ?? 'missing'}`);
    const deadline = record.waitDeadlines?.[nodeId];
    if (record.state !== 'WAITING' || task.state !== 'READY' || deadline === undefined || !Number.isFinite(Date.parse(deadline))) {
      throw new Error(`wait node ${nodeId} has not reached a durable wait`);
    }
    if (Date.now() < Date.parse(deadline)) throw new Error(`wait node ${nodeId} cannot resume before ${deadline}`);
    this.executions.appendResumeDecision(record.id, nodeId);
    return this.run(record.id, options);
  }

  /** Cancel one node, one task, or all persisted instances of one bounded fan-out node. */
  async cancel(graphExecutionId: string, scopeId: string, reason = 'cancelled by caller'): Promise<{
    readonly cancelled: readonly string[];
    readonly refused: readonly { taskId: string; reason: string }[];
  }> {
    const record = this.executions.require(graphExecutionId);
    const mission = this.missions.snapshot(record.missionId);
    const expanded = (record.expansions ?? []).flatMap((expansion) => expansion.fanoutNodeId === scopeId
      ? expansion.instances.map((instance) => instance.taskId)
      : []);
    const taskIds = new Set<string>();
    if (record.taskToNode[scopeId] !== undefined) taskIds.add(scopeId);
    if (mission.tasks.some((task) => task.id === scopeId)) taskIds.add(scopeId);
    for (const [taskId, nodeId] of Object.entries(record.taskToNode)) if (nodeId === scopeId) taskIds.add(taskId);
    for (const taskId of expanded) taskIds.add(taskId);
    if (taskIds.size === 0) throw new Error(`cancel scope '${scopeId}' does not identify a node or task in graph execution ${graphExecutionId}`);
    const driver = this.activeDrivers.get(graphExecutionId);
    const cancelled: string[] = [];
    const refused: { taskId: string; reason: string }[] = [];
    for (const taskId of taskIds) {
      const task = this.missions.snapshot(record.missionId).tasks.find((candidate) => candidate.id === taskId);
      if (!task || ['COMPLETED', 'CANCELLED', 'SKIPPED'].includes(task.state)) continue;
      const parentNodeId = record.taskToNode[taskId];
      const parentRevision = this.graphs.loadRevision(record.revisionId);
      const parentNode = parentRevision.document.nodes.find((candidate) => candidate.id === parentNodeId);
      const childRef = task.outputs.subworkflowInvocation as { graphExecutionId?: string; missionId?: string } | undefined;
      if (parentNode?.type === 'subworkflow.invoke' && childRef?.graphExecutionId && childRef.missionId) {
        const childTasks = this.missions.snapshot(childRef.missionId).tasks;
        const childRefusals: string[] = [];
        for (const childTask of childTasks) {
          if (['COMPLETED', 'CANCELLED', 'SKIPPED'].includes(childTask.state)) continue;
          const childResult = await this.cancel(childRef.graphExecutionId, childTask.id, `${reason} (parent ${graphExecutionId})`);
          childRefusals.push(...childResult.refused.map((item) => `${item.taskId}: ${item.reason}`));
        }
        if (childRefusals.length > 0) {
          refused.push({ taskId, reason: `child subworkflow cancellation is unconfirmed: ${childRefusals.join('; ')}` });
          continue;
        }
      }
      if (!driver && ['CLAIMED', 'RUNNING'].includes(task.state)) {
        refused.push({ taskId, reason: 'no live execution authority can confirm termination; task state is preserved' });
        continue;
      }
      if (driver && ['CLAIMED', 'RUNNING'].includes(task.state)) {
        const outcome = await driver.cancelTask(record.missionId, taskId, reason);
        if (outcome.wasRunning && (!outcome.cancelled || outcome.termination !== 'confirmed')) {
          refused.push({ taskId, reason: 'cancellation was requested but process termination is unconfirmed; task state is preserved and replacement work is blocked' });
          continue;
        }
      }
      const latest = this.missions.snapshot(record.missionId).tasks.find((candidate) => candidate.id === taskId);
      if (latest && !['COMPLETED', 'CANCELLED', 'SKIPPED'].includes(latest.state)) {
        this.missions.transitionTask(record.missionId, taskId, 'CANCELLED');
        cancelled.push(taskId);
      }
    }
    if (refused.length === 0) {
      const finalTasks = this.missions.snapshot(record.missionId).tasks;
      if (finalTasks.length > 0 && finalTasks.every((task) => ['COMPLETED', 'CANCELLED', 'SKIPPED'].includes(task.state))
        && finalTasks.some((task) => task.state === 'CANCELLED')) {
        this.executions.update(record.id, { state: 'CANCELLED', reason: `all remaining scoped work cancelled: ${reason}` });
      }
    }
    return { cancelled, refused };
  }

  get(graphExecutionId: string): GraphExecutionRecord | undefined {
    return this.executions.get(graphExecutionId);
  }

  listApprovals(graphExecutionId: string) {
    this.executions.require(graphExecutionId);
    return this.approvalStore.list({ executionId: graphExecutionId });
  }

  decideApproval(approvalId: string, decision: 'approved' | 'rejected', actor: string, reason: string, expectedRevision: number) {
    const approval = this.approvalStore.get(approvalId);
    if (!approval) throw new Error(`approval not found: ${approvalId}`);
    const execution = this.executions.require(approval.executionId);
    if (approval.requestId !== execution.requestFingerprint) throw new Error('approval request is not bound to this execution request');
    return decision === 'approved'
      ? this.approvalController.approve(approvalId, actor, reason, expectedRevision).approval
      : this.approvalController.reject(approvalId, actor, reason, expectedRevision).approval;
  }

  list(): GraphExecutionRecord[] {
    return this.executions.list();
  }

  close(): void {
    this.approvalStore.close?.();
  }
}
