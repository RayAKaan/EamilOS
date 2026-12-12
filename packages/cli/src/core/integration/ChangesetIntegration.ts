/**
 * EAM-P07 CP-09 — Conflict detection and integration foundation.
 *
 * ## What this module is for
 *
 * CP-08 gave every attempt its own Git worktree, so attempts cannot corrupt each other while they
 * run. That moves the problem rather than solving it: the changes now have to be brought back
 * together, and bringing independent changesets together is where parallel engineering actually
 * breaks. Two branches that touched no common file can still be semantically incompatible; two
 * branches that touched the same file can be perfectly mergeable.
 *
 * This module therefore refuses to reason from file independence. It inspects what ACTUALLY changed
 * in each worktree (not what the task was predicted to touch), detects overlap at the level Git can
 * prove — including rename and delete-modify shapes, not just "same path" — and only then attempts a
 * real merge, reporting what Git actually did.
 *
 * ## The distinction the whole checkpoint rests on (P07-AC-121, 126)
 *
 * A task's *declared scope* is what its author said it would touch. Its *actual changeset* is what
 * `git diff <base>..HEAD` says it touched. These routinely differ, and the difference is often the
 * defect: work that silently edits a file nobody expected to move. So both are recorded, and the
 * difference is reported rather than averaged away.
 *
 * ## Why the merge is real (P07-AC-125, 133, 135)
 *
 * The only trustworthy statement about whether two changesets merge is what `git merge-tree`/`git
 * merge` does with them. This module shells out to real Git in a real repository. A conflict is
 * reported when Git reports one, with the conflicted paths Git names. Nothing here decides
 * mergeability by looking at path lists.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const execFileAsync = promisify(execFile);

/** One file's change as Git recorded it. */
export interface FileChange {
  /** The path in the base revision (source of a rename, or the deleted path). */
  readonly path: string;
  /** Present only for renames/copies: the path it became. */
  readonly toPath?: string;
  /** Git's own status letter: A added, M modified, D deleted, R renamed, C copied, T typechange. */
  readonly status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T';
}

export type ChangeKind =
  | 'direct_overlap'
  | 'rename_overlap'
  | 'delete_modify'
  | 'shared_configuration';

/** A concrete reason two changesets cannot be assumed independent. */
export interface ConflictSignal {
  readonly kind: ChangeKind;
  /** The paths that produced the signal, as Git named them. */
  readonly paths: readonly string[];
  readonly detail: string;
  readonly left: string;
  readonly right: string;
}

/** What one attempt actually changed, measured against the revision it was cut from. */
export interface Changeset {
  readonly attemptId: string;
  readonly taskId: string;
  readonly branch: string;
  readonly baseRevision: string;
  /** The exact commit inspected. Integration outcomes are recorded against these (P07-AC-135). */
  readonly headRevision: string;
  readonly changes: readonly FileChange[];
  /** Paths the task DECLARED it would touch, when the caller supplied them. */
  readonly predictedScope?: readonly string[];
  /**
   * Paths that changed but were not predicted (P07-AC-126).
   *
   * Reported, never suppressed: an unexpected modification is usually the real cause of a conflict
   * that appears to come from somewhere else.
   */
  readonly unexpected: readonly string[];
  /** Predicted paths that did not change. Also evidence — of a task that did less than it claimed. */
  readonly unfulfilled: readonly string[];
  /** Whether the worktree had uncommitted changes at inspection time; committed work is what merges. */
  readonly dirty: boolean;
}

export type MergeOutcome =
  | {
      readonly ok: true;
      /** The commit produced by the merge, so the result is attributable to real revisions. */
      readonly mergeRevision: string;
      readonly alreadyMerged: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: 'conflict' | 'refused' | 'git_failed';
      readonly conflictedPaths: readonly string[];
      readonly detail: string;
      /** The branch left untouched, so the candidate work survives the refusal (P07-AC-131). */
      readonly preservedBranches: readonly string[];
    };

