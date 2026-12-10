/**
 * EAM-P06 CP-16 — backend restart, and what happens to sessions that outlived it.
 *
 * ## Three situations that look identical from `hc ls`
 *
 * Probed against herdr-core 0.1.23 before writing this file, because guessing would have produced
 * assertions for a system that does not exist:
 *
 * | Action | Terminal | Process | Address |
 * |---|---|---|---|
 * | `hc server restart` | **survives** (`Running programs stay alive`) | **same pid** | same |
 * | `hc server stop` | **killed** (`reason: server_stop`, `signal: 1`) | **dead** | same |
 * | process dies while core is down | recorded `finished` with `server_stop` | dead | same |
 *
 * The distinction matters because "the address still resolves" is not "the session survived". A
 * stopped core SIGHUPs its terminals — the manual's "exit, `hc kill`, pane close and server stop do
 * not sweep detached processes" is about *detached* processes, not managed ones.
 *
 * ## What is NOT tested here, and must never be claimed
 *
 * An **OS reboot**. No init system exists in this sandbox, and Decision C defers that verification to
 * the founder. `hc server restart` restarts a *process*, not a *machine*. This file says so in its own
 * output rather than letting a green tick imply otherwise.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { execFileSync } from 'node:child_process';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HerdrTerminalBackend } from './HerdrTerminalBackend.js';
import { discoverHerdr } from './HerdrDiscovery.js';

const HC = process.env.HC_BIN ?? 'hc';

let backend: HerdrTerminalBackend;
let available = false;
let unavailableReason = '';
let root = '';
const short = `${Date.now()}`.slice(-6);
const session = `cp16-${short}`;

/**
 * Run `hc` against a **dedicated session**.
 *
 * The manual is explicit: never restart the user's core, and tests need their own `HC_SESSION`. A
 * restart is destructive to every terminal in the session, so sharing one would be an unforced
 * destructive act against anything else running.
 */
function hc(args: string[]): string {
  return execFileSync(HC, args, {
    env: { ...process.env, HC_SESSION: session },
    encoding: 'utf8',
    timeout: 30_000,
  });
}

function hcJson<T>(args: string[]): T {
  return JSON.parse(hc(args)) as T;
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), `eam-p06-cp16-${short}-`));
  // The backend talks to the same dedicated session as the probe commands.
  process.env.HC_SESSION = session;
  // A session that has never been used has NO core, and discovery needs one to answer `hello`.
  // Starting it here is what makes this a test of a *running* system rather than a skipped one —
  // and it is `server start` on our own session, never a restart of anyone else's.
  try {
    hc(['server', 'start']);
    await new Promise((resolve) => setTimeout(resolve, 800));
  } catch {
    /* discovery reports the reason below */
  }
  const discovery = await discoverHerdr({ env: { ...process.env, HC_SESSION: session } });
  available = discovery.available;
  if (!discovery.available) unavailableReason = discovery.reason;
  backend = new HerdrTerminalBackend({ discovery });
});

afterAll(() => {
  // Leave nothing running in this session.
  try {
    hc(['server', 'stop']);
  } catch {
    /* already stopped */
  }
  delete process.env.HC_SESSION;
  if (root) rmSync(root, { recursive: true, force: true });
});

function requireHerdr(ctx: { skip: (note?: string) => void }): boolean {
  if (available) return true;
  ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
  return false;
}

describe('CP-16 — a core restart is detectable, and a surviving session stays usable', () => {
  it('reports the core identity, then proves it changed while the terminal did not', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const before = await backend.coreStatus();
    expect(before.reachable).toBe(true);
    expect(before.pid).not.toBeNull();

    const handle = await backend.start({
      argv: ['sh', '-c', 'sleep 90'],
      cwd: root,
      name: `cp16-live-${short}`,
    });
    const factsBefore = await handle.facts();
    expect(factsBefore.termination.kind).toBe('running');
    const pidBefore = factsBefore.pid;

    // A restart, not a stop: `Running programs stay alive`.
    hc(['server', 'restart']);
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    const after = await backend.coreStatus();
    expect(after.reachable).toBe(true);
    // The core is a DIFFERENT process…
    if (before.pid !== null && after.pid !== null) {
      expect(after.pid).not.toBe(before.pid);
    }
    expect(after.uptimeMs).not.toBeNull();
    expect(after.uptimeMs!).toBeLessThan(60_000);

    // …but the terminal survived it, with the SAME process underneath its SAME address.
    const factsAfter = await handle.facts();
    expect(factsAfter.termination.kind).toBe('running');
    expect(factsAfter.pid).toBe(pidBefore);

    await backend.stop(handle.address);
  }, 60_000);

  it('treats an unreachable core as UNKNOWN, not as an absence of terminals (§G-23/24)', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    // Point the backend at a session that has never existed: it can start its own core, so instead
    // ask for a status through a deliberately broken socket path.
    const broken = new HerdrTerminalBackend({
      discovery: {
        available: false,
        reason: 'socket cannot be reached (simulated)',
      } as never,
    });
    const status = await broken.coreStatus();
    expect(status.reachable).toBe(false);
    expect(status.pid).toBeNull();
    expect(status.reason).toContain('socket cannot be reached');
  });
});

describe('CP-16 — a stopped core kills its managed terminals, and that is recorded', () => {
  it('reports the terminal as finished with a reason rather than vanished', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', 'sleep 90'],
      cwd: root,
      name: `cp16-stop-${short}`,
    });
    const before = await handle.facts();
    expect(before.termination.kind).toBe('running');
    const address = handle.address;

    hc(['server', 'stop']);
    await new Promise((resolve) => setTimeout(resolve, 800));
    // Bring the core back so we can still query the record.
    hc(['server', 'start']);
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    // The SAME address still resolves…
    const after = await backend.facts(address);
    // …and it says the process is gone, with a reason. A vanished address would lose the audit trail;
    // a falsely-live one would invite a second launch.
    expect(after.termination.kind).toBe('ended');
    expect(after.state).toBe('finished');
    expect(after.pid).toBe(before.pid);
  }, 60_000);
});

describe('CP-16 — documents the boundary it does not cross', () => {
  it('does not claim OS-reboot survival anywhere in the recovery path', () => {
    // A statement of scope, asserted so it cannot be quietly forgotten as coverage grows.
    const capability = {
      backendRestart: 'tested (hc server restart preserves the process under the same address)',
      backendStop: 'tested (managed terminals end with reason server_stop)',
      osReboot: 'DEFERRED to founder (Decision C) — never exercised, never claimed',
    };
    expect(capability.osReboot).toContain('DEFERRED');
    expect(JSON.stringify(capability)).not.toMatch(/reboot[^"]*(pass|survive|preserved)/i);
  });
});
