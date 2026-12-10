import { Command } from 'commander';

import { DOCUMENTED_CAPABILITIES, capabilitiesFor } from '../core/agents/universal/HarnessCapabilities.js';
import { evaluateNativeResume } from '../core/continuity/NativeSessionContinuation.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CheckpointStore } from '../core/continuity/ContinuityCheckpoint.js';
import { planRecovery } from '../core/continuity/RestartRecovery.js';
import { captureWorkspaceState } from '../core/continuity/WorkspaceReconciliation.js';

/**
 * EAM-P05 CP-14 — the user-facing continuity surface (MD-005 §Y.14).
 *
 * ## Two rules these commands follow
 *
 * 1. **Authoritative state, not a cached view** (`P05-AC-198`). Every command reads the checkpoint
 *    directory and the workspace on demand. Nothing is summarised into a convenience file, because a
 *    stale summary presented as current is exactly what this phase exists to eliminate.
 * 2. **Unknown is printed as unknown.** A workspace whose cleanliness could not be established prints
 *    `unknown`, and a checkpoint that failed integrity prints as unusable. No command fills a gap with
 *    a plausible default.
 *
 * ## What these commands do not do
 *
 * They inspect and plan. There is no command that resumes a mission, approves a handoff or clears a
 * blocking condition — those are decisions with consequences (`P05-AC-201`, `-203`), and they remain
 * with a human through the mission and approval surfaces. `continuity recover` prints the plan a
 * human would be acting on.
 */

function stateDir(): string {
  return join(process.cwd(), '.eamilos');
}

function openStore(): CheckpointStore | null {
  const dir = stateDir();
  if (!existsSync(dir)) return null;
  return new CheckpointStore(dir);
}

