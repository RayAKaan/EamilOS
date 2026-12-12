/**
 * EAM-P07 CP-10 — Competitive execution.
 *
 * ## What competition is for, and what it is not
 *
 * Running several candidates at the same task and keeping the best one is only worth doing if the
 * choice between them is made on evidence. The dangerous version of this feature — and the one most
 * systems ship — asks each candidate how confident it is and keeps the loudest. That is a selection
 * procedure with no ground truth in it: a candidate that claims success without doing the work wins
 * against one that did the work and reported honestly.
 *
 * So the rules this module enforces are deliberately narrow:
 *
 *   1. Every candidate is judged by the SAME verifier against the SAME acceptance criteria, in ITS
 *      OWN workspace. Verification reads files, not claims (P07-AC-144).
 *   2. A candidate's self-reported confidence is recorded and never used to accept it. It cannot
 *      outrank verification, and it cannot rescue a candidate that failed (P07-AC-145).
 *   3. If no candidate verifies, the result is an explicit failure. Not the least-bad candidate, not
 *      the most confident one (P07-AC-146).
 *   4. Competition requires an authorising policy. Without one there is no competition — the
 *      bounded, single-attempt path is the default (P07-AC-136, 137).
 *   5. Every decision names the revisions and checks it was made from, so the selection can be
 *      audited rather than trusted (P07-AC-147).
 *   6. The losing work is preserved. Discarding it silently turns a fair comparison into a lottery
 *      with a deleted record of the alternatives (P07-AC-148).
 *
 * ## Why candidates are real processes
 *
 * CP-08's worktrees are real, so candidates are genuinely isolated: each one runs in its own
 * directory on its own branch. That is what makes "independent evidence" mean something — the
 * verifier for candidate B cannot see candidate A's files, so it cannot accidentally credit A's
 * work to B.
 */

import { existsSync } from 'node:fs';
import type { AcceptanceVerifier, VerificationSummary } from '../verification/AcceptanceVerifier.js';
import type { HarnessScheduler, ScheduleExecutionResult } from '../execution/HarnessScheduler.js';
import type { GitWorkspaceIsolator, IsolatedWorkspace } from '../workspace/GitWorkspaceIsolator.js';

/** The policy that must be present before several candidates may be run (P07-AC-136). */
export interface CompetitionPolicy {
  /** Whether competitive execution is authorised at all. Absent means not authorised. */
  readonly enabled: boolean;
  /** Hard ceiling on candidates. Also bounded by the mission's own constraint (P07-AC-137). */
  readonly maxCandidates: number;
  /**
   * What happens to candidates that were not selected (P07-AC-148).
   *
   * `preserve` keeps the branch and worktree so the work can be inspected or resumed.
   * `discard` removes them — permitted, but it must be an explicit choice, never a default.
   */
  readonly retainNonselected: 'preserve' | 'discard';
}

export type CompetitionRefusal =
  | { readonly code: 'no_policy'; readonly detail: string }
  | { readonly code: 'policy_disabled'; readonly detail: string }
  | { readonly code: 'candidate_bound'; readonly detail: string; readonly requested: number; readonly limit: number }
  | { readonly code: 'no_criteria'; readonly detail: string };

/** One candidate's identity and the evidence gathered about it. */
export interface CandidateRecord {
  readonly index: number;
  /** Distinct per candidate — the identity isolation and evidence are keyed on (P07-AC-140). */
  readonly attemptId: string;
  readonly workspace?: IsolatedWorkspace;
  readonly harnessId?: string;
  readonly executionStatus?: string;
  /** What the candidate says about its own work. Recorded, never used to accept it (P07-AC-145). */
  readonly selfReportedConfidence?: number;
  /** Verified evidence, gathered independently in this candidate's own workspace (P07-AC-144). */
  readonly verification?: VerificationSummary;
  readonly verified: boolean;
  readonly failure?: string;
}

export type CompetitionOutcome =
  | { readonly ok: false; readonly refusal: CompetitionRefusal }
  | {
      readonly ok: true;
      readonly accepted: CandidateRecord;
      readonly rejected: readonly CandidateRecord[];
      /** Why this candidate and not another, naming the checks it passed (P07-AC-147). */
      readonly rationale: string;
    }
  | {
      readonly ok: true;
      /** No candidate verified. Deliberately a distinct shape from success (P07-AC-146). */
      readonly accepted: null;
      readonly rejected: readonly CandidateRecord[];
      readonly rationale: string;
    };

