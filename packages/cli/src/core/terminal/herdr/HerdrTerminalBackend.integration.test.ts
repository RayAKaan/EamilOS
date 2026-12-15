/**
 * EAM-P06 CP-06 — integration tests against a **real** `hc` core and **real** processes.
 *
 * ## Evidence class (§G-41/42)
 *
 * These are **controlled-process integration tests**: a real herdr-core, a real terminal, a real
 * `sh` process. They are a stronger class than protocol fixtures and a weaker class than a real AI
 * harness — no AI provider is involved (F-02 stands). They are labelled accordingly wherever cited.
 *
 * ## How they stay honest
 *
 * The suite **skips with a reason** when no core is available, rather than passing. A skipped test
 * is visibly not evidence; a green suite with `hc` absent would be a lie. To run:
 *
 *     curl -fsSL https://releases.herdr.dev/core/install.sh | sh
 *     hc server status          # starts a core
 *     npx vitest run src/core/terminal/herdr
 *
 * Each test uses its own terminal names, and every terminal it starts is killed and removed, so it
 * does not disturb an operator's other work (the upstream manual is explicit that `hc ls` shows the
 * user's other live terminals).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HerdrTerminalBackend } from './HerdrTerminalBackend.js';
import { discoverHerdr } from './HerdrDiscovery.js';

let backend: HerdrTerminalBackend;
let available = false;
let unavailableReason = '';
const created: string[] = [];
const run = `${Date.now()}`;

beforeAll(async () => {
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
});

/**
 * Gate used by every test in this file.
 *
 * CP-06 defect found by running the suite with `hc` removed from PATH: an earlier version of this
 * helper made each test `return expect(skip).toContain(...)`, which **passed**. The suite reported
 * "23 passed" in 6 ms with no core at all — a silent pass dressed as evidence, the exact §AG
 * failure this phase is meant to avoid.
 *
 * Returning `ctx.skip(reason)` makes vitest report the test as **skipped**, so a reader can see
 * that no evidence was produced rather than inferring evidence from green. A skip is honest; a
 * pass without execution is not.
 */
function requireHerdr(ctx: { skip: (note?: string) => void }): boolean {
  if (available) return true;
  ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
  return false;
}

describe('capabilities — negotiated, not assumed', () => {
  it('reports the running core’s version and generation', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const caps = await backend.capabilities();
    expect(caps.available).toBe(true);
    expect(caps.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(caps.generation).toBe(1);
  });

  it('reports the methods the core advertises, which is fewer than the published schema', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const caps = await backend.capabilities();
    // CP-03 P06-D-04: schema says 44, this core advertises 36. Discovery must use the core.
    expect(caps.methods.length).toBeGreaterThan(0);
    expect(caps.methods).toContain('terminal.run');
    expect(caps.methods).toContain('terminal.get');
  });

  it('advertises the native status channel and keep/restore', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const caps = await backend.capabilities();
    expect(caps.nativeStatus).toBe(true);
    expect(caps.keep).toBe(true);
  });
});

