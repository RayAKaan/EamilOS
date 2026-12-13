/**
 * MD-014 WP-07 — integration is approval-gated.
 *
 * The defect: `MissionControl.integrate()` merged completed attempts into a branch and never consulted the
 * approval store, so a mission whose policy said `requireApprovalFor: ['PUSH']` still wrote to `main`.
 * Integration is the point at which work leaves the mission's worktree and becomes shared history, so it is
 * precisely what PUSH governs.
 *
 * A refused integration must change NOTHING, which is why the gate runs before any driver work: a refusal
 * that left a half-merged branch would be worse than no gate at all.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MissionControl } from './MissionControl.js';
import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { MissionPolicyStore } from './MissionPolicyStore.js';
import { ApprovalStore } from './ApprovalStore.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), 'p07integ-'));
  roots.push(root);
  return root;
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** A real repository with a branch to integrate into, so the refusal is measurable in Git itself. */
function repository(root: string): string {
  const repo = join(root, 'repo');
  mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['config', 'user.email', 'md014@example.invalid']);
  git(repo, ['config', 'user.name', 'MD-014']);
  writeFileSync(join(repo, 'README.md'), '# mission\n');
  git(repo, ['add', '.']);
  git(repo, ['commit', '-q', '-m', 'initial']);
  return repo;
}

async function control(root: string) {
  const missions = new MissionEngine(new MissionStore(join(root, 'missions')));
  const approvals = new ApprovalStore(join(root, 'approvals'));
  const value = new MissionControl(missions, new MissionPolicyStore(join(root, 'policies')), approvals);
  return { value, missions, approvals };
}

describe('WP-07 integration approval', () => {
  it('refuses integration and integrates nothing when PUSH requires approval', async () => {  // P07-AC-249
    const root = scratch();
    const repo = repository(root);
    const { value } = await control(root);

    const mission = await value.create({ goal: 'Integrate safely', workingDir: repo });
    await value.setPolicy(mission.id, { requireApprovalFor: ['PUSH'] });

    const headBefore = git(repo, ['rev-parse', 'HEAD']);
    const result = await value.integrate(mission.id, { target: 'main' });

    // The gate refuses BEFORE the driver runs.
    expect('approvalRequired' in result).toBe(true);
    if (!('approvalRequired' in result)) throw new Error('unreachable');
    expect(result.approvalRequired.action).toBe('PUSH');
    expect(result.approvalRequired.id).toBeTruthy();

    // Nothing moved: the refusal is not a partial integration.
    expect(git(repo, ['rev-parse', 'HEAD'])).toBe(headBefore);
    expect(git(repo, ['status', '--porcelain'])).toBe('');
  });

  it('proceeds once the approval is resolved, and consumes it rather than leaving it usable forever', async () => {  // P07-AC-249
    const root = scratch();
    const repo = repository(root);
    const { value, approvals } = await control(root);

    const mission = await value.create({ goal: 'Integrate after approval', workingDir: repo });
    await value.setPolicy(mission.id, { requireApprovalFor: ['PUSH'] });

    const refused = await value.integrate(mission.id, { target: 'main' });
    if (!('approvalRequired' in refused)) throw new Error('expected a refusal');
    await approvals.resolve(mission.id, refused.approvalRequired.id, true, 'founder');

    const allowed = await value.integrate(mission.id, { target: 'main' });
    expect('approvalRequired' in allowed).toBe(false);

    // The approval was CONSUMED, so a second integration needs a second approval.
    const again = await value.integrate(mission.id, { target: 'main' });
    expect('approvalRequired' in again).toBe(true);
  });

  it('does not gate integration when the policy does not require it', async () => {  // P07-AC-249
    const root = scratch();
    const repo = repository(root);
    const { value } = await control(root);

    const mission = await value.create({ goal: 'Integrate freely', workingDir: repo, autonomy: 'AUTONOMOUS' });
    const result = await value.integrate(mission.id, { target: 'main' });
    // An autonomous mission that never asked for approval is not silently given a gate it did not ask for.
    expect('approvalRequired' in result).toBe(false);
  });
});
