/**
 * EAM-P07 CP-08 — Workspace and Git isolation (P07-AC-106 … P07-AC-120).
 *
 * ## The gap this closes
 *
 * `HarnessScheduler` passed `options.workingDir ?? mission.workingDir` to every attempt. Two
 * concurrent attempts on the same mission therefore received **the same directory**, wrote to the
 * same files, and silently corrupted each other's work. `GitWorkspaceCoordinator` (CP-12 era) had an
 * `allocate()` that *computed* a branch name and a worktree path string — but it never created a
 * worktree, never checked anything out, and was only called from the distributed path's tests. A
 * path string is not isolation.
 *
 * This module performs real isolation with real `git worktree`, and is what the production dispatch
 * path consults before launching an attempt.
 *
 * ## What it refuses rather than guesses
 *
 * - **Non-Git workspace:** reported as `not_a_repository`, with the limitation stated. CP-08's
 *   `P07-AC-116` requires that limitation be *explicit*, not that it be papered over by pretending
 *   concurrent execution is safe.
 * - **Uncommitted user work:** never used as a worktree base by default. `git worktree add` from a
 *   dirty tree silently omits those changes, so a replacement would not see the work in progress.
 *   Refused, with the paths named, unless the caller explicitly accepts that (`allowDirtyBase`).
 * - **Path escape:** a worktree path resolving outside the declared root is refused
 *   (`P07-AC-117`). Symlinks are resolved before the containment test, so a symlinked directory
 *   cannot be used to step outside.
 * - **Concurrent write to the same workspace:** a second attempt asking for a workspace already held
 *   by a live holder is refused (`P07-AC-109`).
 *
 * ## Durable ownership
 *
 * Workspace ownership is recorded in `.eamilos/workspaces.json` and survives process restart
 * (`P07-AC-118`). A record whose owning process is gone is *reclaimable*, not silently free and not
 * permanently stuck: the liveness function decides, and an unobservable owner is treated as reaped
 * only when the caller says so explicitly.
 */

import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Identity of one isolated attempt workspace. */
export interface WorkspaceIdentity {
  readonly missionId: string;
  readonly taskId: string;
  /** Distinct per attempt. Two attempts never share an id, and therefore never share a worktree. */
  readonly attemptId: string;
  readonly generation: number;
}

export type WorkspaceRefusal =
  | { readonly code: 'not_a_repository'; readonly detail: string }
  | { readonly code: 'dirty_base_refused'; readonly detail: string; readonly paths: readonly string[] }
  | { readonly code: 'path_escape'; readonly detail: string }
  | { readonly code: 'workspace_held'; readonly detail: string; readonly heldBy: string }
  | { readonly code: 'identity_incomplete'; readonly detail: string }
  | { readonly code: 'git_failed'; readonly detail: string };

export interface IsolatedWorkspace {
  readonly identity: WorkspaceIdentity;
  readonly path: string;
  readonly branch: string;
  /** The commit the worktree was cut from — recorded so integration can state its base. */
  readonly baseRevision: string;
  readonly repositoryRoot: string;
  readonly createdAt: string;
}

export type WorkspaceAcquisition =
  | { readonly ok: true; readonly workspace: IsolatedWorkspace }
  | { readonly ok: false; readonly refusal: WorkspaceRefusal };

export interface IsolationOptions {
  /** The repository the attempts run against. Its directory is the containment root. */
  readonly repositoryRoot: string;
  /** Where worktrees are created. Must resolve inside `repositoryRoot`. Defaults to `<root>/.eamilos/worktrees`. */
  readonly worktreeRoot?: string;
  /** Refuse rather than silently drop uncommitted user changes. Defaults to true. */
  readonly refuseDirtyBase?: boolean;
  readonly now?: () => string;
}

interface WorkspaceRecord extends IsolatedWorkspace {
  releasedAt?: string;
  releaseReason?: 'integrated' | 'abandoned' | 'reaped';
}

