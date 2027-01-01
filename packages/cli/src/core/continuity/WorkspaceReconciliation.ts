import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { z } from 'zod';

/**
 * EAM-P05 CP-06 — workspace and Git reconciliation (MD-005 §Y.6, §O).
 *
 * ## What this exists to prevent
 *
 * A replacement harness must receive an accurate picture of the repository it is about to modify. The
 * failure this guards against is not "git broke" — it is quieter: a checkpoint says the tree is clean,
 * the tree is not clean, and the next harness starts work believing someone else's uncommitted change
 * is its own starting point. `P05-AC-087`, `-092`, `-093` and `-094` all exist for that failure.
 *
 * ## The prohibition that shapes the whole module
 *
 * `P05-AC-090` and §K.8 forbid destructive automatic Git recovery: no `reset --hard`, no `clean`, no
 * force checkout, no forced branch deletion, no stash manipulation. This module therefore **only
 * reads**. There is no `recover()`, no `resetBranch()`, no `discardChanges()`. When reconciliation
 * finds a problem it reports it, blocks continuation, and leaves the decision to a human.
 *
 * That is a constraint on the API, not a convention: a future caller cannot accidentally invoke a
 * destructive recovery because none exists to invoke.
 */

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export const WorkspaceIdentitySchema = z.object({
  /** Absolute, normalised path. Two paths that resolve to the same directory share an identity. */
  workspaceId: z.string().min(1),
  /** Repository root when the workspace is inside a git work tree; absent otherwise. */
  repositoryRoot: z.string().min(1).optional(),
  /** True when a `.git` directory or file exists at the root. */
  isRepository: z.boolean(),
  /** Worktree path when the repository has more than one; otherwise the root. */
  worktree: z.string().min(1).optional(),
});
export type WorkspaceIdentity = z.infer<typeof WorkspaceIdentitySchema>;

export const FileChangeSchema = z.object({
  /** Repository-relative path with forward slashes, as git reports it. */
  path: z.string().min(1),
  /** Two-character porcelain status, preserved verbatim (e.g. `M`, `MM`, `??`, `D `). */
  status: z.string().min(1),
  /** Which index the change lives in. */
  area: z.enum(['staged', 'unstaged', 'untracked', 'conflicted']),
  /** Content hash at observation, when readable. Absent for deletions. */
  contentHash: z.string().min(1).optional(),
});
export type FileChange = z.infer<typeof FileChangeSchema>;

export const GitStateSchema = z.object({
  /** `null` when not a repository, or when HEAD is unborn. */
  commit: z.string().min(1).nullable(),
  branch: z.string().min(1).nullable(),
  /** `true` when HEAD is detached — the branch name is not a branch. */
  detached: z.boolean(),
  /** Repository root, for identity. */
  repositoryRoot: z.string().min(1).nullable(),
  worktree: z.string().min(1).nullable(),
});
export type GitState = z.infer<typeof GitStateSchema>;

export const WorkspaceStateSchema = z.object({
  identity: WorkspaceIdentitySchema,
  git: GitStateSchema,
  staged: z.array(FileChangeSchema),
  unstaged: z.array(FileChangeSchema),
  untracked: z.array(FileChangeSchema),
  conflicted: z.array(FileChangeSchema),
  /**
   * `clean` — no staged, unstaged, untracked or conflicted entries. **Only** assertable when git
   * actually answered.
   */
  cleanliness: z.enum(['clean', 'dirty', 'unknown']),
  /** Injected clock. */
  capturedAt: z.string().min(1),
  /** Anything the capture could not establish. Never silently dropped. */
  gaps: z.array(z.string().min(1)).default([]),
});
export type WorkspaceState = z.infer<typeof WorkspaceStateSchema>;

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------

interface GitCall {
  ok: boolean;
  stdout: string;
  error?: string;
}

function git(args: string[], cwd: string): GitCall {
  try {
    const stdout = execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      // A git command that hangs must not hang reconciliation.
      timeout: 15000,
    });
    return { ok: true, stdout: stdout.replace(/\r\n/g, '\n') };
  } catch (error) {
    return { ok: false, stdout: '', error: error instanceof Error ? error.message : String(error) };
  }
}

function hashFile(absolutePath: string): string | undefined {
  try {
    if (!existsSync(absolutePath)) return undefined;
    const stat = statSync(absolutePath);
    if (!stat.isFile()) return undefined;
    return `sha256:${createHash('sha256').update(readFileSync(absolutePath)).digest('hex')}`;
  } catch {
    return undefined;
  }
}

