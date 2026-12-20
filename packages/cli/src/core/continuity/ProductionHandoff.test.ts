/**
 * EAM-P07 CP-05 / FD-006 §5 — production handoff, with real dependencies.
 *
 * FD-006 §5 forbids the Phase 06 substitutions in the principal demonstration: no manually supplied
 * eligibility, no substituted checkpoint verification, no manually launched replacement. So every
 * dependency here is the real thing:
 *
 * | Dependency | Real implementation |
 * |---|---|
 * | Checkpoint store | `CheckpointStore` — content hash, sequence, on-disk |
 * | Checkpoint integrity | `CheckpointStore.verify` — the store's own verdict |
 * | Workspace state | `captureWorkspaceState` over a real git repository |
 * | Terminal / replacement | `HerdrTerminalBackend` against real `herdr-core` |
 * | Ownership | `claimMissionOwnership` on the durable record |
 *
 * ## The counterfactual FD-006 §5 requires
 *
 * *"Demonstrate through a counterfactual that removing production handoff invocation causes the
 * continuation workload to fail."* The unobserved-termination case is that counterfactual: with no
 * production handoff, a replacement would simply be launched (the old behaviour). With it, the
 * replacement is refused and **no process exists** — asserted, not inferred.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HerdrTerminalBackend } from '../terminal/herdr/HerdrTerminalBackend.js';
import { discoverHerdr } from '../terminal/herdr/HerdrDiscovery.js';
import { performProductionHandoff } from './ProductionHandoff.js';

let backend: HerdrTerminalBackend | null = null;
let available = false;
let unavailableReason = '';
let root = '';
const short = `${Date.now()}`.slice(-6);
const created: string[] = [];

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-handoff-${short}-`));
  // A real git repository: workspace capture reads actual git state, and a plain directory would
  // test a code path the product never takes.
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
  writeFileSync(join(root, 'README.md'), '# fixture\n');
  execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: root });

  const discovery = await discoverHerdr();
  available = discovery.available;
  if (!discovery.available) unavailableReason = discovery.reason;
  backend = discovery.available ? new HerdrTerminalBackend({ discovery }) : null;
});

afterAll(async () => {
  for (const address of created) {
    try {
      await backend?.stop(address);
    } catch {
      /* gone */
    }
  }
  // Windows may still hold a handle briefly after a child exits; retry the removal.
  for (let attempt = 0; root && existsSync(root) && attempt < 40; attempt++) {
    try {
      rmSync(root, { recursive: true, force: true });
      break;
    } catch (error) {
      if (attempt === 39) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
});

const baseInput = (over: Record<string, unknown> = {}) => ({
  workspaceRoot: root,
  missionId: `m-${short}`,
  taskId: `task-${short}`,
  source: { attemptId: `src-${short}`, harnessId: 'claude-code' },
  replacement: { attemptId: `repl-${short}`, harnessId: 'codex' },
  cause: 'interruption' as const,
  authorization: { authority: 'system_authority' as const, by: 'resource-authority' },
  manual: false,
  termination: { kind: 'ended' as const, reason: 'exited', exitCode: 0, signal: null, finishedMs: Date.now() },
  replacementEligibility: { eligible: true, reason: 'eligible', policyAllows: true, policyReason: 'free tier' },
  reservation: { held: true, holder: `repl-${short}`, resourceKey: 'codex:free' },
  ...over,
});

/**
 * Wait until the backend observes the terminal's exit.
 *
 * A terminal reported `live` immediately after launch is not a failure: the process may not have
 * exited yet, or the core may not have observed it. Polling to a deadline is the only honest way to
 * assert a postcondition that is established asynchronously.
 */
async function waitForEnded(
  address: string,
  timeoutMs: number,
): Promise<Awaited<ReturnType<HerdrTerminalBackend['facts']>>> {
  const deadline = Date.now() + timeoutMs;
  let last = await backend!.facts(address);
  while (Date.now() < deadline && last.termination.kind !== 'ended') {
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 100));
    last = await backend!.facts(address);
  }
  return last;
}

describe('CP-05 — the counterfactual: no observed termination means no replacement process', () => {
  it('refuses an unobserved termination and starts NOTHING', async () => {
    const outcome = await performProductionHandoff(
      // `termination: undefined` = "we could not observe the exit". The old code would have launched.
      baseInput({ termination: undefined }) as never,
      { backend },
    );

    expect(outcome.handedOff).toBe(false);
    expect(outcome.refusals.map((r) => r.code)).toContain('termination_not_established');
    expect(outcome.replacementAddress).toBeNull();
    expect(outcome.replacementPid).toBeNull();

    // THE COUNTERFACTUAL, measured against the real backend: nothing claims the replacement identity.
    if (available && backend !== null) {
      const claiming = await backend.listOwned({ 'eamilos.attempt': `repl-${short}` });
      expect(claiming).toHaveLength(0);
    }
  }, 30_000);

  it('refuses when the checkpoint store cannot produce a verifiable checkpoint', async () => {
    // A workspace whose state directory cannot be created is a genuine no-checkpoint condition.
    const outcome = await performProductionHandoff(
      baseInput({ workspaceRoot: '/nonexistent-root-xyz/deep' }) as never,
      { backend },
    );
    expect(outcome.handedOff).toBe(false);
    // Either the checkpoint is absent or the workspace cannot be read; both are refusals, not launches.
    expect(outcome.replacementAddress).toBeNull();
  }, 30_000);

  it('refuses a replacement whose own eligibility says no', async () => {
    const outcome = await performProductionHandoff(
      baseInput({
        replacementEligibility: { eligible: false, reason: 'no free allowance', policyAllows: false, policyReason: 'Free Only' },
        reservation: null,
      }) as never,
      { backend },
    );
    expect(outcome.handedOff).toBe(false);
    expect(outcome.refusals.length).toBeGreaterThan(0);
  }, 30_000);
});

