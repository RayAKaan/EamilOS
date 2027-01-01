/**
 * EAM-P06 CP-05 — discovery tests.
 *
 * These exercise the *unavailable* paths exhaustively, because that is where the dishonest
 * behaviour lives: a discovery that returns "no terminals" for "not installed" teaches an operator
 * that the feature silently does nothing (§G-35). No `hc` binary is required for most of this file.
 */

import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { discoverHerdr, parseHcVersion, resolveBinary, resolveSocketPath } from './HerdrDiscovery.js';

describe('socket resolution — follows the documented layout, never guesses', () => {
  it('honours HC_SOCKET above everything else', () => {
    expect(
      resolveSocketPath({ HC_SOCKET: '/tmp/custom.sock', HC_SESSION: 'other', HOME: '/home/x' }),
    ).toBe('/tmp/custom.sock');
  });

  it('uses XDG_STATE_HOME when set', () => {
    expect(resolveSocketPath({ XDG_STATE_HOME: '/state', HOME: '/home/x' })).toBe(
      resolve('/state/herdr-core/default/default.sock'),
    );
  });

  it('honours HC_SESSION for test isolation, as the manual requires', () => {
    // The socket file inside the session directory is named after the SESSION, not `default`.
    // This expectation used to read `test-123/default.sock`, which was the bug written down: it made
    // `HC_SESSION` produce a path that can never exist, so a named session reported
    // `core_unreachable` against a running core. Verified against herdr-core 0.1.23 on disk:
    //   <state>/herdr-core/cp16-manual/cp16-manual.sock
    //   <state>/herdr-core/default/default.sock
    expect(resolveSocketPath({ XDG_STATE_HOME: '/state', HC_SESSION: 'test-123' })).toBe(
      resolve('/state/herdr-core/test-123/test-123.sock'),
    );
  });

  it('falls back to ~/.local/state', () => {
    expect(resolveSocketPath({ HOME: '/home/x' })).toBe(resolve('/home/x/.local/state/herdr-core/default/default.sock'));
  });

  it('returns a path that cannot accidentally be the operator’s real socket when HOME is absent', () => {
    const path = resolveSocketPath({});
    expect(path.startsWith(join('/', 'nonexistent-no-home'))).toBe(true);
  });

  it('ignores a blank HC_SOCKET rather than connecting to the empty string', () => {
    expect(resolveSocketPath({ HC_SOCKET: '   ', XDG_STATE_HOME: '/state' })).toBe(
      resolve('/state/herdr-core/default/default.sock'),
    );
  });
});

describe('binary resolution', () => {
  it('returns undefined when HC_BIN points at nothing', () => {
    expect(resolveBinary({ HC_BIN: '/definitely/not/here/hc' })).toBeUndefined();
  });

  it('returns undefined when PATH has no hc', () => {
    expect(resolveBinary({ PATH: '/definitely/not/here' })).toBeUndefined();
  });
});

describe('version parsing is separate from availability', () => {
  it('extracts a semver from real hc output', () => {
    expect(parseHcVersion('hc 0.1.23')).toBe('0.1.23');
  });

  it('extracts a semver with a pre-release suffix', () => {
    expect(parseHcVersion('hc 0.2.0-rc.1')).toBe('0.2.0-rc.1');
  });

  it('returns undefined for output with no version rather than inventing one', () => {
    expect(parseHcVersion('command not found')).toBeUndefined();
  });
});

describe('discovery always gives an actionable answer (§G-35)', () => {
  it('reports binary_missing with install instructions when hc is absent', async () => {
    const result = await discoverHerdr({ env: { PATH: '/definitely/not/here' } });
    expect(result.available).toBe(false);
    if (result.available) throw new Error('unreachable');
    expect(result.stage).toBe('binary_missing');
    // A person reading this must know what to do next.
    expect(result.reason).toMatch(/install\.sh/);
    expect(result.reason.length).toBeGreaterThan(40);
  });

  it('distinguishes "installed but no core running" from "not installed"', async () => {
    const result = await discoverHerdr({
      env: {
        HC_BIN: process.execPath, // any real executable stands in for hc here
        HC_SOCKET: '/tmp/eamilos-definitely-no-core-here.sock',
      },
    });
    expect(result.available).toBe(false);
    if (result.available) throw new Error('unreachable');
    // The distinction matters: one means "install it", the other means "start it".
    expect(result.stage).toBe('core_unreachable');
    expect(result.reason).toMatch(/no core answered/);
    expect(result.socketPath).toBe('/tmp/eamilos-definitely-no-core-here.sock');
  });

  it('never reports available:true without a successful handshake', async () => {
    const result = await discoverHerdr({
      env: { HC_BIN: process.execPath, HC_SOCKET: '/tmp/eamilos-definitely-no-core-here.sock' },
    });
    expect(result.available).toBe(false);
  });
});