/** The mandatory requirements every candidate must receive, identically (P07-AC-138, 139). */
export interface CandidateRequirements {
  readonly goal: string;
  readonly description: string;
  readonly acceptanceCriteria: readonly string[];
}

/**
 * Validate the preconditions for competition.
 *
 * Kept separate from running it so the refusal can be reported without launching processes that
 * would then have to be cleaned up.
 */
export function authoriseCompetition(input: {
  readonly policy: CompetitionPolicy | undefined;
  readonly requestedCandidates: number;
  /** The mission's own concurrency/agent ceiling, whichever is smaller. */
  readonly missionLimit?: number;
  readonly acceptanceCriteria: readonly string[];
}): { readonly ok: true; readonly candidates: number } | { readonly ok: false; readonly refusal: CompetitionRefusal } {
  if (input.policy === undefined) {
    return {
      ok: false,
      refusal: {
        code: 'no_policy',
        detail: 'Competitive execution requires an authorising policy; none was supplied.',
      },
    };
  }
  if (!input.policy.enabled) {
    return {
      ok: false,
      refusal: {
        code: 'policy_disabled',
        detail: 'The supplied policy does not authorise competitive execution.',
      },
    };
  }
  if (input.acceptanceCriteria.length === 0) {
    // Competitors with nothing to be measured against cannot be compared, and "the best of three
    // unverifiable attempts" is not a result.
    return {
      ok: false,
      refusal: {
        code: 'no_criteria',
        detail: 'Competition requires acceptance criteria; without them no candidate can be verified.',
      },
    };
  }

  const limit = Math.min(input.policy.maxCandidates, input.missionLimit ?? input.policy.maxCandidates);
  if (input.requestedCandidates > limit) {
    return {
      ok: false,
      refusal: {
        code: 'candidate_bound',
        detail: `Requested ${input.requestedCandidates} candidates but the authorised bound is ${limit}.`,
        requested: input.requestedCandidates,
        limit,
      },
    };
  }
  if (input.requestedCandidates < 1) {
    return {
      ok: false,
      refusal: {
        code: 'candidate_bound',
        detail: `At least one candidate is required; received ${input.requestedCandidates}.`,
        requested: input.requestedCandidates,
        limit,
      },
    };
  }

  return { ok: true, candidates: input.requestedCandidates };
}

export interface CompetitionOptions {
  readonly missionId: string;
  readonly taskId: string;
  readonly requirements: CandidateRequirements;
  readonly policy: CompetitionPolicy | undefined;
  readonly candidateCount: number;
  readonly missionLimit?: number;
  /**
   * A candidate's own claim about how well it did, when the harness makes one.
   *
   * Taken as an input rather than read off the harness contract because the harness contract does
   * not carry one — and it should not: confidence is a claim, and this module records claims only so
   * that the record can show they were not used.
   */
  readonly selfReport?: (candidate: { readonly attemptId: string; readonly index: number }) => number | undefined;
}

export class CompetitiveExecutor {
  constructor(
    private readonly deps: {
      readonly scheduler: HarnessScheduler;
      readonly isolator: GitWorkspaceIsolator;
      readonly verifier: AcceptanceVerifier;
      /**
       * Needed to re-arm the task between candidates.
       *
       * Optional so a caller that only ever runs one candidate does not have to supply it; a
       * multi-candidate run without it refuses the second candidate rather than mis-reporting it.
       */
      readonly missionEngine?: {
        snapshot(missionId: string): { tasks: ReadonlyArray<{ id: string; state: string }> };
        transitionTask(missionId: string, taskId: string, state: string): unknown;
      };
    },
  ) {}

