import { EventEmitter } from 'events';
import { randomUUID } from 'node:crypto';
import { EventSourcedSession } from './EventSourcedSession.js';
import { InvariantRegistry } from '../runtime/InvariantRegistry.js';
import { MissionEventStore } from '../runtime/MissionEventStore.js';
import { AgentScope } from '../agents/AgentScope.js';
import { mkdirSync, writeFileSync, appendFileSync } from 'fs';
import { resolve } from 'path';
import { AgentRegistry } from '../agents/AgentRegistry.js';
import { AgentFactory } from '../agents/AgentFactory.js';
import { classifyAgentError, isFallbackTrigger } from '../agents/AgentErrorClassifier.js';
import { ConstraintEnforcer, getConstraintEnforcer } from '../../terminal/ConstraintEnforcer.js';
import { ConflictArbiter } from '../comms/ConflictArbiter.js';
import { AdaptiveMultiplexer, getAdaptiveMultiplexer } from '../../terminal/AdaptiveMultiplexer.js';
import { StagingWorkspace, getStagingWorkspace } from '../workspace/StagingWorkspace.js';
import { takeWorkspaceSnapshot, diffWorkspace } from '../changes/ChangeCollector.js';
import { validateChanges } from '../validation/ChangeValidationPipeline.js';
import { applyChanges } from '../changes/DiffApplier.js';
import { parsePolicy } from '../policy/ExecutionPolicy.js';
import { SessionStore, getSessionStore } from './SessionStore.js';
import { planTask, suggestExecutionStrategy } from '../planning/TaskPlanner.js';
import { routeTask } from '../routing/AgentRouter.js';
import { getPermissionService } from '../permissions.js';
import type { ResourceGate } from '../execution/ResourceGate.js';
import type { HarnessDescriptor } from '../execution/types.js';
import type { EamilOSAgent } from '../agents/EamilOSAgent.js';
import type { AgentRequest, AgentResponse, ProposedFileChange, ExecutionStrategy, AgentMode, SessionConfig } from '../agents/types.js';
import type { ExecutionPolicy } from '../policy/ExecutionPolicy.js';
import type { FileChange } from '../changes/ChangeCollector.js';
import type { SessionEventMap } from './events.js';

export interface SessionResult {
  success: boolean;
  goal: string;
  strategy: ExecutionStrategy;
  mode: AgentMode;
  agentUsed?: string;
  primaryResult?: string;
  fileChanges: ProposedFileChange[];
  appliedChanges: string[];
  errors: string[];
  duration: number;
  /**
   * EAM-P05 CP-11 — the task partition this run produced, when it produced one.
   *
   * Optional and absent by default: the orchestrator does not fabricate task states to fill a
   * checkpoint. A run that produced no task partition leaves the checkpoint to record only what was
   * actually observed.
   */
  taskStates?: Array<{ id: string; title: string; state: string }>;
}

const SYSTEM_PROMPT = `
[EamilOS 1.6.0 — Unified Autonomous Multi-Agent Kernel]
You are operating as a specialized intelligence node within EamilOS.
Generate verified, validated, production-ready working code.
NO PLACEHOLDERS, NO TODOS, NO DESCRIPTIONS.
Respond with valid JSON:
{
  "summary": "Architectural overview",
  "files": [{"path": "relative/path.ext", "content": "..."}]
}
`.trim();

/**
 * EAM-P05 CP-01 — adapt a discovered agent record to the router's `HarnessDescriptor` shape.
 *
 * The registry and the router describe the same thing differently: the registry's `RegisteredAgent`
 * is flat and optional-heavy, the router's descriptor is strict. Rather than change either (both
 * have consumers), the adapter is explicit and total — every field the descriptor requires is
 * derived from something the registry actually said. `provider` falls back to the agent id, which is
 * what `keyForDescriptor` assumes for an unbound harness, so the two stay consistent.
 */
function toHarnessDescriptor(agent: unknown): HarnessDescriptor {
  const record = (agent ?? {}) as Record<string, unknown>;
  const id = typeof record.id === 'string' && record.id.length > 0 ? record.id : 'unknown';
  const capabilities = (record.capabilities ?? {}) as Record<string, boolean>;
  return {
    id,
    name: typeof record.name === 'string' && record.name.length > 0 ? record.name : id,
    kind: 'cli',
    provider: typeof record.provider === 'string' && record.provider.length > 0 ? record.provider : id,
    args: [],
    capabilities: {
      supportsStreaming: Boolean(capabilities.supportsStreaming),
      supportsFiles: Boolean(capabilities.supportsFiles ?? capabilities.code),
      supportsImages: Boolean(capabilities.supportsImages),
      supportsTools: Boolean(capabilities.supportsTools ?? capabilities.code),
      supportsCancellation: Boolean(capabilities.supportsCancellation),
    },
    supportedModes: ['execution'],
    status: 'available',
    availability: { available: true },
  } as unknown as HarnessDescriptor;
}

export class SessionOrchestrator extends EventEmitter {
  private registry: AgentRegistry;
  private config: SessionConfig;
  private constraintEnforcer: ConstraintEnforcer;
  private stagingWorkspace: StagingWorkspace;
  private sessionStore: SessionStore;
  private agents: Map<string, EamilOSAgent> = new Map();
  private startTime = 0;
  private sessionId = '';
  private fileChanges: ProposedFileChange[] = [];
  private policy: ExecutionPolicy;
  private permissionService: ReturnType<typeof getPermissionService>;
  private agentLogFiles: Map<string, string> = new Map();
  private eventSession: EventSourcedSession;
  private readonly invariants = new InvariantRegistry();
  private readonly agentScope = new AgentScope();
  /** Canonical mission-level history; EventSourcedSession remains the compatibility projection. */
  private missionEventStore: MissionEventStore;
  /**
   * EAM-P05 CP-01 (P04-D-02, FD-004 item 4) — the resource authority, when one is supplied.
   *
   * When present, this session may only execute a harness the gate named. It is not a preference
   * and not a hint: `routeTask`'s ranking is discarded, and a `null` harness means nothing runs.
   * When absent, behaviour is exactly Phase 03's — preserved deliberately, so the inherited suite
   * keeps proving something true.
   */
  private readonly resourceGate: ResourceGate | null;

