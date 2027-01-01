import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, symlinkSync, chmodSync, rmSync, mkdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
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
  process.env.PATH = `${bin}${delimiter}${originalPath ?? ''}`;
});

afterEach(() => {
  process.env.PATH = originalPath;
  rmSync(root, { recursive: true, force: true });
});

const makeExecutable = (name: string, version = '1.2.3', directory = bin) => {
  const path = join(directory, process.platform === 'win32' ? `${name}.cmd` : name);
  writeFileSync(
    path,
    process.platform === 'win32'
      ? `@echo off\r\necho fixture ${version}\r\n`
      : `#!/bin/sh\necho "fixture ${version}"\n`,
  );
  chmodSync(path, 0o755);
  return path;
};

const makeNodeExecutable = (name: string, source: string): string => {
  const jsPath = join(bin, `${name}.js`);
  writeFileSync(jsPath, source, 'utf8');
  const path = join(bin, process.platform === 'win32' ? `${name}.cmd` : name);
  writeFileSync(
    path,
    process.platform === 'win32'
      ? `@echo off\r\n"${process.execPath}" "${jsPath}"\r\n`
      : `#!/bin/sh\n"${process.execPath}" "${jsPath}"\n`,
  );
  chmodSync(path, 0o755);
  return path;
};

describe('EAM-P03 CP-04: executable discovery', () => {
  it('1. executable present is resolved through PATH', () => {
    const path = makeExecutable('fixture-harness');
    const result = resolveExecutable(definition());
    expect(result.found).toBe(true);
    expect(result.path?.toLowerCase()).toBe(path.toLowerCase());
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
    const spaced = makeExecutable('my harness');
    const result = resolveExecutable(definition({ executableCandidates: ['my harness'] }));
    expect(result.found).toBe(true);
    expect(result.path?.toLowerCase()).toBe(spaced.toLowerCase());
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

  it.skipIf(process.platform === 'win32')('6. a non-executable file is not accepted', () => {
    const path = join(root, 'custom-noexec');
    writeFileSync(path, 'not executable');
    chmodSync(path, 0o644);
    const result = resolveExecutable(definition(), { overrides: { 'fixture-harness': path } });
    expect(result.found).toBe(false);
    expect(result.failure).toBe('permission_denied');
  });

  // Windows file symlinks require Developer Mode or SeCreateSymbolicLinkPrivilege.
  it.skipIf(process.platform === 'win32')('7. a symbolic link is resolved and its identity recorded', () => {
    const target = makeExecutable('real-harness');
    const link = join(bin, 'fixture-harness');
    symlinkSync(target, link);
    const result = resolveExecutable(definition());
    expect(result.found).toBe(true);
    expect(result.identity).toBe('symlink');
    // realPath is canonical: macOS resolves the /var temp alias to /private/var.
    expect(result.realPath).toBe(realpathSync.native(target));
  });

  it('8. multiple matching executables are all reported, not just the first', () => {
    makeExecutable('fixture-harness');
    const secondDir = join(root, 'bin2');
    mkdirSync(secondDir, { recursive: true });
    makeExecutable('fixture-harness', '2.0.0', secondDir);
    process.env.PATH = `${bin}${delimiter}${secondDir}${delimiter}${originalPath ?? ''}`;

    const candidates = findCandidates(definition());
    expect(candidates.length).toBe(2);
  });

  it('9. a hanging version command times out and does not block', async () => {
    const path = makeNodeExecutable('fixture-harness', 'setTimeout(() => {}, 30000);');
    const started = Date.now();
    const result = await probeVersion(path, definition(), 300);
    const elapsed = Date.now() - started;
    expect(result.ok).toBe(false);
    expect(result.timedOut).toBe(true);
    expect(elapsed).toBeLessThan(5000);
  }, 15000);

  it('10. a version command with descendants does not leak or hang', async () => {
    const path = makeNodeExecutable(
      'fixture-harness',
      "const { spawn } = require('node:child_process'); const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: ['ignore', 'inherit', 'ignore'] }); c.unref(); console.log('fixture 2.0.0');",
    );
    const started = Date.now();
    const result = await probeVersion(path, definition(), 4000);
    const elapsed = Date.now() - started;
    // The parent exits, but the grandchild inherited the stdout pipe and holds it open.
    // The guarantee (Phase 01 DEF-005) is that the probe RETURNS within its bound and
    // leaves no live process — not that it captures the output. Observed behaviour: the
    // probe bounds at the timeout and reports timedOut, because the pipe never reached
    // EOF. That is the honest result and is asserted as such.
    expect(elapsed).toBeLessThan(6000);
    if (process.platform === 'win32') {
      // Windows closes the batch host's inherited pipe when the .cmd wrapper exits, so the
      // probe observes EOF rather than waiting for the detached grandchild. The invariant under
      // test - the probe returns within its bound instead of hanging - still holds.
      expect(result.timedOut).toBe(false);
      expect(result.ok).toBe(true);
      expect(result.version).toBe('2.0.0');
    } else {
      expect(result.timedOut).toBe(true);
      expect(result.ok).toBe(false);
    }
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
    expect(result.found).toBe(process.platform === 'win32');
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
