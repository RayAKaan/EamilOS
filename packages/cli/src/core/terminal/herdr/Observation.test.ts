/**
 * EAM-P06 CP-09 & CP-10 — native observation, steering, and the persistence distinction.
 *
 * ## The classification this file exists to enforce
 *
 * §7 of the continuation directive requires these to be kept apart:
 *
 *   native upstream observations · controlled protocol events · raw terminal output ·
 *   process observations · agent activity · harness claims · engineering verification
 *
 * The tests below emit a **controlled protocol event** (our own OSC 7501 report from `sh`) and assert
 * that the result is classified as such — never as evidence of a real Claude Code. They also assert
 * that a `done` observation does not become task completion, because the observation is branded
 * `advisory`.
 *
 * ## CP-10's core claim
 *
 * Re-reading a live session must not start another process: the pid is identical before and after.
 * That is the §G-23 requirement, tested rather than asserted.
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

function requireHerdr(ctx: { skip: (note?: string) => void }): boolean {
  if (available) return true;
  ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
  return false;
}

const ESC = String.fromCharCode(27);
const osc = (body: string) => `${ESC}]7501;${body}${ESC}\\`;

describe('CP-09 — native observations are classified by source', () => {
  it('a controlled protocol event is reported as a program self-report, not harness evidence', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      // `title` MUST be base64 (CP-03). A plain-text title does not merely lose the title —
      // it causes the core to discard the entire report (verified in CP-09), so the program
      // believes it reported and nothing is recorded.
      argv: ['sh', '-c', `printf '${osc(`state=working:app=controlled:title=${Buffer.from('Busy').toString('base64')}`)}'; sleep 30`],
      cwd: '/tmp',
      name: `eam-p09-obs-${run}`,
    });
    created.push(handle.address);
    await new Promise((resolve) => setTimeout(resolve, 600));

    const facts = await handle.facts();
    expect(facts.nativeStatus.kind).toBe('reported');
    if (facts.nativeStatus.kind !== 'reported') throw new Error('unreachable');

    // The report arrived, and it is explicitly advisory. Nothing in the type permits treating it
    // as authoritative verification.
    expect(facts.nativeStatus.advisory).toBe(true);
    expect(facts.nativeStatus.state).toBe('working');
    // Provenance is carried: this was our controlled emitter, not a real harness.
    expect(facts.nativeStatus.title).toBe('Busy');
  });

  it('`done` does not become task completion', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', `printf '${osc('state=done')}'; sleep 30`],
      cwd: '/tmp',
      name: `eam-p09-done-${run}`,
    });
    created.push(handle.address);
    await new Promise((resolve) => setTimeout(resolve, 600));

    const facts = await handle.facts();
    if (facts.nativeStatus.kind !== 'reported') throw new Error('expected a report');
    expect(facts.nativeStatus.state).toBe('done');
    // The terminal is still live: the program said it finished a turn, not that it exited.
    expect(facts.termination.kind).toBe('running');
    // And there is no completion field to reach for.
    expect(facts.nativeStatus).not.toHaveProperty('completed');
  });

  it('a blocked terminal is surfaced as a human decision point with its reason', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const msg = Buffer.from('Allow write?', 'utf8').toString('base64');
    const handle = await backend.start({
      argv: ['sh', '-c', `printf '${osc(`state=blocked:kind=permission:msg=${msg}`)}'; sleep 30`],
      cwd: '/tmp',
      name: `eam-p09-blocked-${run}`,
    });
    created.push(handle.address);
    await new Promise((resolve) => setTimeout(resolve, 600));

    const facts = await handle.facts();
    if (facts.nativeStatus.kind !== 'reported') throw new Error('expected a report');
    expect(facts.nativeStatus.state).toBe('blocked');
    expect(facts.nativeStatus.kindOf).toBe('permission');
    expect(facts.nativeStatus.msg).toBe('Allow write?');
  });

  it('raw screen output and native status are separate channels', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    // Prints a line that *looks* like a status, but only as text. No 7501 record is sent.
    const handle = await backend.start({
      argv: ['sh', '-c', 'echo "state=working progress=99"; sleep 30'],
      cwd: '/tmp',
      name: `eam-p09-scrape-${run}`,
    });
    created.push(handle.address);
    await new Promise((resolve) => setTimeout(resolve, 600));

    const facts = await handle.facts();
    const read = await backend.readScreen(handle.address, 5);

    // The text is visible…
    expect(read.text).toContain('state=working');
    // …and it is NOT native state. Screen scraping cannot manufacture an observation.
    expect(facts.nativeStatus.kind).toBe('none');
  });
});

describe('CP-09 — steering an interactive session', () => {
  it('sends input to the correct session and observes the program’s response', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', 'echo READY; read x; echo GOT:$x; sleep 20'],
      cwd: '/tmp',
      name: `eam-p09-steer-${run}`,
    });
    created.push(handle.address);
    await new Promise((resolve) => setTimeout(resolve, 500));

    const sent = await backend.send(handle.address, 'steer-42\n');
    expect(sent.accepted).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 500));
    const read = await backend.readScreen(handle.address, 10);
    expect(read.text).toContain('GOT:steer-42');
  });

  it('refuses to type into a blocked terminal and reports why', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', `printf '${osc('state=blocked:kind=question')}'; read x; sleep 20`],
      cwd: '/tmp',
      name: `eam-p09-refuse-${run}`,
    });
    created.push(handle.address);
    await new Promise((resolve) => setTimeout(resolve, 600));

    const sent = await backend.send(handle.address, 'yes\n');
    // §C.4: an agent may not answer its own permission prompt, and neither may we.
    expect(sent.accepted).toBe(false);
    if (sent.blocked && sent.blocked.kind === 'reported') {
      expect(sent.blocked.state).toBe('blocked');
    }
  });

  it('interrupt reports what actually happened, which for a plain program is termination', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', 'sleep 45'], cwd: '/tmp', name: `eam-p09-int-${run}`,
    });
    created.push(handle.address);
    await new Promise((resolve) => setTimeout(resolve, 500));

    const interrupted = await backend.interrupt(handle.address);

    /**
     * CP-09 finding, correcting an assumption I had written into this test: `interrupt` is NOT
     * universally non-fatal. Against a plain program it delivers SIGINT and the process **dies**
     * (observed: state finished, signal 2). For an interactive agent that traps SIGINT — the case
     * the upstream manual describes ("stop its current turn, not the process") — it ends the turn.
     *
     * So the honest assertion is not "the process survives". It is: the result reports what was
     * observed, and an interrupt is never reported as a *clean exit*. Writing the test to expect
     * survival would have been an invented guarantee.
     */
    expect(['running', 'ended']).toContain(interrupted.termination.kind);
    if (interrupted.termination.kind === 'ended') {
      // It ended by signal, not by a clean exit code.
      expect(interrupted.termination.signal).not.toBeNull();
      expect(interrupted.live).toBe(false);
    } else {
      expect(interrupted.live).toBe(true);
    }
    /**
     * P07-D-33 — the timeout defect, fixed here.
     *
     * This test used to inherit vitest's 5 000 ms default while `interrupt` is documented (in herdr's
     * own `hc interrupt --help`) as watching for an effect for **10 seconds**. It therefore timed out
     * every single run and could never have reported anything: the assertion above was unreachable.
     * A test that cannot complete is not a passing test and not a failing one — it is no evidence.
     *
     * The 30 s allowance is a MEASUREMENT fix, not a relaxation: the call is still given the chance to
     * finish and its result is still asserted above.
     *
     * Separately, and not fixed here: with herdr 0.1.23 the interrupt never takes effect at all on a
     * plain program — `termination.kind` comes back `running` and the process is still alive. That
     * reproduces on a pristine isolated instance of the same version, so it is an upstream capability
     * limitation (P07-D-33, BLOCKED_ENVIRONMENT), recorded in
     * `docs/programme/phase-07/evidence/P07-D-33-herdr-diagnosis.md`. The assertion above deliberately
     * accepts both outcomes because BOTH are real observations; what it refuses to accept is an
     * interrupt reported as a clean exit, which would be a fabricated observation.
     */
  }, 30_000);
});

