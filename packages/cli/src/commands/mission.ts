import type { Command } from 'commander';
import { cpus, hostname } from 'node:os';
import { WorkerRegistry, buildRegistration } from '../core/distributed/WorkerRegistry.js';
import { statePath } from '../core/stateRoot.js';
import { MissionEngine } from '../core/mission/MissionEngine.js';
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
    .description('Create and run an autonomous mission')
    .option('--dir <path>', 'Working directory', process.cwd())
    .option('--autonomy <level>', 'ASSISTED, PLANNED, or AUTONOMOUS', 'AUTONOMOUS')
    .option('--approve <actions...>', 'Actions requiring human approval')
    .option('--json', 'Output JSON')
    .option('--new-mission', 'Start a new mission revision even if this workspace and objective are already recorded')
    .option('--allow-concurrent', 'Run alongside an existing mission on the same objective')
    .option('--concurrency <n>', 'Run up to N independent tasks in parallel (default 1)')
    .action(async (goal: string, options: { dir: string; autonomy: string; approve?: string[]; json?: boolean; newMission?: boolean; allowConcurrent?: boolean; concurrency?: string }) => {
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
        livenessOf: () => 'unknown',
      });
      if (!ownership.accepted) {
        console.error(`This mission cannot start a new attempt: ${ownership.detail}`);
        console.error(`Refusal: ${ownership.refusal ?? 'unknown'} (held by '${ownership.heldBy}')`);
        process.exitCode = 1;
        return;
      }

      const control = missionControl();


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
      try {
        const discovery = await discoverHerdr();
        control.attachTerminalBackend(
          discovery.available ? new HerdrTerminalBackend({ discovery }) : null,
        );
      } catch {
        control.attachTerminalBackend(null);
      }

      // Resource facts from real discovery — the same source `eamilos run` uses (P05-D-01).
      // A failure here is not fatal: the authority reports itself unavailable, the handoff
      // refuses with that reason, and the task is re-queued cold. Recovery still happens.
      try {
        control.attachDiscoverySignals(await collectDiscoverySignals());
      } catch {
        control.attachDiscoverySignals([]);
      }

      const startup = await control.recoverOnStartup(options.dir);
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
      try {
        mission = await control.create({
          goal, workingDir: options.dir,
          id: identity.missionId,
          autonomy: options.autonomy.toUpperCase() as 'ASSISTED' | 'PLANNED' | 'AUTONOMOUS',
          requireApprovalFor: options.approve?.map(item => item.toUpperCase()) as never,
        });
      } catch (error) {
        // A failure to create must not leave the claim open: the next invocation would be refused by
        // a claim this one wrote and abandoned.
        closeMissionOwnership({ workspaceRoot: options.dir, missionId: identity.missionId, attemptId, reason: 'observed' });
        throw error;
      }
      const result = await control.start(mission.id);
      // The run has ended one way or the other; the claim closes. Success is not asserted here.
      closeMissionOwnership({ workspaceRoot: options.dir, missionId: identity.missionId, attemptId, reason: 'observed' });
      if (options.json) return output({ mission, ...result }, true);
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
      const outcome = classifyMissionOutcome({
        completed: result.result?.completed,
        verificationFailed: result.result?.verificationFailed,
        blocked: result.result?.blocked,
        idle: result.result?.idle,
        status: result.result?.status,
        lifecycleOutcomes: result.result?.lifecycle?.map((entry) => entry.outcome),
      });
      process.exitCode = exitCodeFor(outcome);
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
    .action((options: { workerId?: string; mission?: string | string[]; harness?: string | string[]; taskSlots: string; json?: boolean }) => {
      const workerId = options.workerId ?? `local-${hostname()}`;
      const slots = Number(options.taskSlots);
      if (!Number.isInteger(slots) || slots < 1) {
        console.error(`--task-slots must be a positive integer, received '${options.taskSlots}'`);
        process.exitCode = 1;
        return;
      }
      const missions = options.mission === undefined ? [] : ([] as string[]).concat(options.mission);
      const harnesses = options.harness === undefined ? [] : ([] as string[]).concat(options.harness);

      const registry = new WorkerRegistry({ stateDir: statePath('workers') });
      const result = registry.register(
        buildRegistration({
          workerId,
          // Derived from the process, so a restart is a new incarnation of the same worker.
          incarnationId: `pid-${process.pid}-${Date.now()}`,
          runtime: {
            nodeVersion: process.version,
            platform: process.platform,
            arch: process.arch,
            cpus: cpus().length,
          },
          terminalBackends: [{ kind: 'pty', available: process.platform !== 'win32' }],
          harnesses,
          resource: { poolId: 'local', nodeId: `pid-${process.pid}` },
          authorizedMissions: missions,
          // Registration from the local CLI is authenticated by virtue of being the same user on
          // the same machine; there is no remote credential to present here.
          authenticated: true,
          taskSlots: slots,
        }),
      );
      if (options.json) return output(result, true);
      console.log(`Registered ${result.registration.workerId} (incarnation ${result.registration.incarnationId})`);
      if (result.restarted) console.log(`  replaced incarnation ${result.previousIncarnationId}`);
      console.log(`  platform ${result.registration.runtime.platform}/${result.registration.runtime.arch}, node ${result.registration.runtime.nodeVersion}`);
      console.log(`  authorised missions: ${result.registration.authorizedMissions.join(', ') || '(none)'}`);
      console.log(`  declared harnesses: ${result.registration.harnesses.map((harness) => harness.harnessId).join(', ') || '(none)'}`);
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
    .description('Show mission status, progress, graph health, loop state, and approvals')
    .option('--json', 'Output JSON')
    .action(async (missionId: string, options: { json?: boolean }) => {
      const value = await missionControl().status(missionId);
      if (options.json) return output(value, true);
      printStatus(value);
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
      const control = missionControl();

      const value = await control.setPolicy(id, {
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