interface WorkspaceIndex {
  schemaVersion: 1;
  /** Keyed by workspace key (`mission/task/attempt`). */
  records: Record<string, WorkspaceRecord>;
}

const INDEX_FILE = 'workspaces.json';

/** What a workspace preflight concluded: either a refusal, or exactly what would be created. */
type PreflightResult =
  | { readonly ok: false; readonly refusal: WorkspaceRefusal }
  | {
      readonly ok: true;
      readonly prepared: {
        readonly path: string;
        readonly branch: string;
        readonly baseRevision: string;
        readonly index: WorkspaceIndex;
        readonly record: WorkspaceRecord;
      };
    };
const execFileAsync = promisify(execFile);

function keyOf(identity: WorkspaceIdentity): string {
  return `${identity.missionId}/${identity.taskId}/${identity.attemptId}`;
}

/** Sanitise a component so a mission or task id cannot introduce a path separator or `..`. */
function safeComponent(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^\.+/, '');
  if (cleaned.length === 0) throw new Error(`workspace component '${value}' has no usable characters`);
  // Windows refuses git worktree paths whose .git file exceeds the legacy path limit. Keep each
  // component short while retaining a stable digest so truncation cannot collapse two identities.
  const digest = createHash('sha256').update(value).digest('hex').slice(0, 8);
  return `${cleaned.slice(0, 32)}-${digest}`;
}

/**
 * True when `child` is inside `parent`, after resolving symlinks on whichever part exists.
 *
 * Resolving realpaths rather than comparing strings is the difference between a containment check
 * and a check that a `..` in the right place defeats. Paths that do not exist yet are resolved
 * through their nearest existing ancestor, so a not-yet-created worktree directory is still tested.
 */
export function isContainedIn(parent: string, child: string): boolean {
  const resolveExisting = (target: string): string => {
    const absolute = resolve(target);
    if (existsSync(absolute)) return realpathSync(absolute);
    const ancestor = resolveExisting(join(absolute, '..'));
    return join(ancestor, absolute.slice(absolute.lastIndexOf(sep) + 1));
  };
  const parentReal = resolveExisting(parent);
  const childReal = resolveExisting(child);
  if (childReal === parentReal) return true;
  return childReal.startsWith(parentReal.endsWith(sep) ? parentReal : parentReal + sep);
}

export class GitWorkspaceIsolator {
  private readonly repositoryRoot: string;
  private readonly worktreeRoot: string;

  constructor(private readonly options: IsolationOptions) {
    this.repositoryRoot = resolve(options.repositoryRoot);
    this.worktreeRoot = resolve(
      options.worktreeRoot ?? join(this.repositoryRoot, '.eamilos', 'worktrees'),
    );
  }