  /**
   * EAM-P05 CP-11 — the continuity layer, when one is supplied.
   *
   * This is the caller the continuity components did not have. Before it existed, `EngineeringMemoryStore`,
   * `CheckpointStore`, workspace capture and context reconstruction were built and tested but invoked by
   * nothing; `PRODUCTION-INTEGRATION-MATRIX.md` recorded six `NOT_WIRED` rows because a green unit suite
   * proves a component works, not that the product uses it.
   */
  private readonly continuity: import('../continuity/SessionContinuity.js').SessionContinuity | null;
  /**
   * EAM-P06 CP-06 — the terminal backend, when one is supplied (D-06-01/D-06-02).
   *
   * Held rather than merely accepted so that a later checkpoint can route execution onto it. At this
   * checkpoint it is available to the session and reported in the result, but the harness launch
   * itself is unchanged: routing execution through it is CP-08/CP-09 work, and claiming it now
   * would be the "adapter exists" completion §AL explicitly rejects.
   */
  private readonly terminalBackend: import('../terminal/backend/TerminalBackendContract.js').TerminalBackend | null;
  /** EAM-P06 CP-08 — the authoritative runtime that owns process creation. */
  private readonly executionRuntime: import('../execution/authoritative/AuthoritativeExecutionRuntime.js').AuthoritativeExecutionRuntime | null;

  constructor(config: SessionConfig) {
    super();
    this.config = {
      maxRetries: 3,
      timeoutMs: 240000,
      ...config,
    };
    this.registry = config.registry ?? AgentRegistry.create();
    this.constraintEnforcer = getConstraintEnforcer();
    this.stagingWorkspace = getStagingWorkspace();
    this.sessionStore = getSessionStore();
    this.policy = parsePolicy(config.policy);
    this.permissionService = getPermissionService();
    this.eventSession = new EventSourcedSession('uninitialized', { status: 'created', goal: config.goal });
    this.missionEventStore = new MissionEventStore();
    this.resourceGate = config.resourceGate ?? null;
    this.continuity = config.continuity ?? null;
    this.terminalBackend = config.terminalBackend ?? null;
    this.executionRuntime = config.executionRuntime ?? null;
    this.permissionService.on('permission:requested', (request) => {
      this.emit('permission.requested', {
        agentId: request.agentId,
        action: request.action,
        details: request.reason,
        requestId: request.id,
      });
    });
  }

  on<K extends keyof SessionEventMap>(event: K, listener: (data: SessionEventMap[K]) => void): this {
    return super.on(event, listener);
  }

  emit<K extends keyof SessionEventMap>(event: K, data: SessionEventMap[K]): boolean {
    return super.emit(event, data);
  }

  private async commitEvent(type: string, data: Record<string, unknown>): Promise<void> {
    await this.eventSession.append(type, data);
    const missionEvent = this.toMissionEvent(type, data);
    if (missionEvent) {
      await this.missionEventStore.append(missionEvent);
    }
    this.emit(type as keyof SessionEventMap, data as never);
  }

  private toMissionEvent(type: string, data: Record<string, unknown>): Parameters<MissionEventStore['append']>[0] | undefined {
    const missionId = this.sessionId;
    switch (type) {
      case 'session.started':
        return { missionId, type: 'runtime.started', actor: 'session-orchestrator', payload: { goal: data.goal, mode: data.mode, strategy: data.strategy } };
      case 'session.completed':
        return { missionId, type: 'runtime.completed', actor: 'session-orchestrator', payload: { success: data.success, duration: data.duration } };
      case 'session.cancelled':
        return { missionId, type: 'runtime.stopped', actor: 'session-orchestrator', payload: { reason: data.reason } };
      case 'session.error':
        return { missionId, type: 'runtime.failed', actor: 'session-orchestrator', payload: { error: data.error } };
      default:
        return undefined;
    }
  }

  private throwIfAborted(): void {
    if (this.config.signal?.aborted) {
      throw new Error('Mission cancelled');
    }
  }

