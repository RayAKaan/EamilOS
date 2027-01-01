/**
 * EAM-P07 CP-17 — artifact admission and integration.
 *
 * ## Real Git, real merges
 *
 * Every test that asserts something about integration builds an actual repository, cuts an actual
 * branch, makes an actual commit and performs an actual `git merge`. A mocked integrator would prove
 * only that this module calls a function.
 *
 * ## What is under test
 *
 * The two failures that matter here are a **stale changeset becoming authoritative** and a
 * **verification that ran against the candidate instead of the merged result**. The second is
 * asserted structurally: the verifier records the revision it was given, and the test compares it to
 * the merge commit — a verifier reading the candidate tree cannot match it.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  admitArtifact,
  admitChangeset,
  inspectAndAdmit,
  integrateAndVerify,
  isAncestor,
  materializeArtifactContent,
  sha256OfFile,
} from './ArtifactAdmission.js';
import type { Changeset } from './ChangesetIntegration.js';

// Real repositories, branches and merges per case. The 5s default was bounding Git startup under
// load rather than the admission decision under test.
vi.setConfig({ testTimeout: 30_000 });

const short = Math.random().toString(36).slice(2, 8);
let root = '';

function sh(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.invalid' },
  });
}

function commit(cwd: string, message: string): string {
  sh(cwd, ['add', '-A']);
  sh(cwd, ['commit', '-m', message]);
  return sh(cwd, ['rev-parse', 'HEAD']).trim();
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-cp17-${short}-`));
  sh(root, ['init', '-q', '-b', 'main']);
  writeFileSync(join(root, 'README.md'), 'base\n');
  commit(root, 'initial');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeChangeset(overrides: Partial<Changeset> = {}): Changeset {
  const base = sh(root, ['rev-parse', 'HEAD']).trim();
  return {
    attemptId: 'attempt-1',
    taskId: 'task-1',
    branch: 'main',
    baseRevision: base,
    headRevision: base,
    changes: [{ path: 'src/a.ts', status: 'A' }],
    unexpected: [],
    unfulfilled: [],
    dirty: false,
    ...overrides,
  } as Changeset;
}

const owns = () => ({ current: true, detail: 'holds its task' });

describe('CP-17 — artifacts are attributable and integrity-checked', () => {
  it('materializes digest-pinned bytes independently of subsequent source mutation or deletion', () => {
    const source = join(root, 'source.bin');
    const store = join(root, 'objects');
    writeFileSync(source, 'immutable payload');
    const digest = sha256OfFile(source);
    const materialized = materializeArtifactContent({ sourcePath: source, expectedSha256: digest, root: store });
    expect(materialized.sha256).toBe(digest);
    expect(materialized.bytes).toBe(Buffer.byteLength('immutable payload'));
    expect(sha256OfFile(materialized.path)).toBe(digest);
    writeFileSync(source, 'changed source');
    expect(sha256OfFile(materialized.path)).toBe(digest);
    rmSync(source);
    expect(sha256OfFile(materialized.path)).toBe(digest);
    expect(() => materializeArtifactContent({ sourcePath: join(root, 'missing'), expectedSha256: digest, root: store })).toThrow();
  });

  it('P07-AC-241/P07-AC-242: an admitted artifact names its task, attempt and mission', () => {
    const path = join(root, 'out.txt');
    writeFileSync(path, 'built\n');

    const outcome = admitArtifact({ path, taskId: 'task-1', attemptId: 'attempt-7', missionId: 'm-1' });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    expect(outcome.value.taskId).toBe('task-1');
    expect(outcome.value.attemptId).toBe('attempt-7');
    expect(outcome.value.missionId).toBe('m-1');
    expect(outcome.value.sha256).toBe(sha256OfFile(path));
  });

  it('P07-AC-241: an artifact offered with no attempt is refused, not admitted anonymously', () => {
    const path = join(root, 'out.txt');
    writeFileSync(path, 'built\n');
    const outcome = admitArtifact({ path, taskId: 'task-1', attemptId: '  ', missionId: 'm-1' });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('artifact_unattributed');
  });

  it('P07-AC-243: content that does not match the declared digest is refused', () => {
    const path = join(root, 'out.txt');
    writeFileSync(path, 'tampered\n');
    const outcome = admitArtifact({
      path,
      taskId: 'task-1',
      attemptId: 'attempt-7',
      missionId: 'm-1',
      // The digest of the content the producer believed it wrote.
      expectedSha256: '0'.repeat(64),
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('artifact_integrity_failed');
    if (outcome.refusal.code !== 'artifact_integrity_failed') throw new Error('unreachable');
    expect(outcome.refusal.actual).toBe(sha256OfFile(path));
  });

  it('P07-AC-243: a missing artifact is refused with its path', () => {
    const outcome = admitArtifact({
      path: join(root, 'never-written.txt'),
      taskId: 'task-1',
      attemptId: 'attempt-7',
      missionId: 'm-1',
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('artifact_missing');
  });
});

describe('CP-17 — changeset admission verifies identity, ownership and staleness', () => {
  it('P07-AC-244: a changeset from a different repository is refused as unrelated, not stale', () => {
    const outcome = admitChangeset({
      repositoryRoot: root,
      changeset: makeChangeset(),
      target: 'main',
      expectedRepositoryRoot: join(root, 'somewhere-else'),
      ownershipCurrent: owns,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('repository_mismatch');
  });

  it('P07-AC-245: a changeset whose attempt no longer owns its task is refused', () => {
    const outcome = admitChangeset({
      repositoryRoot: root,
      changeset: makeChangeset(),
      target: 'main',
      ownershipCurrent: () => ({ current: false, detail: 'the attempt was superseded by generation 3' }),
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('ownership_not_current');
    if (outcome.refusal.code !== 'ownership_not_current') throw new Error('unreachable');
    expect(outcome.refusal.detail).toContain('generation 3');
  });

  it('P07-AC-246: a changeset cut from a base the target has moved past is refused as stale', () => {
    const staleBase = sh(root, ['rev-parse', 'HEAD']).trim();

    // The target moves on.
    writeFileSync(join(root, 'other.txt'), 'moved on\n');
    commit(root, 'target moves on');

    const outcome = admitChangeset({
      repositoryRoot: root,
      changeset: makeChangeset({ baseRevision: staleBase }),
      target: 'main',
      ownershipCurrent: owns,
    });

    // The base IS still an ancestor here, so this one is legitimately acceptable...
    expect(outcome.ok).toBe(true);

    // ...whereas a base from a divergent history is not.
    sh(root, ['checkout', '-q', '-b', 'divergent']);
    writeFileSync(join(root, 'divergent.txt'), 'x\n');
    const divergentBase = commit(root, 'divergent');
    sh(root, ['checkout', '-q', 'main']);
    writeFileSync(join(root, 'more.txt'), 'y\n');
    commit(root, 'main moves independently');

    expect(isAncestor(root, divergentBase, 'main')).toBe(false);
    const stale = admitChangeset({
      repositoryRoot: root,
      changeset: makeChangeset({ baseRevision: divergentBase }),
      target: 'main',
      ownershipCurrent: owns,
    });

    expect(stale.ok).toBe(false);
    if (stale.ok) throw new Error('unreachable');
    expect(stale.refusal.code).toBe('base_not_ancestor');
    if (stale.refusal.code !== 'base_not_ancestor') throw new Error('unreachable');
    expect(stale.refusal.detail).toContain('stale candidate');
  });

  it('P07-AC-246: a base revision that does not exist is refused rather than assumed', () => {
    const outcome = admitChangeset({
      repositoryRoot: root,
      changeset: makeChangeset({ baseRevision: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' }),
      target: 'main',
      ownershipCurrent: owns,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('base_revision_missing');
  });

  it('P07-AC-247: a changeset touching paths outside the permitted scope is refused', () => {
    const outcome = admitChangeset({
      repositoryRoot: root,
      changeset: makeChangeset({ changes: [{ path: 'src/a.ts', status: 'A' }, { path: 'secrets/keys.env', status: 'A' }] }),
      target: 'main',
      ownershipCurrent: owns,
      permittedPaths: ['src'],
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('scope_violation');
    if (outcome.refusal.code !== 'scope_violation') throw new Error('unreachable');
    expect(outcome.refusal.unexpected).toEqual(['secrets/keys.env']);
  });

  it('P07-AC-247: uncommitted work is refused, because only commits integrate', () => {
    const outcome = admitChangeset({
      repositoryRoot: root,
      changeset: makeChangeset({ dirty: true }),
      target: 'main',
      ownershipCurrent: owns,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal.code).toBe('changeset_dirty');
  });
});

describe('CP-17 — integration respects order, records the real commit, and verifies it', () => {
  it(
    'P07-AC-248/P07-AC-252/P07-AC-253: two real branches merge in dependency order and verification runs against the merge commit',
    async () => {
      const base = sh(root, ['rev-parse', 'HEAD']).trim();

      // Branch A (task first in the order).
      sh(root, ['checkout', '-q', '-b', 'attempt-a', base]);
      writeFileSync(join(root, 'a.txt'), 'a\n');
      commit(root, 'work a');

      // Branch B, cut from base, touching a different file.
      sh(root, ['checkout', '-q', '-b', 'attempt-b', base]);
      writeFileSync(join(root, 'b.txt'), 'b\n');
      commit(root, 'work b');

      sh(root, ['checkout', '-q', 'main']);

      const branchA = sh(root, ['rev-parse', 'attempt-a']).trim();
      const branchB = sh(root, ['rev-parse', 'attempt-b']).trim();

      const admittedA = admitChangeset({
        repositoryRoot: root,
        changeset: makeChangeset({ attemptId: 'attempt-a', taskId: 'task-a', branch: 'attempt-a', headRevision: branchA, changes: [{ path: 'a.txt', status: 'A' }] }),
        target: 'main',
        ownershipCurrent: owns,
      });
      const admittedB = admitChangeset({
        repositoryRoot: root,
        changeset: makeChangeset({ attemptId: 'attempt-b', taskId: 'task-b', branch: 'attempt-b', headRevision: branchB, changes: [{ path: 'b.txt', status: 'A' }] }),
        target: 'main',
        ownershipCurrent: owns,
      });
      expect(admittedA.ok && admittedB.ok).toBe(true);
      if (!admittedA.ok || !admittedB.ok) throw new Error('admission failed');

      let verifiedRevision = '';
      const outcome = await integrateAndVerify({
        repositoryRoot: root,
        target: 'main',
        admitted: [admittedB.value, admittedA.value],
        // Deliberately supplied out of order; the dependency order must win.
        dependencyOrder: ['task-a', 'task-b'],
        verify: async ({ revision }) => {
          verifiedRevision = revision;
          return { passed: true, detail: 'combined suite green' };
        },
      });

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error('integration failed');

      // 248 — order respected despite the input order.
      expect(outcome.integrated.map((entry) => entry.taskId)).toEqual(['task-a', 'task-b']);

      // 252 — the recorded commit is the target's actual HEAD.
      const head = sh(root, ['rev-parse', 'main']).trim();
      expect(outcome.mergeRevision).toBe(head);

      // 253 — verification ran against the merged revision, not a candidate.
      expect(verifiedRevision).toBe(head);
      expect(outcome.verification.ranAgainst).toBe(head);
      expect(verifiedRevision).not.toBe(branchA);
      expect(verifiedRevision).not.toBe(branchB);

      // Both files survived the merge: this is the integrated tree, not either branch.
      expect(sh(root, ['show', 'main:a.txt'])).toBe('a\n');
      expect(sh(root, ['show', 'main:b.txt'])).toBe('b\n');
    },
    30_000,
  );

  it(
    'P07-AC-251: a conflicting merge is refused and the candidate branch survives untouched',
    async () => {
      const base = sh(root, ['rev-parse', 'HEAD']).trim();
      writeFileSync(join(root, 'shared.txt'), 'original\n');
      commit(root, 'add shared');
      const sharedBase = sh(root, ['rev-parse', 'HEAD']).trim();

      sh(root, ['checkout', '-q', '-b', 'candidate', sharedBase]);
      writeFileSync(join(root, 'shared.txt'), 'candidate version\n');
      const candidateHead = commit(root, 'candidate edits shared');

      sh(root, ['checkout', '-q', 'main']);
      writeFileSync(join(root, 'shared.txt'), 'main version\n');
      commit(root, 'main edits shared');

      const admitted = admitChangeset({
        repositoryRoot: root,
        changeset: makeChangeset({
          attemptId: 'attempt-c',
          taskId: 'task-c',
          branch: 'candidate',
          baseRevision: sharedBase,
          headRevision: candidateHead,
          changes: [{ path: 'shared.txt', status: 'M' }],
        }),
        target: 'main',
        ownershipCurrent: owns,
      });
      expect(admitted.ok).toBe(true);
      if (!admitted.ok) throw new Error('admission failed');
      void base;

      const outcome = await integrateAndVerify({
        repositoryRoot: root,
        target: 'main',
        admitted: [admitted.value],
        dependencyOrder: ['task-c'],
        verify: async () => ({ passed: true, detail: 'should not be reached' }),
      });

      expect(outcome.ok).toBe(false);
      if (outcome.ok) throw new Error('unreachable');
      expect(outcome.refusal.code).toBe('integration_failed');
      if (outcome.refusal.code !== 'integration_failed') throw new Error('unreachable');
      expect(outcome.refusal.conflicts).toContain('shared.txt');
      expect(outcome.refusal.preservedBranches).toContain('candidate');

      // The candidate's work still exists: the refusal did not destroy it.
      expect(sh(root, ['show', 'candidate:shared.txt'])).toBe('candidate version\n');
    },
    30_000,
  );

  it(
    'P07-AC-253/P07-AC-254: verification of the integrated revision can fail, and then the integration is NOT reported complete',
    async () => {
      const base = sh(root, ['rev-parse', 'HEAD']).trim();
      sh(root, ['checkout', '-q', '-b', 'attempt-x', base]);
      writeFileSync(join(root, 'x.txt'), 'x\n');
      const head = commit(root, 'work x');
      sh(root, ['checkout', '-q', 'main']);

      const admitted = admitChangeset({
        repositoryRoot: root,
        changeset: makeChangeset({ attemptId: 'attempt-x', taskId: 'task-x', branch: 'attempt-x', headRevision: head, changes: [{ path: 'x.txt', status: 'A' }] }),
        target: 'main',
        ownershipCurrent: owns,
      });
      if (!admitted.ok) throw new Error('admission failed');

      const outcome = await integrateAndVerify({
        repositoryRoot: root,
        target: 'main',
        admitted: [admitted.value],
        dependencyOrder: ['task-x'],
        // Each candidate passed on its own; the merged tree does not.
        verify: async ({ revision }) => ({ passed: false, detail: `combined suite failed at ${revision}` }),
      });

      expect(outcome.ok).toBe(false);
      if (outcome.ok) throw new Error('unreachable');
      expect(outcome.refusal.code).toBe('combined_verification_failed');
      if (outcome.refusal.code !== 'combined_verification_failed') throw new Error('unreachable');
      // The merge really happened, and the record says so rather than pretending otherwise.
      expect(outcome.partial).toHaveLength(1);
      expect(outcome.refusal.mergeRevision).toBe(sh(root, ['rev-parse', 'main']).trim());
    },
    30_000,
  );

  it(
    'P07-AC-250: concurrent integration into one target cannot interleave',
    async () => {
      const base = sh(root, ['rev-parse', 'HEAD']).trim();
      for (const name of ['c1', 'c2'] as const) {
        sh(root, ['checkout', '-q', '-b', `branch-${name}`, base]);
        writeFileSync(join(root, `${name}.txt`), `${name}\n`);
        commit(root, `work ${name}`);
      }
      sh(root, ['checkout', '-q', 'main']);

      const admit = (name: string) =>
        admitChangeset({
          repositoryRoot: root,
          changeset: makeChangeset({
            attemptId: `attempt-${name}`,
            taskId: `task-${name}`,
            branch: `branch-${name}`,
            headRevision: sh(root, ['rev-parse', `branch-${name}`]).trim(),
            changes: [{ path: `${name}.txt`, status: 'A' }],
          }),
          target: 'main',
          ownershipCurrent: owns,
        });

      const first = admit('c1');
      const second = admit('c2');
      if (!first.ok || !second.ok) throw new Error('admission failed');

      // Both run at once. Without the exclusive lock on the target these interleave `checkout` and
      // `merge` and can produce a tree containing neither branch's work.
      const [a, b] = await Promise.all([
        integrateAndVerify({
          repositoryRoot: root,
          target: 'main',
          admitted: [first.value],
          dependencyOrder: ['task-c1'],
          verify: async () => ({ passed: true, detail: 'ok' }),
        }),
        integrateAndVerify({
          repositoryRoot: root,
          target: 'main',
          admitted: [second.value],
          dependencyOrder: ['task-c2'],
          verify: async () => ({ passed: true, detail: 'ok' }),
        }),
      ]);

      // Both integrations are accounted for, and the target holds both files: serialised, not lost.
      const okCount = [a, b].filter((outcome) => outcome.ok).length;
      expect(okCount).toBe(2);
      const tracked = sh(root, ['ls-tree', '--name-only', 'main'])
        .split('\n')
        .filter((name) => name.length > 0);
      expect(tracked).toContain('c1.txt');
      expect(tracked).toContain('c2.txt');
    },
    60_000,
  );

  it(
    'P07-AC-241/P07-AC-247: inspectAndAdmit reads the branch that actually exists',
    async () => {
      const base = sh(root, ['rev-parse', 'HEAD']).trim();
      sh(root, ['checkout', '-q', '-b', 'real-branch', base]);
      writeFileSync(join(root, 'feature.ts'), 'export const x = 1;\n');
      commit(root, 'add feature');
      sh(root, ['checkout', '-q', 'main']);

      const outcome = await inspectAndAdmit({
        repositoryRoot: root,
        target: 'main',
        branch: 'real-branch',
        taskId: 'task-real',
        attemptId: 'attempt-real',
        baseRevision: base,
        predictedScope: ['feature.ts'],
        ownershipCurrent: owns,
      });

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error('unreachable');
      // The inspector found the file the branch really added.
      expect(outcome.value.changeset.changes.map((change) => change.path)).toContain('feature.ts');
      // And a predicted path that did change is not "unfulfilled".
      expect(outcome.value.changeset.unfulfilled).toHaveLength(0);
    },
    30_000,
  );
});

describe('CP-17 — a second integrator on a busy target reports busy, not a conflict', () => {
  it('P07-AC-250: the lock timeout surfaces as target_busy so the operator waits instead of resolving a merge', async () => {
    const base = sh(root, ['rev-parse', 'HEAD']).trim();
    sh(root, ['checkout', '-q', '-b', 'slow-branch', base]);
    writeFileSync(join(root, 'slow.txt'), 'slow\n');
    commit(root, 'slow work');
    sh(root, ['checkout', '-q', 'main']);

    const admitted = admitChangeset({
      repositoryRoot: root,
      changeset: makeChangeset({
        attemptId: 'attempt-slow',
        taskId: 'task-slow',
        branch: 'slow-branch',
        headRevision: sh(root, ['rev-parse', 'slow-branch']).trim(),
        changes: [{ path: 'slow.txt', status: 'A' }],
      }),
      target: 'main',
      ownershipCurrent: owns,
    });
    if (!admitted.ok) throw new Error('admission failed');

    let releaseFirst: () => void = () => undefined;
    const firstHolds = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstHolding: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      firstHolding = resolve;
    });

    const first = integrateAndVerify({
      repositoryRoot: root,
      target: 'main',
      admitted: [admitted.value],
      dependencyOrder: ['task-slow'],
      verify: async () => {
        firstHolding();
        await firstHolds;
        return { passed: true, detail: 'ok' };
      },
    });

    await started;

    // The second integrator has a short patience, so it gives up while the first holds the target.
    const second = await integrateAndVerify({
      repositoryRoot: root,
      target: 'main',
      admitted: [admitted.value],
      dependencyOrder: ['task-slow'],
      lockTimeoutMs: 150,
      verify: async () => ({ passed: true, detail: 'should not run' }),
    });

    releaseFirst();
    const firstOutcome = await first;

    expect(firstOutcome.ok).toBe(true);
    expect(second.ok).toBe(false);
    if (second.ok) throw new Error('unreachable');
    expect(second.refusal.code).toBe('target_busy');
  }, 60_000);
});
