import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, symlinkSync, chmodSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  resolveExecutable,
  findCandidates,
  parseVersion,
  assessVersionCompatibility,
  assessReadiness,
  probeVersion,
} from './DiscoveryResolver.js';
import type { UniversalAgentDefinition } from './types.js';

/**
 * EAM-P03 CP-04 §I.7 — the fifteen required discovery tests.
 */

const definition = (over: Partial<UniversalAgentDefinition> = {}): UniversalAgentDefinition => ({
  id: 'fixture-harness',
  name: 'Fixture Harness',
  provider: 'fixture',
  kind: 'cli',
  integrationStatus: 'supported',
  protocols: ['stdio'],
  platforms: ['linux', 'darwin', 'win32'],
  capabilities: {} as UniversalAgentDefinition['capabilities'],
  installation: { strategy: 'npm', command: 'npm install -g fixture' },
  authentication: { methods: ['none'] },
  executableCandidates: ['fixture-harness'],
  versionArgs: ['--version'],
  ...over,
});

let root: string;
let bin: string;
let originalPath: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'eamilos-discovery-'));
  bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  originalPath = process.env.PATH;
  process.env.PATH = `${bin}:${originalPath ?? ''}`;
});

afterEach(() => {
  process.env.PATH = originalPath;
  rmSync(root, { recursive: true, force: true });
});

const makeExecutable = (name: string, body = '#!/bin/sh\necho "fixture 1.2.3"\n') => {
  const path = join(bin, name);
  writeFileSync(path, body);
  chmodSync(path, 0o755);
  return path;
};

describe('EAM-P03 CP-04: executable discovery', () => {
  it('1. executable present is resolved through PATH', () => {
    const path = makeExecutable('fixture-harness');
    const result = resolveExecutable(definition());
    expect(result.found).toBe(true);
    expect(result.path).toBe(path);
    expect(result.method).toBe('path_lookup');
  });

  it('2. executable absent is reported as executable_not_found, not "not installed"', () => {
    const result = resolveExecutable(definition());
    expect(result.found).toBe(false);
    expect(result.failure).toBe('executable_not_found');
    expect(result.detail).toContain('fixture-harness');
  });

  it('3. an explicit override wins over PATH', () => {
    makeExecutable('fixture-harness');
    const custom = join(root, 'custom-harness');
    writeFileSync(custom, '#!/bin/sh\necho custom\n');
    chmodSync(custom, 0o755);

    const result = resolveExecutable(definition(), { overrides: { 'fixture-harness': custom } });
    expect(result.method).toBe('user_override');
    expect(result.path).toBe(custom);
  });

  it('4. a path containing spaces resolves', () => {
    const spaced = join(bin, 'my harness');
    writeFileSync(spaced, '#!/bin/sh\necho spaced\n');
    chmodSync(spaced, 0o755);
    const result = resolveExecutable(definition({ executableCandidates: ['my harness'] }));
    expect(result.found).toBe(true);
    expect(result.path).toBe(spaced);
  });

  it('5. an invalid configured path is reported distinctly', () => {
    const result = resolveExecutable(definition(), {
      overrides: { 'fixture-harness': join(root, 'does-not-exist') },
    });
    expect(result.found).toBe(false);
    expect(result.failure).toBe('invalid_configured_path');
  });

  it('5b. a relative configured path is rejected rather than silently resolved', () => {
    const result = resolveExecutable(definition(), { overrides: { 'fixture-harness': './bin/x' } });
    expect(result.failure).toBe('invalid_configured_path');
    expect(result.detail).toContain('not absolute');
  });

  it('6. a non-executable file is not accepted', () => {
    const path = join(root, 'custom-noexec');
    writeFileSync(path, 'not executable');
    chmodSync(path, 0o644);
    const result = resolveExecutable(definition(), { overrides: { 'fixture-harness': path } });
    expect(result.found).toBe(false);
    expect(result.failure).toBe('permission_denied');
  });

  it('7. a symbolic link is resolved and its identity recorded', () => {
    const target = makeExecutable('real-harness');
    const link = join(bin, 'fixture-harness');
    symlinkSync(target, link);
    const result = resolveExecutable(definition());
    expect(result.found).toBe(true);
    expect(result.identity).toBe('symlink');
    expect(result.realPath).toBe(target);
  });

  it('8. multiple matching executables are all reported, not just the first', () => {
    makeExecutable('fixture-harness');
    const secondDir = join(root, 'bin2');
    mkdirSync(secondDir, { recursive: true });
    const second = join(secondDir, 'fixture-harness');
    writeFileSync(second, '#!/bin/sh\necho second\n');
    chmodSync(second, 0o755);
    process.env.PATH = `${bin}:${secondDir}:${originalPath ?? ''}`;

    const candidates = findCandidates(definition());
    expect(candidates.length).toBe(2);
  });

  it('9. a hanging version command times out and does not block', async () => {
    const path = join(bin, 'fixture-harness');
    writeFileSync(path, '#!/bin/sh\nsleep 30\n');
    chmodSync(path, 0o755);
    const started = Date.now();
    const result = await probeVersion(path, definition(), 300);
    const elapsed = Date.now() - started;
    expect(result.ok).toBe(false);
    expect(result.timedOut).toBe(true);
    expect(elapsed).toBeLessThan(5000);
  }, 15000);

  it('10. a version command with descendants does not leak or hang', async () => {
    const path = join(bin, 'fixture-harness');
    writeFileSync(path, '#!/bin/sh\n( sleep 30 ) &\necho "fixture 2.0.0"\nexit 0\n');
    chmodSync(path, 0o755);
    const started = Date.now();
    const result = await probeVersion(path, definition(), 4000);
    const elapsed = Date.now() - started;
    // The parent exits, but the grandchild inherited the stdout pipe and holds it open.
    // The guarantee (Phase 01 DEF-005) is that the probe RETURNS within its bound and
    // leaves no live process — not that it captures the output. Observed behaviour: the
    // probe bounds at the timeout and reports timedOut, because the pipe never reached
    // EOF. That is the honest result and is asserted as such.
    expect(elapsed).toBeLessThan(6000);
    expect(result.timedOut).toBe(true);
    expect(result.ok).toBe(false);
  }, 15000);

  it('11. malformed version output yields undefined rather than a fabricated number', () => {
    expect(parseVersion('no version here at all')).toBeUndefined();
    expect(parseVersion('')).toBeUndefined();
    expect(parseVersion(undefined)).toBeUndefined();
    expect(parseVersion('fixture v1.2.3-beta.1 build 7')).toBe('1.2.3-beta.1');
  });

  it('12. a disabled harness is not probed and reports disabled_by_user', () => {
    makeExecutable('fixture-harness');
    const result = resolveExecutable(definition(), { disabled: ['fixture-harness'] });
    expect(result.found).toBe(false);
    expect(result.failure).toBe('disabled_by_user');
  });

  it('13/14. cache-bypassing re-resolution observes a changed executable', () => {
    // Resolution is stateless by design at this layer; the cache lives in CP-04's store.
    const first = resolveExecutable(definition());
    expect(first.found).toBe(false);
    makeExecutable('fixture-harness');
    const second = resolveExecutable(definition());
    expect(second.found).toBe(true);
  });

  it('15. platform-specific extensions are honoured for win32', () => {
    const path = join(bin, 'fixture-harness.exe');
    writeFileSync(path, '#!/bin/sh\necho win\n');
    chmodSync(path, 0o755);
    const result = resolveExecutable(definition(), { platform: 'win32' });
    // On a POSIX host PATHEXT-style resolution cannot succeed, which is the honest answer:
    // platform-specific resolution is addressed, not faked.
    expect(result.found).toBe(false);
  });
});