  async run(): Promise<SessionResult> {
    this.startTime = Date.now();
    this.sessionId = `session_${randomUUID()}`;
    this.missionEventStore = new MissionEventStore();
    this.eventSession = new EventSourcedSession(this.sessionId, {
      status: 'created',
      goal: this.config.goal,
      mode: this.config.mode,
      strategy: this.config.strategy,
    });
    await this.eventSession.load();
    this.invariants.register('eamilos.session', (fail) => {
      const events = this.eventSession.eventsSnapshot();
      let started = 0;
      let terminal = 0;
      for (const event of events) {
        if (event.type === 'agent.started') started += 1;
        if (event.type === 'agent.completed' || event.type === 'agent.error' || event.type === 'agent.cancelled') terminal += 1;
      }
      if (terminal > started) fail('agent terminal event count exceeded agent.started count');
    });
    const errors: string[] = [];

    await this.commitEvent('session.started', { goal: this.config.goal, mode: this.config.mode, strategy: this.config.strategy });
    this.emit('session.started', {
      goal: this.config.goal,
      strategy: this.config.strategy,
      mode: this.config.mode,
    });

    this.sessionStore.createSession(this.config.goal, this.config.mode, this.config.strategy, this.sessionId);

    let finalResult: SessionResult | null = null;
    /**
     * EAM-P05 CP-01 — the reservation taken for this session, released in `finally` whether the run
     * succeeds, fails, or is cancelled. V.11: a reservation is always released or expired; the TTL is
     * a backstop for a killed process, not the normal path.
     */
    let reservation: import('../resources/Reservations.js').Reservation | null = null;
    /**
     * CP-11 — continuity bookkeeping. Declared outside the try so `finally` can close the run even when
     * it is cancelled or throws.
     */
    let continuityStart: import('../continuity/SessionContinuity.js').ContinuityOutcome | null = null;
    const continuityLayer = this.continuity;
    let continuityTasks: Array<{ id: string; title: string; state: string }> = [];

    try {
      this.throwIfAborted();
      // Only detect if registry is not already populated
      const hasAgents = this.registry.getAllAgents().length > 0;
      if (!hasAgents) {
        await this.registry.detect();
      }
      this.throwIfAborted();

      // EAM-P05 CP-01 — the resource authority is consulted BEFORE planning and routing, and its
      // answer replaces both. Deciding after `routeTask` would be deciding with the old ranking
      // already done, which is how a refusal turns into a fallthrough.
      const discovered = this.registry.getAvailableAgents(this.config.mode);
      const routed = this.routeThroughResourceAuthority(discovered);
      reservation = routed.reservation;
      if (routed.refusal !== null) {
        await this.commitEvent('session.refused', { reason: routed.refusal });
        return this.refusedResult(routed.refusal);
      }
      const available = routed.permitted as ReturnType<typeof this.registry.getAvailableAgents>;
      if (available.length === 0) {
        return this.refusedResult('no harness is available to execute this session');
      }

      // EAM-P05 CP-11 — capture before execution. This runs *after* the resource gate: a session the
      // gate refused must not leave a checkpoint behind, because a checkpoint is a statement that work
      // was about to happen.
      if (continuityLayer !== null) {
        try {
          continuityStart = continuityLayer.beginRun(this.config.goal, continuityTasks);
          this.emit('continuity.captured', {
            checkpointId: continuityStart.openingCheckpoint?.checkpointId ?? null,
            resumedFrom: continuityStart.resumed?.fromCheckpointId ?? null,
            gaps: continuityStart.gaps,
          });
        } catch (error) {
          // Continuity failure never blocks execution: it is evidence *about* the run, not a
          // precondition for it. The gap is emitted so it cannot vanish.
          this.emit('continuity.failed', { stage: 'begin', error: error instanceof Error ? error.message : String(error) });
        }
      }

      // Plan: decompose goal into subtasks
      const plan = planTask(this.config.goal, available.length > 0 ? available : undefined);

       // Determine effective strategy
      const effectiveStrategy: ExecutionStrategy =
        this.config.strategy === 'swarm' ? 'swarm' :
        this.config.strategy === 'single-fallback' ? 'single-fallback' :
        suggestExecutionStrategy(plan, available.length);

      // Route: pick best agent and fallback chain
      const routing = routeTask({
        plan,
        availableAgents: available,
        mode: this.config.mode,
        strategy: effectiveStrategy,
        preferredAgent: this.config.preferredAgent,
      });

      let result: SessionResult;

      switch (effectiveStrategy) {
        case 'single':
          result = await this.executeSingle(routing);
          break;
        case 'single-fallback':
        case 'fallback':
          result = await this.executeFallback(routing);
          break;
        case 'swarm':
          result = await this.executeSwarm(routing);
          break;
        default:
          result = await this.executeSingle(routing);
      }

      finalResult = result;
      // Task states are reported by the execution path when it has them. Absent means the run did not
      // produce a task partition, and the checkpoint records that honestly instead of inventing states.
      continuityTasks = result.taskStates ?? continuityTasks;
      result.duration = Date.now() - this.startTime;
      await this.commitEvent('session.completed', { success: result.success, duration: result.duration });
      return result;
    } catch (err) {
      const cancelled = this.config.signal?.aborted === true;
      const msg = cancelled ? 'Mission cancelled' : (err instanceof Error ? err.message : String(err));
      errors.push(msg);
      if (cancelled) await this.commitEvent('session.cancelled', { reason: msg });
      else await this.commitEvent('session.error', { error: msg });
      return {
        success: false,
        goal: this.config.goal,
        strategy: this.config.strategy,
        mode: this.config.mode,
        fileChanges: this.fileChanges,
        appliedChanges: [],
        errors,
        duration: Date.now() - this.startTime,
      };
    } finally {
      // Consumption is not known here, so the reservation is released without an actual figure
      // rather than with a guessed one. A guess would corrupt the ledger's consumed total, which is
      // the number a later decision depends on.
      if (reservation !== null && this.resourceGate?.routing != null) {
        this.resourceGate.routing.release(reservation);
      }

      // CP-11 — record the outcome as durable memory and close with a checkpoint. Runs for success,
      // failure and cancellation alike: an interrupted run is exactly the case a replacement harness
      // most needs evidence about.
      if (continuityLayer !== null && continuityStart !== null) {
        try {
          const ended = continuityLayer.endRun(
            {
              success: finalResult?.success ?? false,
              tasks: continuityTasks,
              summary: finalResult?.agentUsed !== undefined
                ? `${this.config.goal} — executed by ${finalResult.agentUsed}`
                : this.config.goal,
              ...(errors.length > 0 ? { error: errors.join('; ') } : {}),
            },
            continuityStart.resumed,
          );
          this.emit('continuity.recorded', {
            checkpointId: ended.closingCheckpoint?.checkpointId ?? null,
            memoryWrites: ended.memoryWrites,
            gaps: ended.gaps,
          });
        } catch (error) {
          this.emit('continuity.failed', { stage: 'end', error: error instanceof Error ? error.message : String(error) });
        }
      }
      await this.invariants.verify();
      this.sessionStore.recordResult(
        finalResult?.success ?? (!errors.length),
        finalResult?.agentUsed,
        finalResult?.duration ?? (Date.now() - this.startTime),
        finalResult?.errors ?? errors
      );
      await this.sessionStore.save();
      this.stagingWorkspace.cleanupAll();
    }
  }