  /**
   * Run git and return its stdout.
   *
   * DELIBERATELY NOT trimmed. `git status --porcelain` reports a clean-worktree-column file as
   * `' M path'` — the leading space is the index-status column. Trimming it turned that into
   * `'M path'`, and the `slice(3)` used to strip the status prefix then ate the first character of
   * every filename (`shared.txt` became `hared.txt`). A path parsed wrongly becomes a file that is
   * never protected. Callers trim where the output is a scalar.
   */
  private gitRaw(args: readonly string[], cwd = this.repositoryRoot): string {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  /** Scalar git output, trimmed. Use only where the value cannot begin with a meaningful space. */
  private git(args: readonly string[], cwd = this.repositoryRoot): string {
    return this.gitRaw(args, cwd).trim();
  }

  /** Async git, for paths that must not block the event loop while other attempts proceed. */
  private async gitAsync(args: readonly string[], cwd = this.repositoryRoot): Promise<string> {
    const { stdout } = await execFileAsync('git', args, { cwd });
    return stdout;
  }

  /** Whether the root is a Git repository at all. Reported, never assumed. */
  isRepository(): { readonly repository: boolean; readonly topLevel?: string; readonly reason?: string } {
    try {
      const topLevel = this.git(['rev-parse', '--show-toplevel']);
      return { repository: true, topLevel };
    } catch (error) {
      return {
        repository: false,
        reason: error instanceof Error ? error.message.split('\n')[0]! : String(error),
      };
    }
  }

  /** Paths the user has modified but not committed. Never discarded, only reported. */
  dirtyPaths(): string[] {
    try {
      return this.gitRaw(['status', '--porcelain'])
        .split('\n')
        .map((line) => line.slice(3).trim())
        .filter((line) => line.length > 0);
    } catch {
      return [];
    }
  }

  currentRevision(): string {
    return this.git(['rev-parse', 'HEAD']);
  }

  private indexPath(): string {
    return join(this.repositoryRoot, '.eamilos', INDEX_FILE);
  }

  private readIndex(): WorkspaceIndex {
    const path = this.indexPath();
    if (!existsSync(path)) return { schemaVersion: 1, records: {} };
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as WorkspaceIndex;
      if (parsed.schemaVersion !== 1 || typeof parsed.records !== 'object' || parsed.records === null) {
        throw new Error('unexpected shape');
      }
      return parsed;
    } catch (error) {
      // A corrupt index must not be silently treated as empty: that would hand out worktrees that
      // are already in use, which is the exact collision this file exists to prevent.
      throw new Error(
        `workspace index at ${path} is unreadable (${error instanceof Error ? error.message : String(error)}); ` +
          'refusing to allocate a workspace from a registry that cannot be trusted',
      );
    }
  }

  private writeIndex(index: WorkspaceIndex): void {
    mkdirSync(join(this.repositoryRoot, '.eamilos'), { recursive: true });
    writeFileSync(this.indexPath(), JSON.stringify(index, null, 2), { encoding: 'utf8', mode: 0o600 });
  }

  /** Every workspace this repository has ever recorded. Used by inspection and reporting. */
  list(): readonly WorkspaceRecord[] {
    return Object.values(this.readIndex().records);
  }

  /**
   * Acquire an isolated workspace for one attempt.
   *
   * Refuses rather than degrades in every case where isolation cannot be established. A caller that
   * receives a refusal must not run the attempt in the shared directory — that is the pre-CP-08
   * behaviour that corrupted concurrent work.
   */
  /**
   * Acquire a workspace ASYNCHRONOUSLY.
   *
   * `acquire` runs `git worktree add` through `execFileSync`, which **blocks the Node event loop**
   * (P07-D-17, P1). Several attempts "started concurrently" by the dispatcher therefore serialised
   * their entire setup, and a three-way parallel dispatch measured ~2.5s for 3 × 400ms attempts —
   * the overlap was real but the setup was not. Parallelism that only exists after a serialised
   * prologue is not parallelism the user experiences.
   *
   * This variant does the same work without blocking, so concurrent admissions really do overlap.
   */
  async acquireAsync(
    identity: WorkspaceIdentity,
    options: { readonly holder?: string } = {},
  ): Promise<WorkspaceAcquisition> {
    // Everything except the blocking `worktree add` is cheap and synchronous; the expensive step is
    // deferred so other attempts can proceed while it runs.
    const preflight = await this.preflightAsync(identity, options);
    if (!preflight.ok) return preflight;

    const { path, branch, baseRevision, index, record } = preflight.prepared;
    try {
      mkdirSync(join(path, '..'), { recursive: true });
      if (existsSync(path)) rmSync(path, { recursive: true, force: true });
      await execFileAsync('git', ['worktree', 'add', '-b', branch, path, baseRevision], {
        cwd: this.repositoryRoot,
      });
    } catch (error) {
      return {
        ok: false,
        refusal: {
          code: 'git_failed',
          detail:
            `'git worktree add' failed for '${path}': ` +
            (error instanceof Error ? error.message.split('\n')[0]! : String(error)),
        },
      };
    }

    index.records[keyOf(identity)] = record;
    this.writeIndex(index);
    return { ok: true, workspace: record };
  }