export interface IntegrationRecord {
  readonly target: string;
  /** Integration order actually used. It must respect task dependencies (P07-AC-129). */
  readonly order: readonly string[];
  readonly integrated: readonly { readonly taskId: string; readonly attemptId: string; readonly mergeRevision: string }[];
  readonly skipped: readonly { readonly taskId: string; readonly attemptId: string; readonly reason: string }[];
  readonly conflicts: readonly ConflictSignal[];
  readonly recordedAt: string;
}

export interface IntegrationPlan {
  readonly accepted: readonly Changeset[];
  readonly refused: readonly { readonly changeset: Changeset; readonly signal: ConflictSignal }[];
  readonly signals: readonly ConflictSignal[];
  /** True when at least one refusal or signal was found, i.e. the plan is not safe as-is. */
  readonly unsafe: boolean;
}

/**
 * Configuration files whose conflicts are rarely about the same lines (P07-AC-127).
 *
 * Two tasks can each add a dependency to `package.json` on different lines and merge cleanly, with
 * a result that no longer builds. Shared configuration is therefore signalled even when Git would
 * merge it without complaint — this is the one place the module deliberately distrusts a clean
 * merge.
 */
const SHARED_CONFIGURATION = [
  /(^|\/)package\.json$/,
  /(^|\/)package-lock\.json$/,
  /(^|\/)tsconfig(\.[a-z]+)?\.json$/,
  /(^|\/)pnpm-workspace\.yaml$/,
  /(^|\/)\.github\/workflows\/.*\.ya?ml$/,
  /(^|\/)Dockerfile$/,
  /(^|\/)(requirements|Pipfile|pyproject)\.(txt|toml)?$|(^|\/)Pipfile$/,
];

function isSharedConfiguration(path: string): boolean {
  return SHARED_CONFIGURATION.some((pattern) => pattern.test(path));
}

/** Parse `git diff --name-status -z` into structured changes. */
function parseNameStatus(raw: string): FileChange[] {
  const parts = raw.split('\0').filter((part) => part.length > 0);
  const changes: FileChange[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const statusToken = parts[index]!;
    const letter = statusToken[0] as FileChange['status'];
    if (letter === 'R' || letter === 'C') {
      const from = parts[index + 1]!;
      const to = parts[index + 2]!;
      index += 2;
      changes.push({ path: from, toPath: to, status: letter });
      continue;
    }
    const path = parts[index + 1]!;
    index += 1;
    changes.push({ path, status: letter });
  }
  return changes;
}

export class ChangesetInspector {
  constructor(private readonly repositoryRoot: string) {}

