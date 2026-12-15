/**
 * Continuing work on a DIFFERENT worker or harness — MD-013 §11.
 *
 * ## What this is, stated precisely, because the distinction is the whole point
 *
 * This is **portable-context continuation**: the work of a source attempt is carried to a replacement
 * attempt on a different worker by a durable context package, and the replacement runs as a *new* attempt
 * with its own identity. It is **not** native session continuation. A native continuation resumes the
 * harness's own session inside the same harness (`planResume` in `NativeSessionContinuation`), and the
 * controlled harness has no session to resume — claiming otherwise would be the false-success failure the
 * programme keeps finding. `nativeContinuation: 'not_attempted'` is set for that reason and is not a PASS
 * for §11's native-continuation clause.
 *
 * ## The three things that must be true before continuation is allowed
 *
 *  1. **The source attempt must be established as ended.** A worker that might still be running the task
 *     cannot be "continued" — that produces two live processes on one task. This reuses `decideReplacement`
 *     (§9) rather than re-deciding it, so there is one answer to "may this be replaced".
 *  2. **The context must be durable and portable.** It is written as a file the replacement worker reads,
 *     not held in memory: a continuation that depends on the first worker's process being alive is not a
 *     continuation across workers.
 *  3. **Identity must stay distinct and the source preserved.** The replacement attempt id differs, the
 *     source attempt id is recorded in the package and in the replacement's own record, so a late result
 *     from the source can be attributed to the source rather than absorbed as the replacement's work.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decideReplacement, permitsReissue, type LivenessSignal } from './ReplacementGate.js';
import type { ReplicatedTerminalRecord } from './ReplicationLedger.js';

export interface ContinuationPackage {
  readonly version: 1;
  readonly missionId: string;
  readonly taskId: string;
  readonly sourceAttemptId: string;
  readonly sourceWorkerId: string;
  readonly sourceIncarnationId: string;
  /** What the source attempt established, as far as can be established. Absent work is stated as absent. */
  readonly completedWork: readonly string[];
  readonly remainingWork: readonly string[];
  /** Artifacts the source produced, by path and size as the SOURCE worker saw them. */
  readonly artifacts: ReadonlyArray<{ path: string; bytes: number }>;
  /** Facts the source harness claimed, marked advisory — never promoted to established fact by copying. */
  readonly harnessClaims: readonly string[];
  readonly missionGoal: string;
  readonly taskObjective: string;
  /** Rendered engineering memory, from the same authority §12 reuses. */
  readonly memory: string;
  readonly createdAt: string;
  /** Explicit, so a later reader cannot mistake this for a native session resume. */
  readonly nativeContinuation: 'not_attempted';
}

export type ContinuationRefusal =
  | { readonly ok: false; readonly code: 'source_termination_unknown'; readonly detail: string; readonly resolvesWith: string }
  | { readonly ok: false; readonly code: 'same_worker_same_incarnation'; readonly detail: string }
  | { readonly ok: false; readonly code: 'attempt_id_collision'; readonly detail: string };

export type ContinuationPlan =
  | {
      readonly ok: true;
      readonly packagePath: string;
      readonly package: ContinuationPackage;
      readonly replacementAttemptId: string;
      readonly targetWorkerId: string;
      readonly nativeContinuation: 'not_attempted';
    }
  | ContinuationRefusal;

export function continuationDir(stateDir: string): string {
  return join(stateDir, 'continuation');
}

/**
 * Plan a continuation onto a different worker, writing the portable package durably.
 *
 * Refuses unless the source attempt's termination is established. The refusal is the important behaviour:
 * an unknown-termination continuation is how one task runs twice.
 */