describe('CP-05 — an admissible handoff creates a real checkpoint and a real replacement', () => {
  it('writes a verifiable checkpoint, launches the replacement, and delivers context', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    const outcome = await performProductionHandoff(baseInput() as never, { backend });

    expect(outcome.handedOff).toBe(true);
    expect(outcome.checkpointId).not.toBeNull();
    expect(outcome.replacementAddress).not.toBeNull();
    expect(outcome.replacementPid).not.toBeNull();
    if (outcome.replacementAddress) created.push(outcome.replacementAddress);

    // The checkpoint exists ON DISK and carries a content hash — produced by the store, not by us.
    const checkpointPath = join(root, '.eamilos', 'checkpoints', `${outcome.checkpointId}.json`);
    expect(existsSync(checkpointPath)).toBe(true);
    const record = JSON.parse(readFileSync(checkpointPath, 'utf8')) as { contentHash: string; checkpointId: string };
    expect(record.contentHash).toMatch(/^sha256:/);
    expect(record.checkpointId).toBe(outcome.checkpointId);

    // The replacement is a real terminal carrying the mission, attempt and source attribution.
    const owned = await backend.listOwned({ 'eamilos.attempt': `repl-${short}` });
    expect(owned).toHaveLength(1);

    // The replacement is a short-lived `sh -c` that reads the context file and exits, so `finished`
    // is the CORRECT state — asserting `live` here asserted the wrong thing. What matters is that it
    // ran to completion successfully: a replacement that died with a non-zero exit delivered nothing.
    // `listOwned` returns discovery records, not handles: facts are read from the backend by address.
    // BOUNDED WAIT, not an instant assertion. The replacement is a short-lived process, and a
    // core read immediately after launch can still report `live` - the process has been started but
    // its exit has not been observed yet. Asserting `finished` synchronously made this pass or fail
    // on scheduling luck, which is a defect in the test rather than in the product.
    const facts = await waitForEnded(owned[0]!.address, 30_000);
    expect(facts.state).toBe('finished');
    expect(facts.termination.kind).toBe('ended');
    if (facts.termination.kind === 'ended') {
      expect(facts.termination.exitCode).toBe(0);
    }

    // Portable context was actually delivered and is not empty.
    expect(outcome.continuationContextBytes).toBeGreaterThan(50);
  }, 40_000);

  it('delivers a context file whose contents come from the verified checkpoint', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    const outcome = await performProductionHandoff(
      // The reservation must be held by the REPLACEMENT. Reusing the default fixture would hold it
      // for a different attempt, and the coordinator correctly refuses that as
      // reservation_held_by_other - ownership cannot transfer a reservation you do not hold.
      baseInput({
        missionId: `m2-${short}`,
        replacement: { attemptId: `repl2-${short}`, harnessId: 'codex' },
        reservation: { held: true, holder: `repl2-${short}`, resourceKey: 'codex:free' },
      }) as never,
      { backend },
    );
    if (outcome.replacementAddress) created.push(outcome.replacementAddress);
    expect(outcome.handedOff).toBe(true);

    // The context lives in the mission's own state directory, not in a fixed shared location.
    // (A `startsWith('/tmp')` assertion would prove nothing here: the test workspace is itself under
    // /tmp. What distinguishes the real location is that it is inside THIS workspace's state dir.)
    const stateDir = join(root, '.eamilos');
    const path = join(stateDir, `eamilos-continuation-${outcome.checkpointId}.json`);
    expect(existsSync(path)).toBe(true);
    const context = JSON.parse(readFileSync(path, 'utf8')) as { kind: string; checkpointId: string; state: unknown };
    expect(context.kind).toBe('portable_continuation');
    expect(context.checkpointId).toBe(outcome.checkpointId);
    // Context is derived from the checkpoint; it cannot claim more than the checkpoint held.
    expect(context.state).not.toBeUndefined();
  }, 40_000);
});

describe('CP-05 — the handoff preserves prior engineering work', () => {
  it('a dirty workspace with real uncommitted work survives the handoff', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    // Real uncommitted engineering work, including an untracked file.
    writeFileSync(join(root, 'work-in-progress.txt'), 'valuable partial work\n');
    writeFileSync(join(root, 'README.md'), '# fixture\nedited\n');

    const outcome = await performProductionHandoff(
      baseInput({
        missionId: `m3-${short}`,
        replacement: { attemptId: `repl3-${short}`, harnessId: 'codex' },
        reservation: { held: true, holder: `repl3-${short}`, resourceKey: 'codex:free' },
      }) as never,
      { backend },
    );
    if (outcome.replacementAddress) created.push(outcome.replacementAddress);
    expect(outcome.handedOff).toBe(true);

    // §AE 15 / §L: a handoff must not discard work. The files are still there, unaltered.
    expect(readFileSync(join(root, 'work-in-progress.txt'), 'utf8')).toContain('valuable partial work');
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('edited');
  }, 40_000);
});
