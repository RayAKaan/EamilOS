/**
 * EAM-P06 CP-04 — contract tests.
 *
 * These are **protocol-shaped unit tests**: pure functions, no `hc`, no process. Under §G-41/42 they
 * are the weakest evidence class the programme recognises, and CP-04 §6 says so explicitly. They
 * prove that the rules are enforced by code rather than merely described in a document. They do
 * **not** prove anything runs against Herdr — that is CP-06, and it needs a real process.
 */

import { describe, expect, it } from 'vitest';

import {
  assertCapabilitiesUsable,
  observeNativeStatus,
  observeTermination,
  resolveAddressByName,
  type TerminalBackendCapabilities,
} from './TerminalBackendContract.js';

const availableCapabilities: TerminalBackendCapabilities = {
  available: true,
  version: '0.1.23',
  generation: 1,
  methods: ['hello', 'terminal.run', 'terminal.get'],
  nativeStatus: true,
  keep: true,
};

describe('capabilities — an absence must be actionable (§G-35)', () => {
  it('rejects unavailable-without-reason, which is a silent no-op in disguise', () => {
    expect(() =>
      assertCapabilitiesUsable({ available: false, methods: [], nativeStatus: false, keep: false }),
    ).toThrow(/unavailable without a reason/);
  });

  it('rejects an unavailable report whose reason is only whitespace', () => {
    expect(() =>
      assertCapabilitiesUsable({
        available: false,
        reason: '   ',
        methods: [],
        nativeStatus: false,
        keep: false,
      }),
    ).toThrow(/unavailable without a reason/);
  });

  it('accepts a well-formed unavailable report, because absence is a real result', () => {
    expect(() =>
      assertCapabilitiesUsable({
        available: false,
        reason: 'herdr-core (hc) is not installed; install it to enable Herdr terminals.',
        methods: [],
        nativeStatus: false,
        keep: false,
      }),
    ).not.toThrow();
  });

  it('requires a negotiated version when available', () => {
    expect(() =>
      assertCapabilitiesUsable({ ...availableCapabilities, version: undefined }),
    ).toThrow(/must report the version/);
  });

  it('accepts the verified shape', () => {
    expect(() => assertCapabilitiesUsable(availableCapabilities)).not.toThrow();
  });
});

describe('termination — a record predicate, never a call result (§G-31)', () => {
  it('treats a live record as running regardless of how the call went', () => {
    expect(observeTermination({ state: 'live', callSucceeded: true })).toEqual({ kind: 'running' });
  });

  it('REFUSES to infer termination from a successful call alone', () => {
    // The CP-01 hazard: `hc kill` on an already-finished terminal returns success.
    const observed = observeTermination({ callSucceeded: true });
    expect(observed.kind).not.toBe('ended');
    expect(observed).toEqual({ kind: 'running' });
  });

  it('reports ended only when a finish timestamp was actually observed', () => {
    expect(
      observeTermination({ state: 'finished', finishedMs: 1_796_931_000_000, exitCode: 0, reason: 'exited' }),
    ).toEqual({ kind: 'ended', reason: 'exited', exitCode: 0, signal: null, finishedMs: 1_796_931_000_000 });
  });

  it('distinguishes a signalled death from a normal exit rather than flattening them', () => {
    const killed = observeTermination({ state: 'finished', finishedMs: 5, exitCode: null, signal: 1, reason: 'killed' });
    const exited = observeTermination({ state: 'finished', finishedMs: 5, exitCode: 0, reason: 'exited' });
    expect(killed).not.toEqual(exited);
    expect(killed.kind === 'ended' && killed.signal).toBe(1);
    expect(exited.kind === 'ended' && exited.exitCode).toBe(0);
  });

  it('reports UNKNOWN, not ended, when finished arrives with no timestamp', () => {
    // A core that restarted can report a terminal finished without having observed its exit.
    const observed = observeTermination({ state: 'finished', finishedMs: null, callSucceeded: true });
    expect(observed.kind).toBe('unknown');
    expect(observed.kind === 'unknown' && observed.why).toMatch(/never observed/);
  });

  it('reports UNKNOWN for a non-finite timestamp rather than treating NaN as a time', () => {
    expect(observeTermination({ state: 'finished', finishedMs: Number.NaN }).kind).toBe('unknown');
  });
});

describe('native status — advisory, and absence is normal (§C.4, §G-19/20/21)', () => {
  it('reports none for a plain program, which is the common case', () => {
    const observed = observeNativeStatus({ status: null, reported: false });
    expect(observed.kind).toBe('none');
    expect(observed.kind === 'none' && observed.why).toMatch(/plain programs report none/);
  });

  it('reports none for an unrecognised state instead of passing it through', () => {
    expect(observeNativeStatus({ status: { state: 'thinking' } }).kind).toBe('none');
  });

  it('carries the program’s own words and brands them advisory', () => {
    const observed = observeNativeStatus({
      status: { state: 'working', title: 'Thinking', progress: 42 },
      statusMs: 1000,
      turn: 3,
    });
    expect(observed.kind).toBe('reported');
    if (observed.kind !== 'reported') throw new Error('unreachable');
    expect(observed.state).toBe('working');
    expect(observed.title).toBe('Thinking');
    expect(observed.progress).toBe(42);
    expect(observed.turn).toBe(3);
    // §C.4: an agent's self-report can never be authoritative.
    expect(observed.advisory).toBe(true);
  });

  it('never treats `done` as task completion — it is only the program’s word', () => {
    const observed = observeNativeStatus({ status: { state: 'done' } });
    expect(observed.kind === 'reported' && observed.state).toBe('done');
    // There is deliberately no `completed: true` field to reach for.
    expect(observed).not.toHaveProperty('completed');
  });

  it('surfaces a blocked terminal as a human decision point, carrying the reason', () => {
    const observed = observeNativeStatus({ status: { state: 'blocked', kind: 'permission', msg: 'Allow write?' } });
    if (observed.kind !== 'reported') throw new Error('expected a report');
    expect(observed.state).toBe('blocked');
    expect(observed.kindOf).toBe('permission');
    expect(observed.msg).toBe('Allow write?');
  });

  it('drops an unrecognised blocked-kind rather than inventing one', () => {
    const observed = observeNativeStatus({ status: { state: 'blocked', kind: 'nonsense' } });
    expect(observed.kind === 'reported' && observed.kindOf).toBeUndefined();
  });
});

describe('identity — address is identity, names collide (§G-24)', () => {
  const candidates = [
    { name: 'live1', address: 't2' },
    { name: 'live1', address: 't3' },
    { name: 'io1', address: 't4' },
  ];

  it('resolves an unambiguous name', () => {
    expect(resolveAddressByName('io1', candidates)).toEqual({ kind: 'resolved', address: 't4' });
  });

  it('refuses to resolve an ambiguous name instead of picking the newest', () => {
    // This is the exact CP-01 hazard: hc resolved `live1` to the newer terminal silently.
    const resolved = resolveAddressByName('live1', candidates);
    expect(resolved.kind).toBe('ambiguous');
    expect(resolved.kind === 'ambiguous' && resolved.addresses).toEqual(['t2', 't3']);
  });

  it('reports absence distinctly from ambiguity', () => {
    expect(resolveAddressByName('nope', candidates)).toEqual({ kind: 'absent' });
  });
});