export function planCrossWorkerContinuation(input: {
  readonly stateDir: string;
  readonly missionId: string;
  readonly taskId: string;
  readonly missionGoal: string;
  readonly taskObjective: string;
  readonly memory: string;
  /** The source attempt as this coordinator understands it. */
  readonly source: {
    readonly attemptId: string;
    readonly workerId: string;
    readonly incarnationId: string;
    readonly completedWork?: readonly string[];
    readonly remainingWork?: readonly string[];
    readonly harnessClaims?: readonly string[];
  };
  /** What the source worker durably recorded, if it recorded anything. */
  readonly recorded?: ReplicatedTerminalRecord;
  /** What made the coordinator consider continuing. */
  readonly signal: LivenessSignal;
  /** Where the work would go. Must be a different worker. */
  readonly target: { readonly workerId: string; readonly incarnationId: string };
  readonly replacementAttemptId: string;
  readonly now: string;
}): ContinuationPlan {
  const verdict = decideReplacement({
    attemptId: input.source.attemptId,
    signal: input.signal,
    ...(input.recorded === undefined ? {} : { recorded: input.recorded }),
    now: input.now,
  });

  if (!permitsReissue(verdict)) {
    return {
      ok: false,
      code: 'source_termination_unknown',
      detail:
        verdict.decision === 'SAFE_TO_REISSUE'
          ? 'replacement is not permitted'
          : verdict.detail,
      resolvesWith: verdict.decision === 'SAFE_TO_REISSUE' ? 'an established source termination' : verdict.resolvesWith,
    };
  }

  // Continuing onto the same worker and the same incarnation is not a continuation across workers; it is
  // a retry, and calling it a continuation would overstate what was demonstrated.
  if (input.target.workerId === input.source.workerId && input.target.incarnationId === input.source.incarnationId) {
    return {
      ok: false,
      code: 'same_worker_same_incarnation',
      detail:
        `target ${input.target.workerId}/${input.target.incarnationId} is the source worker and incarnation; ` +
        'that is a retry, not a cross-worker continuation',
    };
  }

  // `permitsReissue` returning true implies an `attempt_ended` verdict, which carries the record.
  const recordedArtifacts = input.recorded?.artifacts ?? [];

  if (input.replacementAttemptId === input.source.attemptId) {
    return {
      ok: false,
      code: 'attempt_id_collision',
      detail: 'the replacement attempt id equals the source attempt id; attempt identity must be distinct',
    };
  }

  const pkg: ContinuationPackage = {
    version: 1,
    missionId: input.missionId,
    taskId: input.taskId,
    sourceAttemptId: input.source.attemptId,
    sourceWorkerId: input.source.workerId,
    sourceIncarnationId: input.source.incarnationId,
    completedWork: input.source.completedWork ?? [],
    remainingWork: input.source.remainingWork ?? [],
    artifacts: recordedArtifacts,
    harnessClaims: input.source.harnessClaims ?? [],
    missionGoal: input.missionGoal,
    taskObjective: input.taskObjective,
    memory: input.memory,
    createdAt: input.now,
    nativeContinuation: 'not_attempted',
  };

  const dir = continuationDir(input.stateDir);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${input.replacementAttemptId.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify(pkg, null, 1)}\n`, { encoding: 'utf8', mode: 0o600 });
  renameSync(temporary, path);

  return {
    ok: true,
    packagePath: path,
    package: pkg,
    replacementAttemptId: input.replacementAttemptId,
    targetWorkerId: input.target.workerId,
    nativeContinuation: 'not_attempted',
  };
}

/**
 * Read a package on the replacement worker and turn it into a prompt.
 *
 * Deliberately a *read*: the replacement worker must be able to reconstruct the work from the file alone,
 * which is what makes this a continuation across processes rather than a shared-memory illusion.
 */
export function readContinuationPackage(path: string): ContinuationPackage {
  if (!existsSync(path)) throw new Error(`continuation package '${path}' does not exist`);
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as ContinuationPackage;
  if (parsed.version !== 1) throw new Error(`continuation package '${path}' has unsupported version ${String(parsed.version)}`);
  if (parsed.nativeContinuation !== 'not_attempted') {
    throw new Error(`continuation package '${path}' claims native continuation; this path does not perform it`);
  }
  return parsed;
}

/** Render the package for a replacement harness. Absences are stated, not silently omitted. */
export function renderContinuationPrompt(pkg: ContinuationPackage): string {
  const sections: string[] = [];
  if (pkg.missionGoal.length > 0) sections.push(`MISSION GOAL:\n${pkg.missionGoal}`);
  if (pkg.memory.length > 0) sections.push(pkg.memory);
  sections.push(
    [
      'CONTINUING WORK FROM AN EARLIER ATTEMPT',
      `  source attempt: ${pkg.sourceAttemptId} on ${pkg.sourceWorkerId} (incarnation ${pkg.sourceIncarnationId})`,
      `  source attempt ended: established by an observed OS exit`,
      pkg.completedWork.length > 0
        ? `ALREADY ESTABLISHED:\n${pkg.completedWork.map((item) => `- ${item}`).join('\n')}`
        : 'ALREADY ESTABLISHED: nothing was established by the source attempt',
      pkg.artifacts.length > 0
        ? `ARTIFACTS LEFT BY THE SOURCE (paths as the source worker saw them):\n${pkg.artifacts.map((a) => `- ${a.path} (${a.bytes} bytes)`).join('\n')}`
        : 'ARTIFACTS LEFT BY THE SOURCE: none',
      pkg.harnessClaims.length > 0
        ? `UNVERIFIED CLAIMS FROM THE SOURCE HARNESS (advisory, not established):\n${pkg.harnessClaims.map((item) => `- ${item}`).join('\n')}`
        : '',
      pkg.remainingWork.length > 0
        ? `REMAINING WORK:\n${pkg.remainingWork.map((item) => `- ${item}`).join('\n')}`
        : 'REMAINING WORK: not determined by the source attempt',
      'No native session was resumed: this is a new attempt continuing established work.',
    ].filter(Boolean).join('\n'),
  );
  sections.push(`TASK:\n${pkg.taskObjective}`);
  return `${sections.join('\n\n')}\n`;
}