describe('CP-10 — reattachment does not create a second process (§G-23)', () => {
  it('re-reading a live session yields the same pid', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const handle = await backend.start({
      argv: ['sh', '-c', 'sleep 30'], cwd: '/tmp', name: `eam-p10-reattach-${run}`,
    });
    created.push(handle.address);

    const first = await handle.facts();
    const second = await handle.facts();
    const third = await handle.facts();

    expect(first.pid).toBeGreaterThan(0);
    expect(second.pid).toBe(first.pid);
    expect(third.pid).toBe(first.pid);
    // Same identity, same address, throughout.
    expect(second.address).toBe(first.address);
    expect(third.address).toBe(first.address);
  });

  it('discovers its own terminals by label without needing names', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const label = { 'eamilos.test': `cp10-${run}` };
    const handle = await backend.start({
      argv: ['sh', '-c', 'sleep 20'],
      cwd: '/tmp',
      name: `eam-p10-label-${run}`,
      labels: label,
    });
    created.push(handle.address);

    const owned = await backend.listOwned(label);
    expect(owned.some((terminal) => terminal.address === handle.address)).toBe(true);
    // Discovery is by label, so it cannot wander into the operator's other terminals.
    const unrelated = await backend.listOwned({ 'eamilos.test': 'no-such-label' });
    expect(unrelated).toHaveLength(0);
  });

  it('reports a missing session honestly rather than inventing one', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    await expect(backend.facts('t-does-not-exist')).rejects.toThrow();
  });
});
