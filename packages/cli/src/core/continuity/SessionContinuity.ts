import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { EngineeringMemoryStore } from './EngineeringMemory.js';
import { CheckpointStore, type CheckpointRecord } from './ContinuityCheckpoint.js';
import { buildEngineeringState, type EngineeringState } from './EngineeringState.js';
import { captureWorkspaceState, type WorkspaceState } from './WorkspaceReconciliation.js';
import { reconstructContext, type ReconstructedContext } from './ContextReconstruction.js';
import type { ContinuationPackage } from './ContinuationPackage.js';

/**
 * EAM-P05 CP-11 — production wiring of the continuity layer (§R, §X.30).
 *
 * ## Why this file exists
 *
 * Until now the memory store, the checkpoint store, the workspace capture and the context
 * reconstruction were **built and tested but not called by anything**. `PRODUCTION-INTEGRATION-MATRIX.md`
 * recorded that honestly as six `NOT_WIRED` rows, because a green unit suite proves a component works,
 * not that the product uses it. This module is the caller.
 *
 * ## The seam
 *
 * `SessionOrchestrator` accepts an optional `continuity` dependency, exactly as it accepts an optional
 * `resourceGate`. When absent, behaviour is unchanged — that is deliberate, so the inherited 1199-test
 * suite keeps proving something true rather than being rewritten to accommodate the new path. When
 * present, the orchestrator:
 *
 * 1. **captures** engineering state + workspace at the start of a run;
 * 2. **writes a checkpoint** before execution begins;
 * 3. **records memory** when the run completes or fails;
 * 4. **writes a final checkpoint** reflecting the outcome;
 * 5. on a subsequent run, can **reconstruct context** from the last valid checkpoint and report what
 *    was resumed — never assuming the previous harness finished what it said it finished.
 *
 * ## What it deliberately does not do
 *
 * It does not decide *whether* to continue. A continuity layer that authorises its own continuation
 * would be a second authority (§A.6/§D.2). It produces evidence; the orchestrator and, where required,
 * a human decide.
 */

export interface ContinuitySessionContext {
  missionId: string;
  workspaceId: string;
  attemptId: string;
  harnessId: string;
  /** Absolute path to the state directory holding `engineering-memory.sqlite` and `checkpoints/`. */
  stateDir: string;
}

export interface ContinuityOutcome {
  /** The checkpoint written before execution. */
  openingCheckpoint: CheckpointRecord | null;
  /** The checkpoint written after execution, when one was reached. */
  closingCheckpoint: CheckpointRecord | null;
  /** Memory rows ingested during this run. */
  memoryWrites: Array<{ kind: string; status: 'inserted' | 'duplicate' | 'corrected' }>;
  /** Present when a previous checkpoint was found and reconstructed. */
  resumed: { fromCheckpointId: string; context: ReconstructedContext } | null;
  /** Anything the continuity layer could not do. Never silently empty. */
  gaps: string[];
}

/**
 * The orchestrator-facing facade. One instance per session run; it owns the store handles for the
 * duration and closes them in `dispose()`.
 */
export class SessionContinuity {
  readonly context: ContinuitySessionContext;
  private readonly memory: EngineeringMemoryStore;
  private readonly checkpoints: CheckpointStore;
  private readonly now: () => string;

  constructor(context: ContinuitySessionContext, now: () => string = () => new Date().toISOString()) {
    this.context = context;
    this.now = now;
    mkdirSync(context.stateDir, { recursive: true, mode: 0o700 });
    this.memory = new EngineeringMemoryStore(join(context.stateDir, 'engineering-memory.sqlite'));
    // `CheckpointStore` creates its own `checkpoints/` subdirectory. Passing `stateDir/checkpoints`
    // nested them twice, so a second instance with the same stateDir found them but a reader looking
    // where the documentation says was looking at an empty directory.
    this.checkpoints = new CheckpointStore(context.stateDir);
  }

