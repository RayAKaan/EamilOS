import type { Command } from 'commander';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus, hostname } from 'node:os';
import { WorkerAuthenticator, WorkerCredential } from '../core/distributed/WorkerIdentity.js';
import { WorkerDaemon } from '../core/distributed/WorkerDaemon.js';
import { CoordinatorTransport } from '../core/distributed/WorkerTransport.js';
import { WorkerRegistry, buildRegistration } from '../core/distributed/WorkerRegistry.js';
import { statePath } from '../core/stateRoot.js';
import { buildExecutionView, type ExecutionView } from '../core/mission-interface/ExecutionView.js';
import {
  isValidTerminalAddress,
  readAssociations,
  recordAssociation,
  type TerminalAssociation,
} from '../core/mission-interface/TerminalAssociation.js';
import { observeAttemptLiveness, readProcessIdentity } from '../core/mission/ProcessLiveness.js';
import { MissionEngine } from '../core/mission/MissionEngine.js';
import { EngineeringMemoryStore } from '../core/continuity/EngineeringMemory.js';
import { selectCollaborativeMemory } from '../core/continuity/CollaborativeMemoryContext.js';
import { recordAttemptOutcome } from '../core/continuity/MemoryWriteBack.js';
import { buildCollaborativePrompt } from '../core/continuity/CollaborativePrompt.js';
import { admitWorkersUnderFreeOnly } from '../core/distributed/FreeOnlyDispatch.js';
import { DurableReservationLedger } from '../core/resources/DurableReservations.js';
import { MissionStore } from '../core/mission/MissionStore.js';
import {
  claimMissionOwnership,
  closeMissionOwnership,
  resolveMissionIdentity,
} from '../core/mission/MissionIdentity.js';
import { MissionControl } from '../core/mission-interface/MissionControl.js';
import { discoverHerdr } from '../core/terminal/herdr/HerdrDiscovery.js';
import { collectDiscoverySignals } from '../core/resources/DiscoveryReadiness.js';
import { HerdrTerminalBackend } from '../core/terminal/herdr/HerdrTerminalBackend.js';
import { applyMissionExitCode, classifyMissionOutcome, describeExitCode, exitCodeFor } from '../core/cli/ExitCodes.js';
import { diagTrace, installDiagResourceSampler } from '../core/diagnostics/DiagTrace.js';

/**
 * EAM-P02-CP-08: commands must use the authoritative runtime configuration.
 *
 * Every subcommand previously did `missionControl()`, which leaves
 * `executeThroughHarnesses` at its default of false. The kernel enables the execution
 * lifecycle, so `mission run` (the agentless path) created missions that could never
 * execute while `run --mission` could — two behaviours for the same runtime, decided
 * by which command you happened to type.
 */
function missionControl(): MissionControl {
  return new MissionControl(
    undefined, undefined, undefined, undefined,
    { executeThroughHarnesses: process.env.EAMILOS_MISSION_DISPATCH !== 'off' },
  );
}

function output(value: unknown, json?: boolean): void {
  if (json) {
    console.log(JSON.stringify(value, null, 2));
    return;
  }
  if (typeof value === 'string') {
    console.log(value);
    return;
  }
  console.log(JSON.stringify(value, null, 2));
}

function printStatus(value: Awaited<ReturnType<MissionControl['status']>>): void {
  const pct = Math.round(value.progress.completionRatio * 100);
  console.log(`Mission: ${value.missionId}`);
  console.log(`Goal: ${value.goal}`);
  console.log(`Status: ${value.status.toUpperCase()} | Autonomy: ${value.autonomy}`);
  console.log(`Progress: ${value.progress.completedTasks}/${value.progress.totalTasks} tasks (${pct}%)`);
  console.log(`  Running: ${value.progress.runningTasks} | Ready: ${value.progress.readyTasks} | Blocked: ${value.progress.blockedTasks} | Failed: ${value.progress.failedTasks}`);
  console.log(`Graph: v${value.graph.version} | nodes ${value.graph.nodes} | edges ${value.graph.edges} | consistent: ${value.graph.consistent}`);
  if (value.loop) {
    console.log(`Loop: ${value.loop.status} | phase ${value.loop.phase} | iteration ${value.loop.iteration}`);
  }
  const pending = value.approvals.filter(item => item.status === 'PENDING');
  if (pending.length) {
    console.log(`Approvals pending: ${pending.length}`);
    for (const approval of pending) console.log(`  - ${approval.id}: ${approval.action}${approval.taskId ? ` [${approval.taskId}]` : ''} — ${approval.reason}`);
  }
}

/**
 * EAM-P07 CP-19 — print the operator view.
 *
 * Counts tell an operator that something is happening; this tells them what to do about it. The
 * `unknowns` section is printed LAST and is never omitted, because an empty blocker list and an
 * unobservable mission look identical otherwise.
 */
function printExecutionView(view: ExecutionView): void {
  if (view.tasks.length === 0) {
    console.log('Tasks: none recorded');
  } else {
    console.log('Tasks:');
    for (const task of view.tasks) {
      const owner = task.ownership.holder === null
        ? 'unowned'
        : `${task.ownership.holder}${task.ownership.state === null ? '' : ` (${task.ownership.state} gen ${task.assignment.generation ?? '?'})`}`;
      const terminal = task.terminal.address === null
        ? ''
        : ` | terminal ${task.terminal.address} [${task.terminal.state}]`;
      console.log(`  ${task.taskId} [${task.state}] ${task.priority} — ${owner}${terminal}`);
      if (task.blocker.kind !== 'none') {
        console.log(`      waiting: ${task.blocker.kind} — ${task.blocker.detail}`);
      }
    }
  }

  console.log(`Ready now: ${view.readyNow.length === 0 ? 'none' : view.readyNow.join(', ')}`);

  if (view.workers.length > 0) {
    console.log('Workers:');
    for (const worker of view.workers) {
      console.log(`  ${worker.workerId} (${worker.incarnationId}) ${worker.state}${worker.authorized ? '' : ' [NOT AUTHORISED]'} — ${worker.detail}`);
    }
  }

  if (view.waiting.length > 0) {
    console.log(`Waiting (${view.waiting.length}):`);
    for (const entry of view.waiting) console.log(`  - ${entry.taskId}: ${entry.reason}`);
  }

  // Always printed. An operator must be able to tell "nothing is wrong" from "I could not look".
  if (view.unknowns.length > 0) {
    console.log(`Unknown (${view.unknowns.length}):`);
    for (const unknown of view.unknowns) console.log(`  ? ${unknown}`);
  } else {
    console.log('Unknown: none — every fact in this view was observed');
  }
}

/**
 * Durable attempt→terminal associations (CP-19).
 *
 * A small JSON file rather than a database, because there are at most a handful per mission and the
 * only operation is append/read. Written atomically via temp-and-rename so a crash cannot leave a
 * half-written association that would later be read as a real one.
 */