  /**
   * EAM-P05 CP-01 (P04-D-02, FD-004 items 4 and 5) — the single point where the resource authority
   * constrains this session.
   *
   * ## Why this is one function and not a check in each executor
   *
   * `SessionOrchestrator` has several ways to reach an adapter: single, fallback, swarm, and the
   * registry's own "best" shortcut. A guard written into each of them is a guard that will be
   * forgotten in the fifth one — which is exactly how P04-D-02 happened in the first place. So the
   * gate is consulted once, here, and every executor receives a list that is already restricted.
   *
   * ## What the gate is asked
   *
   * The task shape is derived from the goal, not invented: no capabilities are claimed on the
   * user's behalf, so the router sees an unconstrained task and its policy decision — not a
   * capability guess — is what governs. `harnesses` is what discovery actually saw, because the
   * router must choose among things that exist.
   *
   * ## What happens when it refuses
   *
   * `SessionResult` with `success: false` and the gate's own reason. Not an empty success, not a
   * silent fallthrough to the old ranking. A refusal that reads like a success is how a bypass gets
   * reported as a pass.
   */
  private routeThroughResourceAuthority(available: unknown[]): {
    permitted: unknown[];
    refusal: string | null;
    reservation: import('../resources/Reservations.js').Reservation | null;
  } {
    if (this.resourceGate === null || !this.resourceGate.active) {
      return { permitted: available, refusal: null, reservation: null };
    }

    const descriptors = available.map((agent) => toHarnessDescriptor(agent));

    const outcome = this.resourceGate.decide({
      task: {
        // A synthetic task carrying only what is known. `requiredCapabilities` is empty because the
        // TUI prompt has not been analysed into capabilities, and asserting some would be a guess
        // dressed as a requirement.
        id: 'session-task',
        requiredCapabilities: [],
      } as never,
      harnesses: descriptors,
      retrySameHarness: false,
    });

    if (outcome.harnessId === null) {
      return { permitted: [], refusal: outcome.reason, reservation: null };
    }

    const chosen = available.filter((agent) => (agent as { id?: string }).id === outcome.harnessId);
    if (chosen.length === 0) {
      // The gate named something discovery did not offer. Refusing is the only safe reading: a
      // harness nobody listed cannot have been checked for eligibility.
      return {
        permitted: [],
        refusal: `resource authority selected '${outcome.harnessId}', which discovery did not report as available`,
        reservation: null,
      };
    }

    // FD-004 item 4 names the *reservation* boundary alongside policy, eligibility, ranking and
    // dispatch. Reserving here — before the adapter exists — is what stops two concurrent sessions
    // both being told the last unallocated unit is theirs.
    const reservation = this.reserveFor(outcome.decision, outcome.harnessId);
    if (reservation.ok === false) {
      return { permitted: [], refusal: reservation.reason, reservation: null };
    }

    this.emit('resource.routed', {
      harnessId: outcome.harnessId,
      reason: outcome.reason,
      preferenceOverridden: outcome.preferenceOverridden,
    } as never);

    return { permitted: chosen, refusal: null, reservation: reservation.reservation };
  }

  /**
   * Reserve capacity for this session's single execution.
   *
   * A session runs one goal, so the reservation is one unit against the routed resource and its TTL
   * is the session timeout. A resource with **no declared capacity** is not reservable — the ledger
   * refuses to reserve blind (`no capacity is declared`), and refusing is correct: inventing a
   * capacity would let the reservation layer claim to protect an allowance it never read. In that
   * case a reservation is skipped rather than failing the session, and the skip is emitted so it is
   * visible rather than assumed away.
   */
  private reserveFor(
    decision: import('../resources/ResourceRouter.js').RoutingDecision | null,
    harnessId: string,
  ): { ok: boolean; reason: string; reservation: import('../resources/Reservations.js').Reservation | null } {
    if (decision === null || this.resourceGate === null) {
      return { ok: true, reason: 'no routing decision to reserve against', reservation: null };
    }
    const gateRouter = this.resourceGate.routing;
    if (gateRouter === null) {
      return { ok: true, reason: 'resource gate holds no router', reservation: null };
    }

    const outcome = gateRouter.reserve(decision, {
      amount: 1,
      holder: `session:${this.sessionId || 'unnamed'}:${harnessId}`,
      ttlMs: this.config.timeoutMs ?? 240000,
    });

    if (outcome.ok) {
      this.emit('resource.reserved', { reservationId: outcome.reservation.reservationId, harnessId } as never);
      return { ok: true, reason: 'reserved', reservation: outcome.reservation };
    }

    // No declared capacity is an absence of information, not a refusal by policy.
    if (/no capacity is declared/.test(outcome.reason)) {
      this.emit('resource.unreserved', { harnessId, reason: outcome.reason } as never);
      return { ok: true, reason: outcome.reason, reservation: null };
    }

    return { ok: false, reason: `resource reservation refused: ${outcome.reason}`, reservation: null };
  }

  private refusedResult(reason: string): SessionResult {
    return {
      success: false,
      goal: this.config.goal,
      strategy: this.config.strategy,
      mode: this.config.mode,
      fileChanges: [],
      appliedChanges: [],
      errors: [`Resource policy refused to execute: ${reason}`],
      duration: Date.now() - this.startTime,
    };
  }

  private async executeSingle(routing: import('../routing/AgentRouter.js').RoutingDecision): Promise<SessionResult> {
    const agentId = routing.selectedAgents[0] || this.config.preferredAgent;
    // When the resource authority is in force there is no "best adapter" escape hatch: asking the
    // registry for whatever it likes would re-open the bypass through the back door.
    const agent = agentId
      ? AgentFactory.createAdapter(agentId, { workingDir: this.config.workingDir, timeoutMs: this.config.timeoutMs, ...(this.executionRuntime ? { executionRuntime: this.executionRuntime } : {}) })
      : this.resourceGate !== null && this.resourceGate.active
        ? null
        : await AgentFactory.createBestAdapter(this.registry, this.config.mode);

    if (!agent) {
      return this.noAgentResult(
        this.resourceGate !== null && this.resourceGate.active
          ? 'The resource authority permitted no harness for this session'
          : 'No available agent found',
      );
    }

    this.agents.set(agent.id, agent);
    this.agentScope.create(agent.id, agent.capabilities ? Object.keys(agent.capabilities).filter(k => (agent.capabilities as any)[k]) : []);

    if (this.config.mode === 'communication') {
      return this.executeInCommunicationMode(agent);
    }

    return this.executeAgentWithChanges(agent, this.config.goal);
  }

  private async executeAgentForMode(agent: EamilOSAgent, prompt: string): Promise<SessionResult> {
    if (this.config.mode === 'communication') {
      return this.executeInCommunicationMode(agent);
    }
    return this.executeAgentWithChanges(agent, prompt);
  }

