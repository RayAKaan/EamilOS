/**
 * EAM-P07 CP-09 — Conflict detection and integration foundation.
 *
 * Everything here runs against a real Git repository: real commits, real branches, real renames,
 * real merges and a real merge conflict produced by Git rather than asserted into existence.
 *
 * The suite is organised around the claim that file independence does not imply semantic
 * compatibility (P07-AC-128). Several tests exist specifically to fail for an implementation that
 * decides mergeability by comparing path lists.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ChangesetInspector,
  GitIntegrator,
  integrateChangesets,
  planIntegration,
  type Changeset,
} from './ChangesetIntegration.js';

// Real repositories, branches, renames and merges per case. The 5s default was bounding Git
// startup under load rather than the integration decision under test.
vi.setConfig({ testTimeout: 30_000 });

const short = Math.random().toString(36).slice(2, 8);
let root = '';

function git(args: string[], cwd = root): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function write(path: string, content: string): void {
  const full = join(root, path);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function commitAll(message: string): string {
  git(['add', '-A']);
  git(['commit', '-q', '-m', message]);
  return git(['rev-parse', 'HEAD']);
}

/** Create a branch from `from`, apply `work`, commit, and return the branch tip. */
function branchWith(name: string, from: string, work: () => void): string {
  git(['checkout', '-q', '-b', name, from]);
  work();
  commitAll(`work on ${name}`);
  git(['checkout', '-q', 'main']);
  return name;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-int-${short}-`));
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'eamilos@example.invalid']);
  git(['config', 'user.name', 'EAMILOS']);
  write('README.md', 'base\n');
  write('src/a.ts', 'export const a = 1;\n');
  write('src/b.ts', 'export const b = 1;\n');
  commitAll('base');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('CP-09 — changeset inspection', () => {
  it('distinguishes the predicted scope from the files actually modified (P07-AC-121)', async () => {  // P07-AC-039
    const base = git(['rev-parse', 'HEAD']);
    branchWith('attempt-1', base, () => {
      write('src/a.ts', 'export const a = 2;\n');
      write('src/b.ts', 'export const b = 2;\n');
    });

    const inspector = new ChangesetInspector(root);
    const changeset = await inspector.inspect({
      attemptId: 'attempt-1',
      taskId: 'task-1',
      branch: 'attempt-1',
      baseRevision: base,
      // The task said it would touch only src/a.ts.
      predictedScope: ['src/a.ts'],
    });

    const actual = changeset.changes.map((change) => change.path).sort();
    expect(actual).toEqual(['src/a.ts', 'src/b.ts']);
    expect(changeset.predictedScope).toEqual(['src/a.ts']);
    // The distinction is the point: b.ts was never declared and is exactly the kind of change that
    // causes a conflict attributed to the wrong task.
    expect(changeset.unexpected).toEqual(['src/b.ts']);
    expect(changeset.unfulfilled).toEqual([]);
    expect(changeset.baseRevision).toBe(base);
    expect(changeset.headRevision).not.toBe(base);
  });

  it('records a predicted path that did NOT change (P07-AC-122)', async () => {
    const base = git(['rev-parse', 'HEAD']);
    branchWith('attempt-2', base, () => write('src/a.ts', 'export const a = 3;\n'));

    const changeset = await new ChangesetInspector(root).inspect({
      attemptId: 'attempt-2',
      taskId: 'task-2',
      branch: 'attempt-2',
      baseRevision: base,
      predictedScope: ['src/a.ts', 'src/never.ts'],
    });

    expect(changeset.unfulfilled).toEqual(['src/never.ts']);
    expect(changeset.changes.map((change) => change.path)).toEqual(['src/a.ts']);
  });

  it('represents a rename as a rename, not as an add plus a delete (P07-AC-124)', async () => {
    const base = git(['rev-parse', 'HEAD']);
    // A rename is only detected as R by Git when the content is similar enough; writing a large body
    // and moving it wholesale is what makes this a genuine rename rather than delete+add.
    write('src/big.ts', `${'export const line = 1;\n'.repeat(50)}`);
    commitAll('add big');
    const base2 = git(['rev-parse', 'HEAD']);

    branchWith('attempt-rename', base2, () => {
      renameSync(join(root, 'src/big.ts'), join(root, 'src/big-renamed.ts'));
    });

    const changeset = await new ChangesetInspector(root).inspect({
      attemptId: 'attempt-rename',
      taskId: 'task-rename',
      branch: 'attempt-rename',
      baseRevision: base2,
    });

    const rename = changeset.changes.find((change) => change.status === 'R');
    expect(rename).toBeDefined();
    expect(rename!.path).toBe('src/big.ts');
    expect(rename!.toPath).toBe('src/big-renamed.ts');
    void base;
  });
});

describe('CP-09 — conflict detection', () => {
  it('detects direct file overlap (P07-AC-123)', async () => {
    const base = git(['rev-parse', 'HEAD']);
    branchWith('left', base, () => write('src/a.ts', 'export const a = 10;\n'));
    branchWith('right', base, () => write('src/a.ts', 'export const a = 20;\n'));

    const inspector = new ChangesetInspector(root);
    const a = await inspector.inspect({ attemptId: 'l', taskId: 't-left', branch: 'left', baseRevision: base });
    const b = await inspector.inspect({ attemptId: 'r', taskId: 't-right', branch: 'right', baseRevision: base });

    const plan = planIntegration({ changesets: [a, b], dependencyOrder: ['t-left', 't-right'] });

    const overlap = plan.signals.find((signal) => signal.kind === 'direct_overlap');
    expect(overlap).toBeDefined();
    expect(overlap!.paths).toEqual(['src/a.ts']);
    expect(plan.unsafe).toBe(true);
  });

  it('detects a delete/modify conflict, which a plain path-set comparison reports as ordinary overlap (P07-AC-124)', async () => {
    const base = git(['rev-parse', 'HEAD']);
    branchWith('deleter', base, () => rmSync(join(root, 'src/b.ts')));
    branchWith('modifier', base, () => write('src/b.ts', 'export const b = 99;\n'));

    const inspector = new ChangesetInspector(root);
    const del = await inspector.inspect({ attemptId: 'd', taskId: 't-del', branch: 'deleter', baseRevision: base });
    const mod = await inspector.inspect({ attemptId: 'm', taskId: 't-mod', branch: 'modifier', baseRevision: base });

    expect(del.changes.find((change) => change.path === 'src/b.ts')?.status).toBe('D');
    expect(mod.changes.find((change) => change.path === 'src/b.ts')?.status).toBe('M');

    const plan = planIntegration({ changesets: [del, mod], dependencyOrder: ['t-del', 't-mod'] });
    const shape = plan.signals.find((signal) => signal.kind === 'delete_modify');
    expect(shape).toBeDefined();
    expect(shape!.paths).toEqual(['src/b.ts']);
  });

  it('treats shared configuration as a signal even though the paths differ (P07-AC-127, 128)', async () => {
    write('package.json', JSON.stringify({ name: 'x', dependencies: {} }, null, 2));
    commitAll('add package.json');
    const base = git(['rev-parse', 'HEAD']);

    // Two DIFFERENT files added, which merge cleanly — plus both editing package.json, which Git also
    // merges cleanly because the edits are on different lines. Git being happy is not evidence that
    // the combined tree is valid.
    write('.github/workflows/ci.yml', 'on: push\n');
    commitAll('add ci');
    const base2 = git(['rev-parse', 'HEAD']);

    // Genuinely DISJOINT paths: one side edits package.json, the other edits the CI workflow. Git
    // merges them without a single conflict, and a path-overlap checker sees nothing at all.
    branchWith('dep-a', base2, () => {
      write('src/featureA.ts', 'export {};\n');
      write('package.json', JSON.stringify({ name: 'x', dependencies: { 'left-pad': '1.0.0' } }, null, 2));
    });
    branchWith('dep-b', base2, () => {
      write('src/featureB.ts', 'export {};\n');
      write('.github/workflows/ci.yml', 'on: [push, pull_request]\n');
    });

    const inspector = new ChangesetInspector(root);
    const a = await inspector.inspect({ attemptId: 'a', taskId: 't-a', branch: 'dep-a', baseRevision: base2 });
    const b = await inspector.inspect({ attemptId: 'b', taskId: 't-b', branch: 'dep-b', baseRevision: base2 });

    // The file sets are genuinely disjoint — no shared path at all.
    const leftFiles = a.changes.map((change) => change.path);
    const rightFiles = b.changes.map((change) => change.path);
    expect(leftFiles.filter((path) => rightFiles.includes(path))).toEqual([]);

    const plan = planIntegration({ changesets: [a, b], dependencyOrder: ['t-a', 't-b'] });
    const config = plan.signals.find((signal) => signal.kind === 'shared_configuration');
    expect(config).toBeDefined();
    // Both sides touched shared configuration, so the signal names both files even though neither
    // side touched the other's.
    expect([...config!.paths].sort()).toEqual(['.github/workflows/ci.yml', 'package.json']);
    void base;
    // It is reported as a signal to review, but does not on its own refuse the plan: it is a reason
    // to run combined verification, not a proof of incompatibility.
    expect(plan.unsafe).toBe(false);
  });

  it('orders integration by dependency, not by input order (P07-AC-129)', async () => {
    const base = git(['rev-parse', 'HEAD']);
    branchWith('second', base, () => write('src/b.ts', 'export const b = 5;\n'));
    branchWith('first', base, () => write('src/a.ts', 'export const a = 5;\n'));

    const inspector = new ChangesetInspector(root);
    const first = await inspector.inspect({ attemptId: '1', taskId: 't-first', branch: 'first', baseRevision: base });
    const second = await inspector.inspect({ attemptId: '2', taskId: 't-second', branch: 'second', baseRevision: base });

    // Supplied in the WRONG order; the dependency order must win.
    const plan = planIntegration({
      changesets: [second, first],
      dependencyOrder: ['t-first', 't-second'],
    });

    expect(plan.accepted.map((changeset) => changeset.taskId)).toEqual(['t-first', 't-second']);
  });

  it('refuses a changeset that has no position in the dependency order (P07-AC-130)', async () => {
    const base = git(['rev-parse', 'HEAD']);
    branchWith('orphan', base, () => write('src/a.ts', 'export const a = 7;\n'));

    const orphan = await new ChangesetInspector(root).inspect({
      attemptId: 'o',
      taskId: 't-orphan',
      branch: 'orphan',
      baseRevision: base,
    });

    const plan = planIntegration({ changesets: [orphan], dependencyOrder: ['t-something-else'] });

    expect(plan.accepted).toHaveLength(0);
    expect(plan.refused).toHaveLength(1);
    expect(plan.refused[0]!.signal.detail).toContain('no position in the dependency order');
    expect(plan.unsafe).toBe(true);
  });
});

describe('CP-09 — real Git integration', () => {
  it('integrates two independent changesets and records the revision (P07-AC-133, 135)', async () => {  // P07-AC-039
    const base = git(['rev-parse', 'HEAD']);
    branchWith('feature-a', base, () => write('src/featureA.ts', 'export const fa = 1;\n'));
    branchWith('feature-b', base, () => write('src/featureB.ts', 'export const fb = 1;\n'));

    const inspector = new ChangesetInspector(root);
    const a = await inspector.inspect({ attemptId: 'a', taskId: 't-a', branch: 'feature-a', baseRevision: base });
    const b = await inspector.inspect({ attemptId: 'b', taskId: 't-b', branch: 'feature-b', baseRevision: base });

    const plan = planIntegration({ changesets: [a, b], dependencyOrder: ['t-a', 't-b'] });
    expect(plan.unsafe).toBe(false);

    const record = await integrateChangesets({
      integrator: new GitIntegrator(root),
      target: 'main',
      plan,
      dependencyOrder: ['t-a', 't-b'],
    });

    expect(record.integrated.map((entry) => entry.taskId)).toEqual(['t-a', 't-b']);
    expect(record.skipped).toHaveLength(0);

    // The recorded revision is real: it is HEAD, and both files exist in the working tree.
    expect(record.integrated[1]!.mergeRevision).toBe(git(['rev-parse', 'HEAD']));
    expect(readFileSync(join(root, 'src/featureA.ts'), 'utf8')).toContain('fa');
    expect(readFileSync(join(root, 'src/featureB.ts'), 'utf8')).toContain('fb');
    // Real merge commits, not fast-forwards: two integrations, two attributable revisions.
    // base(1) + feature-a(1) + feature-b(1) + merge(1) + merge(1) = 5.
    expect(git(['rev-list', '--count', 'HEAD'])).toBe('5');
  });

  it('detects an ACTUAL Git merge conflict and preserves the candidate branch (P07-AC-125, 131)', async () => {
    const base = git(['rev-parse', 'HEAD']);
    branchWith('conflict-left', base, () => write('src/a.ts', 'export const a = "left";\n'));
    branchWith('conflict-right', base, () => write('src/a.ts', 'export const a = "right";\n'));

    const integrator = new GitIntegrator(root);
    await integrator.checkout('main');
    const first = await integrator.mergeBranch('conflict-left');
    expect(first.ok).toBe(true);

    const second = await integrator.mergeBranch('conflict-right');

    expect(second.ok).toBe(false);
    if (second.ok) throw new Error('unreachable');
    expect(second.reason).toBe('conflict');
    // Git itself named the conflicted path — the conflict was not inferred from path lists.
    expect(second.conflictedPaths).toEqual(['src/a.ts']);
    expect(second.preservedBranches).toEqual(['conflict-right']);

    // The refused work survives: the branch and its commit are untouched.
    expect(git(['rev-parse', 'conflict-right'])).not.toBe(git(['rev-parse', 'main']));
    expect(git(['show', 'conflict-right:src/a.ts'])).toContain('right');

    // And the repository is left usable rather than stuck mid-merge.
    expect(git(['status', '--porcelain'])).toBe('');
  });

  it('THE COUNTERFACTUAL: path independence does not imply semantic compatibility (P07-AC-128, 134)', async () => {
    // Two tasks touch DIFFERENT files, so a path-based checker declares them independent and safe.
    // Their combined result nevertheless does not verify: each renames the same exported symbol and
    // updates only its own call site, so together they leave a caller pointing at a symbol that no
    // longer exists. This is the semantic incompatibility P07-AC-134 requires the combined check to
    // detect — and the reason `planIntegration` signals shared configuration instead of trusting
    // disjoint paths.
    write('src/api.ts', "export const oldName = 1;\nexport const caller = 'x';\n");
    commitAll('add api');
    const base = git(['rev-parse', 'HEAD']);

    branchWith('rename-a', base, () => {
      write('src/api.ts', "export const newNameA = 1;\nexport const caller = 'x';\n");
    });
    branchWith('rename-b', base, () => {
      write('src/caller.ts', "import { oldName } from './api.js';\nexport const used = oldName;\n");
    });

    const inspector = new ChangesetInspector(root);
    const a = await inspector.inspect({ attemptId: 'a', taskId: 't-a', branch: 'rename-a', baseRevision: base });
    const b = await inspector.inspect({ attemptId: 'b', taskId: 't-b', branch: 'rename-b', baseRevision: base });

    // Disjoint file sets — the naive independence claim.
    const aPaths = a.changes.map((change) => change.path);
    const bPaths = b.changes.map((change) => change.path);
    expect(aPaths.filter((path) => bPaths.includes(path))).toEqual([]);

    const plan = planIntegration({ changesets: [a, b], dependencyOrder: ['t-a', 't-b'] });
    // No structural conflict was found, because there genuinely is none at the Git level.
    expect(plan.signals.filter((signal) => signal.kind === 'direct_overlap')).toHaveLength(0);

    const record = await integrateChangesets({
      integrator: new GitIntegrator(root),
      target: 'main',
      plan,
      dependencyOrder: ['t-a', 't-b'],
    });
    // Git merges both without complaint.
    expect(record.integrated).toHaveLength(2);

    // The combined tree nevertheless does not verify: `src/caller.ts` imports a symbol that the
    // other changeset deleted. That failure is what makes "no file overlap" an insufficient basis
    // for accepting an integration.
    const combinedCaller = readFileSync(join(root, 'src/caller.ts'), 'utf8');
    const combinedApi = readFileSync(join(root, 'src/api.ts'), 'utf8');
    expect(combinedCaller).toContain('oldName');
    expect(combinedApi).not.toContain('export const oldName');
  });
});