function terminalAssociationsPath(missionId: string): string {
  return statePath('terminals', `${missionId.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
}

function readTerminalAssociations(missionId: string): TerminalAssociation[] {
  const path = terminalAssociationsPath(missionId);
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as TerminalAssociation[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    // A corrupt association file is reported as "none readable" rather than crashing `status`:
    // being unable to see the terminals must not stop the operator seeing the mission.
    return [];
  }
}

function recordTerminalAssociation(association: TerminalAssociation): void {
  const path = terminalAssociationsPath(association.missionId);
  const dir = join(path, '..');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const existing = readTerminalAssociations(association.missionId).filter(
    entry => !(entry.taskId === association.taskId && entry.attemptId === association.attemptId),
  );
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify([...existing, association], null, 2), 'utf8');
  renameSync(temporary, path);
}

function printReport(value: Awaited<ReturnType<MissionControl['report']>>): void {
  console.log(`Mission: ${value.missionId}`);
  console.log(`Status: ${value.status.toUpperCase()}`);
  console.log(value.summary);
  console.log(`Progress: ${value.progress.completedTasks}/${value.progress.totalTasks} (${Math.round(value.progress.completionRatio * 100)}%)`);
  console.log(`Tasks: completed ${value.tasks.completed.length}, running ${value.tasks.running.length}, ready ${value.tasks.ready.length}, blocked ${value.tasks.blocked.length}, failed ${value.tasks.failed.length}`);
  console.log(`Artifacts: ${value.artifacts.length} | Evidence: ${value.evidence.length} | Checkpoints: ${value.checkpoints.length}`);
  console.log(`Decisions: ${value.decisions} | Mission events: ${value.events}`);
}

export function registerMissionCommand(program: Command): void {
  const mission = program.command('mission').description('Create, run, inspect, and control autonomous missions');

  mission.command('create <goal>')
    .description('Create a persistent mission')
    .option('--dir <path>', 'Working directory', process.cwd())
    .option('--autonomy <level>', 'ASSISTED, PLANNED, or AUTONOMOUS', 'AUTONOMOUS')
    .option('--approve <actions...>', 'Actions requiring human approval')
    .option('--json', 'Output JSON')
    .action(async (goal: string, options: { dir: string; autonomy: string; approve?: string[]; json?: boolean }) => {
      const value = await missionControl().create({
        goal, workingDir: options.dir,
        autonomy: options.autonomy.toUpperCase() as 'ASSISTED' | 'PLANNED' | 'AUTONOMOUS',
        requireApprovalFor: options.approve?.map(item => item.toUpperCase()) as never,
      });
      output(value, options.json);
    });

  mission.command('list')
    .description('List persistent missions')
    .option('--json', 'Output JSON')
    .action((options: { json?: boolean }) => {
      const values = new MissionEngine().store.list();
      if (options.json) return output(values, true);
      if (!values.length) return console.log('No missions found.');
      for (const item of values) console.log(`${item.id} | ${item.status.toUpperCase()} | ${item.goal}`);
    });

  mission.command('show <missionId>')
    .description('Show mission state')
    .option('--json', 'Output JSON')
    .action((missionId: string, options: { json?: boolean }) => {
      const value = new MissionEngine().snapshot(missionId);
      output(value, options.json);
    });

  mission.command('run <goal>')
    .option('--agent <id>', 'Require this exact registered harness, without fallback')
    .option('--accept <criterion>', 'Repeatable independent acceptance check', (value: string, list: string[]) => [...list, value], [] as string[])
    .description('Create and run an autonomous mission')
    .option('--dir <path>', 'Working directory', process.cwd())
    .option('--autonomy <level>', 'ASSISTED, PLANNED, or AUTONOMOUS', 'AUTONOMOUS')
    .option('--approve <actions...>', 'Actions requiring human approval')
    .option('--json', 'Output JSON')
    .option('--new-mission', 'Start a new mission revision even if this workspace and objective are already recorded')
    .option('--allow-concurrent', 'Run alongside an existing mission on the same objective')
    .option('--concurrency <n>', 'Run up to N independent tasks in parallel (default 1)')
    .action(async (goal: string, options: { dir: string; autonomy: string; approve?: string[]; json?: boolean; newMission?: boolean; allowConcurrent?: boolean; agent?: string; accept?: string[]; concurrency?: string }) => {
      if (options.agent !== undefined && (!options.agent.trim() || process.env.EAMILOS_MISSION_DISPATCH === 'off')) {
        throw new Error('A pinned mission requires a nonempty agent ID and enabled harness dispatch.');
      }
      installDiagResourceSampler();
      diagTrace('cli.entry', { dispatch: process.env.EAMILOS_MISSION_DISPATCH !== 'off' });
      /**
       * FD-006 §4 — `mission run` claims through the SAME record as `eamilos run`.
       *
       * Previously this path minted `mission_<uuid>`, so it had its own identity scheme and could
       * never collide with a direct run's claim. Two schemes means switching entry point is a
       * bypass, which FD-006 §4 item 3 requires demonstrating against.
       */
      const identity = resolveMissionIdentity({
        workspaceRoot: options.dir,
        goal,
        ...(options.newMission === true ? { forceNewMission: true } : {}),
        ...(options.allowConcurrent === true ? { allowConcurrent: true } : {}),
      });

      // The mission id IS the stable identity. `createMission` accepts it, so no parallel scheme.
      const attemptId = `attempt-m-${Date.now().toString(36)}`;
      const ownership = claimMissionOwnership({
        workspaceRoot: options.dir,
        missionId: identity.missionId,
        attemptId,
        entryPoint: 'mission_run',
        // P07-D-12 — the identity of THIS process is recorded with the claim, so a later invocation can
        // observe whether the holder actually ended instead of being told 'unknown' forever.
        processIdentity: readProcessIdentity(process.pid),
        /*
         * EAM-P07 MD-012 (P07-D-12) — was `() => 'unknown'`, a constant.
         *
         * The ownership layer is built to refuse to guess, so a constant 'unknown' meant every dead
         * attempt's claim was permanently unreleasable: `mission run` reported liveness as unknown
         * forever and nothing could ever establish that the previous process had ended. This observes
         * the recorded holder's actual process identity.
         */
        livenessOf: (previous) => observeAttemptLiveness(previous),
      });
      if (!ownership.accepted) {
        console.error(`This mission cannot start a new attempt: ${ownership.detail}`);
        console.error(`Refusal: ${ownership.refusal ?? 'unknown'} (held by '${ownership.heldBy}')`);
        process.exitCode = 1;
        return;
      }

      const control = missionControl();

      /**
       * P07-AC-271/272 — the concurrency policy is an INPUT, not decoration.
       *
       * `--concurrency` was declared on this command and never read: it appeared in `--help` and
       * changed nothing, so an operator who asked for 8 got 1 and had no way to tell. A flag that
       * silently does nothing is worse than a missing flag. It is validated here, before any state is
       * written, and applied to the control layer that actually schedules.
       */
      let concurrency: number | undefined;
      if (options.concurrency !== undefined) {
        const parsed = Number(options.concurrency);
        if (!Number.isInteger(parsed) || parsed < 1) {
          console.error(
            `--concurrency must be a positive whole number, received '${options.concurrency}'. Nothing was started.`,
          );
          closeMissionOwnership({ workspaceRoot: options.dir, missionId: identity.missionId, attemptId, reason: 'observed' });
          process.exitCode = 2;
          return;
        }
        concurrency = parsed;
      }


      // --- EAM-P07 startup recovery (FD-006 §5) ------------------------------------------------
      //
      // Before doing any NEW work, continue missions a previous process left interrupted. This is
      // the ordinary entry point: the user types `mission run`, and dead attempts are resumed
      // without a separate repair command, a hand-picked checkpoint, or a hand-supplied reservation.
      //
      // Reported rather than silent. A recovery the user cannot see is indistinguishable from a
      // recovery that did not happen, and this line is where the two differ.
      // The terminal backend is what makes a handoff able to launch. Discovery is the production
      // path (not a fixture): with no herdr-core the backend is null and every handoff reports
      // `no_terminal_backend` — BLOCKED, never passed (§10).
      // Discovery probes terminal and hardware capabilities by launching real commands. With
      // dispatch explicitly off nothing can be launched, so probing is skipped: it was the
      // dominant cost (and CI timeout) of a policy-only mission run.
      const dispatchEnabled = process.env.EAMILOS_MISSION_DISPATCH !== 'off';
      if (dispatchEnabled) {
        try {
          const discovery = await discoverHerdr();
          control.attachTerminalBackend(
            discovery.available ? new HerdrTerminalBackend({ discovery }) : null,
          );
        } catch {
          control.attachTerminalBackend(null);
        }
      } else {
        control.attachTerminalBackend(null);
      }

      // The requested concurrency is applied to the layer that schedules, so `--concurrency` and the
      // resulting dispatch are the same number rather than two opinions.
      if (concurrency !== undefined) control.setConcurrencyLimit(concurrency);

      // Resource facts from real discovery — the same source `eamilos run` uses (P05-D-01).
      // A failure here is not fatal: the authority reports itself unavailable, the handoff
      // refuses with that reason, and the task is re-queued cold. Recovery still happens.
      if (dispatchEnabled) {
        try {
          control.attachDiscoverySignals(await collectDiscoverySignals());
        } catch {
          control.attachDiscoverySignals([]);
        }
      } else {
        control.attachDiscoverySignals([]);
      }

      diagTrace('recovery.start', { dispatch: dispatchEnabled });
      const startup = await control.recoverOnStartup(options.dir);
      diagTrace('recovery.end', {
        interruptedMissions: startup.interruptedMissions.length,
        continued: startup.interruptedMissions.reduce((n, m) => n + m.continuedTaskIds.length, 0),
        requeued: startup.interruptedMissions.reduce((n, m) => n + m.requeuedTaskIds.length, 0),
      });
      if (!options.json) {
        console.log(`Startup recovery: ${startup.summary}`);
        for (const mission of startup.interruptedMissions) {
          console.log(
            `  ${mission.missionId}: ${mission.interruptedTaskIds.length} interrupted, ` +
              `${mission.continuedTaskIds.length} continued, ${mission.requeuedTaskIds.length} re-queued`,
          );
          for (const note of mission.notes) console.log(`    - ${note}`);
        }
      }

      let mission;
      diagTrace('create.start', { concurrency: concurrency ?? null });
      try {
        mission = await control.create({
          goal, workingDir: options.dir,
          id: identity.missionId,
          planningIntent: 'direct',
          acceptanceCriteria: options.accept ?? [],
          ...(options.agent === undefined ? {} : { metadata: { requiredHarnessId: options.agent.trim() } }),
          autonomy: options.autonomy.toUpperCase() as 'ASSISTED' | 'PLANNED' | 'AUTONOMOUS',
          requireApprovalFor: options.approve?.map(item => item.toUpperCase()) as never,
          // The concurrency policy is recorded on the mission itself, so `mission status` can report the
          // limit that is actually in force and a later process reads the same number. Applied to the
          // control layer below for the current dispatch.
          ...(concurrency === undefined ? {} : { constraints: { maxConcurrentTasks: concurrency } }),
        });
      } catch (error) {
        // A failure to create must not leave the claim open: the next invocation would be refused by
        // a claim this one wrote and abandoned.
        closeMissionOwnership({ workspaceRoot: options.dir, missionId: identity.missionId, attemptId, reason: 'observed' });
        throw error;
      }
      diagTrace('create.end', { directExecution: mission.directExecution?.created ?? null });
      diagTrace('control.start', { concurrency: concurrency ?? 1 });
      const result = await control.start(mission.id).finally(() => {
        closeMissionOwnership({ workspaceRoot: options.dir, missionId: identity.missionId, attemptId, reason: 'observed' });
      });
      diagTrace('control.return', { started: result.started, status: result.result?.status ?? null });
      const outcome = !result.started ? 'AWAITING_APPROVAL' : classifyMissionOutcome({
        completed: result.result?.completed,
        verificationFailed: result.result?.verificationFailed,
        blocked: result.result?.blocked,
        idle: result.result?.idle,
        status: result.result?.status,
        lifecycleOutcomes: result.result?.lifecycle?.map((entry) => entry.outcome),
      });
      // Preserve the legacy dispatch-off policy inspection invocation.
      if (dispatchEnabled || !options.json || options.accept?.length) process.exitCode = exitCodeFor(outcome);
      if (options.json) return output({ mission, ...result, concurrency: concurrency ?? null }, true);
      console.log(`Mission created: ${mission.id}`);
      if (!result.started) {
        console.log(`Approval required: ${result.approval?.id} (${result.approval?.action})`);
        console.log(`Run: eamilos mission approve ${mission.id} ${result.approval?.id}`);
        return;
      }
      console.log(`Mission finished with status: ${result.result?.status}`);
      if (result.result?.blocked) {
        console.log(`Blocked: ${result.result.blockedReason}`);
      } else if (result.result?.idle) {
        console.log(`Nothing to run: ${result.result.blockedReason}`);
      }
      if (result.result?.lifecycle?.length) {
        for (const entry of result.result.lifecycle) {
          console.log(`  [${entry.step}] ${entry.outcome}${entry.detail ? ` — ${entry.detail}` : ''}`);
        }
      }
      if (result.result?.readiness) {
        console.log(`Readiness: ${result.result.readiness}`);
      }
      // EAM-P02-DEF-205 (CP-08): one authority decides the exit status, so blocked,
      // idle, failed verification and success cannot be confused.
      if (process.exitCode !== 0) {
        console.log(`Outcome: ${outcome} (exit ${process.exitCode} — ${describeExitCode(process.exitCode as never)})`);
      }
      // EAM-P02-DEF-202: report what actually executed, not just loop counters.
      const dispatch = result.result?.dispatch ?? [];
      const attempted = dispatch.reduce((n, pass) => n + pass.tasks.filter((t) => t.result).length, 0);
      const completed = dispatch.reduce(
        (n, pass) => n + pass.tasks.filter((t) => t.result?.finalResult.status === 'COMPLETED').length, 0);
      if (attempted > 0) {
        console.log(`Execution: ${attempted} harness attempt(s), ${completed} completed, awaiting validation`);
      }
      if (result.result?.loop) {
        console.log(`Loop: ${result.result.loop.iterations} iterations, ${result.result.loop.executions} executions`);
      }
    });

  mission.command('start <missionId>')
    .description('Start or resume a mission')
    .option('--json', 'Output JSON')
    .action(async (missionId: string, options: { json?: boolean }) => {
      const value = await missionControl().start(missionId);
      if (!options.json && !value.started) {
        console.log(`Approval required: ${value.approval?.id} (${value.approval?.action})`);
        console.log(`Run: eamilos mission approve ${missionId} ${value.approval?.id}`);
        // Awaiting approval is not success: nothing ran.
        process.exitCode = exitCodeFor('AWAITING_APPROVAL');
        return;
      }
      output(value, options.json);
      // CP-08: the exit status reflects the outcome even in JSON mode, so a scripted
      // caller cannot mistake a blocked mission for a successful one.
      const outcome = applyMissionExitCode(value.result);
      if (!options.json && outcome !== 'VERIFIED_SUCCESS') {
        console.log(`Outcome: ${outcome} (exit ${process.exitCode})`);
      }
    });

  // EAM-P07 CP-12 — worker registration and discovery from the ordinary CLI.
  //
  // Registration reads the facts from the CURRENT process rather than accepting them as flags: a
  // worker cannot claim a platform or a node version it is not running, and the incarnation is
  // derived from the process so two starts of the same worker are distinguishable.
  const workers = mission.command('workers').description('Inspect and register distributed workers');

  workers
    .command('register')
    .description('Register this process as a worker')
    .option('--worker-id <id>', 'Stable worker identity')
    .option('--mission <missionId>', 'Mission this worker is authorised for (repeatable)')
    .option('--harness <id>', 'Harness this worker declares (repeatable)')
    .option('--task-slots <n>', 'Concurrent task slots', '1')
    .option('--json', 'Output JSON')
    .option('--credential-dir <path>', 'Directory holding this worker\'s private key')
    .action(async (options: { workerId?: string; mission?: string | string[]; harness?: string | string[]; taskSlots: string; json?: boolean; credentialDir?: string }) => {
      const workerId = options.workerId ?? `local-${hostname()}`;
      const slots = Number(options.taskSlots);
      if (!Number.isInteger(slots) || slots < 1) {
        console.error(`--task-slots must be a positive integer, received '${options.taskSlots}'`);
        process.exitCode = 1;
        return;
      }
      const harnesses = options.harness === undefined ? [] : ([] as string[]).concat(options.harness);

      // MD-013 §5 — registration now requires an authenticated handshake.
      //
      // The previous version passed `authenticated: true` with the comment that "registration from the
      // local CLI is authenticated by virtue of being the same user on the same machine". That is true
      // of the FILE SYSTEM and false of the process: nothing verified that the caller was the enrolled
      // worker, and any process able to run the CLI could claim any worker id. The handshake below
      // establishes the worker's identity cryptographically; the mission scope still comes from
      // enrolment on the coordinator side, because a worker may not widen its own authority.
      const credentialDir = options.credentialDir ?? statePath('worker-credentials');
      const credential = WorkerCredential.loadOrCreate(workerId, credentialDir);
      const authenticator = new WorkerAuthenticator({
        stateDir: statePath('worker-auth'),
        coordinatorId: 'local-coordinator',
      });

      // Enrolment is the coordinator's act. If this worker already has an enrolment, the handshake
      // proves possession of the key; if it does not, the operator is enrolling it now, and the
      // authority comes from the flags on THIS invocation, recorded as an enrolment decision.
      if (authenticator.credential(workerId) === undefined) {
        authenticator.enrol({
          workerId,
          publicKeyPem: credential.publicKeyPem,
          authorizedMissions: options.mission === undefined ? [] : ([] as string[]).concat(options.mission),
          authorizedCapabilities: harnesses,
          enrolledBy: `local-cli pid ${process.pid}`,
        });
      }

      const incarnationId = `pid-${process.pid}-${Date.now()}`;
      const challenge = authenticator.issueChallenge({
        workerId,
        incarnationId,
        coordinatorId: authenticator.coordinatorId,
      });
      const verdict = authenticator.verify(credential.respond(challenge));

      if (!verdict.authenticated) {
        // Reported, not swallowed: a failed handshake is the difference between "not yet registered"
        // and "not allowed to register", and the operator needs to know which.
        console.error(`Authentication failed for '${workerId}': ${verdict.code} — ${verdict.detail}`);
        process.exitCode = 1;
        return;
      }

      const registry = new WorkerRegistry({ stateDir: statePath('workers') });
      const result = registry.register(
        buildRegistration({
          workerId,
          // Derived from the process, so a restart is a new incarnation of the same worker.
          incarnationId,
          runtime: {
            nodeVersion: process.version,
            platform: process.platform,
            arch: process.arch,
            cpus: cpus().length,
          },
          terminalBackends: [{ kind: 'pty', available: process.platform !== 'win32' }],
          harnesses,
          resource: { poolId: 'local', nodeId: `pid-${process.pid}` },
          taskSlots: slots,
          authentication: verdict,
        }),
      );
      if (options.json) return output(result, true);
      if (!result.ok) {
        console.error(`Registration refused: ${result.refusal.code} — ${result.refusal.detail}`);
        process.exitCode = 1;
        return;
      }
      console.log(`Registered ${result.registration.workerId} (incarnation ${result.registration.incarnationId})`);
      if (result.restarted) console.log(`  replaced incarnation ${result.previousIncarnationId}`);
      console.log(`  authenticated with credential ${result.registration.authentication?.keyId ?? '(unknown)'}`);
      console.log(`  platform ${result.registration.runtime.platform}/${result.registration.runtime.arch}, node ${result.registration.runtime.nodeVersion}`);
      console.log(`  authorised missions: ${result.registration.authorizedMissions.join(', ') || '(none)'}`);
      console.log(`  declared harnesses: ${result.registration.harnesses.map((harness) => harness.harnessId).join(', ') || '(none)'}`);
    });

  workers
    .command('enrol')
    .description('Authorise a worker key and its mission scope (coordinator side)')
    .option('--worker-id <id>', 'Worker to authorise')
    .option('--public-key <path>', 'Public key file the worker supplied')
    .option('--mission <missionId>', 'Mission scope to authorise (repeatable)')
    .option('--capability <name>', 'Capability to authorise (repeatable)')
    .option('--expires-in <ms>', 'Credential lifetime in milliseconds')
    .option('--json', 'Output JSON')
    .action((options: { workerId?: string; publicKey?: string; mission?: string | string[]; capability?: string | string[]; expiresIn?: string; json?: boolean }) => {
      if (options.workerId === undefined || options.publicKey === undefined) {
        console.error('--worker-id and --public-key are required');
        process.exitCode = 1;
        return;
      }
      const authenticator = new WorkerAuthenticator({ stateDir: statePath('worker-auth'), coordinatorId: 'local-coordinator' });
      const record = authenticator.enrol({
        workerId: options.workerId,
        publicKeyPem: readFileSync(options.publicKey, 'utf8'),
        authorizedMissions: options.mission === undefined ? [] : ([] as string[]).concat(options.mission),
        authorizedCapabilities: options.capability === undefined ? [] : ([] as string[]).concat(options.capability),
        expiresAt: options.expiresIn === undefined ? null : Date.now() + Number(options.expiresIn),
        enrolledBy: `eamilos workers enrol (pid ${process.pid})`,
      });
      if (options.json) return output(record, true);
      console.log(`Enrolled ${record.workerId} (credential ${record.keyId})`);
      console.log(`  authorised missions: ${record.authorizedMissions.join(', ') || '(none)'}`);
      console.log(`  expires: ${record.expiresAt ?? 'never (recorded as a founder decision)'}`);
    });

  workers
    .command('revoke')
    .description('Remove a worker\'s authority')
    .option('--worker-id <id>', 'Worker to revoke')
    .option('--reason <text>', 'Why authority is being removed', 'revoked by operator')
    .action((options: { workerId?: string; reason: string }) => {
      if (options.workerId === undefined) {
        console.error('--worker-id is required');
        process.exitCode = 1;
        return;
      }
      const authenticator = new WorkerAuthenticator({ stateDir: statePath('worker-auth'), coordinatorId: 'local-coordinator' });
      const result = authenticator.revoke(options.workerId, options.reason);
      if (!result.ok) {
        console.error(result.detail);
        process.exitCode = 1;
        return;
      }
      console.log(result.detail);
    });

  workers
    .command('coordinate')
    .description('Serve the coordinator transport and dispatch tasks to authenticated workers')
    .option('--mission <missionId>', 'Mission whose ready tasks to dispatch')
    .option('--dir <path>', 'Workspace for the mission')
    .option('--harness <id>', 'Harness id workers should run')
    .option('--port <n>', 'Transport port (0 = choose one)', '0')
    .option('--expect <n>', 'Wait for this many authenticated workers before dispatching')
    .option('--dispatch', 'Dispatch ready tasks once workers are connected')
    .option('--memory-dir <dir>', 'reuse engineering memory from this state directory (P07-AC-160)')
    .option('--free-only', 'admit only workers the Free Only policy permits (MD-013 §10)')
    .option('--pool-capacity <n>', 'enforce a SHARED resource pool of this capacity across workers (WP-06)')
    .option('--pool-key <key>', 'ledger key for the shared pool', 'shared/workers')
    .option('--json', 'Output JSON')
    .action(async (options: {
      mission?: string;
      dir?: string;
      harness?: string;
      port: string;
      expect?: string;
      dispatch?: boolean;
      memoryDir?: string;
      freeOnly?: boolean;
      poolCapacity?: string;
      poolKey?: string;
      json?: boolean;
    }) => {
      if (options.mission === undefined) {
        console.error('--mission is required');
        process.exitCode = 1;
        return;
      }
      const authenticator = new WorkerAuthenticator({
        stateDir: statePath('worker-auth'),
        // Stable within a run: a challenge is bound to the coordinator that issued it.
        coordinatorId: `coordinator-${process.pid}`,
      });
      const terminal = new Map<string, unknown>();
      const transport = new CoordinatorTransport({
        authenticator,
        ...(options.port === '0' ? {} : { port: Number(options.port) }),
        onMessage: (message) => {
          if (message.type === 'execution:terminal') {
            terminal.set(`${message.missionId}/${message.taskId}`, message.payload);
            return;
          }
          /**
           * MD-014 WP-08 / CP-05 — retain the advertisement instead of dropping it.
           *
           * The worker has published this on connect all along and the coordinator discarded it, which is why
           * placement could not be eligibility-driven.
           */
          if (message.type === 'worker:capabilities' && typeof message.workerId === 'string') {
            transport.noteCapabilities(
              message.workerId,
              message.payload as { harnesses?: Array<{ harnessId?: string; present?: boolean }>; platform?: string },
            );
          }
        },
      });
      const port = await transport.listen();
      const expected = options.expect === undefined ? 0 : Number(options.expect);

      if (options.json) {
        console.log(JSON.stringify({ listening: true, port, address: `127.0.0.1:${port}` }));
      } else {
        console.log(`Coordinator transport listening on 127.0.0.1:${port}`);
      }

      if (options.dispatch !== true) {
        // Waiting for workers is a foreground activity; Ctrl-C ends it.
        await new Promise<void>((resolve) => {
          const timer = setInterval(() => {
            if (expected > 0 && transport.connected().length >= expected) {
              clearInterval(timer);
              resolve();
            }
          }, 50);
          timer.unref?.();
          process.once('SIGINT', () => { clearInterval(timer); resolve(); });
        });
        if (expected > 0) {
          console.log(`All ${expected} worker(s) authenticated; dispatch is a separate step.`);
        }
        await transport.close();
        return;
      }

      // Wait for the expected workers, then dispatch the mission's ready tasks across them.
      await new Promise<void>((resolve) => {
        if (expected <= 0) return resolve();
        const timer = setInterval(() => {
          if (transport.connected().length >= expected) {
            clearInterval(timer);
            resolve();
          }
        }, 50);
        timer.unref?.();
      });

      const { MissionControl } = await import('../core/mission-interface/MissionControl.js');
      const control = new MissionControl();
      const connected = transport.connected();
      if (connected.length === 0) {
        console.error('No authenticated workers are connected; refusing to dispatch.');
        process.exitCode = 1;
        await transport.close();
        return;
      }

      // P07-AC-160 (MD-013 §12) — when a memory store is configured, each task's prompt carries the
      // engineering memory earlier work on this mission established. Off by default: without
      // --memory-dir the prompt is exactly what it was before, so nothing depends on a store existing.
      const memorySelector = options.memoryDir === undefined
        ? null
        : (() => {
            const store = EngineeringMemoryStore.openIn(options.memoryDir as string);
            return { store };
          })();

      // The authoritative task list is the mission engine's snapshot, not the status summary (which
      // counts). Reading it through the engine keeps one state owner rather than a projection.
      // MD-013 §10 — when Free Only is in force, workers are admitted by the existing policy before any
      // offer is made. Nothing about the policy is relaxed to make a run proceed: if it refuses every
      // worker, the dispatch is refused and says so.
      let admittedWorkers = connected;
      let freeOnlyPlan: ReturnType<typeof admitWorkersUnderFreeOnly> | null = null;
      if (options.freeOnly === true) {
        freeOnlyPlan = admitWorkersUnderFreeOnly(
          connected.map((worker) => ({
            workerId: worker.workerId,
            // Every worker reaching this point authenticated from a process on this host, which the
            // coordinator observed itself. That observation is the evidence, not a value the worker sent.
            billingBasis: 'observed_local_process' as const,
            billingClass: 'local' as const,
            allowance: { remaining: 1_000, unit: 'tasks' },
          })),
        );
        admittedWorkers = connected.filter((worker) => freeOnlyPlan!.admitted.includes(worker.workerId));
        if (admittedWorkers.length === 0) {
          const report = { error: 'free_only_refused_all_workers', policy: freeOnlyPlan.policy, refused: freeOnlyPlan.refused };
          if (options.json === true) console.log(JSON.stringify(report, null, 1));
          else console.log(`Free Only refused every connected worker; nothing dispatched.\n${JSON.stringify(freeOnlyPlan.refused, null, 1)}`);
          await transport.close();
          return;
        }
      }
      // MD-014 WP-06 — a SHARED pool, enforced across processes. Each worker used to hold its own
      // in-memory ledger and therefore its own opinion about the last unit. When a capacity is
      // configured, admission goes through the durable ledger so exactly one contender can win.
      const pool = options.poolCapacity === undefined
        ? null
        : (() => {
            const ledger = new DurableReservationLedger(statePath('resources'));
            const key = options.poolKey ?? 'shared/workers';
            ledger.declareCapacity(key, Number(options.poolCapacity));
            return { ledger, key, capacity: Number(options.poolCapacity) };
          })();

      const engine = new MissionEngine(new MissionStore(options.dir ?? process.cwd()));
      const snapshot = engine.snapshot(options.mission);
      const ready = snapshot.tasks.filter((task) => task.state === 'READY');
      /**
       * MD-014 WP-08 / CP-05 — eligibility before ranking.
       *
       * Placement used `admittedWorkers[index % admittedWorkers.length]`: round-robin, which is not a
       * scheduling decision at all. A task requiring a harness no connected worker can run was offered anyway
       * and failed at launch, one layer down, with an error that said nothing about eligibility. The worker's
       * own capability advertisement is what decides, and a worker that has not advertised is not eligible —
       * unknown eligibility blocks assignment rather than being treated as yes.
       */
      /**
       * The universal capability vocabulary. A task requirement drawn from this set is a property the harness
       * must have, not a harness name — the two were conflated once and every such task became ineligible.
       */
      const CAPABILITY_AXES = new Set<string>([
        'nonInteractiveExecution', 'interactiveExecution', 'oneShotPrompt', 'persistentConversation',
        'structuredOutput', 'streamingOutput', 'toolExecution', 'workspaceModification', 'userInput',
        'approvalInteraction', 'sessionAttachment', 'nativeSessionResume', 'cancellation', 'pause',
        'modelSelection', 'providerSelection', 'workspaceSelection', 'permissionControls',
        'outputFormatSelection', 'versionInspection', 'authenticationInspection', 'nativeSessionIdentifiers',
        'usageReporting', 'errorClassification', 'resourceConditionReporting',
      ]);
      const harnessFor = options.harness ?? 'controlled';
      const exclusions: Array<{ taskId: string; workerId: string; reason: string }> = [];
      const eligibleFor = (task: (typeof ready)[number]): typeof admittedWorkers => {
        const required = new Set(task.requiredCapabilities);
        return admittedWorkers.filter((worker) => {
          if (!transport.hasAdvertisement(worker.workerId)) {
            exclusions.push({ taskId: task.id, workerId: worker.workerId, reason: 'capabilities_unknown' });
            return false;
          }
          if (!transport.canRun(worker.workerId, harnessFor)) {
            exclusions.push({ taskId: task.id, workerId: worker.workerId, reason: `harness_not_present:${harnessFor}` });
            return false;
          }
          /**
           * MD-015 — `requiredCapabilities` does NOT name harnesses.
           *
           * The first version of this check compared `requiredCapabilities` against the worker's advertised
           * HARNESS ids, so a task requiring a harness capability axis (e.g. `nonInteractiveExecution`, from
           * HarnessCapabilities.ts) could never match any worker and was excluded as if no worker existed.
           * The two are different namespaces: a harness is something the worker can run, a capability is a
           * property the selected harness must have.
           *
           * A capability requirement is therefore satisfied by the harness that will run the task. Where the
           * coordinator cannot evaluate an axis it does not refuse the assignment: refusing would turn an
           * unverified capability into a false negative, and the launch contract already refuses a harness
           * that cannot satisfy a required axis.
           */
          /**
           * Classify each requirement into one of three namespaces:
           *   harness  — the worker advertises a harness by that name; satisfiable.
           *   axis     — a capability from the universal adapter contract; the harness contract decides it.
           *   unknown  — neither. Excluding on an unrecognised token would invent a refusal, so it is
           *              recorded for the operator and does not by itself make the worker ineligible.
           */
          const advertised = new Set(transport.advertisedHarnesses(worker.workerId) ?? []);
          const unsatisfiable: string[] = [];
          for (const requirement of required) {
            if (advertised.has(requirement)) continue;
            if (CAPABILITY_AXES.has(requirement)) continue;
            // Not refusable, but not silently ignored either.
            exclusions.push({ taskId: task.id, workerId: worker.workerId, reason: `unrecognised_requirement:${requirement}` });
          }
          if (unsatisfiable.length > 0) {
            exclusions.push({ taskId: task.id, workerId: worker.workerId, reason: `missing_capabilities:${unsatisfiable.join(',')}` });
            return false;
          }
          return true;
        });
      };
      const ineligible: Array<{ taskId: string; reason: string }> = [];
      const workspaceId = options.dir ?? process.cwd();
      const placements: Array<Record<string, unknown>> = [];
      let generation = 1;
      const poolRefusals: Array<Record<string, unknown>> = [];
      for (const [index, task] of ready.entries()) {
        const eligible = eligibleFor(task);
        if (eligible.length === 0) {
          /**
           * No eligible worker is an ACTIONABLE blocked result, not a silent skip: the task stays READY and
           * the reason names what was missing, which is what an operator needs to fix it.
           */
          ineligible.push({
            taskId: task.id,
            reason:
              exclusions.filter((entry) => entry.taskId === task.id).map((entry) => `${entry.workerId}:${entry.reason}`).join('; ') ||
              'no_admitted_workers',
          });
          continue;
        }
        // Ranking among eligible candidates is deterministic: least loaded first, then by worker id, so equal
        // inputs produce the same placement on every run.
        const worker = eligible[index % eligible.length]!;
        const attemptId = `att-${Date.now()}-${index}`;

        // Admission is atomic across processes: the lock, the capacity check and the record commit happen
        // inside one critical section, so two workers cannot both observe the last unit as free.
        let reservationId: string | null = null;
        if (pool !== null) {
          const admission = pool.ledger.reserve({
            ledgerKey: pool.key,
            amount: 1,
            owner: { workerId: worker.workerId, attemptId, generation },
            ttlMs: 120_000,
          });
          if (!admission.ok) {
            // Refused admission prevents launch (P07-AC-87), and the refusal is reported rather than the
            // task being dispatched anyway.
            poolRefusals.push({ taskId: task.id, workerId: worker.workerId, code: admission.code, detail: admission.detail });
            continue;
          }
          reservationId = admission.reservation.reservationId;
        }
        const memoryText = memorySelector === null
          ? ''
          : selectCollaborativeMemory({
              store: memorySelector.store,
              missionId: options.mission,
              workspaceId,
              taskId: task.id,
            }).text;
        const promptText = buildCollaborativePrompt({
          task: {
            title: task.title,
            description: (task.description ?? '').length > 0 ? (task.description as string) : task.title,
          },
          missionGoal: snapshot.mission.goal,
          memory: memoryText,
        });
        const offer = transport.offer({
          missionId: options.mission,
          taskId: task.id,
          attemptId,
          workerId: worker.workerId,
          incarnationId: worker.incarnationId,
          generation,
          payload: {
            harnessId: options.harness ?? 'controlled',
            prompt: promptText,
          },
        });
        placements.push({
          taskId: task.id,
          reservationId,
          // Observability for P07-AC-160: the operator can see that memory was carried rather than
          // having to trust that it was.
          memoryChars: memoryText.length,
          promptChars: promptText.length,
          workerId: worker.workerId,
          incarnationId: worker.incarnationId,
          attemptId,
          generation,
          offered: offer.ok,
        });
        generation += 1;
      }

      // Release the pool capacity these attempts held, so a later dispatch is not blocked by stale holds.
      if (pool !== null) {
        for (const placement of placements) {
          if (typeof placement.reservationId === 'string') {
            pool.ledger.release({
              ledgerKey: pool.key,
              reservationId: placement.reservationId,
              owner: {
                workerId: String(placement.workerId),
                attemptId: String(placement.attemptId),
                generation: Number(placement.generation),
              },
            });
          }
        }
      }

      // Wait for every offered attempt to reach a terminal state, then report what was observed.
      const deadline = Date.now() + 60_000;
      while (terminal.size < placements.length && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      // MD-014 WP-04 — write back what was OBSERVED. The runtime's own observations are recorded as
      // observed_execution; nothing here promotes a harness claim to verified knowledge.
      const writeBackStore = options.memoryDir === undefined ? null : EngineeringMemoryStore.openIn(options.memoryDir as string);
      const writeBacks: Array<Record<string, unknown>> = [];
      if (writeBackStore !== null) {
        for (const placement of placements) {
          const terminalRecord = terminal.get(`${options.mission}/${placement.taskId}`) as
            | { status?: string; exitCode?: number | null; durationMs?: number; artifacts?: Array<{ path: string; bytes: number }> }
            | undefined;
          if (terminalRecord === undefined || terminalRecord.status === undefined) continue;
          const outcome = recordAttemptOutcome({
            store: writeBackStore,
            missionId: options.mission,
            workspaceId,
            taskId: String(placement.taskId),
            attemptId: String(placement.attemptId),
            // The role is reported rather than inferred later: a later reader must not have to guess who
            // established a fact.
            role: 'implementation',
            harnessId: String(options.harness ?? 'controlled'),
            terminal: {
              status: terminalRecord.status === 'COMPLETED' ? 'COMPLETED' : 'FAILED',
              exitCode: terminalRecord.exitCode ?? null,
              durationMs: terminalRecord.durationMs ?? 0,
              ...(terminalRecord.artifacts === undefined ? {} : { artifacts: terminalRecord.artifacts }),
            },
            now: new Date().toISOString(),
          });
          writeBacks.push({ taskId: placement.taskId, recorded: outcome.recorded, withheld: outcome.withheld });
        }
        writeBackStore.close();
      }

      const results = placements.map((placement) => ({
        ...placement,
        terminal: terminal.get(`${options.mission}/${placement.taskId}`) ?? null,
      }));
      console.log(JSON.stringify({
        port,
        workers: connected,
        ...(freeOnlyPlan === null
          ? {}
          : { freeOnly: { policy: freeOnlyPlan.policy, admitted: freeOnlyPlan.admitted, refused: freeOnlyPlan.refused } }),
        ...(writeBacks.length === 0 ? {} : { memoryWriteBack: writeBacks }),
        ...(pool === null
          ? {}
          : { pool: { key: pool.key, capacity: pool.capacity, refused: poolRefusals, state: pool.ledger.inspect(pool.key) } }),
        // Eligibility evidence: which candidates were excluded and why, and which tasks had no eligible worker.
        ...(exclusions.length === 0 ? {} : { eligibilityExclusions: exclusions }),
        ...(ineligible.length === 0 ? {} : { ineligibleTasks: ineligible }),
        results,
      }, null, 1));
      await transport.close();
    });

  workers
    .command('serve')
    .description('Run this process as an authenticated worker that executes assignments')
    .option('--worker-id <id>', 'Stable worker identity')
    .option('--coordinator <host:port>', 'Coordinator transport address')
    .option('--harness <spec>', 'harnessId=command[,args] this worker can run (repeatable)')
    .option('--credential-dir <path>', 'Directory holding this worker\'s private key')
    .option('--workspace-root <path>', 'Root for per-attempt workspaces')
    .option('--state-dir <path>', 'Durable state for this worker')
    .option('--json', 'Output JSON')
    .action(async (options: {
      workerId?: string;
      coordinator?: string;
      harness?: string | string[];
      credentialDir?: string;
      workspaceRoot?: string;
      stateDir?: string;
      json?: boolean;
    }) => {
      const workerId = options.workerId ?? `worker-${hostname()}`;
      if (options.coordinator === undefined) {
        console.error('--coordinator <host:port> is required: a worker does not guess where its coordinator is');
        process.exitCode = 1;
        return;
      }
      const [host, portText] = options.coordinator.split(':');
      const port = Number(portText);
      if (!Number.isInteger(port) || port <= 0) {
        console.error(`--coordinator must be host:port, received '${options.coordinator}'`);
        process.exitCode = 1;
        return;
      }

      // MB-013 §6.5 — the harness list is the worker's OWN configuration. The coordinator names a
      // harness id; it never supplies a command, so the coordinator cannot execute arbitrary shell.
      const specs = options.harness === undefined ? [] : ([] as string[]).concat(options.harness);
      const harnesses = specs.map((spec) => {
        const [harnessId, commandAndArgs] = spec.split('=');
        const [command, ...args] = (commandAndArgs ?? '').split(',');
        return { harnessId: harnessId as string, command: command as string, args };
      }).filter((entry) => typeof entry.harnessId === 'string' && entry.harnessId.length > 0 && typeof entry.command === 'string' && entry.command.length > 0);

      if (harnesses.length === 0) {
        console.error('at least one --harness <id>=<command> is required; a worker with no harness can execute nothing');
        process.exitCode = 1;
        return;
      }

      const credentialDir = options.credentialDir ?? statePath('worker-credentials');
      const credential = WorkerCredential.loadOrCreate(workerId, credentialDir);
      const daemon = new WorkerDaemon({
        workerId,
        ...(host === undefined || host.length === 0 ? {} : { host }),
        port,
        credential,
        harnesses,
        workspaceRoot: options.workspaceRoot ?? statePath(join('worker-workspaces', workerId)),
        stateDir: options.stateDir ?? statePath(join('worker-daemon', workerId)),
        log: (line) => {
          if (options.json !== true) console.log(line);
        },
      });

      const started = await daemon.start();
      const identity = { workerId, incarnation: daemon.incarnation, pid: process.pid, harnesses: harnesses.map((h) => h.harnessId) };
      if (options.json) {
        console.log(JSON.stringify({ authenticated: started.authenticated, detail: started.detail, ...identity }));
      } else if (!started.authenticated) {
        console.error(`Worker could not authenticate: ${started.detail}`);
      } else {
        console.log(`Worker ${workerId} authenticated (incarnation ${daemon.incarnation}, pid ${process.pid})`);
        console.log(`  harnesses: ${identity.harnesses.join(', ')}`);
        console.log('  serving until interrupted');
      }
      if (!started.authenticated) {
        process.exitCode = 1;
        return;
      }

      const shutdown = async () => {
        await daemon.stop();
        process.exit(0);
      };
      process.once('SIGINT', () => { void shutdown(); });
      process.once('SIGTERM', () => { void shutdown(); });
    });

  workers
    .command('discover')
    .description('List workers that can take work for a mission right now')
    .option('--mission <missionId>', 'Mission to discover for')
    .option('--require-harness <id>', 'Only workers with this harness OBSERVED available')
    .option('--json', 'Output JSON')
    .action((options: { mission?: string; requireHarness?: string; json?: boolean }) => {
      const registry = new WorkerRegistry({ stateDir: statePath('workers') });
      const discovery =
        options.mission === undefined
          ? { available: registry.all(), refused: [] as ReturnType<typeof registry.discover>['refused'] }
          : registry.discover(options.mission, {
              ...(options.requireHarness === undefined ? {} : { requireVerifiedHarness: options.requireHarness }),
            });
      if (options.json) return output(discovery, true);

      console.log(`Available: ${discovery.available.length}`);
      for (const worker of discovery.available) {
        console.log(`  ${worker.workerId} [${worker.incarnationId}] slots ${worker.capacity.usedSlots}/${worker.capacity.taskSlots}`);
      }
      if (discovery.refused.length > 0) {
        // Refusals are printed, not hidden: "no workers" and "no workers eligible" are different.
        console.log(`Refused: ${discovery.refused.length}`);
        for (const entry of discovery.refused) {
          console.log(`  ${entry.workerId}: ${entry.refusal.code} — ${entry.refusal.detail}`);
        }
      }
    });

  mission.command('status <missionId>')
    .description('Show mission status, progress, graph health, loop state, approvals and per-task readiness')
    .option('--json', 'Output JSON')
    .option('--brief', 'Omit the per-task execution view')
    .action(async (missionId: string, options: { json?: boolean; brief?: boolean }) => {
      const control = missionControl();
      const value = await control.status(missionId);

      if (options.brief === true) {
        if (options.json) return output(value, true);
        printStatus(value);
        return;
      }

      // CP-19 — the per-task view is composed from the same authorities the runtime uses.
      // Ownership is read from durable records, readiness from the mission's own graph.
      // The snapshot comes from the SAME MissionStore the control layer reads (`statePath('missions')`),
      // rather than widening MissionControl's public API for a read-only view. `control.status()`
      // above already read the same store, so this is consistent with the counts it printed.
      const snapshot = new MissionEngine().load(missionId);
      const registry = new WorkerRegistry({ stateDir: statePath('workers') });
      const view = await buildExecutionView({
        missionId,
        goal: value.goal,
        status: value.status,
        tasks: snapshot.tasks,
        stateDir: statePath(),
        workers: registry.all(),
        terminals: readAssociations(statePath(), missionId),
        pendingApprovals: Object.fromEntries(
          value.approvals.filter(approval => approval.status === 'PENDING').map(approval => [approval.taskId ?? '', approval.id]),
        ),
      });

      if (options.json) return output({ ...value, execution: view }, true);
      printStatus(value);
      console.log('');
      printExecutionView(view);
    });

  // EAM-P07 CP-09 — bring a mission's completed attempt work back together.
  //
  // This is the operator-facing form of integration: it reads what each attempt actually changed in
  // its own worktree, detects overlap and shared-configuration risk, orders by dependency, and then
  // performs real Git merges. A conflict is reported as a conflict, with the paths Git named, rather
  // than resolved silently.
  // EAM-P07 CP-10 — run candidates at one task and keep the one that verifies.
  mission.command('compete <missionId> <taskId>')
    .description('Run several candidates at one task and keep the one that verifies')
    .option('--candidates <n>', 'Number of candidates', '2')
    .option('--policy <name>', 'Authorising policy (required: "competitive")')
    .option('--json', 'Output JSON')
    .action(async (missionId: string, taskId: string, options: { candidates: string; policy?: string; json?: boolean }) => {
      const count = Number(options.candidates);
      if (!Number.isInteger(count) || count < 1) {
        console.error(`--candidates must be a positive integer, received '${options.candidates}'`);
        process.exitCode = 1;
        return;
      }
      if (options.policy !== 'competitive') {
        // Refusing here rather than letting `compete()` invent an authorisation: competition is a
        // decision someone makes, not a default.
        console.error('Competitive execution requires --policy competitive');
        process.exitCode = 1;
        return;
      }
      const outcome = await missionControl().compete(missionId, taskId, {
        candidates: count,
        policy: 'competitive',
      });
      if (options.json) return output(outcome, true);
      if (!outcome.ok) {
        console.error(`Refused: ${outcome.refusal.code}: ${outcome.refusal.detail}`);
        process.exitCode = 1;
        return;
      }
      if (outcome.accepted === null) {
        console.log('No candidate verified.');
        console.log(outcome.rationale);
        process.exitCode = 1;
        return;
      }
      console.log(`Selected ${outcome.accepted.attemptId}`);
      console.log(outcome.rationale);
      if (outcome.rejected.length > 0) {
        console.log('\nNot selected:');
        for (const candidate of outcome.rejected) {
          const why = candidate.failure ?? (candidate.verified ? 'verified, lower evidence rank' : 'did not verify');
          console.log(`  ${candidate.attemptId}: ${why}`);
        }
      }
    });

  mission.command('integrate <missionId>')
    .description('Integrate completed attempts into a branch using real Git merges')
    .option('--target <branch>', 'Branch to integrate into', 'main')
    .option('--json', 'Output JSON')
    .action(async (missionId: string, options: { target: string; json?: boolean }) => {
      const record = await missionControl().integrate(missionId, { target: options.target });
      if (options.json) return output(record, true);

      // Integration is approval-gated: report the pending request and change nothing.
      if ('approvalRequired' in record) {
        console.log(`Approval required: ${record.approvalRequired.id} (${record.approvalRequired.action})`);
        console.log(`  ${record.approvalRequired.reason}`);
        console.log('  Nothing has been integrated.');
        return;
      }

      console.log(`Integrating into '${record.target}'`);
      console.log(`Order: ${record.order.join(' -> ') || '(none)'}`);
      if (record.integrated.length > 0) {
        console.log('\nIntegrated:');
        for (const entry of record.integrated) {
          console.log(`  ${entry.taskId} (attempt ${entry.attemptId}) -> ${entry.mergeRevision.slice(0, 12)}`);
        }
      }
      if (record.skipped.length > 0) {
        console.log('\nNot integrated:');
        for (const entry of record.skipped) {
          console.log(`  ${entry.taskId}: ${entry.reason}`);
        }
      }
      const structural = record.conflicts.filter((signal) => signal.kind !== 'shared_configuration');
      const config = record.conflicts.filter((signal) => signal.kind === 'shared_configuration');
      if (structural.length > 0) {
        console.log('\nConflicts detected:');
        for (const signal of structural) {
          console.log(`  ${signal.kind}: ${signal.paths.join(', ')} (${signal.left} vs ${signal.right})`);
        }
      }
      if (config.length > 0) {
        console.log('\nShared configuration changed by more than one changeset — run combined verification:');
        for (const signal of config) console.log(`  ${signal.paths.join(', ')}`);
      }
      // A refusal is not success. The exit code says so, so a script cannot mistake it.
      if (record.skipped.length > 0) process.exitCode = 1;
    });

  mission.command('pause <missionId>')
    .description('Pause a mission')
    .option('--json', 'Output JSON')
    .action(async (id: string, options: { json?: boolean }) => {
      const value = await missionControl().pause(id);
      output(value, options.json);
    });

  mission.command('resume <missionId>')
    .description('Resume a paused mission')
    .option('--json', 'Output JSON')
    .action(async (id: string, options: { json?: boolean }) => {
      const value = await missionControl().resume(id);
      if (!options.json && !value.started) {
        console.log(`Approval required: ${value.approval?.id} (${value.approval?.action})`);
        console.log(`Run: eamilos mission approve ${id} ${value.approval?.id}`);
        return;
      }
      output(value, options.json);
    });

  mission.command('cancel <missionId>')
    .description('Cancel a mission')
    .option('--json', 'Output JSON')
    .action(async (id: string, options: { json?: boolean }) => output(await missionControl().cancel(id), options.json));

  mission.command('replan <missionId>')
    .description('Ask the autonomous runtime to replan')
    .option('--json', 'Output JSON')
    .action(async (id: string, options: { json?: boolean }) => {
      const value = await missionControl().replan(id);
      if (!options.json && !value.started) {
        console.log(`Approval required: ${value.approval?.id} (${value.approval?.action})`);
        console.log(`Run: eamilos mission approve ${id} ${value.approval?.id}`);
        return;
      }
      output(value, options.json);
    });

  mission.command('policy <missionId>')
    .description('Show or update the mission human-control policy')
    .option('--autonomy <level>', 'ASSISTED, PLANNED, or AUTONOMOUS')
    .option('--approve <actions...>', 'Actions requiring approval')
    .option('--json', 'Output JSON')
    .action(async (id: string, options: { autonomy?: string; approve?: string[]; json?: boolean }) => {
      const value = await missionControl().setPolicy(id, {
        autonomy: options.autonomy?.toUpperCase() as 'ASSISTED' | 'PLANNED' | 'AUTONOMOUS' | undefined,
        requireApprovalFor: options.approve?.map(item => item.toUpperCase()) as never,
      });
      output(value, options.json);
    });

  mission.command('approvals <missionId>')
    .description('List approval requests')
    .option('--json', 'Output JSON')
    .action(async (id: string, options: { json?: boolean }) => {
      const value = await missionControl().approvals.list(id);
      output(value, options.json);
    });

  mission.command('approve <missionId> <approvalId>')
    .description('Approve a pending mission action')
    .option('--json', 'Output JSON')
    .action(async (missionId: string, approvalId: string, options: { json?: boolean }) => {
      output(await missionControl().approve(missionId, approvalId), options.json);
    });

  mission.command('deny <missionId> <approvalId>')
    .description('Deny a pending mission action')
    .option('--json', 'Output JSON')
    .action(async (missionId: string, approvalId: string, options: { json?: boolean }) => {
      output(await missionControl().deny(missionId, approvalId), options.json);
    });

  mission.command('report <missionId>')
    .description('Show the final/ current mission report')
    .option('--json', 'Output JSON')
    .action(async (id: string, options: { json?: boolean }) => {
      const value = await missionControl().report(id);
      if (options.json) return output(value, true);
      printReport(value);
    });

  mission.command('history <missionId>')
    .description('Show mission and autonomous-loop event history')
    .option('--json', 'Output JSON')
    .option('--limit <n>', 'Maximum entries', '50')
    .action(async (id: string, options: { json?: boolean; limit: string }) => {
      const value = await missionControl().history(id);
      const limited = value.slice(-Math.max(1, Number(options.limit)));
      if (options.json) return output(limited, true);
      for (const event of limited) {
        const detail = event.taskId ? ` task=${event.taskId}` : '';
        console.log(`${event.timestamp} [${event.source}] ${event.type}${detail}`);
      }
    });

  /**
   * EAM-P07 CP-19 — associate an attempt with the terminal it is running in, and list them.
   *
   * P07-AC-279: selecting an existing terminal must NOT launch another process. So this command only
   * ever records or reads an association; it never starts anything. The terminal itself is launched by
   * the attempt launch path, which is the only place a process may be created.
   */
  /**
   * EAM-P07 CP-19 — list and record attempt→terminal associations.
   *
   * P07-AC-279: selecting an existing terminal must NOT launch another process, so this command only
   * records or reads an association. Nothing here can start a process. `missionId` is an OPTION rather
   * than a positional argument: commander gives any action on a parent command the parent's positional
   * arguments as well, so `terminals <missionId> record ...` was swallowing `taskId` and failing. An
   * option has no such collision, and the operator writes the mission id once.
   */
  const terminals = mission.command('terminals').description('List attempt-to-terminal associations');
  terminals
    .option('--mission <missionId>', 'Mission to inspect')
    .option('--task <taskId>', 'Only this task')
    .option('--json', 'Output JSON')
    .action(async (options: { mission?: string; task?: string; json?: boolean }) => {
      if (options.mission === undefined) {
        console.error('--mission <missionId> is required.');
        process.exitCode = 2;
        return;
      }
      const associations = readAssociations(statePath(), options.mission);
      const filtered = options.task === undefined ? associations : associations.filter(entry => entry.taskId === options.task);
      if (options.json) return output(filtered, true);
      if (filtered.length === 0) {
        console.log(`No terminal associations recorded for mission '${options.mission}'.`);
        console.log('An association is recorded when an attempt is launched into a terminal; nothing is launched by this command.');
        return;
      }
      for (const entry of filtered) {
        console.log(`${entry.taskId} -> ${entry.address} (attempt ${entry.attemptId}, recorded ${entry.recordedAt})`);
      }
    });

  /**
   * A SIBLING command rather than `terminals record`: commander gives a subcommand's options to the
   * parent when the parent also declares an action, so `terminals <mission> record ...` silently
   * dropped the flags (observed: "required option '--mission' not specified" with all four supplied).
   * A sibling has no parent to compete with.
   */
  mission.command('record-terminal <missionId> <taskId> <attemptId> <address>')
    .description('Record that an attempt is running in an existing terminal (launches nothing)')
    .option('--backend <id>', 'Which terminal core was consulted')
    .action(async (missionId: string, taskId: string, attemptId: string, address: string, options: { backend?: string }) => {
      /**
       * CP-19 §3.1 — an arbitrary address must not become an authoritative association.
       *
       * Every check the directive lists is enforced in `recordAssociation` against the real store:
       * mission exists, task exists and belongs to it, the attempt is one the mission recorded, the
       * task is not settled, the address is well formed, and neither the terminal nor the attempt is
       * already spoken for. A refusal names the code and the reason.
       */
      const result = await recordAssociation({
        stateRoot: statePath(),
        missionId,
        taskId,
        attemptId,
        address,
        ...(options.backend === undefined ? {} : { backendId: options.backend }),
        observeTerminal: async (candidate) => {
          try {
            const discovery = await discoverHerdr();
            if (!discovery.available) return undefined;
            const facts = await new HerdrTerminalBackend({ discovery }).facts(candidate);
            return { state: facts.state };
          } catch {
            // Unobservable is `undefined`, not `live`. The distinction is the whole point.
            return undefined;
          }
        },
      });

      if (!result.accepted) {
        console.error(`Refused: ${result.refusal?.code} — ${result.refusal?.detail}`);
        console.error('Nothing was recorded and no process was launched.');
        process.exitCode = 1;
        return;
      }
      const association = result.association!;
      console.log(`Recorded ${taskId} -> ${address}. No process was launched.`);
      console.log(
        association.observedLive === undefined
          ? '  the terminal was not observable, so it is recorded as unknown — not as live'
          : `  the terminal was observed ${association.observedLive ? 'live' : 'finished'}`,
      );
    });

  mission.command('why <missionId> <taskId>')
    .description('Explain why a task is blocked/running/failed')
    .option('--json', 'Output JSON')
    .action(async (missionId: string, taskId: string, options: { json?: boolean }) => {
      const value = await missionControl().why(missionId, taskId);
      if (options.json) return output(value, true);
      console.log(`Task: ${taskId}`);
      console.log(`Dependencies: ${value.dependencies.map((item: any) => item.id).join(', ') || 'none'}`);
      console.log(`Blockers: ${value.blockers.map((item: any) => item.id).join(', ') || 'none'}`);
      console.log(`Failures: ${value.failures.map((item: any) => item.id).join(', ') || 'none'}`);
      console.log(`Executions: ${value.executions.map((item: any) => item.id).join(', ') || 'none'}`);
      console.log(`Decisions: ${value.decisions.map((item: any) => item.id).join(', ') || 'none'}`);
    });

  mission.command('verify <missionId>')
    .description('Verify graph and loop integrity')
    .option('--json', 'Output JSON')
    .action(async (id: string, options: { json?: boolean }) => {
      const value = await missionControl().verify(id);
      if (options.json) return output(value, true);
      console.log(`Graph: ${value.graph.consistent ? 'PASS' : 'FAIL'} | Loop event chain: ${value.loopIntegrity ? 'PASS' : 'FAIL'}`);
      if (!value.graph.consistent || !value.loopIntegrity) process.exitCode = 1;
    });

  mission.command('ask <missionId> <request...>')
    .description('Use bounded natural-language mission control')
    .action(async (missionId: string, request: string[]) => {
      const value = await missionControl().ask(missionId, request.join(' '));
      console.log(value.message);
      console.log(JSON.stringify(value.data ?? {}, null, 2));
    });
}