  /**
   * Run `candidateCount` candidates at one task, verify each independently, and select on evidence.
   *
   * Candidates are run sequentially on purpose. Their value is independent evidence, not speed, and
   * running them concurrently would make each one's timing depend on the others' — which is fine for
   * a benchmark and bad for a selection whose recorded evidence is meant to be attributable.
   */
  async run(options: CompetitionOptions): Promise<CompetitionOutcome> {
    const authorisation = authoriseCompetition({
      policy: options.policy,
      requestedCandidates: options.candidateCount,
      ...(options.missionLimit === undefined ? {} : { missionLimit: options.missionLimit }),
      acceptanceCriteria: options.requirements.acceptanceCriteria,
    });
    if (!authorisation.ok) return { ok: false, refusal: authorisation.refusal };

    const candidates: CandidateRecord[] = [];
    const policy = options.policy!;

    for (let index = 0; index < authorisation.candidates; index += 1) {
      // A distinct identity per candidate. Isolation, evidence and the workspace record are all
      // keyed on it, so two candidates can never share a worktree (P07-AC-140, 141).
      const attemptId = `candidate-${index + 1}`;
      const identity = { missionId: options.missionId, taskId: options.taskId, attemptId, generation: index + 1 };

      const acquisition = await this.deps.isolator.acquireAsync(identity);
      if (!acquisition.ok) {
        candidates.push({
          index,
          attemptId,
          verified: false,
          failure: `workspace refused: ${acquisition.refusal.code}: ${acquisition.refusal.detail}`,
        });
        continue;
      }

      const workspace = acquisition.workspace;
      let execution: ScheduleExecutionResult | undefined;
      let failure: string | undefined;

      // Candidates are ALTERNATIVE attempts at the same task, not successive attempts at it.
      //
      // The scheduler runs a task's attempt loop against persisted task state, and a finished
      // attempt leaves the task in VALIDATING. Without re-arming, candidate 2 would be refused with
      // "Task ... is not executable from VALIDATING" — a competition of one, reported as a
      // competition of several. Re-arming is done through the engine's own transitions so the
      // history shows what happened rather than being rewritten.
      if (index > 0) {
        const rearmed = this.rearm(options.missionId, options.taskId);
        if (!rearmed.ok) {
          candidates.push({ index, attemptId, verified: false, failure: rearmed.detail });
          continue;
        }
      }

      try {
        execution = await this.deps.scheduler.execute(options.missionId, options.taskId, {
          workingDir: workspace.path,
          workspaceIsolator: this.deps.isolator,
          // Tell the scheduler this attempt already owns a workspace, so it does not create a
          // second one and run the candidate somewhere nobody is verifying (P07-D-21).
          attemptId,
        });
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      }

      // Verification runs in THIS candidate's workspace and nowhere else. That is what makes the
      // evidence independent: a candidate cannot be credited with a sibling's files.
      const verification = await this.deps.verifier.verify(
        options.requirements.acceptanceCriteria,
        workspace.path,
      );

      const selfReported = options.selfReport?.({ attemptId, index });
      candidates.push({
        index,
        attemptId,
        workspace,
        ...(execution?.finalResult.harnessId === undefined ? {} : { harnessId: execution.finalResult.harnessId }),
        ...(execution === undefined ? {} : { executionStatus: execution.finalResult.status }),
        ...(selfReported === undefined ? {} : { selfReportedConfidence: selfReported }),
        verification,
        // A candidate is accepted only if verification passed AND the harness did not report a
        // failure. Either one alone is not enough: a passing file check after a crashed run is luck.
        verified: verification.passed && failure === undefined && execution?.finalResult.status === 'COMPLETED',
        ...(failure === undefined ? {} : { failure }),
      });

      if (policy.retainNonselected === 'discard') {
        // Nothing is released here: which candidate wins is not known until all have run, and
        // discarding a workspace before the decision would destroy evidence still needed to decide.
      }
    }

    return this.select(candidates, options.requirements.acceptanceCriteria, policy);
  }

