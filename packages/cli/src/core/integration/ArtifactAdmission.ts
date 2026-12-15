/**
 * EAM-P07 CP-17 — artifact admission and integration.
 *
 * ## What this adds to CP-09
 *
 * CP-09 could inspect a changeset and plan an integration order. It could not answer the questions an
 * integration gate has to answer before it merges anything:
 *
 *   - is this artifact the one that attempt actually produced? (241, 242)
 *   - is it intact? (243)
 *   - is this changeset still the authoritative result of a task that still exists? (244-246)
 *   - what did it *really* touch, as opposed to what it said? (247)
 *   - can two integrations run at once against one target? (250)
 *   - and after merging, was the *merged* revision verified, or only the candidate? (253, 254)
 *
 * ## The two failures this file exists to prevent
 *
 * **A stale changeset becoming the authoritative result.** A candidate branch can be left over from an
 * attempt that was superseded, retried, or made against a base that has since moved. Merging it
 * because it exists is how a discarded experiment lands in main. Admission therefore checks the base
 * revision is still an ancestor of the target and that the attempt's ownership is current, and refuses
 * with the reason rather than merging and hoping.
 *
 * **Verification of the wrong revision.** Almost every integration bug of this family is a verifier
 * that ran against the candidate workspace instead of the merged result. Two branches can each pass
 * alone and fail together. `integrateAndVerify` runs verification *after* the merge, against the
 * commit the merge actually produced, and records that commit beside the verification result so the
 * pairing cannot be reattributed later.
 */

import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { LockTimeoutError, withFileLockAsync } from '../state/FileLock.js';
import { ChangesetInspector, GitIntegrator, planIntegration, type Changeset, type IntegrationPlan } from './ChangesetIntegration.js';

/** Why an artifact or changeset was refused admission. Each names a distinct condition. */
export type AdmissionRefusal =
  | { readonly code: 'artifact_missing'; readonly detail: string; readonly path: string }
  | { readonly code: 'artifact_integrity_failed'; readonly detail: string; readonly expected: string; readonly actual: string }
  | { readonly code: 'artifact_unattributed'; readonly detail: string }
  | { readonly code: 'repository_mismatch'; readonly detail: string; readonly expected: string; readonly actual: string }
  | { readonly code: 'base_revision_missing'; readonly detail: string; readonly baseRevision: string }
  | { readonly code: 'base_not_ancestor'; readonly detail: string; readonly baseRevision: string; readonly target: string }
  | { readonly code: 'ownership_not_current'; readonly detail: string; readonly attemptId: string }
  | { readonly code: 'changeset_dirty'; readonly detail: string; readonly attemptId: string }
  | { readonly code: 'scope_violation'; readonly detail: string; readonly unexpected: readonly string[] }
  | { readonly code: 'already_integrated'; readonly detail: string; readonly mergeRevision: string };

export type AdmissionOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: AdmissionRefusal };

/** An artifact, attributable to the attempt that produced it and verifiable by content. */
export interface AdmittedArtifact {
  readonly artifactId: string;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  /** Provenance (242): which task and which attempt produced it. */
  readonly taskId: string;
  readonly attemptId: string;
  readonly missionId: string;
  readonly admittedAt: string;
  readonly integrityVerified: boolean;
}