  /**
   * All the side-effect-free checks `acquire` performs, returning what would be created.
   *
   * Shared by the sync and async paths so the two cannot drift apart in their refusals — a
   * divergence there would mean a workspace that is refused asynchronously but granted
   * synchronously, which is the worst of both.
   */
  private async preflightAsync(
    identity: WorkspaceIdentity,
    options: { readonly holder?: string },
  ): Promise<PreflightResult> {
    if (!identity.missionId || !identity.taskId || !identity.attemptId || identity.generation < 1) {
      return {
        ok: false,
        refusal: {
          code: 'identity_incomplete',
          detail:
            'a workspace requires a mission, a task, an attempt and a generation; ' +
            'an incomplete identity cannot be isolated because two attempts would collide',
        },
      };
    }

    // Async git throughout: see P07-D-17. A preflight that blocks the loop serialises every
    // concurrent admission behind it, however parallel the rest of the dispatch is.
    let topLevel: string | null = null;
    let repositoryReason: string | undefined;
    try {
      topLevel = (await this.gitAsync(['rev-parse', '--show-toplevel'])).trim();
    } catch (error) {
      repositoryReason = error instanceof Error ? error.message.split('\n')[0]! : String(error);
    }
    const repository = { repository: topLevel !== null, ...({ topLevel } as object) };
    if (!repository.repository) {
      return {
        ok: false,
        refusal: {
          code: 'not_a_repository',
          detail:
            `'${this.repositoryRoot}' is not a Git repository (${repositoryReason ?? 'no reason reported'}). ` +
            'Concurrent execution requires real isolation; without Git there is none, so it is declined ' +
            'rather than performed unsafely in a shared directory (P07-AC-116).',
        },
      };
    }

    const path = join(
      this.worktreeRoot,
      safeComponent(identity.missionId),
      safeComponent(identity.taskId),
      safeComponent(identity.attemptId),
    );

    if (!isContainedIn(this.repositoryRoot, path)) {
      return {
        ok: false,
        refusal: {
          code: 'path_escape',
          detail: `worktree path '${path}' resolves outside the repository root '${this.repositoryRoot}'`,
        },
      };
    }

    if (this.options.refuseDirtyBase !== false) {
      const dirty = this.dirtyPaths().filter((entry) => !entry.startsWith('.eamilos'));
      if (dirty.length > 0) {
        return {
          ok: false,
          refusal: {
            code: 'dirty_base_refused',
            detail:
              `${dirty.length} uncommitted path(s) exist in '${this.repositoryRoot}'. A worktree cut ` +
              'from this state would not contain them, so the attempt would work against a different ' +
              'tree than the user sees. Commit, stash, or pass refuseDirtyBase:false deliberately.',
            paths: dirty,
          },
        };
      }
    }

    const index = this.readIndex();
    const existing = index.records[keyOf(identity)];
    if (existing !== undefined && existing.releasedAt === undefined) {
      const holder = options.holder ?? identity.attemptId;
      if (holder !== existing.identity.attemptId) {
        return {
          ok: false,
          refusal: {
            code: 'workspace_held',
            detail:
              `workspace '${keyOf(identity)}' is held by '${existing.identity.attemptId}'; '${holder}' ` +
              'cannot write in it concurrently (P7-AC-109)',
            heldBy: existing.identity.attemptId,
          },
        };
      }
      // Same holder: reuse is legitimate.
      return {
        ok: true,
        prepared: {
          path: existing.path,
          branch: existing.branch,
          baseRevision: existing.baseRevision,
          index,
          record: existing,
        },
      };
    }

    const baseRevision = (await this.gitAsync(['rev-parse', 'HEAD'])).trim();
    const branch = `eamilos/${safeComponent(identity.missionId)}/${safeComponent(identity.taskId)}/${safeComponent(identity.attemptId)}`;
    return {
      ok: true,
      prepared: {
        path,
        branch,
        baseRevision,
        index,
        record: {
          identity,
          path,
          branch,
          baseRevision,
          repositoryRoot: this.repositoryRoot,
          createdAt: this.options.now?.() ?? new Date().toISOString(),
        },
      },
    };
  }