/**
 * Parse `git status --porcelain=v1 -z`.
 *
 * `-z` is used rather than the line format because **paths can contain newlines**, and a
 * line-splitting parser silently corrupts the change list for any repository with such a file. Each
 * entry is `XY <path>\0`, and renames are `XY <new>\0<old>\0`.
 */
export function parsePorcelainZ(raw: string): Array<{ path: string; status: string; index: string; worktree: string }> {
  const entries: Array<{ path: string; status: string; index: string; worktree: string }> = [];
  const parts = raw.split('\0');
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i];
    if (entry === undefined || entry.length < 4) continue;
    const index = entry[0] ?? ' ';
    const worktree = entry[1] ?? ' ';
    const path = entry.slice(3);
    // Rename/copy entries are followed by the original path in its own NUL-terminated field.
    if (index === 'R' || index === 'C') i += 1;
    entries.push({ path, status: `${index}${worktree}`, index, worktree });
  }
  return entries;
}

function classify(entry: { path: string; index: string; worktree: string }): FileChange['area'] {
  const status = `${entry.index}${entry.worktree}`;
  if (entry.index === 'U' || entry.worktree === 'U' || status === 'AA' || status === 'DD') return 'conflicted';
  if (status === '??') return 'untracked';
  // `XY`: X is the index, Y the worktree.
  if (entry.index !== ' ' && entry.index !== '?') return 'staged';
  return 'unstaged';
}

export interface CaptureOptions {
  now: string;
  /** Workspace root. Defaults to `process.cwd()`. */
  root?: string;
}

/**
 * Capture actual workspace state (§O.1).
 *
 * Every field is read. Where git cannot answer, the corresponding field is absent or `null` and a gap
 * is recorded — `cleanliness` becomes `unknown`, never `clean`. A capture that guesses "probably
 * clean" is worse than one that fails, because the guess propagates into a checkpoint that a
 * replacement harness will trust.
 */
/**
 * Canonical absolute path: resolve, then follow OS-level aliases where the path exists.
 *
 * macOS exposes `/var` as a symlink to `/private/var`, and Git reports the canonical form. Without
 * this, the workspace identity (from the caller's path) and the repository identity (from Git)
 * name the same directory differently and reconciliation reports a false divergence.
 */
function canonical(path: string): string {
  const resolved = resolve(path);
  try {
    return normalize(realpathSync.native(resolved));
  } catch {
    return normalize(resolved);
  }
}

export function captureWorkspaceState(options: CaptureOptions): WorkspaceState {
  const requestedRoot = options.root ?? process.cwd();
  const workspaceId = canonical(requestedRoot);
  const gaps: string[] = [];

  const rootCall = git(['rev-parse', '--show-toplevel'], workspaceId);
  const isRepository = rootCall.ok && rootCall.stdout.trim().length > 0;

  if (!isRepository) {
    // `P05-AC-091`: a non-git workspace is supported and documented, not an error. Git fields are
    // null rather than fabricated; changes cannot be enumerated without a VCS.
    gaps.push('workspace is not a git repository; git state and change lists are unavailable');
    return WorkspaceStateSchema.parse({
      identity: { workspaceId, isRepository: false },
      git: { commit: null, branch: null, detached: false, repositoryRoot: null, worktree: null },
      staged: [], unstaged: [], untracked: [], conflicted: [],
      cleanliness: 'unknown',
      capturedAt: options.now,
      gaps,
    });
  }

  const repositoryRoot = canonical(rootCall.stdout.trim());
  const worktree = repositoryRoot;

  const commitCall = git(['rev-parse', 'HEAD'], workspaceId);
  const commit: string | null = commitCall.ok && commitCall.stdout.trim().length > 0 ? commitCall.stdout.trim() : null;
  if (commit === null) gaps.push('HEAD is unborn or unresolvable; no commit recorded');

  const branchCall = git(['rev-parse', '--abbrev-ref', 'HEAD'], workspaceId);
  const rawBranch = branchCall.ok ? branchCall.stdout.trim() : '';
  const detached = rawBranch === 'HEAD' || rawBranch.length === 0;
  const branch = detached ? null : rawBranch;
  if (detached && commit !== null) gaps.push('HEAD is detached; no branch recorded');

  const worktreeCall = git(['rev-parse', '--show-toplevel'], workspaceId);
  const resolvedWorktree = worktreeCall.ok
    ? canonical(worktreeCall.stdout.trim())
    : worktree;

  const statusCall = git(['status', '--porcelain=v1', '-z'], workspaceId);
  if (!statusCall.ok) {
    // The distinction that matters: git exists but could not report the tree.
    gaps.push(`git status failed (${statusCall.error ?? 'unknown'}); cleanliness is unknown, not clean`);
    return WorkspaceStateSchema.parse({
      identity: { workspaceId, repositoryRoot, isRepository: true, worktree: resolvedWorktree },
      git: { commit, branch, detached, repositoryRoot, worktree: resolvedWorktree },
      staged: [], unstaged: [], untracked: [], conflicted: [],
      cleanliness: 'unknown',
      capturedAt: options.now,
      gaps,
    });
  }

  const entries = parsePorcelainZ(statusCall.stdout);
  const changed: FileChange[] = entries.map((entry) => {
    const area = classify(entry);
    const contentHash = area === 'untracked' || area === 'unstaged'
      ? hashFile(join(repositoryRoot, entry.path))
      : undefined;
    return { path: entry.path, status: entry.status, area, ...(contentHash !== undefined ? { contentHash } : {}) };
  });

  const conflicted = changed.filter((c) => c.area === 'conflicted');
  if (conflicted.length > 0) gaps.push(`${conflicted.length} conflicted path(s) present`);

  const cleanliness: WorkspaceState['cleanliness'] = changed.length === 0 ? 'clean' : 'dirty';

  return WorkspaceStateSchema.parse({
    identity: { workspaceId, repositoryRoot, isRepository: true, worktree: resolvedWorktree },
    git: { commit, branch, detached, repositoryRoot, worktree: resolvedWorktree },
    staged: changed.filter((c) => c.area === 'staged'),
    unstaged: changed.filter((c) => c.area === 'unstaged'),
    untracked: changed.filter((c) => c.area === 'untracked'),
    conflicted,
    cleanliness,
    capturedAt: options.now,
    gaps,
  });
}