export function sha256OfFile(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * Copy one admitted artifact into the content-addressed artifact store from a single no-follow file descriptor.
 * The digest is computed over the exact bytes written to the immutable object, not from a pre-copy path check.
 * An existing object is rehashed before it is trusted; a conflicting object is never overwritten.
 */
export function materializeArtifactContent(input: {
  readonly sourcePath: string;
  readonly expectedSha256: string;
  readonly root: string;
}): { readonly path: string; readonly sha256: string; readonly bytes: number } {
  if (!/^[a-f0-9]{64}$/.test(input.expectedSha256)) throw new Error('artifact materialization requires a lowercase SHA-256 digest');
  const sourceFd = openSync(input.sourcePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let bytes: Buffer;
  try {
    const before = fstatSync(sourceFd);
    if (!before.isFile()) throw new Error('artifact source is not a regular file');
    bytes = readFileSync(sourceFd);
    const after = fstatSync(sourceFd);
    if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino || bytes.length !== after.size) {
      throw new Error('artifact source changed during materialization');
    }
  } finally {
    closeSync(sourceFd);
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== input.expectedSha256) throw new Error('artifact source digest changed before materialization');
  const objectPath = join(resolve(input.root), digest.slice(0, 2), digest);
  mkdirSync(dirname(objectPath), { recursive: true, mode: 0o700 });
  if (existsSync(objectPath)) {
    const existing = readFileSync(objectPath);
    if (createHash('sha256').update(existing).digest('hex') !== digest) throw new Error('content-addressed artifact object is corrupt');
    return { path: objectPath, sha256: digest, bytes: existing.length };
  }
  const temporary = `${objectPath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o400 });
    try { linkSync(temporary, objectPath); } catch (error) {
      if (!existsSync(objectPath)) throw error;
      const existing = readFileSync(objectPath);
      if (createHash('sha256').update(existing).digest('hex') !== digest) throw new Error('content-addressed artifact object is corrupt');
    }
  } finally {
    // The rename path leaves no temporary behind; clean up only our unique temporary if a write/rename failed.
    try { if (existsSync(temporary)) unlinkSync(temporary); } catch { /* best-effort temporary cleanup */ }
  }
  return { path: objectPath, sha256: digest, bytes: bytes.length };
}

/**
 * Admit one artifact (241-243).
 *
 * An artifact with no attempt is *not* admitted: an unattributable file cannot be used as evidence
 * for any attempt, and admitting it would let one attempt's output stand as another's.
 */
export function admitArtifact(input: {
  readonly path: string;
  readonly taskId: string;
  readonly attemptId: string;
  readonly missionId: string;
  /** When supplied, the content must match. Used when a producer declared a digest. */
  readonly expectedSha256?: string;
  readonly now?: () => number;
}): AdmissionOutcome<AdmittedArtifact> {
  if (input.attemptId.trim() === '' || input.taskId.trim() === '') {
    return {
      ok: false,
      refusal: {
        code: 'artifact_unattributed',
        detail: `artifact '${input.path}' was offered with an empty task or attempt id; provenance is not optional`,
      },
    };
  }
  if (!existsSync(input.path)) {
    return { ok: false, refusal: { code: 'artifact_missing', detail: `artifact '${input.path}' does not exist`, path: input.path } };
  }
  const stats = statSync(input.path);
  if (!stats.isFile()) {
    return {
      ok: false,
      refusal: { code: 'artifact_missing', detail: `'${input.path}' is not a regular file`, path: input.path },
    };
  }

  const actual = sha256OfFile(input.path);
  if (input.expectedSha256 !== undefined && input.expectedSha256 !== actual) {
    return {
      ok: false,
      refusal: {
        code: 'artifact_integrity_failed',
        detail: `artifact '${input.path}' does not match the digest its producer declared`,
        expected: input.expectedSha256,
        actual,
      },
    };
  }

  return {
    ok: true,
    value: {
      artifactId: `${input.attemptId}:${actual.slice(0, 12)}`,
      path: input.path,
      sha256: actual,
      bytes: stats.size,
      taskId: input.taskId,
      attemptId: input.attemptId,
      missionId: input.missionId,
      admittedAt: new Date(input.now?.() ?? Date.now()).toISOString(),
      integrityVerified: input.expectedSha256 !== undefined,
    },
  };
}

function git(repositoryRoot: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    // The porcelain trap of CP-08 (P07-D-13): trimming output destroys leading-space status columns.
    // These calls return revisions, where trimming is safe, but the option is explicit so a later
    // edit that reuses this helper for `status` has to think about it.
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function gitOrNull(repositoryRoot: string, args: readonly string[]): string | null {
  try {
    return git(repositoryRoot, args).trim();
  } catch {
    return null;
  }
}

/** Whether `ancestor` is reachable from `descendant`. */
export function isAncestor(repositoryRoot: string, ancestor: string, descendant: string): boolean {
  try {
    git(repositoryRoot, ['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

export interface ChangesetAdmission {
  readonly changeset: Changeset;
  readonly target: string;
  readonly targetRevision: string;
  readonly admittedAt: string;
}

/**
 * Admit a changeset for integration (244-247).
 *
 * The checks are ordered so the *reason* is the real one: a repository mismatch is reported before a
 * stale base, because a changeset from another repository is not "stale", it is unrelated.
 */
export function admitChangeset(input: {
  readonly repositoryRoot: string;
  readonly changeset: Changeset;
  readonly target: string;
  /** The mission's recorded repository root, when one is known. */
  readonly expectedRepositoryRoot?: string;
  /**
   * Whether the attempt still holds ownership. Injectable so the caller supplies the authoritative
   * answer rather than this module guessing from a branch name.
   */
  readonly ownershipCurrent: (attemptId: string) => { readonly current: boolean; readonly detail: string };
  /** Paths the mission permits this attempt to touch. Absent means scope is not enforced. */
  readonly permittedPaths?: readonly string[];
  readonly now?: () => number;
}): AdmissionOutcome<ChangesetAdmission> {
  const root = resolve(input.repositoryRoot);

  // 244 — repository identity.
  if (input.expectedRepositoryRoot !== undefined && resolve(input.expectedRepositoryRoot) !== root) {
    return {
      ok: false,
      refusal: {
        code: 'repository_mismatch',
        detail: `changeset was produced against '${resolve(input.expectedRepositoryRoot)}' but is being admitted into '${root}'`,
        expected: resolve(input.expectedRepositoryRoot),
        actual: root,
      },
    };
  }
  if (!existsSync(join(root, '.git'))) {
    return {
      ok: false,
      refusal: {
        code: 'repository_mismatch',
        detail: `'${root}' is not the root of a Git repository, so nothing can be integrated into it`,
        expected: '(a git repository)',
        actual: root,
      },
    };
  }

  // 246 — the base must still exist. A branch rebased away leaves a base that cannot be reasoned about.
  if (!existsSync(join(root, '.git/refs')) && gitOrNull(root, ['rev-parse', '--git-dir']) === null) {
    return {
      ok: false,
      refusal: {
        code: 'repository_mismatch',
        detail: `'${root}' does not appear to be a usable Git repository`,
        expected: '(usable git repository)',
        actual: root,
      },
    };
  }
  if (gitOrNull(root, ['cat-file', '-e', `${input.changeset.baseRevision}^{commit}`]) === null) {
    return {
      ok: false,
      refusal: {
        code: 'base_revision_missing',
        detail: `the changeset's base revision '${input.changeset.baseRevision}' does not exist in this repository`,
        baseRevision: input.changeset.baseRevision,
      },
    };
  }

  const targetRevision = gitOrNull(root, ['rev-parse', input.target]);
  if (targetRevision === null) {
    return {
      ok: false,
      refusal: {
        code: 'base_not_ancestor',
        detail: `the integration target '${input.target}' does not exist`,
        baseRevision: input.changeset.baseRevision,
        target: input.target,
      },
    };
  }

  // 246 — a candidate cut from a base that the target has since moved past may be integrating work
  // that has already been redone differently. That is a stale result, not an authoritative one.
  if (!isAncestor(root, input.changeset.baseRevision, targetRevision)) {
    return {
      ok: false,
      refusal: {
        code: 'base_not_ancestor',
        detail:
          `the changeset was cut from '${input.changeset.baseRevision.slice(0, 8)}', which is not an ancestor of ` +
          `'${input.target}' at '${targetRevision.slice(0, 8)}'; it is a stale candidate, not the authoritative result`,
        baseRevision: input.changeset.baseRevision,
        target: input.target,
      },
    };
  }

  // 245 — ownership must still be current, as reported by the authoritative owner.
  const ownership = input.ownershipCurrent(input.changeset.attemptId);
  if (!ownership.current) {
    return {
      ok: false,
      refusal: {
        code: 'ownership_not_current',
        detail: `attempt '${input.changeset.attemptId}' no longer holds its task: ${ownership.detail}`,
        attemptId: input.changeset.attemptId,
      },
    };
  }

  // Uncommitted work cannot be merged — only commits merge. Refusing is honest; merging the branch
  // and silently leaving the changes behind would produce an integration that is missing its work.
  if (input.changeset.dirty) {
    return {
      ok: false,
      refusal: {
        code: 'changeset_dirty',
        detail: `attempt '${input.changeset.attemptId}' has uncommitted changes; commits are what integrate`,
        attemptId: input.changeset.attemptId,
      },
    };
  }

  // 247 — scope was inspected by CP-09 and must be enforced here, not merely reported.
  if (input.permittedPaths !== undefined && input.permittedPaths.length > 0) {
    const outside = input.changeset.changes
      .map((change) => change.path)
      .filter((path) => !input.permittedPaths!.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)));
    if (outside.length > 0) {
      return {
        ok: false,
        refusal: {
          code: 'scope_violation',
          detail: `attempt '${input.changeset.attemptId}' touched ${outside.length} path(s) outside the permitted scope: ${outside.join(', ')}`,
          unexpected: outside,
        },
      };
    }
  }

  return {
    ok: true,
    value: {
      changeset: input.changeset,
      target: input.target,
      targetRevision,
      admittedAt: new Date(input.now?.() ?? Date.now()).toISOString(),
    },
  };
}