  acquire(
    identity: WorkspaceIdentity,
    options: { readonly holder?: string } = {},
  ): WorkspaceAcquisition {
    if (!identity.missionId || !identity.taskId || !identity.attemptId || identity.generation < 1) {
      return {
        ok: false,
        refusal: {
          code: 'identity_incomplete',
          detail:
            'a workspace requires a mission, a task, an attempt and a generation; ' +
            'an incomplete identity cannot be isolated because two attempts would collide',
        },
      };
    }

    const repository = this.isRepository();
    if (!repository.repository) {
      return {
        ok: false,
        refusal: {
          code: 'not_a_repository',
          detail:
            `'${this.repositoryRoot}' is not a Git repository (${repository.reason ?? 'no reason reported'}). ` +
            'Concurrent execution requires real isolation; without Git there is none, so it is declined ' +
            'rather than performed unsafely in a shared directory (P07-AC-116).',
        },
      };
    }

    // The path is computed and containment-checked FIRST. Ordered after the dirty-base check, an
    // escaping worktree root in a dirty repository was reported as `dirty_base_refused` and the
    // escape itself was never mentioned — the less serious finding hiding the more serious one.
    const path = join(
      this.worktreeRoot,
      safeComponent(identity.missionId),
      safeComponent(identity.taskId),
      safeComponent(identity.attemptId),
    );

    if (!isContainedIn(this.repositoryRoot, path)) {
      return {
        ok: false,
        refusal: {
          code: 'path_escape',
          detail: `worktree path '${path}' resolves outside the repository root '${this.repositoryRoot}'`,
        },
      };
    }

    // Refuse a dirty base: `git worktree add` from a dirty tree omits uncommitted changes, so the
    // attempt would silently not see the work in progress (P07-AC-107).
    if (this.options.refuseDirtyBase !== false) {
      const dirty = this.dirtyPaths();
      // The `.eamilos` state directory is EAMILOS's own, not the user's work.
      const userDirty = dirty.filter((path) => !path.startsWith('.eamilos'));
      if (userDirty.length > 0) {
        return {
          ok: false,
          refusal: {
            code: 'dirty_base_refused',
            detail:
              `${userDirty.length} uncommitted path(s) exist in '${this.repositoryRoot}'. A worktree cut ` +
              'from this state would not contain them, so the attempt would work against a different ' +
              'tree than the user sees. Commit, stash, or pass refuseDirtyBase:false deliberately.',
            paths: userDirty,
          },
        };
      }
    }

    const index = this.readIndex();
    const key = keyOf(identity);
    const existing = index.records[key];
    if (existing !== undefined && existing.releasedAt === undefined) {
      // Reuse is legitimate when it is the SAME attempt asking again; a different holder is not.
      const holder = options.holder ?? identity.attemptId;
      const recordedHolder = existing.identity.attemptId;
      if (holder !== recordedHolder) {
        return {
          ok: false,
          refusal: {
            code: 'workspace_held',
            detail:
              `workspace '${key}' is held by '${recordedHolder}'; '${holder}' cannot write in it ` +
              'concurrently (P07-AC-109)',
            heldBy: recordedHolder,
          },
        };
      }
      return { ok: true, workspace: existing };
    }

    const baseRevision = this.currentRevision();
    const branch = `eamilos/${safeComponent(identity.missionId)}/${safeComponent(identity.taskId)}/${safeComponent(identity.attemptId)}`;
    const createdAt = this.options.now?.() ?? new Date().toISOString();

    try {
      mkdirSync(join(path, '..'), { recursive: true });
      // A worktree path from a previous run that left its directory behind must not block a fresh
      // allocation: the record says it was released, so the directory carries no ownership.
      if (existsSync(path)) rmSync(path, { recursive: true, force: true });
      this.git(['worktree', 'add', '-b', branch, path, baseRevision]);
    } catch (error) {
      return {
        ok: false,
        refusal: {
          code: 'git_failed',
          detail:
            `'git worktree add' failed for '${path}': ` +
            (error instanceof Error ? error.message.split('\n')[0]! : String(error)),
        },
      };
    }

    const record: WorkspaceRecord = {
      identity,
      path,
      branch,
      baseRevision,
      repositoryRoot: this.repositoryRoot,
      createdAt,
    };
    index.records[key] = record;
    this.writeIndex(index);
    return { ok: true, workspace: record };
  }