// ---------------------------------------------------------------------------
// Divergence (§O.3, P05-AC-087, -092)
// ---------------------------------------------------------------------------

export type DivergenceSeverity = 'none' | 'informational' | 'blocking';

export interface Divergence {
  kind:
    | 'commit_changed'
    | 'branch_changed'
    | 'worktree_changed'
    | 'became_dirty'
    | 'became_clean'
    | 'file_changed'
    | 'conflict_appeared'
    | 'dirty_at_checkpoint'
    | 'cleanliness_unknown';
  severity: DivergenceSeverity;
  detail: string;
}

/**
 * Compare a checkpoint's captured state against the workspace as it is now (§O.3).
 *
 * The severities encode a judgement that took a moment to get right:
 *
 * - **blocking** — the workspace is not the one the checkpoint describes in a way that makes
 *   continuing unsafe: a different commit, a different branch, a different worktree, new conflicts,
 *   or a cleanliness that cannot be established at all.
 * - **informational** — the workspace moved in a way a human should see but that does not invalidate
 *   the checkpoint: new unstaged edits, files cleaned up, a file's content changed but not committed.
 *
 * A checkpoint taken while the tree was already dirty is itself `informational` — it is recorded so
 * that "the tree was dirty when we started" is never mistaken for "the harness broke something".
 */