  /**
   * Build engineering state from what is actually observable.
   *
   * `null` for anything that cannot be established — never a plausible default (§X.10, CP-03's rule).
   */
  private buildState(objectiveText: string, tasks: Array<{ id: string; title: string; state: string }>): EngineeringState {
    const workspace = captureWorkspaceState({ now: this.now(), root: this.context.workspaceId });
    return buildEngineeringState({
      missionId: this.context.missionId,
      objective: {
        text: objectiveText,
        provenance: { authority: 'user_instruction', at: this.now(), basis: 'session goal' },
      },
      now: this.now(),
      tasks: tasks
        // Only states the CP-03 schema actually names. An unknown state is dropped with a gap recorded
        // by the caller rather than coerced into `PENDING`, which would be a plausible lie.
        .filter((t): t is { id: string; title: string; state: EngineeringState['tasks'][number]['state'] } =>
          KNOWN_TASK_STATES.has(t.state as never))
        .map((t) => ({
          id: t.id,
          title: t.title,
          state: t.state as never,
          dependsOn: [],
          provenance: { authority: 'observed_execution' as const, at: this.now(), basis: 'mission engine snapshot' },
        })),
      workspace: [{ path: workspace.identity.workspaceId, role: 'workspace', provenance: { authority: 'observed_workspace', at: this.now(), basis: 'capture' } }],
      // Absent fields, not empty strings: `GitRef` records what was observed. A `null` commit from the
      // capture means "not established", which must not become `commit: ''` or a fabricated hash.
      git: workspace.git.repositoryRoot === null
        ? null
        : {
            ...(workspace.git.commit !== null ? { commit: workspace.git.commit } : {}),
            ...(workspace.git.branch !== null ? { branch: workspace.git.branch } : {}),
            ...(workspace.git.worktree !== null ? { worktree: workspace.git.worktree } : {}),
            dirty: workspace.cleanliness === 'dirty',
            provenance: { authority: 'observed_workspace', at: this.now(), basis: 'git rev-parse + status' },
          },
      recordedBy: {
        authority: 'observed_execution',
        at: this.now(),
        basis: `attempt ${this.context.attemptId} via ${this.context.harnessId}`,
      },
    });
  }

  /**
   * Resume: look for the latest usable checkpoint and reconstruct context from it.
   *
   * Returns `null` when there is nothing to resume, and records *why* in `gaps` when something was
   * skipped — an absence a caller can act on, never a silent fresh start that looks like a resume.
   *
   * It takes no objective argument on purpose. The checkpoint's `EngineeringState` is the authority for
   * what the mission was; letting a caller pass today's wording in would make the resumed context a
   * mixture of the recorded mission and the current invocation, which is neither.
   */
  resume(): { fromCheckpointId: string; context: ReconstructedContext } | null {
    const scan = this.checkpoints.scan(this.context.missionId);
    for (const problem of scan.problems) this.pendingGaps.push(`checkpoint problem: ${problem}`);
    for (const interrupted of scan.interrupted) this.pendingGaps.push(`interrupted capture: ${interrupted}`);

    const resumable = this.checkpoints.latestResumable(this.context.missionId);
    for (const skip of resumable.skipped) {
      this.pendingGaps.push(`skipped checkpoint ${skip.checkpointId}: ${skip.reason}`);
    }
    if (resumable.checkpoint === null) return null;

    const workspace = captureWorkspaceState({ now: this.now(), root: this.context.workspaceId });
    const context = reconstructContext({
      state: resumable.checkpoint.state,
      workspace,
      evidence: [],
    });
    return { fromCheckpointId: resumable.checkpoint.checkpointId, context };
  }

  private readonly pendingGaps: string[] = [];

  /**
   * The mission objective, captured at the start of the run.
   *
   * This exists because of a defect caught by the wiring test: `endRun` was building state from the
   * run *summary*, so the closing checkpoint recorded "delivered" or "failed" as the mission objective
   * and a later attempt resumed a mission it had never been given. The objective is the one thing that
   * must not be rewritten by the outcome of an attempt at it.
   */
  private missionObjective: string | null = null;