export type IntegrationVerification =
  | {
      readonly ok: true;
      readonly mergeRevision: string;
      readonly integrated: readonly { readonly taskId: string; readonly attemptId: string; readonly mergeRevision: string }[];
      readonly verification: { readonly passed: boolean; readonly detail: string; readonly ranAgainst: string };
      readonly completed: boolean;
    }
  | {
      readonly ok: false;
      readonly refusal:
        | AdmissionRefusal
        | { readonly code: 'integration_failed'; readonly detail: string; readonly conflicts: readonly string[]; readonly preservedBranches: readonly string[] }
        | { readonly code: 'combined_verification_failed'; readonly detail: string; readonly mergeRevision: string; readonly ranAgainst: string }
        | { readonly code: 'target_busy'; readonly detail: string };
      /** Whatever reached the target before the failure, so nothing pretends the target is unchanged. */
      readonly partial: readonly { readonly taskId: string; readonly attemptId: string; readonly mergeRevision: string }[];
    };

/**
 * Integrate a set of admitted changesets, then verify the **result**.
 *
 * Concurrency (250): the whole sequence — checkout, merge, rev-parse — runs inside an exclusive lock
 * on the target repository. Two integrators on one target would otherwise interleave `git checkout`
 * and `git merge` and produce a tree that is neither candidate, or fail with a lock error whose
 * message names a file rather than the actual conflict.
 *
 * The lock MUST be the asynchronous flavour. The synchronous `withFileLock` releases as soon as the
 * callback returns a promise, so the first version of this function held the lock for no time at all
 * and the second integrator failed with `MERGE_HEAD exists` while the first was still merging.
 *
 * Failure (251): a refused merge leaves the candidate branches untouched, and the partial list reports
 * what had already landed so a caller cannot believe the target is unchanged.
 *
 * Completion (253, 254): `verify` runs after the last merge and is passed the merge revision. If it
 * fails, `completed` is false and the caller must not record the mission as complete.
 */