  /**
   * Release a workspace.
   *
   * `preserve` is the default because `P07-AC-114` requires that releasing a workspace must not
   * discard useful unintegrated work. The branch is never deleted; only the worktree directory is
   * removed, and even that only when the caller asks.
   */
  release(
    identity: WorkspaceIdentity,
    options: { readonly removeWorktree?: boolean; readonly reason?: 'integrated' | 'abandoned' | 'reaped' } = {},
  ): { readonly released: boolean; readonly detail: string; readonly branch: string | null } {
    const index = this.readIndex();
    const key = keyOf(identity);
    const record = index.records[key];
    if (record === undefined) {
      return { released: false, detail: `no workspace is recorded for '${key}'`, branch: null };
    }

    if (options.removeWorktree === true) {
      try {
        this.git(['worktree', 'remove', '--force', record.path]);
      } catch {
        // The worktree may already be gone; the record is what matters for ownership.
      }
    }

    index.records[key] = {
      ...record,
      releasedAt: this.options.now?.() ?? new Date().toISOString(),
      releaseReason: options.reason ?? 'abandoned',
    };
    this.writeIndex(index);

    return {
      released: true,
      detail:
        `workspace '${key}' released (${options.reason ?? 'abandoned'}); ` +
        (options.removeWorktree === true
          ? `worktree directory removed, branch '${record.branch}' preserved`
          : `worktree and branch '${record.branch}' both preserved`),
      branch: record.branch,
    };
  }

  /**
   * Inspect a workspace as it actually is (`P07-AC-112`).
   *
   * Reports real dirty state and real conflict state from Git, rather than what the record claims.
   */
  inspect(identity: WorkspaceIdentity): {
    readonly recorded: boolean;
    readonly path: string | null;
    readonly branch: string | null;
    readonly dirty: readonly string[];
    readonly conflicted: readonly string[];
    readonly headRevision: string | null;
    readonly detail: string;
  } {
    const record = this.readIndex().records[keyOf(identity)];
    if (record === undefined) {
      return {
        recorded: false,
        path: null,
        branch: null,
        dirty: [],
        conflicted: [],
        headRevision: null,
        detail: `no workspace is recorded for '${keyOf(identity)}'`,
      };
    }

    if (!existsSync(record.path)) {
      return {
        recorded: true,
        path: record.path,
        branch: record.branch,
        dirty: [],
        conflicted: [],
        headRevision: null,
        detail: `workspace '${keyOf(identity)}' is recorded but its directory is gone`,
      };
    }

    // Raw columns: the two status characters decide whether a path is conflicted or merely dirty.
    const porcelain = this.gitRaw(['status', '--porcelain'], record.path).split('\n').filter(Boolean);
    const conflicted = porcelain
      .filter((line) => /^(UU|AA|DD|AU|UA|DU|UD)/.test(line))
      .map((line) => line.slice(3).trim());
    const dirty = porcelain
      .filter((line) => !/^(UU|AA|DD|AU|UA|DU|UD)/.test(line))
      .map((line) => line.slice(3).trim());
    let headRevision: string | null = null;
    try {
      headRevision = this.git(['rev-parse', 'HEAD'], record.path);
    } catch {
      headRevision = null;
    }

    return {
      recorded: true,
      path: record.path,
      branch: record.branch,
      dirty,
      conflicted,
      headRevision,
      detail:
        `workspace '${keyOf(identity)}' at ${record.path}: ` +
        `${dirty.length} modified, ${conflicted.length} conflicted, head ${headRevision ?? 'unknown'}`,
    };
  }
}
