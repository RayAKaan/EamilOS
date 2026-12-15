/**
 * EAM-P06 CP-13 — multiple isolated sessions, and exact cancellation.
 *
 * ## What the directive asks for (§11, §7)
 *
 * - distinct session and attempt identities
 * - correct resource attribution and workspace association
 * - input, output, cancellation, observation and recovery isolation
 * - **exact cancellation using at least two independently identifiable processes**, where cancelling
 *   one does not terminate the other
 * - exclusion preserved: concurrency of sessions is not permission for unsafe concurrent writes
 *
 * ## What this does NOT do
 *
 * It does not build a scheduler or a distributed fleet — §11 and §23 forbid starting Phase 07. It
 * proves the primitives a Phase 07 scheduler may consume are sound.
 */

import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HerdrTerminalBackend } from '../../terminal/herdr/HerdrTerminalBackend.js';
import { discoverHerdr } from '../../terminal/herdr/HerdrDiscovery.js';
import { AuthoritativeExecutionRuntime } from './AuthoritativeExecutionRuntime.js';

let backend: HerdrTerminalBackend;
let available = false;
let unavailableReason = '';
let root = '';
const created: string[] = [];
const run = `${Date.now()}`;
/** hc names: 1-32 chars of [a-z0-9-_.]; a 13-digit timestamp overflows that budget. */
const short = run.slice(-6);

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'eam-p06-cp13-'));
  const discovery = await discoverHerdr();
  available = discovery.available;
  if (!discovery.available) unavailableReason = discovery.reason;
  backend = new HerdrTerminalBackend({ discovery });
});

afterAll(async () => {
  for (const address of created) {
    try {
      await backend.stop(address);
    } catch {
      /* already gone */
    }
  }
  if (root && existsSync(root)) rmSync(root, { recursive: true, force: true });
});

function requireHerdr(ctx: { skip: (note?: string) => void }): boolean {
  if (available) return true;
  ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
  return false;
}

describe('CP-13 — distinct sessions stay distinct', () => {
  it('gives two concurrent sessions separate addresses, pids, workspaces and output', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const wsA = join(root, 'wsA');
    const wsB = join(root, 'wsB');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(wsA, { recursive: true });
    mkdirSync(wsB, { recursive: true });

    const runtime = new AuthoritativeExecutionRuntime(backend);

    const mk = (ws: string, tag: string, attemptId: string) =>
      runtime.execute({
        attemptId,
        argv: ['sh', '-c', `echo ${tag}; pwd > ${tag}-cwd.txt; sleep 25`],
        cwd: ws,
        label: `cp13-${tag.toLowerCase()}-${short}`,
        timeoutMs: 2_000,
      });

    const [a, b] = await Promise.all([
      mk(wsA, 'AAA', `attempt-A-${short}`),
      mk(wsB, 'BBB', `attempt-B-${short}`),
    ]);
    if (a.address) created.push(a.address);
    if (b.address) created.push(b.address);

    // Distinct identity at every level.
    expect(a.attemptId).not.toBe(b.attemptId);
    expect(a.address).toBeTruthy();
    expect(b.address).toBeTruthy();
    expect(a.address).not.toBe(b.address);
    expect(a.pid).not.toBe(b.pid);

    // Output isolation: each session saw only its own marker.
    expect(a.output).toContain('AAA');
    expect(a.output).not.toContain('BBB');
    expect(b.output).toContain('BBB');
    expect(b.output).not.toContain('AAA');

    // Workspace association held: each process ran in its own directory.
    const cwdA = readFileSync(join(wsA, 'AAA-cwd.txt'), 'utf8').trim();
    const cwdB = readFileSync(join(wsB, 'BBB-cwd.txt'), 'utf8').trim();
    expect(cwdA).toContain('wsA');
    expect(cwdB).toContain('wsB');
  }, 20_000);

  it('refuses a second attempt under the same attempt id — duplicate launch prevention', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const runtime = new AuthoritativeExecutionRuntime(backend);
    const attemptId = `attempt-dup-${short}`;

    const first = await runtime.openSession({
      attemptId, argv: ['sh', '-c', 'sleep 20'], cwd: root, label: `cp13-dup-${short}`,
    });
    created.push(first.address);

    // The refusal happens immediately; the timeout covers the surrounding awaits only.
    await expect(
      runtime.execute({ attemptId, argv: ['sh', '-c', 'sleep 5'], cwd: root }),
    ).rejects.toThrow(/duplicate launch/i);
  }, 20_000);
});

describe('CP-13 / CP-08 — exact cancellation (§7)', () => {
  it('cancelling one of two live processes terminates exactly that one', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const victim = await backend.start({
      argv: ['sh', '-c', 'sleep 60'], cwd: root, name: `cp13-victim-${short}`,
    });
    const survivor = await backend.start({
      argv: ['sh', '-c', 'sleep 60'], cwd: root, name: `cp13-survivor-${short}`,
    });
    created.push(survivor.address);

    const victimBefore = await victim.facts();
    const survivorBefore = await survivor.facts();
    expect(victimBefore.termination.kind).toBe('running');
    expect(survivorBefore.termination.kind).toBe('running');

    const stopped = await backend.stop(victim.address);
    expect(stopped.terminated).toBe(true);
    expect(stopped.alreadyExited).toBe(false);

    // The target is gone…
    const victimAfter = await victim.facts();
    expect(victimAfter.termination.kind).toBe('ended');

    // …and the other is untouched: same pid, still running. This is the assertion that makes the
    // cancellation *exact* rather than a class-wide kill.
    const survivorAfter = await survivor.facts();
    expect(survivorAfter.termination.kind).toBe('running');
    expect(survivorAfter.pid).toBe(survivorBefore.pid);
  });

  it('a repeated cancellation stays safe and is classified as already-exited', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', 'sleep 45'], cwd: root, name: `cp13-repeat-${short}`,
    });
    const first = await backend.stop(handle.address);
    const second = await backend.stop(handle.address);

    expect(first.alreadyExited).toBe(false);
    expect(second.alreadyExited).toBe(true);
    // Identical finish record: the second call did not kill anything a second time.
    expect(second.termination).toEqual(first.termination);
  });
});

describe('CP-13 — recovery isolation', () => {
  it('reconciling one attempt does not disturb another', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const runtime = new AuthoritativeExecutionRuntime(backend);
    // openSession, not execute: an interactive session must stay alive while we reconcile around it.
    const kept = await runtime.openSession({
      attemptId: `attempt-kept-${short}`,
      argv: ['sh', '-c', 'sleep 40'],
      cwd: root,
      label: `cp13-kept-${short}`,
    });
    created.push(kept.address);

    // Reconciling a *different* attempt must leave this one alone.
    const reconciled = runtime.reconcile(`attempt-unknown-${short}`, () => undefined);
    expect(reconciled.known).toBe(false);

    const facts = await backend.facts(kept.address);
    expect(facts.termination.kind).toBe('running');
  });
});