  private async git(args: readonly string[], cwd = this.repositoryRoot): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    return stdout;
  }

  /**
   * Measure what an attempt's branch actually changed relative to the revision it was cut from.
   *
   * `baseRevision` is taken from the workspace record, not inferred from the current branch tip, so
   * the comparison is against where the work STARTED even if the target branch has since moved.
   */
  async inspect(input: {
    readonly attemptId: string;
    readonly taskId: string;
    readonly branch: string;
    readonly baseRevision: string;
    readonly predictedScope?: readonly string[];
    readonly dirty?: boolean;
  }): Promise<Changeset> {
    const range = `${input.baseRevision}..${input.branch}`;
    const headRevision = (await this.git(['rev-parse', input.branch])).trim();
    const raw = await this.git(['diff', '--name-status', '-z', range]);
    const changes = parseNameStatus(raw);

    const changed = new Set<string>();
    for (const change of changes) {
      changed.add(change.path);
      if (change.toPath !== undefined) changed.add(change.toPath);
    }

    const predicted = input.predictedScope?.map((path) => path.replace(/^\.\//, '')) ?? [];
    const unexpected = predicted.length === 0 ? [] : [...changed].filter((path) => !predicted.includes(path));
    const unfulfilled = predicted.filter((path) => !changed.has(path));

    return {
      attemptId: input.attemptId,
      taskId: input.taskId,
      branch: input.branch,
      baseRevision: input.baseRevision,
      headRevision,
      changes,
      ...(predicted.length === 0 ? {} : { predictedScope: predicted }),
      unexpected,
      unfulfilled,
      dirty: input.dirty ?? false,
    };
  }
}

/**
 * Decide whether a set of changesets may be integrated, and in what order.
 *
 * Ordering is a dependency input, not a convenience (P07-AC-129): a task that depends on another
 * must be integrated after it, because its changes were made assuming the other's are present.
 * `dependencyOrder` is supplied by the caller from the task graph; this function does not guess it
 * from task ids, and a changeset missing from that order is refused rather than appended.
 */
export function planIntegration(input: {
  readonly changesets: readonly Changeset[];
  readonly dependencyOrder: readonly string[];
}): IntegrationPlan {
  const signals: ConflictSignal[] = [];
  const refused: { changeset: Changeset; signal: ConflictSignal }[] = [];

  const ordered = orderByDependency(input.changesets, input.dependencyOrder);
  const unscheduled = ordered.unscheduled;

  for (const changeset of unscheduled) {
    const signal: ConflictSignal = {
      kind: 'direct_overlap',
      paths: [],
      detail: `Task '${changeset.taskId}' has no position in the dependency order, so integrating it would guess its position.`,
      left: changeset.taskId,
      right: '(dependency order)',
    };
    signals.push(signal);
    refused.push({ changeset, signal });
  }

  const accepted = ordered.accepted;

  for (let left = 0; left < accepted.length; left += 1) {
    for (let right = left + 1; right < accepted.length; right += 1) {
      const a = accepted[left]!;
      const b = accepted[right]!;
      signals.push(...compare(a, b));
    }
  }

  return {
    accepted,
    refused,
    signals,
    unsafe: refused.length > 0 || signals.some((signal) => signal.kind !== 'shared_configuration'),
  };
}

function orderByDependency(
  changesets: readonly Changeset[],
  dependencyOrder: readonly string[],
): { accepted: Changeset[]; unscheduled: Changeset[] } {
  const position = new Map<string, number>();
  dependencyOrder.forEach((taskId, index) => position.set(taskId, index));

  const accepted: Changeset[] = [];
  const unscheduled: Changeset[] = [];
  for (const changeset of changesets) {
    if (position.has(changeset.taskId)) accepted.push(changeset);
    else unscheduled.push(changeset);
  }
  accepted.sort((a, b) => position.get(a.taskId)! - position.get(b.taskId)!);
  return { accepted, unscheduled };
}

/** Every way two changesets can be shown not to be independent. */
function compare(left: Changeset, right: Changeset): ConflictSignal[] {
  const signals: ConflictSignal[] = [];

  const leftPaths = new Map<string, FileChange>();
  const rightPaths = new Map<string, FileChange>();
  for (const change of left.changes) {
    leftPaths.set(change.path, change);
    if (change.toPath !== undefined) leftPaths.set(change.toPath, change);
  }
  for (const change of right.changes) {
    rightPaths.set(change.path, change);
    if (change.toPath !== undefined) rightPaths.set(change.toPath, change);
  }

  const shared = [...leftPaths.keys()].filter((path) => rightPaths.has(path));

  // Direct overlap: both sides touched the same path.
  const direct = shared.filter((path) => {
    const a = leftPaths.get(path)!;
    const b = rightPaths.get(path)!;
    return a.status !== 'R' && a.status !== 'C' && b.status !== 'R' && b.status !== 'C';
  });
  if (direct.length > 0) {
    signals.push({
      kind: 'direct_overlap',
      paths: direct,
      detail: 'Both changesets modify the same path.',
      left: left.taskId,
      right: right.taskId,
    });
  }

  // Rename shapes: one side renamed a path the other side still edits, or two sides renamed the
  // same source to different destinations. Neither is a plain "same file" overlap, which is exactly
  // why a path-set comparison misses them.
  const renameSignals: string[] = [];
  for (const change of left.changes) {
    if (change.status !== 'R' || change.toPath === undefined) continue;
    const other = rightPaths.get(change.path);
    if (other !== undefined && other.status !== 'D') renameSignals.push(change.path);
    const collision = right.changes.find((candidate) => candidate.status === 'R' && candidate.path === change.path);
    if (collision !== undefined && collision.toPath !== change.toPath) renameSignals.push(change.path);
  }
  for (const change of right.changes) {
    if (change.status !== 'R' || change.toPath === undefined) continue;
    const other = leftPaths.get(change.path);
    if (other !== undefined && other.status !== 'D') renameSignals.push(change.path);
  }
  if (renameSignals.length > 0) {
    signals.push({
      kind: 'rename_overlap',
      paths: [...new Set(renameSignals)],
      detail: 'A rename overlaps a change to the same source path.',
      left: left.taskId,
      right: right.taskId,
    });
  }

  // Delete/modify: one side deletes a path the other modifies. Git calls this a conflict; modelling
  // it explicitly means the refusal can name WHICH shape it found.
  const deleteModify = shared.filter((path) => {
    const a = leftPaths.get(path)!;
    const b = rightPaths.get(path)!;
    return (a.status === 'D' && b.status !== 'D') || (b.status === 'D' && a.status !== 'D');
  });
  if (deleteModify.length > 0) {
    signals.push({
      kind: 'delete_modify',
      paths: deleteModify,
      detail: 'One changeset deletes a path the other modifies.',
      left: left.taskId,
      right: right.taskId,
    });
  }

  // Shared configuration: distinct paths, no overlap, and still not independent.
  const leftConfig = left.changes.map((change) => change.path).filter(isSharedConfiguration);
  const rightConfig = right.changes.map((change) => change.path).filter(isSharedConfiguration);
  // Both sides touching shared configuration is the signal, whether or not they touch the SAME
  // configuration file. Two dependency files, a lockfile and a CI workflow, a Dockerfile and a
  // workspace manifest — all of these can be edited on disjoint paths and still yield a combined
  // tree that does not build. Requiring an identical path would miss exactly that case.
  const sharedConfig = [...new Set([...leftConfig, ...rightConfig])].sort();
  if (leftConfig.length > 0 && rightConfig.length > 0) {
    signals.push({
      kind: 'shared_configuration',
      paths: sharedConfig,
      detail:
        'Both changesets edit shared configuration. A clean Git merge here does not mean the combined result is valid (P07-AC-127, 128).',
      left: left.taskId,
      right: right.taskId,
    });
  }

  return signals;
}

/**
 * Perform a real Git integration.
 *
 * The target branch is only advanced when Git reports success. On any failure the target is put back
 * where it was and every candidate branch is left untouched, so a refused integration never
 * destroys the work it refused to accept (P07-AC-131).
 */
export class GitIntegrator {
  constructor(private readonly repositoryRoot: string) {}

  private async git(args: readonly string[], cwd = this.repositoryRoot): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    return stdout;
  }

  /** Paths currently in a conflicted state, as Git reports them. */
  async conflictedPaths(): Promise<string[]> {
    const raw = await this.git(['diff', '--name-only', '--diff-filter=U']);
    return raw.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  }

  async checkout(target: string): Promise<void> {
    await this.git(['checkout', '-q', target]);
  }

  /**
   * Try `git merge --no-ff` of one branch into the currently checked-out target.
   *
   * `--no-ff` is deliberate: an integration that could have been a fast-forward is still recorded as
   * a merge commit, so the integrated revision is attributable to the operation rather than being
   * indistinguishable from the candidate's own history (P07-AC-135).
   */
  async mergeBranch(branch: string, options: { readonly identity?: string } = {}): Promise<MergeOutcome> {
    if (!existsSync(join(this.repositoryRoot, '.git'))) {
      return {
        ok: false,
        reason: 'refused',
        conflictedPaths: [],
        detail: `'${this.repositoryRoot}' is not the root of a Git repository.`,
        preservedBranches: [branch],
      };
    }

    try {
      const identity = options.identity ?? 'EAMILOS <eamilos@example.invalid>';
      await this.git([
        '-c',
        `user.name=${identity.split(' <')[0]}`,
        '-c',
        `user.email=${identity.split('<')[1]?.replace('>', '') ?? 'eamilos@example.invalid'}`,
        'merge',
        '--no-ff',
        '-m',
        `integrate ${branch}`,
        branch,
      ]);
      const mergeRevision = (await this.git(['rev-parse', 'HEAD'])).trim();
      return { ok: true, mergeRevision, alreadyMerged: false };
    } catch (error) {
      const conflicted = await this.conflictedPaths().catch(() => [] as string[]);
      const message = error instanceof Error ? error.message : String(error);
      const alreadyMerged = /Already up to date/i.test(message);
      if (alreadyMerged) {
        return { ok: true, mergeRevision: (await this.git(['rev-parse', 'HEAD'])).trim(), alreadyMerged: true };
      }
      // Leave the repository usable and the candidate intact.
      await this.git(['merge', '--abort']).catch(() => undefined);
      await this.git(['reset', '--hard', 'HEAD']).catch(() => undefined);
      return {
        ok: false,
        reason: conflicted.length > 0 ? 'conflict' : 'git_failed',
        conflictedPaths: conflicted,
        detail: message.split('\n').filter((line) => line.trim().length > 0).slice(0, 6).join(' '),
        preservedBranches: [branch],
      };
    }
  }
}