export function registerContinuityCommand(program: Command): void {
  const continuity = program
    .command('continuity')
    .description('Inspect checkpoints, recovery plans and workspace continuity (Phase 05)');

  // --- `P05-AC-199`: checkpoint inspection.
  continuity
    .command('checkpoints')
    .description('List checkpoints for a mission, with integrity status')
    .option('-m, --mission <id>', 'mission id')
    .option('--json', 'machine-readable output')
    .action((options: { mission?: string; json?: boolean }) => {
      const store = openStore();
      if (store === null) {
        console.log('No .eamilos directory in this workspace; nothing recorded.');
        return;
      }
      if (options.mission === undefined) {
        console.error('A mission id is required: --mission <id>');
        process.exitCode = 1;
        return;
      }

      const scan = store.scan(options.mission);
      const growth = store.growth(options.mission);
      const rows = scan.checkpoints.map((checkpoint) => {
        const verification = store.verify(checkpoint);
        return {
          id: checkpoint.checkpointId,
          sequence: checkpoint.sequence,
          kind: checkpoint.kind,
          stability: checkpoint.stability,
          lifecycle: verification.lifecycle,
          integrityVerified: verification.integrityVerified,
          createdAt: checkpoint.createdAt,
          problems: verification.problems,
        };
      });

      if (options.json === true) {
        console.log(JSON.stringify({ missionId: options.mission, checkpoints: rows, problems: scan.problems, interrupted: scan.interrupted, growth }, null, 2));
        return;
      }

      if (rows.length === 0) {
        console.log(`No checkpoints recorded for mission ${options.mission}.`);
      } else {
        console.log(`Checkpoints for mission ${options.mission} (${rows.length}):\n`);
        for (const row of rows) {
          const status = row.integrityVerified ? 'verified' : `UNUSABLE (${row.lifecycle})`;
          console.log(`  ${String(row.sequence).padStart(4, '0')}  ${row.id}  ${row.kind}/${row.stability}  ${status}`);
          for (const problem of row.problems) console.log(`        ${problem}`);
        }
      }

      // Interrupted captures are reported as absences, distinctly from corruption.
      if (scan.interrupted.length > 0) {
        console.log(`\nInterrupted captures (not checkpoints): ${scan.interrupted.join(', ')}`);
      }
      if (scan.problems.length > 0) {
        console.log('\nProblems:');
        for (const problem of scan.problems) console.log(`  ${problem}`);
      }
      console.log(`\nStorage: ${growth.count} checkpoint(s), ${(growth.totalBytes / 1024).toFixed(1)} KiB`);
    });

  // --- `P05-AC-200`: recovery inspection — what recovery *would* do, not doing it.
  continuity
    .command('recover')
    .description('Show what recovery would do after a restart, without doing it')
    .requiredOption('-m, --mission <id>', 'mission id')
    .option('--json', 'machine-readable output')
    .action((options: { mission: string; json?: boolean }) => {
      const store = openStore();
      const workspace = captureWorkspaceState({ now: new Date().toISOString(), root: process.cwd() });

      const evidence = {
        missionId: options.mission,
        workspaceId: workspace.identity.workspaceId,
        now: new Date().toISOString(),
        checkpoints: store === null
          ? { scanned: 0, problems: [], interrupted: [], latestResumableId: null, skipped: [] }
          : (() => {
              const scan = store.scan(options.mission);
              const resumable = store.latestResumable(options.mission);
              return {
                scanned: scan.checkpoints.length,
                problems: scan.problems,
                interrupted: scan.interrupted,
                latestResumableId: resumable.checkpoint?.checkpointId ?? null,
                skipped: resumable.skipped,
              };
            })(),
        // Inspection cannot see the mission engine or the process table from a CLI invocation, and
        // says so rather than guessing. `unknown` ownership is deliberately *not* asserted here: this
        // command has no evidence either way, so it reports what it cannot establish.
        mission: { available: false, activeAttemptIds: [], cancelledTaskIds: [], validatingTaskIds: [] },
        resources: { available: false, heldReservationIds: [], expiredReservationIds: [], waitingFor: null, knownRepositories: [] },
        ownership: { state: 'none' as const },
        handoff: null,
      };

      const plan = planRecovery(evidence);

      if (options.json === true) {
        console.log(JSON.stringify(plan, null, 2));
        return;
      }

      console.log(`Recovery plan for mission ${options.mission}`);
      console.log(`  recovery id:     ${plan.recoveryId}`);
      console.log(`  classification:  ${plan.classification}`);
      console.log(`  interruption:    ${plan.interruption}`);
      console.log(`  may continue:    ${plan.mayContinue ? 'yes' : 'NO'}`);
      console.log(`  resume from:     ${plan.resumeFromCheckpointId ?? '(no usable checkpoint)'}`);
      console.log(`  attempt:         ${plan.attemptDecision}`);

      console.log('\n  Workspace:');
      console.log(`    branch:      ${workspace.git.branch ?? '(detached or none)'}`);
      console.log(`    HEAD:        ${workspace.git.commit ?? '(unborn)'}`);
      console.log(`    cleanliness: ${workspace.cleanliness}`);
      for (const gap of workspace.gaps) console.log(`    note: ${gap}`);

      if (plan.actions.length > 0) {
        console.log('\n  Steps:');
        for (const action of plan.actions) {
          console.log(`    [${action.severity}] ${action.step}`);
          console.log(`      ${action.why}`);
        }
      }

      if (plan.unknowns.length > 0) {
        console.log(`\n  Not established: ${plan.unknowns.join(', ')}`);
      }

      console.log('\nThis command does not resume anything. Act on the steps above through the mission surface.');
    });

  // --- `P05-AC-198`: workspace continuity as the authoritative view sees it.
  continuity
    .command('workspace')
    .description('Show the workspace state a handoff would record')
    .option('--json', 'machine-readable output')
    .action((options: { json?: boolean }) => {
      const workspace = captureWorkspaceState({ now: new Date().toISOString(), root: process.cwd() });
      if (options.json === true) {
        console.log(JSON.stringify(workspace, null, 2));
        return;
      }
      console.log(`workspace:    ${workspace.identity.workspaceId}`);
      console.log(`repository:   ${workspace.git.repositoryRoot ?? '(not a git repository)'}`);
      console.log(`branch:       ${workspace.git.branch ?? '(detached or none)'}`);
      console.log(`HEAD:         ${workspace.git.commit ?? '(unborn)'}`);
      console.log(`cleanliness:  ${workspace.cleanliness}`);
      console.log(`staged:       ${workspace.staged.length}`);
      console.log(`unstaged:     ${workspace.unstaged.length}`);
      console.log(`untracked:    ${workspace.untracked.length}`);
      console.log(`conflicted:   ${workspace.conflicted.length}`);
      for (const change of [...workspace.staged, ...workspace.unstaged, ...workspace.untracked, ...workspace.conflicted]) {
        console.log(`  ${change.status}  ${change.path}`);
      }
      for (const gap of workspace.gaps) console.log(`note: ${gap}`);
    });

  // --- CP-15: native session continuation, decided from capability evidence rather than optimism.
  continuity
    .command('resume')
    .description('Report whether each harness can natively resume a session, and why')
    .option('--json', 'machine-readable output')
    .action((options: { json?: boolean }) => {
      const rows = Object.keys(DOCUMENTED_CAPABILITIES).map((harnessId) => {
        const evaluation = evaluateNativeResume(capabilitiesFor(harnessId));
        return {
          harness: harnessId,
          admissible: evaluation.admissible,
          verdict: evaluation.verdict,
          reason: evaluation.reason,
        };
      });

      if (options.json === true) {
        console.log(JSON.stringify({ harnesses: rows }, null, 2));
        return;
      }

      console.log('Native session resume, per harness\n');
      for (const row of rows) {
        const mark = row.admissible ? 'yes' : 'no ';
        console.log(`  ${mark}  ${row.harness}`);
        console.log(`        ${row.reason}`);
      }

      const refusals = rows.filter((row) => !row.admissible);
      console.log('');
      // The distinction that matters: a refused harness is not a harness that will silently start a
      // fresh session and call it a continuation. It falls back to the portable package, which
      // rebuilds context from records rather than pretending a process is the same one.
      console.log(refusals.length === 0
        ? 'Every harness documents native resume.'
        : `${refusals.length} harness(es) will NOT be resumed natively. Their continuation falls back to the portable package — context rebuilt from records, no new process presented as the old one.`);
      console.log('\nThis command starts nothing and resumes nothing. It reports evidence.');
    });
}