  /** Capture-and-checkpoint at the start of a run. */
  beginRun(objectiveText: string, tasks: Array<{ id: string; title: string; state: string }>): ContinuityOutcome {
    const gaps: string[] = [];
    const knownStates = tasks.filter((t) => KNOWN_TASK_STATES.has(t.state as never));
    if (knownStates.length !== tasks.length) {
      gaps.push(`${tasks.length - knownStates.length} task(s) had a state the engineering schema does not name and were omitted`);
    }

    this.missionObjective = objectiveText;
    let opening: CheckpointRecord | null = null;
    try {
      const state = this.buildState(objectiveText, tasks);
      opening = this.checkpoints.create({
        state,
        kind: 'initial',
        context: {
          missionId: this.context.missionId,
          attemptId: this.context.attemptId,
          harnessId: this.context.harnessId,
          taskIds: knownStates.map((t) => t.id),
          reason: 'session start',
        },
        now: this.now(),
      });
    } catch (error) {
      gaps.push(`opening checkpoint failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    const resumed = this.resume();
    return { openingCheckpoint: opening, closingCheckpoint: null, memoryWrites: [], resumed, gaps: [...gaps, ...this.pendingGaps] };
  }

  /** Record the outcome and close the run with a checkpoint that reflects it. */
  endRun(
    outcome: { success: boolean; tasks: Array<{ id: string; title: string; state: string }>; summary: string; error?: string },
    resumed: ContinuityOutcome['resumed'],
  ): ContinuityOutcome {
    const memoryWrites: ContinuityOutcome['memoryWrites'] = [];
    const gaps: string[] = [];
    let closing: CheckpointRecord | null = null;

    const record = (kind: 'completed_work' | 'execution_failure', content: string): void => {
      try {
        const result = this.memory.ingest({
          kind,
          scope: {
            missionId: this.context.missionId,
            workspaceId: this.context.workspaceId,
            attemptId: this.context.attemptId,
          },
          now: this.now(),
          content,
          provenance: {
            authority: 'observed_execution',
            at: this.now(),
            basis: `attempt ${this.context.attemptId} via ${this.context.harnessId}`,
          },
          classification: 'internal',
        });
        memoryWrites.push({ kind, status: result.status });
      } catch (error) {
        gaps.push(`memory ingest failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    };

    if (outcome.success) {
      record('completed_work', outcome.summary);
    } else {
      // A failed run records the failure, not a completed_work with a caveat. Recording failure as
      // completion is how a later harness inherits a mission that believes it is further along.
      record('execution_failure', outcome.error ?? outcome.summary);
    }

    try {
      // The objective, not the summary. See `missionObjective`.
      const state = this.buildState(this.missionObjective ?? outcome.summary, outcome.tasks);
      closing = this.checkpoints.create({
        state,
        kind: outcome.success ? 'validation' : 'interruption',
        context: {
          missionId: this.context.missionId,
          attemptId: this.context.attemptId,
          harnessId: this.context.harnessId,
          taskIds: outcome.tasks.filter((t) => KNOWN_TASK_STATES.has(t.state as never)).map((t) => t.id),
          reason: outcome.success ? 'session completed' : 'session failed',
        },
        now: this.now(),
      });
    } catch (error) {
      gaps.push(`closing checkpoint failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    return { openingCheckpoint: null, closingCheckpoint: closing, memoryWrites, resumed, gaps: [...gaps, ...this.pendingGaps] };
  }

  /** Recall what this mission has recorded, for a caller that wants it (e.g. a TUI surface). */
  recall(kinds?: Parameters<EngineeringMemoryStore['query']>[0]['kinds']): ReturnType<EngineeringMemoryStore['query']> {
    return this.memory.query({
      missionId: this.context.missionId,
      workspaceId: this.context.workspaceId,
      ...(kinds !== undefined ? { kinds } : {}),
    });
  }

  dispose(): void {
    this.memory.close();
  }
}

/** The task states CP-03's schema names. Anything else must be reported, not coerced. */
const KNOWN_TASK_STATES = new Set([
  'PENDING', 'READY', 'CLAIMED', 'RUNNING', 'CHECKPOINTED', 'VALIDATING',
  'COMPLETED', 'FAILED', 'RECOVERABLE', 'BLOCKED', 'ESCALATED', 'CANCELLED',
]);

/** Everything a handoff caller needs, assembled from live state. */
export interface HandoffInputs {
  state: EngineeringState;
  workspace: WorkspaceState;
  pkg: ContinuationPackage | null;
}