export async function integrateAndVerify(input: {
  readonly repositoryRoot: string;
  readonly target: string;
  readonly admitted: readonly ChangesetAdmission[];
  /** Independent verification of the INTEGRATED revision. Must not simply re-run the candidate's claim. */
  readonly verify: (context: { readonly repositoryRoot: string; readonly revision: string }) => Promise<{ readonly passed: boolean; readonly detail: string }>;
  readonly dependencyOrder: readonly string[];
  readonly lockTimeoutMs?: number;
  readonly identity?: string;
  readonly onPlan?: (plan: IntegrationPlan) => void;
}): Promise<IntegrationVerification> {
  const root = resolve(input.repositoryRoot);
  const lockPath = join(root, '.git', 'eamilos-integration.lock');

  try {
    return await withFileLockAsync(
      lockPath,
      `integrate into ${input.target}`,
      async () => {
        const plan = planIntegration({
          changesets: input.admitted.map((entry) => entry.changeset),
          dependencyOrder: input.dependencyOrder,
        });
        input.onPlan?.(plan);
        if (plan.refused.length > 0) {
          const first = plan.refused[0]!;
          return {
            ok: false as const,
            refusal: {
              code: 'ownership_not_current' as const,
              detail: `integration plan refused ${plan.refused.length} changeset(s); first: ${first.signal.detail}`,
              attemptId: first.changeset.attemptId,
            },
            partial: [],
          };
        }

        const integrator = new GitIntegrator(root);
        await integrator.checkout(input.target);

        const integrated: { taskId: string; attemptId: string; mergeRevision: string }[] = [];
        for (const entry of plan.accepted) {
          const outcome = await integrator.mergeBranch(entry.branch, input.identity === undefined ? {} : { identity: input.identity });
          if (!outcome.ok) {
            return {
              ok: false as const,
              refusal:
                outcome.reason === 'git_failed'
                  ? {
                      code: 'integration_failed' as const,
                      detail: outcome.detail,
                      conflicts: outcome.conflictedPaths,
                      preservedBranches: outcome.preservedBranches,
                    }
                  : {
                      code: 'integration_failed' as const,
                      detail: `${entry.taskId} could not be merged: ${outcome.detail}`,
                      conflicts: outcome.conflictedPaths,
                      preservedBranches: outcome.preservedBranches,
                    },
              // What already landed stays reported: the target is in a mixed state and the caller
              // must know that rather than assume a clean rollback happened.
              partial: integrated,
            };
          }
          integrated.push({ taskId: entry.taskId, attemptId: entry.attemptId, mergeRevision: outcome.mergeRevision });
        }

        const mergeRevision = git(root, ['rev-parse', 'HEAD']).trim();

        // 253 — verification of the INTEGRATED revision, not of any candidate.
        const verification = await input.verify({ repositoryRoot: root, revision: mergeRevision });

        // The revision can only be reported as verified if the verifier actually read it. If HEAD
        // moved during verification, the result belongs to a different tree.
        const afterVerification = git(root, ['rev-parse', 'HEAD']).trim();
        if (afterVerification !== mergeRevision) {
          return {
            ok: false as const,
            refusal: {
              code: 'target_busy' as const,
              detail: `the target moved from ${mergeRevision.slice(0, 8)} to ${afterVerification.slice(0, 8)} during verification, so no result can be attributed`,
            },
            partial: integrated,
          };
        }

        if (!verification.passed) {
          // 254 — a failed combined verification prevents completion. The merge happened; the mission
          // does not get to call that success.
          return {
            ok: false as const,
            refusal: {
              code: 'combined_verification_failed' as const,
              detail: verification.detail,
              mergeRevision,
              ranAgainst: mergeRevision,
            },
            partial: integrated,
          };
        }

        return {
          ok: true as const,
          mergeRevision,
          integrated,
          verification: { passed: true, detail: verification.detail, ranAgainst: mergeRevision },
          completed: true,
        };
      },
      { timeoutMs: input.lockTimeoutMs ?? 30_000 },
    );
  } catch (error) {
    // A lock timeout is a busy target, not a conflict. Saying so matters: the operator decision is
    // "wait", not "resolve a merge".
    //
    // Matched by TYPE, not by message text. The first version tested the message for /timed out/,
    // and the error says "could not acquire ... within 153ms" — so the refusal this function exists
    // to produce escaped as a raw exception.
    if (error instanceof LockTimeoutError) {
      return {
        ok: false,
        refusal: { code: 'target_busy', detail: `another integration holds '${input.target}': ${error.message}` },
        partial: [],
      };
    }
    throw error;
  }
}