describe('starting a real terminal', () => {
  it('starts a real process and reports a stable address', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', 'echo P06-START; sleep 30'],
      cwd: '/tmp',
      name: `eam-p06-start-${run}`,
      correlation: { missionId: 'm-p06', taskId: 't-p06', executionId: 'e-p06' },
    });
    created.push(handle.address);

    // The address is the identity. It is OPAQUE: the docs illustrate the shape as `t7`, but real
    // cores assign `t1v`, `t1w`, `t1x`… (found by this test failing: an earlier version asserted
    // /^t\d+$/, which over-specified a format the core does not guarantee). What matters is that it
    // is non-empty, and that the same token keeps identifying the same terminal.
    expect(typeof handle.address).toBe('string');
    expect(handle.address.length).toBeGreaterThan(0);

    const facts = await handle.facts();
    expect(facts.state).toBe('live');
    // Identity stability: reading by that address returns that address.
    expect(facts.address).toBe(handle.address);

    // And it is stable across reads, not a per-call handle.
    const again = await handle.facts();
    expect(again.address).toBe(handle.address);
    expect(again.pid).toBe(facts.pid);
    expect(facts.pid).toBeGreaterThan(0);
    expect(facts.termination).toEqual({ kind: 'running' });
  });

  it('reports no native status for a plain program, rather than inventing one', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', 'sleep 30'],
      cwd: '/tmp',
      name: `eam-p06-plain-${run}`,
    });
    created.push(handle.address);

    const facts = await handle.facts();
    // The single most important observation in the phase: absence is not a state.
    expect(facts.nativeStatus.kind).toBe('none');
    expect(facts.termination.kind).toBe('running');
  });

  it('reads real output that the real process actually wrote', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', 'echo P06-SCREEN-MARKER; sleep 30'],
      cwd: '/tmp',
      name: `eam-p06-screen-${run}`,
    });
    created.push(handle.address);

    await new Promise((resolve) => setTimeout(resolve, 600));
    const read = await backend.readScreen(handle.address, 5);
    expect(read.text).toContain('P06-SCREEN-MARKER');
    // A read is allowed to be partial; the flag exists so partial output is not presented as whole.
    expect(typeof read.complete).toBe('boolean');
    expect(['screen', 'history', 'stitched']).toContain(read.how);
  });
});

describe('termination is observed, never assumed (§G-31)', () => {
  it('establishes termination from a finish record, not from the kill call', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', 'sleep 45'], cwd: '/tmp', name: `eam-p06-kill-${run}`,
    });
    created.push(handle.address);

    const stop = await backend.stop(handle.address);
    expect(stop.terminated).toBe(true);
    expect(stop.alreadyExited).toBe(false);
    expect(stop.termination.kind).toBe('ended');
    if (stop.termination.kind !== 'ended') throw new Error('unreachable');
    // A signalled death, distinguishable from a clean exit.
    expect(stop.termination.reason).toBe('killed');
    expect(stop.termination.signal).toBeGreaterThan(0);
    expect(stop.termination.exitCode).toBeNull();
    expect(stop.termination.finishedMs).toBeGreaterThan(0);
  });

  it('reports an already-finished terminal as alreadyExited, not as a fresh termination', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', 'sleep 45'], cwd: '/tmp', name: `eam-p06-rekill-${run}`,
    });
    created.push(handle.address);

    const first = await backend.stop(handle.address);
    const second = await backend.stop(handle.address);

    expect(first.terminated).toBe(true);
    expect(first.alreadyExited).toBe(false);
    // `hc kill` succeeds on a finished terminal. The second call must not claim it killed anything.
    expect(second.terminated).toBe(true);
    expect(second.alreadyExited).toBe(true);
    expect(second.termination).toEqual(first.termination);
  });
});

describe('native status is read from the channel, never scraped from the screen', () => {
  it('records a real OSC 7501 report and carries it as advisory', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const ESC = String.fromCharCode(27);
    const osc = (body: string) => `${ESC}]7501;${body}${ESC}\\`;
    const handle = await backend.start({
      argv: ['sh', '-c', `printf '${osc('state=working:app=eamilos:progress=7')}'; sleep 30`],
      cwd: '/tmp',
      name: `eam-p06-status-${run}`,
    });
    created.push(handle.address);

    await new Promise((resolve) => setTimeout(resolve, 600));
    const facts = await handle.facts();

    expect(facts.nativeStatus.kind).toBe('reported');
    if (facts.nativeStatus.kind !== 'reported') throw new Error('unreachable');
    expect(facts.nativeStatus.state).toBe('working');
    expect(facts.nativeStatus.progress).toBe(7);
    // §C.4 — always advisory, never authoritative.
    expect(facts.nativeStatus.advisory).toBe(true);
  });
});