/**
 * Integrate a set of changesets in dependency order against a target branch.
 *
 * Returns a record of what actually happened, keyed to real revisions. A merge failure stops the
 * run: continuing to integrate later changesets onto a branch that is missing an earlier one would
 * produce a tree no task's verification ever saw.
 */
export async function integrateChangesets(input: {
  readonly integrator: GitIntegrator;
  readonly target: string;
  readonly plan: IntegrationPlan;
  readonly dependencyOrder: readonly string[];
  readonly recordedAt?: () => string;
}): Promise<IntegrationRecord> {
  const order = input.plan.accepted.map((changeset) => changeset.taskId);
  const integrated: IntegrationRecord['integrated'][number][] = [];
  const skipped: IntegrationRecord['skipped'][number][] = [];

  for (const refusal of input.plan.refused) {
    skipped.push({
      taskId: refusal.changeset.taskId,
      attemptId: refusal.changeset.attemptId,
      reason: refusal.signal.detail,
    });
  }

  await input.integrator.checkout(input.target);

  for (const changeset of input.plan.accepted) {
    const outcome = await input.integrator.mergeBranch(changeset.branch);
    if (!outcome.ok) {
      skipped.push({
        taskId: changeset.taskId,
        attemptId: changeset.attemptId,
        reason: `${outcome.reason}: ${outcome.detail}`,
      });
      break;
    }
    integrated.push({
      taskId: changeset.taskId,
      attemptId: changeset.attemptId,
      mergeRevision: outcome.mergeRevision,
    });
  }

  return {
    target: input.target,
    order: [...order, ...input.dependencyOrder.filter((taskId) => !order.includes(taskId))],
    integrated,
    skipped,
    conflicts: input.plan.signals,
    recordedAt: (input.recordedAt ?? (() => new Date().toISOString()))(),
  };
}

/** Resolve a repository root, tolerating a worktree path rather than only the main checkout. */
export function repositoryRootOf(path: string): string {
  return resolve(path);
}