  /**
   * Return the task to a dispatchable state so the next candidate can run.
   *
   * `VALIDATING -> RECOVERABLE` is a legal transition and is the truthful one: the previous
   * candidate's work was evaluated and did not settle the task. From RECOVERABLE the scheduler
   * accepts the next attempt. The states are read from the mission rather than assumed, because a
   * scheduler that leaves a task in an unexpected state must produce a refusal, not a crash.
   */
  private rearm(missionId: string, taskId: string): { readonly ok: true } | { readonly ok: false; readonly detail: string } {
    const engine = this.deps.missionEngine;
    if (engine === undefined) {
      return { ok: false, detail: 'cannot re-arm the task without a mission engine to transition it' };
    }
    const task = engine.snapshot(missionId).tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined) return { ok: false, detail: `task '${taskId}' is not in mission '${missionId}'` };
    if (task.state === 'RECOVERABLE' || task.state === 'READY' || task.state === 'CLAIMED') return { ok: true };
    if (task.state === 'VALIDATING') {
      engine.transitionTask(missionId, taskId, 'RECOVERABLE');
      return { ok: true };
    }
    return {
      ok: false,
      detail: `task '${taskId}' is ${task.state}, which a further candidate cannot be dispatched from`,
    };
  }

  /**
   * Select on verified evidence alone.
   *
   * The ordering among verified candidates is deterministic — fewest failed checks, then lowest
   * index — so the same evidence always produces the same decision. Self-reported confidence is not
   * a tie-breaker; it is not an input at all.
   */
  private select(
    candidates: readonly CandidateRecord[],
    criteria: readonly string[],
    policy: CompetitionPolicy,
  ): CompetitionOutcome {
    const verified = candidates.filter((candidate) => candidate.verified);
    const rejected = candidates.filter((candidate) => !candidate.verified);

    if (verified.length === 0) {
      const details = candidates
        .map((candidate) => {
          const failedChecks = candidate.verification?.results.filter((result) => result.outcome !== 'passed') ?? [];
          if (candidate.failure !== undefined) return `candidate ${candidate.attemptId}: ${candidate.failure}`;
          if (failedChecks.length > 0) {
            return `candidate ${candidate.attemptId}: failed ${failedChecks.map((f) => f.criterion).join(', ')}`;
          }
          return `candidate ${candidate.attemptId}: no verification evidence`;
        })
        .join('; ');
      return {
        ok: true,
        accepted: null,
        rejected: [...candidates],
        rationale: `No candidate satisfied the acceptance criteria (${criteria.join(', ')}). ${details}`,
      };
    }

    const ranked = [...verified].sort((left, right) => {
      const leftFailed = left.verification!.results.filter((result) => result.outcome !== 'passed').length;
      const rightFailed = right.verification!.results.filter((result) => result.outcome !== 'passed').length;
      if (leftFailed !== rightFailed) return leftFailed - rightFailed;
      return left.index - right.index;
    });
    const [accepted, ...rest] = ranked;

    const acceptedChecks = accepted!.verification!.results.filter((result) => result.outcome === 'passed');
    const rationale = [
      `Selected ${accepted!.attemptId} (branch ${accepted!.workspace?.branch ?? 'unknown'}, base ${accepted!.workspace?.baseRevision.slice(0, 12) ?? 'unknown'}).`,
      `It passed ${acceptedChecks.length}/${criteria.length} acceptance checks: ${acceptedChecks.map((check) => check.criterion).join(', ')}.`,
      verified.length > 1
        ? `${verified.length} candidates verified; selection among them is deterministic (fewest failed checks, then lowest index) and does not consider self-reported confidence.`
        : 'It was the only candidate to verify.',
      policy.retainNonselected === 'preserve'
        ? `Nonselected work is preserved: ${[...rest, ...rejected].map((candidate) => candidate.workspace?.branch ?? candidate.attemptId).join(', ') || '(none)'}.`
        : 'Nonselected work is discarded per policy.',
    ].join(' ');

    return { ok: true, accepted: accepted!, rejected: [...rest, ...rejected], rationale };
  }
}

/**
 * Check that two candidates really were isolated from one another.
 *
 * Used by verification to assert the precondition rather than trusting it: two candidates that
 * happen to resolve to the same directory would make "independent evidence" a fiction while every
 * individual assertion still passed.
 */
export function assertIndependentWorkspaces(candidates: readonly CandidateRecord[]): {
  readonly independent: boolean;
  readonly detail: string;
} {
  const paths = candidates
    .map((candidate) => candidate.workspace?.path)
    .filter((path): path is string => path !== undefined);
  if (paths.length < candidates.length) {
    return {
      independent: false,
      detail: 'at least one candidate has no workspace, so isolation cannot be established',
    };
  }
  if (new Set(paths).size !== paths.length) {
    return { independent: false, detail: 'two candidates share a workspace path' };
  }
  const missing = paths.filter((path) => !existsSync(path));
  if (missing.length > 0) {
    return { independent: false, detail: `candidate workspace(s) do not exist: ${missing.join(', ')}` };
  }
  return { independent: true, detail: `${paths.length} candidates in ${paths.length} distinct workspaces` };
}
