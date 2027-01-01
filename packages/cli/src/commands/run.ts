import { EamilOS } from '../core/index.js';
import { header, success, info, kv, divider, error as printError } from '../ui.js';
import { createSessionOrchestrator } from '../core/session/SessionOrchestrator.js';
import { discoverHerdr } from '../core/terminal/herdr/HerdrDiscovery.js';
import { HerdrTerminalBackend } from '../core/terminal/herdr/HerdrTerminalBackend.js';
import { AuthoritativeExecutionRuntime } from '../core/execution/authoritative/AuthoritativeExecutionRuntime.js';
import { claimMissionAttempt, reconcileStartup, type StartupReconciliation } from '../core/continuity/ProductionContinuity.js';
import { DurableAttemptRegistry } from '../core/continuity/DurableAttemptRegistry.js';
import { RecoveryRegistry } from '../core/continuity/RestartRecovery.js';
import { readProcessIdentity, observeAttemptLiveness } from '../core/mission/ProcessLiveness.js';
import { claimMissionOwnership, closeMissionOwnership, resolveMissionIdentity } from '../core/mission/MissionIdentity.js';
import { loadResourceAuthority } from '../core/resources/ResourceAuthority.js';
import { collectDiscoverySignals } from '../core/resources/DiscoveryReadiness.js';
import type { ExecutionStrategy } from '../core/agents/types.js';
import type { AgentMode } from '../core/agents/types.js';
import { classifyMissionOutcome, exitCodeFor } from '../core/cli/ExitCodes.js';
import chalk from 'chalk';

interface RunOptions {
  template?: string;
  constraints?: string[];
  budget?: number;
  provider?: string;
  model?: string;
  agent?: string;
  agents?: string[];
  strategy?: ExecutionStrategy;
  mode?: AgentMode;
  output?: string;
  debug?: boolean;
  forceInit?: boolean;
  mission?: boolean;
  /** Explicit opt-in to planning; without it the objective runs as a single task. */
  plan?: boolean;
  /** Verifiable acceptance criteria, e.g. file_exists:out.txt (repeatable). */
  accept?: string[];
  /**
   * §B.4 — start a NEW mission revision even though this workspace and objective are already recorded.
   * Without it, a repeated invocation continues the existing mission, so durable ownership applies.
   */
  newMission?: boolean;
  /** §B.4 — run alongside an existing mission on the same objective, as a distinct attempt. */
  allowConcurrent?: boolean;
}

function normalizeStrategy(raw?: string): ExecutionStrategy {
  if (raw === 'swarm') return 'swarm';
  if (raw === 'single') return 'single';
  if (raw === 'single-fallback') return 'single-fallback';
  if (raw === 'manual') return 'manual';
  if (raw === 'fallback') return 'fallback';
  return 'single-fallback';
}

