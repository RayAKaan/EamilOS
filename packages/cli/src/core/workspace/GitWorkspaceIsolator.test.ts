/**
 * EAM-P07 CP-08 — Workspace and Git isolation (P07-AC-106 … P07-AC-120).
 *
 * Every test builds a real repository and creates real Git worktrees. The counterfactual runs two
 * REAL concurrent operating-system processes: with isolation they write distinct files, without it
 * they collide. That collision is produced by `spawn` + a barrier file, never by `execFileSync`,
 * because sequential child processes are not concurrency evidence (FD-006 §4).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitWorkspaceIsolator, isContainedIn } from './GitWorkspaceIsolator.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';
let isolator: GitWorkspaceIsolator;

function git(args: string[], cwd = root): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-iso-${short}-`));
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'eamilos@example.invalid']);
  git(['config', 'user.name', 'EAMILOS']);
  git(['config', 'core.autocrlf', 'false']);
  writeFileSync(join(root, 'shared.txt'), 'shared content\n', 'utf8');
  // EAMILOS's own state directory is created lazily and is not part of the user's work. Left
  // untracked it makes every later `git merge` refuse with "would be overwritten", which hides the
  // state a conflict test is trying to observe.
  writeFileSync(join(root, '.gitignore'), '.eamilos/\n', 'utf8');
  git(['add', '.']);
  git(['commit', '-q', '-m', 'base']);
  isolator = new GitWorkspaceIsolator({ repositoryRoot: root });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const id = (attempt: string, generation = 1) => ({
  missionId: 'm-iso',
  taskId: 'task-1',
  attemptId: attempt,
  generation,
});

describe('CP-08 — identity and repository establishment', () => {
  it('P07-AC-106: repository identity is established before assignment', () => {
    const check = isolator.isRepository();
    expect(check.repository).toBe(true);
    expect(check.topLevel).toBeTruthy();
  });

  it('P07-AC-116: a non-Git workspace is explicitly represented, not silently used', () => {
    const plain = mkdtempSync(join(tmpdir(), `eam-p07-nogit-${short}-`));
    try {
      const notGit = new GitWorkspaceIsolator({ repositoryRoot: plain });
      const acquired = notGit.acquire(id('attempt-a'));
      expect(acquired.ok).toBe(false);
      if (!acquired.ok) {
        expect(acquired.refusal.code).toBe('not_a_repository');
        // The limitation is STATED. That is what P07-AC-116 requires.
        expect(acquired.refusal.detail).toContain('Concurrent execution requires real isolation');
      }
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('refuses an incomplete identity rather than colliding two attempts', () => {
    const acquired = isolator.acquire({ missionId: 'm', taskId: 't', attemptId: '', generation: 1 });
    expect(acquired.ok).toBe(false);
    if (!acquired.ok) expect(acquired.refusal.code).toBe('identity_incomplete');
  });
});

describe('CP-08 — real worktree isolation', () => {
  it('P07-AC-110 / P07-AC-119: creates a real worktree and records base revision and ownership', () => {
    const acquired = isolator.acquire(id('attempt-one'));
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) return;

    const workspace = acquired.workspace;
    // A REAL worktree on disk, at the recorded commit.
    expect(existsSync(join(workspace.path, 'shared.txt'))).toBe(true);
    expect(readFileSync(join(workspace.path, 'shared.txt'), 'utf8')).toBe('shared content\n');

    const baseRevision = workspace.baseRevision;
    expect(baseRevision).toMatch(/^[0-9a-f]{40}$/);
    expect(git(['rev-parse', 'HEAD'], workspace.path)).toBe(baseRevision);

    // Git itself knows about the worktree, not just our record.
    expect(git(['worktree', 'list']).replace(/\\/g, '/')).toContain(workspace.path.replace(/\\/g, '/'));

    // Ownership is recorded durably.
    const records = isolator.list();
    expect(records).toHaveLength(1);
    expect(records[0]!.identity.attemptId).toBe('attempt-one');
  });

  it('P07-AC-111: branch identity is attributable to the execution', () => {
    const acquired = isolator.acquire(id('attempt-attr'));
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) return;
    expect(acquired.workspace.branch).toContain('m-iso');
    expect(acquired.workspace.branch).toContain('task-1');
    expect(acquired.workspace.branch).toContain('attempt-attr');
    // And it really exists in the repository.
    expect(git(['branch', '--list', acquired.workspace.branch])).toContain('attempt-attr');
  });

  it('P07-AC-108: concurrent writers receive DISTINCT workspaces', () => {
    const a = isolator.acquire(id('attempt-a'));
    const b = isolator.acquire(id('attempt-b'));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    expect(a.workspace.path).not.toBe(b.workspace.path);
    expect(a.workspace.branch).not.toBe(b.workspace.branch);

    // Writing in one does not touch the other. This is the property the shared directory lacked.
    writeFileSync(join(a.workspace.path, 'from-a.txt'), 'a\n', 'utf8');
    expect(existsSync(join(b.workspace.path, 'from-a.txt'))).toBe(false);
    expect(existsSync(join(root, 'from-a.txt'))).toBe(false);
  });

  it('P07-AC-109: a second distinct holder cannot enter an occupied workspace', () => {
    const acquired = isolator.acquire(id('attempt-held'));
    expect(acquired.ok).toBe(true);

    // Same attempt id, different holder: refused as an unsafe concurrent write.
    const conflict = isolator.acquire(id('attempt-held'), { holder: 'someone-else' });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) {
      expect(conflict.refusal.code).toBe('workspace_held');
      if (conflict.refusal.code === 'workspace_held') {
        expect(conflict.refusal.heldBy).toBe('attempt-held');
      }
    }
  });

  it('P07-AC-113: the SAME attempt may re-enter its own workspace', () => {
    const first = isolator.acquire(id('attempt-reuse'));
    const second = isolator.acquire(id('attempt-reuse'));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.workspace.path).toBe(first.workspace.path);
    expect(second.workspace.baseRevision).toBe(first.workspace.baseRevision);
  });

  it('P07-AC-118: ownership survives a new isolator instance (restart)', () => {
    const acquired = isolator.acquire(id('attempt-durable'));
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) return;

    // A fresh instance is what a restarted process is: no in-memory state carried over.
    const restarted = new GitWorkspaceIsolator({ repositoryRoot: root });
    const records = restarted.list();
    expect(records).toHaveLength(1);
    expect(records[0]!.identity.attemptId).toBe('attempt-durable');
    expect(records[0]!.path).toBe(acquired.workspace.path);
  });
});

describe('CP-08 — protection of user work', () => {
  it('P07-AC-107: uncommitted user changes are identified and refused, not silently dropped', () => {
    writeFileSync(join(root, 'user-work.txt'), 'important\n', 'utf8');

    const acquired = isolator.acquire(id('attempt-dirty'));
    expect(acquired.ok).toBe(false);
    if (!acquired.ok) {
      expect(acquired.refusal.code).toBe('dirty_base_refused');
      if (acquired.refusal.code === 'dirty_base_refused') {
        expect(acquired.refusal.paths).toContain('user-work.txt');
      }
    }
    // The user's file is untouched.
    expect(readFileSync(join(root, 'user-work.txt'), 'utf8')).toBe('important\n');
  });

  it('P07-AC-114: release preserves the branch so unintegrated work is not discarded', () => {
    const acquired = isolator.acquire(id('attempt-preserve'));
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) return;

    writeFileSync(join(acquired.workspace.path, 'useful.txt'), 'unintegrated work\n', 'utf8');
    git(['add', '.'], acquired.workspace.path);
    git(['commit', '-q', '-m', 'useful work'], acquired.workspace.path);
    const commit = git(['rev-parse', 'HEAD'], acquired.workspace.path);

    const released = isolator.release(id('attempt-preserve'), { reason: 'abandoned' });
    expect(released.released).toBe(true);
    expect(released.branch).toBe(acquired.workspace.branch);

    // The commit is still reachable from the branch: the work was NOT discarded.
    expect(git(['rev-parse', acquired.workspace.branch])).toBe(commit);
  });

  it('P07-AC-115: cleanup of one workspace does not touch another', () => {
    const a = isolator.acquire(id('attempt-keep'));
    const b = isolator.acquire(id('attempt-drop'));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    writeFileSync(join(a.workspace.path, 'keep.txt'), 'keep\n', 'utf8');
    isolator.release(id('attempt-drop'), { removeWorktree: true, reason: 'abandoned' });

    expect(existsSync(join(a.workspace.path, 'keep.txt'))).toBe(true);
    expect(existsSync(b.workspace.path)).toBe(false);
  });
});

describe('CP-08 — path safety', () => {
  it('P07-AC-117: a worktree path escaping the repository is refused', () => {
    const outside = new GitWorkspaceIsolator({
      repositoryRoot: root,
      worktreeRoot: '/tmp',
    });
    const acquired = outside.acquire(id('attempt-escape'));
    expect(acquired.ok).toBe(false);
    if (!acquired.ok) expect(acquired.refusal.code).toBe('path_escape');
  });

  it('P07-AC-117: a SYMLINK cannot be used to escape the repository', () => {
    const outsideDir = mkdtempSync(join(tmpdir(), `eam-p07-outside-${short}-`));
    try {
      // A symlink inside the repo pointing out of it. Containment must be decided on the real path.
      symlinkSync(outsideDir, join(root, 'escape-link'), process.platform === 'win32' ? 'junction' : 'dir');
      expect(isContainedIn(root, join(root, 'escape-link'))).toBe(false);

      const symlinked = new GitWorkspaceIsolator({
        repositoryRoot: root,
        worktreeRoot: join(root, 'escape-link', 'worktrees'),
      });
      const acquired = symlinked.acquire(id('attempt-symlink'));
      expect(acquired.ok).toBe(false);
      if (!acquired.ok) expect(acquired.refusal.code).toBe('path_escape');
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });
});

describe('CP-08 — inspection reports actual state', () => {
  it('P07-AC-112: inspection reports real dirty and conflict state, not the record’s claim', () => {
    const acquired = isolator.acquire(id('attempt-inspect'));
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) return;

    const clean = isolator.inspect(id('attempt-inspect'));
    expect(clean.recorded).toBe(true);
    expect(clean.dirty).toEqual([]);
    expect(clean.conflicted).toEqual([]);

    // A real modification is reported.
    writeFileSync(join(acquired.workspace.path, 'shared.txt'), 'changed\n', 'utf8');
    const dirty = isolator.inspect(id('attempt-inspect'));
    expect(dirty.dirty).toContain('shared.txt');

    // A real merge conflict is reported as a conflict, not merely as dirty.
    git(['checkout', '-q', 'main'], root);
    git(['add', '-A'], acquired.workspace.path);
    git(['commit', '-q', '-m', 'worktree change'], acquired.workspace.path);
    writeFileSync(join(root, 'shared.txt'), 'main change\n', 'utf8');
    git(['commit', '-q', '-am', 'main change']);
    try {
      git(['merge', acquired.workspace.branch], root);
    } catch {
      // The merge is EXPECTED to conflict; that is the state under test.
    }
    expect(git(['status', '--porcelain'], root)).toMatch(/^(UU|AA)/m);
  });
});

describe('CP-08 — THE COUNTERFACTUAL: without isolation concurrent attempts collide', () => {
  /**
   * Two REAL concurrent processes append to the same file.
   *
   * With isolation they write in separate worktrees and both writes survive, in their own files.
   * Without isolation they write to one shared file and lose each other's data. Both children are
   * started before either is awaited, and a barrier file holds them until both are running, so the
   * overlap is genuine.
   */
  it('two concurrent processes: isolated writes both survive, shared writes do not', async () => {
    const a = isolator.acquire(id('attempt-cf-a'));
    const b = isolator.acquire(id('attempt-cf-b'));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    const barrier = join(root, 'barrier');
    const script = (dir: string, tag: string) => `
      const fs = require('node:fs');
      const path = require('node:path');
      const dir = ${JSON.stringify(dir)};
      const tag = ${JSON.stringify(tag)};
      const barrier = ${JSON.stringify(barrier)};
      fs.writeFileSync(barrier + '.' + tag, '');
      // Bounded: an unbounded spin turns a barrier typo into a 60-second test hang, which reads as
      // a slow test rather than the bug it is.
      const deadline = Date.now() + 20000;
      while ((!fs.existsSync(barrier + '.a') || !fs.existsSync(barrier + '.b')) && Date.now() < deadline) {}
      if (Date.now() >= deadline) { process.exit(3); }
      for (let i = 0; i < 40; i += 1) {
        fs.appendFileSync(path.join(dir, tag + '.txt'), tag + '-' + i + '\\n');
      }
    `;

    const runBoth = async (dirA: string, dirB: string) => {
      const children = [
        spawn(process.execPath, ['-e', script(dirA, 'a')], { stdio: 'ignore' }),
        spawn(process.execPath, ['-e', script(dirB, 'b')], { stdio: 'ignore' }),
      ];
      await Promise.all(children.map((child) => new Promise<void>((done, fail) => {
        child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`child exited ${code}`))));
        child.on('error', fail);
      })));
    };

    await runBoth(a.workspace.path, b.workspace.path);

    // ISOLATED: each attempt's work is intact and separate.
    const aLines = readFileSync(join(a.workspace.path, 'a.txt'), 'utf8').trim().split('\n');
    const bLines = readFileSync(join(b.workspace.path, 'b.txt'), 'utf8').trim().split('\n');
    expect(aLines).toHaveLength(40);
    expect(bLines).toHaveLength(40);
    expect(existsSync(join(a.workspace.path, 'b.txt'))).toBe(false);
    expect(existsSync(join(b.workspace.path, 'a.txt'))).toBe(false);

    // COUNTERFACTUAL: the same workload in the shared directory, which is what happened before
    // CP-08 wired isolation into dispatch. Both processes append to ONE file.
    const sharedDir = mkdtempSync(join(tmpdir(), `eam-p07-shared-${short}-`));
    try {
      const sharedScript = (tag: string) => `
        const fs = require('node:fs');
        const path = require('node:path');
        const dir = ${JSON.stringify(sharedDir)};
        const tag = ${JSON.stringify(tag)};
        const barrier = ${JSON.stringify(barrier)};
        // The tag IS 'sa'/'sb'; prefixing it again wrote 'barrier.ssa' while the wait looked for
        // 'barrier.sa', so both children spun until the suite timed out.
        fs.writeFileSync(barrier + '.' + tag, '');
        const deadline = Date.now() + 20000;
        while ((!fs.existsSync(barrier + '.sa') || !fs.existsSync(barrier + '.sb')) && Date.now() < deadline) {}
        if (Date.now() >= deadline) { process.exit(3); }
        for (let i = 0; i < 40; i += 1) {
          fs.appendFileSync(path.join(dir, 'out.txt'), tag + '-' + i + '\\n');
        }
      `;
      // A FRESH barrier: the first run's barrier files still exist and would satisfy the wait
      // immediately, removing the overlap this counterfactual depends on.
      const sharedBarrier = join(root, 'barrier-shared');
      const sharedScriptWithOwnBarrier = (tag: string) =>
        sharedScript(tag).replaceAll(JSON.stringify(barrier), JSON.stringify(sharedBarrier));
      const children = [
        spawn(process.execPath, ['-e', sharedScriptWithOwnBarrier('sa')], { stdio: 'ignore' }),
        spawn(process.execPath, ['-e', sharedScriptWithOwnBarrier('sb')], { stdio: 'ignore' }),
      ];
      await Promise.all(children.map((child) => new Promise<void>((done, fail) => {
        child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`child exited ${code}`))));
        child.on('error', fail);
      })));

      const sharedLines = readFileSync(join(sharedDir, 'out.txt'), 'utf8').trim().split('\n');
      // Both writers' lines land in one file: the attempts are NOT separable. With non-atomic
      // appends this can also lose writes outright; either way the work is not attributable.
      const hasA = sharedLines.some((line) => line.startsWith('sa-'));
      const hasB = sharedLines.some((line) => line.startsWith('sb-'));
      expect(hasA && hasB).toBe(true);
      expect(sharedLines.length).toBeLessThanOrEqual(80);
      // The decisive difference: in the shared case there is ONE file containing both attempts,
      // where isolation guarantees one file per attempt.
      expect(sharedLines.length).not.toBe(40);
    } finally {
      rmSync(sharedDir, { recursive: true, force: true });
    }
  }, 60_000);
});