  private async executeFallback(routing: import('../routing/AgentRouter.js').RoutingDecision): Promise<SessionResult> {
    const primaryId = routing.selectedAgents[0] || this.config.preferredAgent;
    const routed = this.resourceGate !== null && this.resourceGate.active;
    const preferred = primaryId
      ? AgentFactory.createAdapter(primaryId, { workingDir: this.config.workingDir, timeoutMs: this.config.timeoutMs, ...(this.executionRuntime ? { executionRuntime: this.executionRuntime } : {}) })
      : routed
        ? null
        : await AgentFactory.createBestAdapter(this.registry, this.config.mode);

    if (!preferred) {
      return this.noAgentResult(
        routed
          ? 'The resource authority permitted no harness for this session'
          : 'No available agent found',
      );
    }

    const allAvailable = this.registry.getAvailableAgents(this.config.mode);
    // Routed sessions do not expand the candidate list beyond what the authority permitted:
    // "everything else that happens to be available" is precisely the unauthorized fallback FD-004
    // item 5 requires us to prevent.
    const remainingAvailable = routed
      ? []
      : allAvailable
          .filter(a => a.id !== preferred.id && !routing.fallbackChain.includes(a.id))
          .sort((a, b) => a.priority - b.priority)
          .map(a => a.id);

    const candidateIds = [
      preferred.id,
      ...routing.fallbackChain,
      ...remainingAvailable,
    ];

    const allErrors: string[] = [];

    for (let i = 0; i < candidateIds.length; i++) {
      this.throwIfAborted();
      const agentId = candidateIds[i];
      const adapter = AgentFactory.createAdapter(agentId, {
        workingDir: this.config.workingDir,
        ...(this.executionRuntime ? { executionRuntime: this.executionRuntime } : {}),
        timeoutMs: this.config.timeoutMs,
      });
      if (!adapter) continue;

      this.agents.set(adapter.id, adapter);
      if (!this.agentScope.get(adapter.id)) this.agentScope.create(adapter.id, Object.keys(adapter.capabilities).filter(k => Boolean((adapter.capabilities as any)[k])));

      if (i > 0) {
        this.emit('agent.fallback', {
          from: candidateIds[i - 1],
          to: agentId,
          reason: allErrors[allErrors.length - 1] || `${candidateIds[i - 1]} failed`,
        });
        this.sessionStore.recordFallback(candidateIds[i - 1], agentId);
      }

      const result = await this.executeAgentForMode(adapter, this.config.goal);

      if (result.success && result.errors.length === 0) {
        return { ...result, strategy: this.config.strategy, agentUsed: agentId };
      }

      const err = result.errors[0] ?? `${agentId} failed`;
      allErrors.push(`${agentId}: ${err}`);

      if (i < candidateIds.length - 1) {
        const errorType = classifyAgentError(err, '');
        if (!isFallbackTrigger(errorType)) {
          break;
        }
      }
    }

    return {
      success: false,
      goal: this.config.goal,
      strategy: this.config.strategy,
      mode: this.config.mode,
      agentUsed: candidateIds[candidateIds.length - 1] ?? primaryId ?? preferred.id,
      fileChanges: [],
      appliedChanges: [],
      errors: allErrors,
      duration: Date.now() - this.startTime,
    };
  }

  private async executeSwarm(routing: import('../routing/AgentRouter.js').RoutingDecision): Promise<SessionResult> {
    // Routed sessions never widen a swarm beyond the resources the authority admitted. An unrouted
    // session keeps the Phase 03 behaviour of fanning out to the first three available agents.
    const routed = this.resourceGate !== null && this.resourceGate.active;
    const agentIds = routing.selectedAgents.length > 0
      ? routing.selectedAgents
      : routed
        ? []
        : this.registry.getAvailableAgents(this.config.mode).slice(0, 3).map(a => a.id);

    if (agentIds.length === 0) {
      return this.noAgentResult('No available agents for swarm');
    }

    for (let i = 0; i < agentIds.length; i++) {
      this.prepareAgentLogFile(agentIds[i], this.callsignForIndex(i));
    }

    await this.startSwarmTerminals(agentIds);

    const promises = agentIds.map(async (id) => {
      const session = this.stagingWorkspace.createSession(id, this.config.workingDir);
      const stagingDir = session.workspaceDir;
      const beforeSnapshot = takeWorkspaceSnapshot(stagingDir);

      const adapter = AgentFactory.createAdapter(id, {
        workingDir: stagingDir,
        timeoutMs: this.config.timeoutMs,
      });
      if (!adapter) return null;

      this.agents.set(adapter.id, adapter);
      const response = await this.executeAgentSafely(adapter, this.config.goal, stagingDir);

      const afterSnapshot = takeWorkspaceSnapshot(stagingDir);
      const detectedChanges = diffWorkspace(beforeSnapshot, afterSnapshot, stagingDir, id);
      const fileChanges: ProposedFileChange[] = detectedChanges.map(d => ({
        path: d.path,
        action: d.action === 'deleted' ? 'delete' as const : d.action === 'modified' ? 'modify' as const : 'create' as const,
        content: d.content,
        sourceAgentId: id,
      }));

      return { ...response, fileChanges: [...fileChanges, ...response.fileChanges] };
    });

    const results = await Promise.allSettled(promises);

    const successes = results.filter(
      (r): r is PromiseFulfilledResult<AgentResponse> => r.status === 'fulfilled' && r.value !== null && r.value.success
    ).map(r => r.value);

    if (successes.length === 0) {
      return {
        success: false,
        goal: this.config.goal,
        strategy: 'swarm',
        mode: this.config.mode,
        fileChanges: this.fileChanges,
        appliedChanges: [],
        errors: ['All swarm agents failed'],
        duration: Date.now() - this.startTime,
      };
    }

    const best = successes.reduce((a, b) =>
      this.scoreAgentResponse(a) >= this.scoreAgentResponse(b) ? a : b
    );
    const resolvedChanges = await this.resolveSwarmFileChanges(successes);
    this.fileChanges = resolvedChanges;

    const applyResult =
      this.config.mode === 'execution'
        ? await this.applyResolvedSwarmChanges(resolvedChanges)
        : { applied: [], errors: [] };

    return {
      success: applyResult.errors.length === 0,
      goal: this.config.goal,
      strategy: 'swarm',
      mode: this.config.mode,
      agentUsed: best.agentId,
      primaryResult: best.content,
      fileChanges: resolvedChanges,
      appliedChanges: applyResult.applied,
      errors: applyResult.errors,
      duration: Date.now() - this.startTime,
    };
  }