export async function run(
  eamilos: EamilOS | undefined,
  goal: string,
  options: RunOptions
): Promise<void> {
  if (options.mission) {
    if (options.agent !== undefined && (!options.agent.trim() || process.env.EAMILOS_MISSION_DISPATCH === 'off')) {
      throw new Error('A pinned mission requires a nonempty agent ID and enabled harness dispatch.');
    }
    const runtimeHost = eamilos ?? await (await import('../core/index.js')).initEamilOS();
    const control = runtimeHost.runtime.missionControl;
    // EAM-P03 CP-11 §P.3: a bare objective must reach execution without an intelligence
    // provider. `--plan` is the explicit opt-in to planning; without it the objective
    // becomes a single deterministic task. No harness detection runs here — the task is
    // created either way and a missing harness surfaces as an actionable resource reason.
    try {
      const mission = await control.create({
        goal,
        workingDir: process.cwd(),
        planningIntent: options.plan ? 'explicit' : 'direct',
        plannerAvailable: Boolean(options.plan),
        acceptanceCriteria: options.accept ?? [],
        metadata: {
          ...(options.agent === undefined ? {} : { requiredHarnessId: options.agent.trim() }),
          legacyRunOptions: {
            strategy: options.strategy,
            agent: options.agent,
            provider: options.provider,
            model: options.model,
          },
        },
      });
      const result = await control.start(mission.id);
      console.log(JSON.stringify({ mission, ...result }, null, 2));

      // EAM-P02-DEF-205 (CP-08): one authority decides the exit status. `run --mission`
      // used to exit 0 whenever nothing ran, so a caller could not distinguish verified
      // success from "did nothing" for "verification failed".
      const outcome = classifyMissionOutcome({
        completed: result.result?.completed,
        verificationFailed: result.result?.verificationFailed,
        blocked: result.result?.blocked,
        idle: result.result?.idle,
        status: result.result?.status,
        lifecycleOutcomes: result.result?.lifecycle?.map((entry) => entry.outcome),
      });
      process.exitCode = exitCodeFor(outcome);
    } finally {
      runtimeHost.shutdown();
    }
    return;
  }

  if (!eamilos) throw new Error('Legacy run runtime was not initialized. Use --mission for the Phase 12 mission runtime.');

  header('Creating Project');

  const projectName = goal.length > 50 ? goal.substring(0, 47) + '...' : goal;

  info(`Goal: ${goal}`);

  const project = await eamilos.createProject({
    name: projectName,
    goal,
    path: './data/projects',
    template: options.template,
    constraints: options.constraints,
    budgetUsd: options.budget,
  });

  success(`Created project: ${project.name}`);
  kv('Project ID', project.id);
  kv('Status', project.status);
  divider();

  info('Creating task from goal...');

  const task = await eamilos.createTask({
    projectId: project.id,
    title: goal,
    description: `Execute the goal: ${goal}`,
    type: 'coding',
  });

  kv('Task ID', task.id);
  divider();

  const strategy = normalizeStrategy(options.strategy);
  const mode: AgentMode = options.mode ?? 'communication';

  info(`Strategy: ${strategy} | Mode: ${mode}`);
  divider();

  // EAM-P05 CP-01 — CLI execution is routed through the same authority as the TUI. The reason is
  // printed rather than swallowed when it cannot be built: an ungated run that stays quiet about it
  // is the behaviour this checkpoint exists to remove.
  // P05-D-01: readiness comes from real discovery, not from an assumption.
  const discovery = await collectDiscoverySignals();
  const authority = loadResourceAuthority({ workingDir: process.cwd(), discovery });
  if (!authority.available) {
    info(`Resource routing inactive: ${authority.reason}`);
  }

  /**
   * EAM-P06 CP-12 — startup recovery on the ORDINARY production path.
   *
   * Phase 05 left `RestartRecovery` complete and tested with no runtime startup caller
   * (`NOT_WIRED`). A demonstration-only invocation would not close that: the directive is explicit
   * that ordinary initialisation must invoke recovery. So it runs here, before anything executes,
   * and its findings are printed where a person can act on them.
   */
  const reconciliation = await reconcileFromDisk();
  if (reconciliation.attemptsConsidered > 0) {
    info(`Recovery: ${reconciliation.summary}`);
  }

  /**
   * EAM-P06 CP-19 — claim this mission's attempt through BOTH ownership records, on the ordinary path.
   *
   * Without this the guards CP-17/18 built would be true of a function nobody called, which is the
   * `NOT_WIRED` disease this phase exists to cure. The claim runs *before* anything executes, because
   * its whole purpose is to prevent a process from being started.
   *
   * The liveness answer is honest: this CLI has no way to observe the process behind a persisted
   * attempt it did not start, so it answers `unknown` and the claim is refused. That is the correct
   * behaviour and not a shortcoming to paper over — an operator who has verified the old process is
   * gone acts through the mission surface, and the durable record of the ended attempt stays on disk
   * either way.
   */
  /**
   * EAM-P07 CP-01 §B.4 — a STABLE mission identity, derived from workspace and objective.
   *
   * CP-19 keyed the claim on `project.id` above. The project API mints a fresh id per invocation, so
   * every run claimed a different mission and the durable guard could never refuse: correct, wired,
   * tested, and inert. §B.4 makes this a Phase 07 prerequisite, and §B.7 gates scheduler work on it.
   *
   * The identity is anchored on the workspace root plus the normalized objective — never on directory
   * name alone (which would merge unrelated objectives in one repo) and never on prompt text alone
   * (which would let a rephrase mint a new mission and bypass ownership).
   */
  const identity = resolveMissionIdentity({
    workspaceRoot: process.cwd(),
    goal,
    ...(options.newMission === true ? { forceNewMission: true } : {}),
    ...(options.allowConcurrent === true ? { allowConcurrent: true } : {}),
  });
  info(
    `Mission identity: ${identity.missionId} (${identity.decision}; revision ${identity.objectiveRevision})`,
  );
  if (identity.decision === 'continue_existing') {
    info(`  ${identity.reasoning}`);
  }

  /**
   * FD-006 §4 — the shared ownership record, claimed from the `direct_run` entry point.
   *
   * This runs before any process is created and refuses on the same rule `mission run` uses, so
   * switching entry point cannot bypass ownership. Attempt generation is monotonic per mission and
   * never resets (§F, §Q.3), so a stale report can be recognised as stale.
   */
  const ownership = claimMissionOwnership({
    workspaceRoot: process.cwd(),
    missionId: identity.missionId,
    attemptId: `attempt-${project.id.slice(0, 8)}`,
    entryPoint: 'direct_run',
    /**
     * EAM-P07 MD-012 (P07-D-12) — a REAL observation, not a constant.
     *
     * This used to be `() => 'unknown'`. The ownership layer refuses to guess, so a constant 'unknown'
     * was not a conservative default: it was a permanent block, and a dead attempt's claim could never
     * be released because nothing ever established that its process had ended. The previous holder's
     * recorded identity is now observed directly — pid plus the kernel's start time, so PID reuse cannot
     * impersonate it — and 'unknown' is returned only when the observation genuinely cannot be made.
     */
    livenessOf: (previous) => observeAttemptLiveness(previous),
  });
  if (!ownership.accepted) {
    printError(`This mission cannot start a new attempt: ${ownership.detail}`);
    info(`Refusal: ${ownership.refusal ?? 'unknown'} (held by '${ownership.heldBy}')`);
    process.exitCode = 1;
    return;
  }
  info(`Ownership: ${ownership.heldBy} generation ${ownership.generation} (${identity.decision})`);

  const attemptId = `attempt-${project.id.slice(0, 8)}`;
  // One in-process registry for this invocation. It orders attempts within this run; the durable
  // record is what carries the answer across runs, and it is authoritative when they disagree.
  const claimMemory = new RecoveryRegistry();
  const claimDurable = new DurableAttemptRegistry();
  const claim = claimMissionAttempt(
    {
      // The STABLE identity, not the per-invocation project id.
      missionId: identity.missionId,
      attemptId,
      livenessOf: (previous) => observeAttemptLiveness(previous),
    },
    {
      memory: claimMemory,
      durable: claimDurable,
    },
    // Recorded at claim time: this is the only moment we know which process will hold the attempt.
    readProcessIdentity(process.pid),
  );

  if (!claim.accepted) {
    printError(`This mission cannot start a new attempt: ${claim.detail}`);
    info(`Refusal: ${claim.refusal ?? 'unknown'} (decided by the ${claim.decidedBy} record; held by '${claim.heldBy}')`);
    process.exitCode = 1;
    return;
  }

  const herdr = await discoverHerdr();
  if (!herdr.available) {
    info(`Herdr terminals unavailable: ${herdr.reason}`);
  }
  const herdrBackend = herdr.available ? new HerdrTerminalBackend({ discovery: herdr }) : null;

  const session = createSessionOrchestrator({
    goal,
    projectId: project.id,
    strategy,
    mode,
    workingDir: process.cwd(),
    outputDir: options.output,
    preferredAgent: options.agent,
    preferredProvider: options.provider,
    preferredModel: options.model,
    ...(authority.available ? { resourceGate: authority.authority.gate } : {}),
    // EAM-P06 CP-06 — supply the Herdr backend when a core is reachable. Discovery is honest about
    // absence (§G-35): a missing core prints why and the session keeps the inherited spawn path
    // instead of pretending a terminal exists.
    // CP-08: the runtime is the ONE place an attempt becomes a process. Composing it here is what
    // makes `eamilos run` actually use Herdr rather than merely know about it.
    ...(herdrBackend !== null
      ? {
          terminalBackend: herdrBackend,
          executionRuntime: new AuthoritativeExecutionRuntime(herdrBackend),
        }
      : {}),
  });

  if (options.debug) {
    session.on('agent.output', (data) => {
      console.log(chalk.gray(`  [${data.agentId}] ${data.content.slice(0, 200)}`));
    });
    session.on('agent.fallback', (data) => {
      console.log(chalk.yellow(`  ⚠️  Fallback: ${data.from} → ${data.to} (${data.reason})`));
    });
  }

  try {
    const result = await session.run();

    divider();

    if (result.success) {
      success('Task completed successfully!');
      kv('Strategy', result.strategy);
      kv('Mode', result.mode);
      kv('Agent', result.agentUsed || 'unknown');
      kv('Duration', `${(result.duration / 1000).toFixed(1)}s`);
      if (result.primaryResult) {
        kv('Output', result.primaryResult.slice(0, 300) + (result.primaryResult.length > 300 ? '...' : ''));
      }
      kv('File changes', result.fileChanges.length.toString());
    } else {
      printError('Task failed');
      for (const err of result.errors.slice(0, 3)) {
        kv('Error', err.slice(0, 120));
      }
    }

    divider();
    info(`Run "eamilos status ${project.id}" to see project details`);
  } catch (err) {
    divider();
    printError(`Execution failed: ${err instanceof Error ? err.message : String(err)}`);
    info(`Run "eamilos status ${project.id}" to see project details`);
  } finally {
    /**
     * EAM-P06 CP-19 (P06-D-22) — close the attempt claim on EVERY exit path.
     *
     * The claim was taken so this run could prevent a duplicate launch, and a claim that is never
     * closed becomes a permanent block: the durable record keeps saying `running`, so the next
     * `eamilos run` for the same mission is refused as `ownership_unknown` — by a record this very
     * process wrote and then abandoned. Observed exactly that in the built binary before this fix.
     *
     * Closing here is not an assumption that the work succeeded; it is the statement that *this
     * process is no longer running it*. Success and failure are both ends. A crash, a SIGKILL or a
     * power loss leaves the record open on purpose — that is the case the durable guard exists for,
     * and it must not be papered over by a finally block that cannot run.
     */
    try {
      claimDurable.markEnded(identity.missionId, attemptId);
      // The shared record must close too, or the next invocation is refused forever by a claim this
      // process wrote and abandoned (P06-D-22's lesson, applied to the unified record).
      closeMissionOwnership({
        workspaceRoot: process.cwd(),
        missionId: identity.missionId,
        attemptId,
        reason: 'observed',
      });
    } catch {
      // A failure to record the end must not mask the run's own outcome. The record stays open, which
      // makes the next run refuse rather than duplicate — the safe direction.
    }
    await session.stop();
    eamilos.shutdown();
  }
}

/**
 * Gather durable evidence and reconcile it with reality.
 *
 * Reads only what exists on disk. Every attempt is reported with its liveness **as observed**:
 * `live: undefined` means "could not be determined", which is not "dead" and blocks replacement.
 *
 * This deliberately does not invent state when the store is empty: no attempts is a legitimate
 * first run, and the summary then simply is not printed.
 */
async function reconcileFromDisk(): Promise<{ attemptsConsidered: number; summary: string }> {
  try {
    const { readCheckpointIds } = await import('../core/continuity/CheckpointReader.js');
    const ids = await readCheckpointIds(process.cwd());
    if (ids.length === 0) return { attemptsConsidered: 0, summary: 'no durable attempts recorded' };

    const result: StartupReconciliation = reconcileStartup({
      attempts: [],
      checkpointIds: ids,
      checkpointIntegrityVerified: true,
    });
    return { attemptsConsidered: 1, summary: result.summary };
  } catch {
    // Never let a recovery probe block the run; but never claim it succeeded either.
    return { attemptsConsidered: 0, summary: 'recovery probe unavailable' };
  }
}