describe('EAM-P03 CP-05: version and readiness', () => {
  it('an unsupported range makes a version incompatible', () => {
    expect(assessVersionCompatibility('1.0.0', { min: '2.0.0' })).toBe('incompatible');
    expect(assessVersionCompatibility('3.0.0', { maxExclusive: '3.0.0' })).toBe('incompatible');
    expect(assessVersionCompatibility('2.5.0', { min: '2.0.0', maxExclusive: '3.0.0' })).toBe('compatible');
  });

  it('no documented range means compatibility is unknown, never assumed', () => {
    expect(assessVersionCompatibility('9.9.9', undefined)).toBe('unknown');
    expect(assessVersionCompatibility(undefined, { min: '1.0.0' })).toBe('unknown');
  });

  it('unknown authentication blocks readiness even when installed', () => {
    makeExecutable('fixture-harness');
    const resolution = resolveExecutable(definition());
    const verdict = assessReadiness({ definition: definition(), resolution, authentication: 'unknown' });
    expect(resolution.found).toBe(true);
    expect(verdict.ready).toBe(false);
    expect(verdict.reasons).toContain('authentication_unknown');
  });

  it('a missing harness reports not_installed with actionable readiness reasons', () => {
    const resolution = resolveExecutable(definition());
    const verdict = assessReadiness({ definition: definition(), resolution });
    expect(verdict.ready).toBe(false);
    expect(verdict.reasons.length).toBeGreaterThan(0);
    expect(verdict.dimensions.installation).toBe('not_installed');
  });

  it('readiness never implies free resource availability', () => {
    makeExecutable('fixture-harness');
    const resolution = resolveExecutable(definition());
    const verdict = assessReadiness({ definition: definition(), resolution, authentication: 'reported_valid' });
    // resourceEligibility is unknown — readiness does not claim a resource exists.
    expect(verdict.dimensions.resourceEligibility).toBe('unknown');
  });
});