  private async startSwarmTerminals(agentIds: string[]): Promise<void> {
    const canMultiplex = AdaptiveMultiplexer.isMultiplexingSupported();

    if (!canMultiplex) {
      this.emitAgentOutput('eamilos', 'No multiplex-capable terminal detected. Streaming agent output inside EamilOS TUI.\n');
      return;
    }

    const multiplexer = getAdaptiveMultiplexer();

    const terminals = agentIds.map((agentId, index) => {
      const callsign = this.callsignForIndex(index);
      const isolatedDir = this.constraintEnforcer.createIsolatedContext(
        agentId,
        this.config.workingDir
      );
      const logPath = this.prepareAgentLogFile(agentId, callsign);

      return {
        id: agentId,
        callsign,
        command: 'tail',
        args: ['-f', logPath],
        cwd: isolatedDir,
        mode: this.config.mode,
      };
    });

    const spawned = await multiplexer.spawnAgentTerminals(terminals, this.config.workingDir);

    for (const term of spawned) {
      this.emitAgentOutput(term.agentId, `Terminal pane spawned for ${term.callsign} (${term.mode}).
`);
    }
  }

  private prepareAgentLogFile(agentId: string, callsign: string): string {
    const logDir = resolve(
      this.config.workingDir,
      '.eamilos',
      'agent-logs',
      String(this.startTime || Date.now()),
      callsign
    );
    mkdirSync(logDir, { recursive: true });
    const logPath = resolve(logDir, 'output.log');
    writeFileSync(logPath, `[${new Date().toISOString()}] [${callsign}] ${agentId} ready
`);
    this.agentLogFiles.set(agentId, logPath);
    return logPath;
  }

  private appendAgentLog(agentId: string, content: string): void {
    const logPath = this.agentLogFiles.get(agentId);
    if (!logPath) return;
    try {
      appendFileSync(logPath, content);
    } catch { /* ignore */ }
  }

  private emitAgentOutput(agentId: string, content: string): void {
    this.appendAgentLog(agentId, content.endsWith('\n') ? content : `${content}\n`);
    this.emit('agent.output', { agentId, content });
  }

  private callsignForIndex(index: number): string {
    const callsigns = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'];
    return callsigns[index] ?? `Agent-${index + 1}`;
  }

  private scoreAgentResponse(response: AgentResponse): number {
    let score = 0;

    if (response.success) score += 100;
    if (!response.error) score += 50;
    if (response.fileChanges?.length) score += response.fileChanges.length * 20;

    try {
      const parsed = JSON.parse(response.content);
      if (parsed.summary) score += 10;
      if (Array.isArray(parsed.files)) score += 30;
    } catch {
      // not JSON
    }

    if (/TODO|FIXME|placeholder/i.test(response.content)) score -= 50;
    if (/error|exception|failed/i.test(response.content.slice(0, 500))) score -= 20;

    score += Math.min(response.content.length / 500, 20);

    return score;
  }

  private async resolveSwarmFileChanges(successes: AgentResponse[]): Promise<ProposedFileChange[]> {
    const byPath = new Map<string, ProposedFileChange[]>();

    for (const response of successes) {
      for (const change of response.fileChanges ?? []) {
        const existing = byPath.get(change.path) ?? [];
        existing.push(change);
        byPath.set(change.path, existing);
      }
    }

    const arbiter = new ConflictArbiter();
    const resolved: ProposedFileChange[] = [];

    for (const [path, changes] of byPath) {
      if (changes.length === 1) {
        resolved.push(changes[0]!);
        continue;
      }

      const contentCandidates = changes.filter((c) => c.content !== undefined);

      if (contentCandidates.length === 0) {
        resolved.push(changes[0]!);
        continue;
      }

      const candidates = contentCandidates.map((change) => ({
        callsign: change.sourceAgentId,
        path,
        content: change.content ?? '',
        hash: ConflictArbiter.computeHash(
          change.sourceAgentId,
          path,
          change.content ?? ''
        ),
      }));

      const resolution = await arbiter.arbitrate(candidates);
      const winner = contentCandidates.find(
        (change) =>
          change.sourceAgentId === resolution.winner.callsign &&
          change.path === resolution.winner.path &&
          (change.content ?? '') === resolution.winner.content
      );

      resolved.push(winner ?? contentCandidates[0]!);

      this.emitAgentOutput('arbiter', `Resolved conflict for ${path}: ${resolution.winner.callsign} (${resolution.method})
`);
    }

    return resolved;
  }