/** Inspect a candidate branch and admit it in one step, for the common caller (241, 247). */
export async function inspectAndAdmit(input: {
  readonly repositoryRoot: string;
  readonly target: string;
  readonly branch: string;
  readonly taskId: string;
  readonly attemptId: string;
  readonly baseRevision: string;
  readonly predictedScope?: readonly string[];
  readonly ownershipCurrent: (attemptId: string) => { readonly current: boolean; readonly detail: string };
  readonly permittedPaths?: readonly string[];
  readonly expectedRepositoryRoot?: string;
}): Promise<AdmissionOutcome<ChangesetAdmission>> {
  const inspector = new ChangesetInspector(input.repositoryRoot);
  const changeset = await inspector.inspect({
    branch: input.branch,
    taskId: input.taskId,
    attemptId: input.attemptId,
    baseRevision: input.baseRevision,
    ...(input.predictedScope === undefined ? {} : { predictedScope: input.predictedScope }),
  });
  return admitChangeset({
    repositoryRoot: input.repositoryRoot,
    changeset,
    target: input.target,
    ...(input.expectedRepositoryRoot === undefined ? {} : { expectedRepositoryRoot: input.expectedRepositoryRoot }),
    ownershipCurrent: input.ownershipCurrent,
    ...(input.permittedPaths === undefined ? {} : { permittedPaths: input.permittedPaths }),
  });
}