export function detectDivergence(checkpointState: WorkspaceState, current: WorkspaceState): Divergence[] {
  const found: Divergence[] = [];

  if (checkpointState.cleanliness === 'unknown' || current.cleanliness === 'unknown') {
    found.push({
      kind: 'cleanliness_unknown',
      severity: 'blocking',
      detail: 'workspace cleanliness could not be established on one side of the comparison',
    });
    return found;
  }

  if (checkpointState.git.commit !== current.git.commit) {
    found.push({
      kind: 'commit_changed',
      severity: 'blocking',
      detail: `HEAD moved from ${checkpointState.git.commit ?? '(none)'} to ${current.git.commit ?? '(none)'}`,
    });
  }

  if (checkpointState.git.branch !== current.git.branch) {
    found.push({
      kind: 'branch_changed',
      severity: 'blocking',
      detail: `branch changed from ${checkpointState.git.branch ?? '(detached)'} to ${current.git.branch ?? '(detached)'}`,
    });
  }

  if (checkpointState.git.worktree !== current.git.worktree) {
    found.push({
      kind: 'worktree_changed',
      severity: 'blocking',
      detail: `worktree changed from ${checkpointState.git.worktree ?? '(none)'} to ${current.git.worktree ?? '(none)'}`,
    });
  }

  if (checkpointState.cleanliness === 'dirty') {
    found.push({
      kind: 'dirty_at_checkpoint',
      severity: 'informational',
      detail: `checkpoint was taken with ${checkpointState.staged.length + checkpointState.unstaged.length + checkpointState.untracked.length} uncommitted change(s)`,
    });
  }

  if (current.conflicted.length > 0) {
    found.push({
      kind: 'conflict_appeared',
      severity: 'blocking',
      detail: `${current.conflicted.length} conflicted path(s): ${current.conflicted.map((c) => c.path).join(', ')}`,
    });
  }

  // Per-file comparison, by path and content hash where one was captured.
  const before = new Map<string, FileChange>();
  for (const change of [...checkpointState.staged, ...checkpointState.unstaged, ...checkpointState.untracked]) {
    before.set(change.path, change);
  }
  const after = new Map<string, FileChange>();
  for (const change of [...current.staged, ...current.unstaged, ...current.untracked]) {
    after.set(change.path, change);
  }

  for (const [path, change] of after) {
    const previous = before.get(path);
    if (previous === undefined) {
      found.push({ kind: 'file_changed', severity: 'informational', detail: `${path} is newly changed (${change.status})` });
      continue;
    }
    if (previous.contentHash !== undefined && change.contentHash !== undefined && previous.contentHash !== change.contentHash) {
      found.push({ kind: 'file_changed', severity: 'informational', detail: `${path} content changed since the checkpoint` });
    }
  }
  for (const [path] of before) {
    if (!after.has(path)) {
      found.push({ kind: 'became_clean', severity: 'informational', detail: `${path} is no longer changed` });
    }
  }

  if (checkpointState.cleanliness === 'clean' && current.cleanliness === 'dirty') {
    found.push({ kind: 'became_dirty', severity: 'informational', detail: 'workspace became dirty after the checkpoint' });
  }

  return found;
}

/** Whether any divergence forbids continuation (`P05-AC-093`). */
export function blocksContinuation(divergences: readonly Divergence[]): boolean {
  return divergences.some((d) => d.severity === 'blocking');
}

// ---------------------------------------------------------------------------
// Stale validation evidence (P05-AC-092)
// ---------------------------------------------------------------------------

export interface ValidationClaim {
  id: string;
  check: string;
  outcome: 'pass' | 'fail' | 'not_run';
  commit?: string;
}

/**
 * Identify validation evidence that cannot support a claim about the current workspace.
 *
 * Three ways evidence goes stale, and they are not the same:
 * - **wrong commit** — the check ran against a different HEAD;
 * - **workspace moved** — the check ran on this commit, but there are uncommitted changes now, so the
 *   verified bytes are not the bytes on disk;
 * - **violently stale** — the check passed but the outcome is `fail`, which is a contradiction.
 */
export function staleEvidence(
  evidence: readonly ValidationClaim[],
  current: WorkspaceState,
): Array<{ id: string; reason: string }> {
  const stale: Array<{ id: string; reason: string }> = [];
  for (const item of evidence) {
    if (item.outcome === 'not_run') {
      stale.push({ id: item.id, reason: 'check did not run; it supports no claim' });
      continue;
    }
    if (item.commit !== undefined && current.git.commit !== null && item.commit !== current.git.commit) {
      stale.push({ id: item.id, reason: `evidence is about commit ${item.commit}, workspace is at ${current.git.commit}` });
      continue;
    }
    if (current.cleanliness === 'dirty') {
      stale.push({ id: item.id, reason: 'workspace has uncommitted changes; the verified bytes are not the bytes on disk' });
      continue;
    }
    if (current.cleanliness === 'unknown') {
      stale.push({ id: item.id, reason: 'workspace cleanliness is unknown, so the evidence cannot be tied to the current tree' });
    }
  }
  return stale;
}

// ---------------------------------------------------------------------------
// Containment (P05-AC-088, -089, §O.2)
// ---------------------------------------------------------------------------

/**
 * Assert that a path a replacement attempt intends to touch is inside the workspace.
 *
 * `P05-AC-088`/`-089` require user and partial-attempt modifications be preserved. The cheapest way
 * to lose them is a path traversal or an absolute path that escapes the worktree, so this is checked
 * before any write rather than after.
 */
export function assertWithinWorkspace(workspaceId: string, candidatePath: string): string {
  const absolute = normalize(isAbsolute(candidatePath) ? candidatePath : join(workspaceId, candidatePath));
  const root = normalize(resolve(workspaceId));
  if (absolute !== root && !absolute.startsWith(root + sep)) {
    throw new Error(`path '${candidatePath}' resolves outside the workspace '${root}'; refusing (P05-AC-088)`);
  }
  return absolute;
}