  private async executeInCommunicationMode(agent: EamilOSAgent): Promise<SessionResult> {
    this.throwIfAborted();
    const workingDir = this.constraintEnforcer.createIsolatedContext(agent.id, this.config.workingDir);
    await this.commitEvent('agent.started', { agentId: agent.id });
    this.sessionStore.recordAgentSelected(agent.id);

    const request: AgentRequest = {
      id: `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      sessionId: this.sessionId,
      prompt: `[READ-ONLY MODE] Analyze and provide recommendations only. Do not modify any files.

Task: ${this.config.goal}`,
      systemPrompt: `${SYSTEM_PROMPT}

IMPORTANT: You are in READ-ONLY mode. Do not write, edit, or modify any files. Only analyze and propose changes.`,
      mode: 'communication',
      workingDir,
      timeoutMs: this.config.timeoutMs ?? 240000,
      signal: this.config.signal,
      onOutput: (chunk: string) => {
        this.emit('agent.output', { agentId: agent.id, content: chunk });
        this.appendAgentLog(agent.id, chunk);
      },
    };

    try {
      const response = await agent.run(request);
      this.throwIfAborted();

      if (!response.success || response.error) {
        const error = response.error ?? response.content ?? `${agent.id} failed`;
        await this.commitEvent('agent.error', { agentId: agent.id, error });
        return {
          success: false,
          goal: this.config.goal,
          strategy: this.config.strategy,
          mode: 'communication',
          agentUsed: agent.id,
          fileChanges: [],
          appliedChanges: [],
          errors: [error],
          duration: Date.now() - this.startTime,
        };
      }

      await this.commitEvent('agent.completed', { agentId: agent.id, result: { success: response.success, content: response.content } });
      this.sessionStore.recordTerminalOutput(agent.id, response.content);

      return {
        success: true,
        goal: this.config.goal,
        strategy: this.config.strategy,
        mode: 'communication',
        agentUsed: agent.id,
        primaryResult: response.content,
        fileChanges: [],
        appliedChanges: [],
        errors: [],
        duration: Date.now() - this.startTime,
      };
    } catch (err) {
      if (this.config.signal?.aborted) {
        await this.commitEvent('agent.cancelled', { agentId: agent.id, reason: 'Mission cancelled' });
        return {
          success: false,
          goal: this.config.goal,
          strategy: this.config.strategy,
          mode: 'communication',
          agentUsed: agent.id,
          fileChanges: [],
          appliedChanges: [],
          errors: ['Mission cancelled'],
          duration: Date.now() - this.startTime,
        };
      }
      const msg = err instanceof Error ? err.message : String(err);
      await this.commitEvent('agent.error', { agentId: agent.id, error: msg });
      return {
        success: false,
        goal: this.config.goal,
        strategy: this.config.strategy,
        mode: 'communication',
        agentUsed: agent.id,
        fileChanges: [],
        appliedChanges: [],
        errors: [msg],
        duration: Date.now() - this.startTime,
      };
    }
  }

  private async executeAgentSafely(agent: EamilOSAgent, prompt: string, workingDir?: string): Promise<AgentResponse> {
    this.emit('agent.started', { agentId: agent.id });
    this.emitAgentOutput(agent.id, `Starting ${agent.id}...
`);
    this.sessionStore.recordAgentSelected(agent.id);

    const request: AgentRequest = {
      id: `req_${Date.now()}`,
      sessionId: this.sessionId,
      prompt,
      systemPrompt: SYSTEM_PROMPT,
      mode: this.config.mode,
      workingDir: workingDir ?? this.config.workingDir,
      timeoutMs: this.config.timeoutMs ?? 240000,
      signal: this.config.signal,
      onOutput: (chunk: string) => {
        this.emit('agent.output', { agentId: agent.id, content: chunk });
        this.appendAgentLog(agent.id, chunk);
      },
    };

    try {
      const response = await agent.run(request);
      if (this.config.signal?.aborted) {
        this.emit('agent.cancelled', { agentId: agent.id, reason: 'Mission cancelled' });
        return { agentId: agent.id, success: false, content: '', fileChanges: [], error: 'Mission cancelled', errorType: 'timeout', durationMs: 0 };
      }
      if (response.success) this.emit('agent.completed', { agentId: agent.id, result: response });
      else this.emit('agent.error', { agentId: agent.id, error: response.error ?? 'Agent failed', errorType: response.errorType });
      return response;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emit('agent.error', { agentId: agent.id, error: msg });
      return {
        agentId: agent.id,
        success: false,
        content: '',
        fileChanges: [],
        error: msg,
        errorType: 'unknown',
        durationMs: 0,
      };
    }
  }

  private async executeAgentWithChanges(agent: EamilOSAgent, prompt: string): Promise<SessionResult> {
    const session = this.stagingWorkspace.createSession(agent.id, this.config.workingDir);
    const stagingDir = session.workspaceDir;

    const beforeSnapshot = takeWorkspaceSnapshot(stagingDir);

    const request: AgentRequest = {
      id: `req_${Date.now()}`,
      sessionId: this.sessionId,
      prompt,
      systemPrompt: SYSTEM_PROMPT,
      mode: 'execution',
      workingDir: stagingDir,
      timeoutMs: this.config.timeoutMs ?? 240000,
      signal: this.config.signal,
      onOutput: (chunk: string) => {
        this.emit('agent.output', { agentId: agent.id, content: chunk });
        this.appendAgentLog(agent.id, chunk);
      },
    };

    let response: AgentResponse;
    try {
      this.throwIfAborted();
      this.emit('agent.started', { agentId: agent.id });
      this.sessionStore.recordAgentSelected(agent.id);
      this.emitAgentOutput(agent.id, `Starting ${agent.id} in staging workspace...
`);
      response = await agent.run(request);
      if (this.config.signal?.aborted) {
        this.emit('agent.cancelled', { agentId: agent.id, reason: 'Mission cancelled' });
        return {
          success: false,
          goal: this.config.goal,
          strategy: this.config.strategy,
          mode: this.config.mode,
          agentUsed: agent.id,
          fileChanges: response.fileChanges ?? [],
          appliedChanges: [],
          errors: ['Mission cancelled'],
          duration: Date.now() - this.startTime,
        };
      }
      if (response.content) {
        this.appendAgentLog(agent.id, response.content.endsWith('\n') ? response.content : `${response.content}\n`);
      }
      if (!response.success || response.error) {
        const error = response.error ?? response.content ?? `${agent.id} failed`;
        this.emit('agent.error', { agentId: agent.id, error });
        return {
          success: false,
          goal: this.config.goal,
          strategy: this.config.strategy,
          mode: this.config.mode,
          agentUsed: agent.id,
          primaryResult: undefined,
          fileChanges: [],
          appliedChanges: [],
          errors: [error],
          duration: Date.now() - this.startTime,
        };
      }
      this.emit('agent.completed', { agentId: agent.id, result: response });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emit('agent.error', { agentId: agent.id, error: msg });
      return {
        success: false,
        goal: this.config.goal,
        strategy: this.config.strategy,
        mode: this.config.mode,
        agentUsed: agent.id,
        fileChanges: [],
        appliedChanges: [],
        errors: [msg],
        duration: Date.now() - this.startTime,
      };
    }

    const afterSnapshot = takeWorkspaceSnapshot(stagingDir);
    const detectedChanges = diffWorkspace(beforeSnapshot, afterSnapshot, stagingDir, agent.id);

    this.emit('changes.collected', { changes: detectedChanges });

    if (detectedChanges.length === 0) {
      return {
        success: response.success,
        goal: this.config.goal,
        strategy: this.config.strategy,
        mode: this.config.mode,
        agentUsed: agent.id,
        primaryResult: response.content,
        fileChanges: response.fileChanges,
        appliedChanges: [],
        errors: response.error ? [response.error] : [],
        duration: Date.now() - this.startTime,
      };
    }

    const validationResult = validateChanges(detectedChanges, this.policy);
    this.emit('validation.started', {});

    if (!validationResult.valid) {
      this.emit('validation.failed', { errors: validationResult.issues.filter(i => i.severity === 'error').map(i => i.message) });
      return {
        success: false,
        goal: this.config.goal,
        strategy: this.config.strategy,
        mode: this.config.mode,
        agentUsed: agent.id,
        primaryResult: response.content,
        fileChanges: response.fileChanges,
        appliedChanges: [],
        errors: validationResult.issues.filter(i => i.severity === 'error').map(i => `[${i.path}] ${i.message}`),
        duration: Date.now() - this.startTime,
      };
    }

    this.emit('validation.passed', {});

    for (const change of detectedChanges) {
      const permCheck = this.permissionService.checkFileWrite(
        this.config.projectId,
        agent.id,
        change.path,
        'file:write'
      );
      if (!permCheck.allowed && permCheck.requireApproval) {
        const request = permCheck.request;

        if (!request) {
          return {
            success: false,
            goal: this.config.goal,
            strategy: this.config.strategy,
            mode: this.config.mode,
            agentUsed: agent.id,
            primaryResult: response.content,
            fileChanges: response.fileChanges,
            appliedChanges: [],
            errors: [`Permission denied: write to ${change.path}`],
            duration: Date.now() - this.startTime,
          };
        }

        const decision = await this.permissionService.waitForDecision(request, {
          timeoutMs: 300000,
          defaultDecision: 'deny',
        });

        if (decision !== 'allow-once' && decision !== 'allow-session') {
          return {
            success: false,
            goal: this.config.goal,
            strategy: this.config.strategy,
            mode: this.config.mode,
            agentUsed: agent.id,
            primaryResult: response.content,
            fileChanges: response.fileChanges,
            appliedChanges: [],
            errors: [`Permission denied: write to ${change.path}`],
            duration: Date.now() - this.startTime,
          };
        }
      }
    }

    const applyResult = applyChanges(detectedChanges, this.config.workingDir);
    this.emit('changes.applied', { applied: applyResult.applied, failed: applyResult.failed });

    this.emit('staging.cleaned', { sessionId: session.id });

    return {
      success: applyResult.success,
      goal: this.config.goal,
      strategy: this.config.strategy,
      mode: this.config.mode,
      agentUsed: agent.id,
      primaryResult: response.content,
      fileChanges: response.fileChanges,
      appliedChanges: applyResult.applied,
      errors: applyResult.failed.map(f => `Failed to apply ${f.path}: ${f.error}`),
      duration: Date.now() - this.startTime,
    };
  }

  private async applyResolvedSwarmChanges(changes: ProposedFileChange[]): Promise<{ applied: string[]; errors: string[] }> {
    const fileChanges: FileChange[] = changes.map((change) => ({
      path: change.path,
      action: change.action === 'delete'
        ? 'deleted'
        : change.action === 'modify'
          ? 'modified'
          : 'created',
      content: change.content ?? '',
      agentId: change.sourceAgentId ?? 'swarm',
    }));

    const validationResult = validateChanges(fileChanges, this.policy);
    this.emit('validation.started', {});

    if (!validationResult.valid) {
      const errors = validationResult.issues
        .filter(i => i.severity === 'error')
        .map(i => `[${i.path}] ${i.message}`);

      this.emit('validation.failed', { errors });
      return { applied: [], errors };
    }

    this.emit('validation.passed', {});

    for (const change of fileChanges) {
      const permCheck = this.permissionService.checkFileWrite(
        this.sessionId,
        change.agentId,
        change.path,
        'file:write'
      );

      if (!permCheck.allowed && permCheck.requireApproval) {
        const request = permCheck.request;
        if (!request) {
          return { applied: [], errors: [`Permission denied: write to ${change.path}`] };
        }

        const decision = await this.permissionService.waitForDecision(request, {
          timeoutMs: 300000,
          defaultDecision: 'deny',
        });

        if (decision !== 'allow-once' && decision !== 'allow-session') {
          return { applied: [], errors: [`Permission denied: write to ${change.path}`] };
        }
      }
    }

    const result = applyChanges(fileChanges, this.config.workingDir);
    this.emit('changes.applied', { applied: result.applied, failed: result.failed });

    return {
      applied: result.applied,
      errors: result.failed.map(f => `Failed to apply ${f.path}: ${f.error}`),
    };
  }

  private findFallbackAgent(currentId: string): string | null {
    const available = this.registry.getAvailableAgents(this.config.mode);
    const fallbacks = available.filter(a => a.id !== currentId).sort((a, b) => a.priority - b.priority);
    return fallbacks[0]?.id ?? null;
  }

  private noAgentResult(error: string): SessionResult {
    return {
      success: false,
      goal: this.config.goal,
      strategy: this.config.strategy,
      mode: this.config.mode,
      fileChanges: [],
      appliedChanges: [],
      errors: [error],
      duration: Date.now() - this.startTime,
    };
  }

  async stop(): Promise<void> {
    for (const [, agent] of this.agents) {
      try {
        await agent.stop?.();
      } catch { }
    }
    getAdaptiveMultiplexer().terminateAll();
  }
}

export function createSessionOrchestrator(config: SessionConfig): SessionOrchestrator {
  return new SessionOrchestrator(config);
}
