import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, renameSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as module from './WorkspaceReconciliation.js';
import {
  assertWithinWorkspace,
  blocksContinuation,
  captureWorkspaceState,
  detectDivergence,
  parsePorcelainZ,
  staleEvidence,
  type WorkspaceState,
} from './WorkspaceReconciliation.js';

/**
 * CP-06 — workspace and Git reconciliation (MD-005 §Y.6).
 *
 * These tests use **real git repositories** created in a temporary directory. A mock would let a
 * wrong porcelain parser pass — the point of `P05-AC-083`/`-084`/`-085` is that the actual index,
 * worktree and untracked set are represented, which no stub can establish.
 */

const NOW = '2026-12-10T09:00:00.000Z';
const created: string[] = [];

function gitIn(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

interface Repo {
  root: string;
  write(path: string, content: string): void;
  commitAll(message: string): string;
}

function makeRepo(name = 'ws'): Repo {
  const root = mkdtempSync(join(tmpdir(), `eamilos-cp06-${name}-`));
  created.push(root);
  gitIn(root, ['init', '-q', '-b', 'main']);
  gitIn(root, ['config', 'user.email', 'test@eamilos.local']);
  gitIn(root, ['config', 'user.name', 'Test']);
  gitIn(root, ['config', 'commit.gpgsign', 'false']);
  return {
    root,
    write(path: string, content: string) {
      const absolute = join(root, path);
      mkdirSync(join(absolute, '..'), { recursive: true });
      writeFileSync(absolute, content);
    },
    commitAll(message: string) {
      gitIn(root, ['add', '-A']);
      gitIn(root, ['commit', '-q', '-m', message]);
      return gitIn(root, ['rev-parse', 'HEAD']).trim();
    },
  };
}

afterEach(() => {
  while (created.length > 0) {
    const dir = created.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('CP-06 — workspace and Git reconciliation', () => {
  it('P05-AC-078/P05-AC-079/P05-AC-080/P05-AC-081/P05-AC-082: workspace, repository, worktree, branch and HEAD identity are captured from the actual repository', () => {
    const repo = makeRepo();
    repo.write('README.md', '# hello\n');
    const head = repo.commitAll('initial');

    const state = captureWorkspaceState({ now: NOW, root: repo.root });

    // Canonical form: macOS exposes /var as /private/var and Git reports the canonical path.
    const canonicalRoot = realpathSync.native(resolve(repo.root));
    expect(state.identity.workspaceId).toBe(canonicalRoot);
    expect(state.identity.isRepository).toBe(true);
    expect(state.identity.repositoryRoot).toBe(canonicalRoot);
    expect(state.identity.worktree).toBe(canonicalRoot);
    expect(state.git.branch).toBe('main');
    expect(state.git.detached).toBe(false);
    expect(state.git.commit).toBe(head);
    expect(state.cleanliness).toBe('clean');
    expect(state.gaps).toEqual([]);
  });

  it('P05-AC-081/P05-AC-082: a detached HEAD has no branch, and the gap is recorded rather than the commit being reused as a branch name', () => {
    const repo = makeRepo('detached');
    repo.write('a.txt', 'a\n');
    const head = repo.commitAll('c1');
    gitIn(repo.root, ['checkout', '-q', '--detach', head]);

    const state = captureWorkspaceState({ now: NOW, root: repo.root });

    expect(state.git.detached).toBe(true);
    expect(state.git.branch).toBeNull();
    expect(state.git.commit).toBe(head);
    expect(state.gaps.join(' ')).toContain('detached');
  });

  it('P05-AC-083/P05-AC-084/P05-AC-085: staged, unstaged and untracked changes are represented separately and correctly classified', () => {
    const repo = makeRepo('changes');
    repo.write('tracked.txt', 'original\n');
    repo.write('staged.txt', 'original\n');
    repo.commitAll('base');

    repo.write('tracked.txt', 'modified but not staged\n');   // unstaged
    repo.write('staged.txt', 'staged content\n');              // staged
    gitIn(repo.root, ['add', 'staged.txt']);
    repo.write('untracked.txt', 'new file\n');                 // untracked

    const state = captureWorkspaceState({ now: NOW, root: repo.root });

    expect(state.unstaged.map((c) => c.path)).toEqual(['tracked.txt']);
    expect(state.staged.map((c) => c.path)).toEqual(['staged.txt']);
    expect(state.untracked.map((c) => c.path)).toEqual(['untracked.txt']);
    expect(state.cleanliness).toBe('dirty');
    expect(state.untracked[0]?.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('P05-AC-086: a real merge conflict is detected and reported as a blocker', () => {
    const repo = makeRepo('conflict');
    repo.write('shared.txt', 'base\n');
    repo.commitAll('base');
    gitIn(repo.root, ['checkout', '-q', '-b', 'side']);
    repo.write('shared.txt', 'side change\n');
    repo.commitAll('side');
    gitIn(repo.root, ['checkout', '-q', 'main']);
    repo.write('shared.txt', 'main change\n');
    repo.commitAll('main change');

    let mergeFailed = false;
    try {
      gitIn(repo.root, ['merge', '-q', 'side']);
    } catch {
      mergeFailed = true;
    }
    expect(mergeFailed).toBe(true);

    const state = captureWorkspaceState({ now: NOW, root: repo.root });

    expect(state.conflicted.map((c) => c.path)).toEqual(['shared.txt']);
    expect(state.gaps.join(' ')).toContain('conflicted');

    const checkpoint: WorkspaceState = { ...state, conflicted: [], cleanliness: 'clean' };
    const divergences = detectDivergence(checkpoint, state);
    expect(divergences.some((d) => d.kind === 'conflict_appeared' && d.severity === 'blocking')).toBe(true);
    expect(blocksContinuation(divergences)).toBe(true);
  });

  it('P05-AC-087/P05-AC-094: a moved HEAD, branch or worktree is detected as an unexpected change and blocks continuation', () => {
    const repo = makeRepo('moved');
    repo.write('a.txt', 'a\n');
    const before = repo.commitAll('first');
    const checkpoint = captureWorkspaceState({ now: NOW, root: repo.root });

    repo.write('a.txt', 'a2\n');
    const after = repo.commitAll('second');
    const current = captureWorkspaceState({ now: NOW, root: repo.root });

    const divergences = detectDivergence(checkpoint, current);
    expect(current.git.commit).not.toBe(before);
    expect(current.git.commit).toBe(after);
    expect(divergences.some((d) => d.kind === 'commit_changed' && d.severity === 'blocking')).toBe(true);
    expect(blocksContinuation(divergences)).toBe(true);
  });

  it('P05-AC-087: a file whose content changed without a new commit is reported, using the captured content hash', () => {
    const repo = makeRepo('dirty');
    repo.write('work.txt', 'v1\n');
    repo.commitAll('base');
    repo.write('work.txt', 'v1 plus uncommitted\n');

    const checkpoint = captureWorkspaceState({ now: NOW, root: repo.root });
    repo.write('work.txt', 'v1 plus different uncommitted\n');
    const current = captureWorkspaceState({ now: NOW, root: repo.root });

    const divergences = detectDivergence(checkpoint, current);
    expect(divergences.some((d) => d.kind === 'file_changed' && d.detail.includes('work.txt'))).toBe(true);
    // Content drift on top of an unchanged commit is informative, not fatal.
    expect(blocksContinuation(divergences)).toBe(false);
    expect(divergences.some((d) => d.kind === 'dirty_at_checkpoint' && d.severity === 'informational')).toBe(true);
  });

  it('P05-AC-088/P05-AC-089: user and partial-attempt modifications are recorded, and a path leaving the workspace is refused before any write', () => {
    const repo = makeRepo('preserve');
    repo.write('user.txt', 'the user was editing this\n');
    repo.commitAll('base');
    repo.write('user.txt', 'the user has more edits\n');
    repo.write('attempt.txt', 'a partial attempt left this\n');

    const state = captureWorkspaceState({ now: NOW, root: repo.root });

    const paths = [...state.unstaged, ...state.untracked].map((c) => c.path);
    expect(paths).toContain('user.txt');
    expect(paths).toContain('attempt.txt');

    expect(assertWithinWorkspace(repo.root, 'src/inside.ts')).toBe(join(resolve(repo.root), 'src/inside.ts'));
    expect(() => assertWithinWorkspace(repo.root, '../escape.ts')).toThrow(/outside the workspace/);
    expect(() => assertWithinWorkspace(repo.root, '/etc/passwd')).toThrow(/outside the workspace/);
  });

  it('P05-AC-090: the module provides no destructive Git recovery — the prohibition is structural, not a convention', () => {
    const destructive = [
      'resetHard', 'reset', 'clean', 'discard', 'revert', 'forceCheckout',
      'deleteBranch', 'stash', 'stashPop', 'checkoutFile', 'restore',
    ];
    const exported = Object.keys(module);
    for (const name of destructive) {
      expect(exported).not.toContain(name);
    }
    // Only read/capture/compare functions are exported for git interaction.
    expect(exported.sort()).toEqual([
      'FileChangeSchema',
      'GitStateSchema',
      'WorkspaceIdentitySchema',
      'WorkspaceStateSchema',
      'assertWithinWorkspace',
      'blocksContinuation',
      'captureWorkspaceState',
      'detectDivergence',
      'parsePorcelainZ',
      'staleEvidence',
    ]);
  });

  it('P05-AC-091: a non-Git workspace is supported, with git state explicitly absent rather than fabricated', () => {
    const dir = mkdtempSync(join(tmpdir(), 'eamilos-cp06-norepo-'));
    created.push(dir);
    writeFileSync(join(dir, 'file.txt'), 'content\n');

    const state = captureWorkspaceState({ now: NOW, root: dir });

    expect(state.identity.isRepository).toBe(false);
    expect(state.identity.repositoryRoot).toBeUndefined();
    expect(state.git.commit).toBeNull();
    expect(state.git.branch).toBeNull();
    expect(state.git.repositoryRoot).toBeNull();
    // The critical assertion: not a repository does not mean clean.
    expect(state.cleanliness).toBe('unknown');
    expect(state.gaps.join(' ')).toContain('not a git repository');
  });

  it('P05-AC-091: an unknown cleanliness never lets a caller believe the tree is clean', () => {
    const dir = mkdtempSync(join(tmpdir(), 'eamilos-cp06-unknown-'));
    created.push(dir);
    const unknown = captureWorkspaceState({ now: NOW, root: dir });

    const other = captureWorkspaceState({ now: NOW, root: dir });
    const divergences = detectDivergence(unknown, other);
    expect(divergences).toHaveLength(1);
    expect(divergences[0]?.kind).toBe('cleanliness_unknown');
    expect(blocksContinuation(divergences)).toBe(true);
  });

  it('P05-AC-092: stale validation evidence is detected for the three distinct reasons it goes stale', () => {
    const repo = makeRepo('stale');
    repo.write('a.txt', 'a\n');
    const head = repo.commitAll('base');

    const clean = captureWorkspaceState({ now: NOW, root: repo.root });
    expect(staleEvidence([{ id: 'v1', check: 'build', outcome: 'pass', commit: head }], clean)).toEqual([]);

    // 1. Evidence about a different commit.
    const wrongCommit = staleEvidence([{ id: 'v1', check: 'build', outcome: 'pass', commit: '0'.repeat(40) }], clean);
    expect(wrongCommit).toHaveLength(1);
    expect(wrongCommit[0]?.reason).toContain('is at');

    // 2. Evidence about this commit, but the bytes on disk have since changed.
    repo.write('a.txt', 'changed after validation\n');
    const dirty = captureWorkspaceState({ now: NOW, root: repo.root });
    const moved = staleEvidence([{ id: 'v1', check: 'build', outcome: 'pass', commit: head }], dirty);
    expect(moved[0]?.reason).toContain('uncommitted changes');

    // 3. A check that never ran.
    expect(staleEvidence([{ id: 'v9', check: 'tests', outcome: 'not_run' }], clean)[0]?.reason).toContain('did not run');
  });

  it('P05-AC-093: an unknown workspace state blocks continuation, so unsafe conditions cannot be resumed past', () => {
    const dir = mkdtempSync(join(tmpdir(), 'eamilos-cp06-block-'));
    created.push(dir);
    const state = captureWorkspaceState({ now: NOW, root: dir });

    expect(state.cleanliness).toBe('unknown');
    expect(blocksContinuation([{ kind: 'cleanliness_unknown', severity: 'blocking', detail: 'x' }])).toBe(true);
    expect(blocksContinuation([])).toBe(false);
    expect(blocksContinuation([{ kind: 'became_dirty', severity: 'informational', detail: 'x' }])).toBe(false);
  });

  it.skipIf(process.platform === 'win32')(
    'porcelain parsing is newline-safe: a path containing a newline is captured intact, not split into two changes',
    () => {
    const repo = makeRepo('newline');
    repo.write('base.txt', 'x\n');
    repo.commitAll('base');
    const awkward = 'weird\nname.txt';
    writeFileSync(join(repo.root, awkward), 'content\n');

    const state = captureWorkspaceState({ now: NOW, root: repo.root });

    expect(state.untracked.map((c) => c.path)).toEqual([awkward]);
    // A line-splitting parser would have produced an entry for 'name.txt' as well.
    expect(state.untracked.some((c) => c.path === 'name.txt')).toBe(false);
  });

  it('porcelain parsing handles renames, which consume the following NUL field', () => {
    const repo = makeRepo('rename');
    repo.write('old.txt', 'content\n');
    repo.commitAll('base');
    renameSync(join(repo.root, 'old.txt'), join(repo.root, 'new.txt'));
    gitIn(repo.root, ['add', '-A']);

    const state = captureWorkspaceState({ now: NOW, root: repo.root });

    expect(state.staged.map((c) => c.path)).toEqual(['new.txt']);
    expect(state.staged[0]?.status.startsWith('R')).toBe(true);
  });

  it('parsePorcelainZ reads the status pair from the raw entry rather than assuming a prefix', () => {
    expect(parsePorcelainZ('MM file.txt\0')).toEqual([{ path: 'file.txt', status: 'MM', index: 'M', worktree: 'M' }]);
    expect(parsePorcelainZ('?? new.txt\0')).toEqual([{ path: 'new.txt', status: '??', index: '?', worktree: '?' }]);
    expect(parsePorcelainZ('')).toEqual([]);
  });
});
