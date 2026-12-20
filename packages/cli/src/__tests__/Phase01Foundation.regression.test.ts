import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { execFileSync } from 'node:child_process';

import { checkDependencies } from '../commands/doctor.js';
import { UniversalAgentRegistry } from '../core/agents/universal/UniversalAgentRegistry.js';
import { probeProcess, firstLine } from '../core/agents/universal/probeProcess.js';
import type { UniversalAgentDefinition } from '../core/agents/universal/types.js';
import { validateCommand, validateConfig } from '../commands/validate.js';

/**
 * Regression tests for Phase 01 CP-04 / CP-05 defects.
 *
 * EAM-P01-DEF-002 — `doctor` reported Node.js built-ins as missing.
 * EAM-P01-DEF-003 — `validate` never signalled failure.
 */

describe('EAM-P01-DEF-002: doctor core dependency check', () => {
  it('does not report Node.js built-in modules as missing (ESM require trap)', async () => {
    const check = await checkDependencies();

    // The defect: path/fs/os/crypto were always reported missing because the
    // ESM package has no `require`, so every probe threw ReferenceError.
    expect(check.message).not.toMatch(/Missing:.*path/);
    expect(check.message).not.toMatch(/\bcrypto\b.*missing/i);
    expect(check.status).toBe('pass');
  });

  it('reports a specific, actionable message rather than a bare module list', async () => {
    const check = await checkDependencies();
    expect(check.name).toBe('Core dependencies');
    expect(typeof check.message).toBe('string');
    expect(check.message.length).toBeGreaterThan(0);
    // opencode-ai is intentionally optional and must never be demanded here.
    expect(check.message).not.toMatch(/opencode-ai/);
  });
});

describe('EAM-P01-DEF-003: validate reports outcome', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'eamilos-validate-test-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns false when no configuration file can be found', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const missing = join(dir, 'does-not-exist.yaml');

    const result = await validateCommand({ config: missing, verbose: false });

    expect(result).toBe(false);
  });

  it('returns false for an invalid configuration file', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const bad = join(dir, 'eamilos.yaml');
    // An empty document has no provider/model and must not validate.
    writeFileSync(bad, 'provider: null\nmodel: null\n', 'utf8');

    const result = await validateCommand({ config: bad, verbose: false });

    expect(result).toBe(false);
  });

  it('exposes validity through validateConfig for programmatic gating', async () => {
    const bad = join(dir, 'eamilos.yaml');
    writeFileSync(bad, 'provider: null\nmodel: null\n', 'utf8');

    const result = await validateConfig(bad);

    expect(result.valid).toBe(false);
    expect(Array.isArray(result.errors)).toBe(true);
  });
});

/**
 * EAM-P01-DEF-005 (P1) — harness discovery hung indefinitely when a harness
 * on PATH had a blocking `--version`.
 *
 * Observed before the repair: `agents list` 90s+ and `agents doctor` 300s+,
 * both still running when the external timeout ceiling killed them.
 *
 * The critical detail found during diagnosis: the probe's *promise* always
 * settled within its 3s bound. The hang was that the CLI **never exited**,
 * because `child.kill()` killed only the shell wrapper while the surviving
 * grandchild kept the inherited stdout/stderr pipes open and pinned the Node
 * event loop. A test that measures promise latency therefore cannot detect
 * this defect — it must run a real process and require it to exit.
 *
 * This test therefore executes a real child process that calls the probe
 * against a harness spawning a blocking grandchild, and asserts the process
 * exits on its own.
 */
describe('EAM-P01-DEF-005: discovery must not pin the CLI process open', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'eamilos-def005-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const buildProbe = (outDir: string): string => {
    const entry = join(outDir, 'entry.ts');
    writeFileSync(entry, `import { UniversalAgentRegistry } from '${join(process.cwd(), 'src/core/agents/universal/UniversalAgentRegistry.ts')}';

const registry = new UniversalAgentRegistry([{
  id: 'hanging-fixture',
  name: 'Hanging Fixture',
  kind: 'cli',
  description: 'fixture',
  executableCandidates: [process.env.FIXTURE_HARNESS as string],
  versionArgs: ['--version'],
}] as never);

const started = Date.now();
registry.detectAll({ timeoutMs: 400 }).then((results) => {
  console.log('RESULT ' + JSON.stringify(results) + ' elapsed=' + (Date.now() - started));
});
`, 'utf8');

    const bundle = join(outDir, 'probe.cjs');
    // esbuild is hoisted to the workspace root, not the package.
    const esbuildBin = require.resolve('esbuild/bin/esbuild');
    execFileSync(esbuildBin, [
      entry, '--bundle', '--platform=node', '--format=cjs',
      '--outfile=' + bundle, '--log-level=error',
    ]);
    return bundle;
  };

  it('exits on its own when a harness blocks forever and spawns a grandchild', () => {
    if (process.platform === 'win32') return; // POSIX process-group semantics only

    const harness = join(dir, 'hanging-harness');
    // The grandchild is the poison: it inherits stdout/stderr and outlives the
    // shell, exactly like an `npx`/`sh` wrapper around a real harness.
    writeFileSync(harness, '#!/bin/sh\n( sleep 30 ) &\nsleep 30\n', { mode: 0o755 });

    const bundle = buildProbe(dir);
    const started = Date.now();
    let stdout = '';
    let timedOut = false;

    try {
      stdout = execFileSync(process.execPath, [bundle], {
        env: { ...process.env, FIXTURE_HARNESS: harness },
        timeout: 15000,
        encoding: 'utf8',
        // stdio must be piped: that inheritance is what the defect needs.
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      const err = error as { stdout?: string; signal?: string; killed?: boolean };
      timedOut = Boolean(err.killed) || err.signal === 'SIGTERM';
      stdout = err.stdout ?? '';
    }

    const elapsed = Date.now() - started;
    try { execFileSync('pkill', ['-f', harness]); } catch { /* nothing left */ }

    // Pre-fix: this process is still alive at the 15s ceiling.
    expect(timedOut).toBe(false);
    expect(elapsed).toBeLessThan(12000);
    expect(stdout).toContain('RESULT');
    expect(stdout).toContain('timeout after 400ms');
  }, 30000);
});

/**
 * EAM-P01-DEF-005 had four independent copies. Repairing one would have left
 * the others latent, so all probe call sites now share `probeProcess`. These
 * tests pin the shared contract rather than any single caller.
 */
describe('probeProcess: shared bounded probe contract', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'eamilos-probe-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const fixture = (name: string, body: string): string => {
    const path = join(dir, name);
    writeFileSync(path, body, { mode: 0o755 });
    return path;
  };

  it('returns ok with the first output line for a successful command', async () => {
    const result = await probeProcess(
      process.execPath,
      ['-e', 'console.log("ok-harness 2.0.14"); console.log("extra noise")'],
      3000,
    );

    expect(result.ok).toBe(true);
    expect(result.code).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(firstLine(result.output)).toBe('ok-harness 2.0.14');
  });

  it('reports a non-zero exit as not ok, preserving the message', async () => {
    const result = await probeProcess(
      process.execPath,
      ['-e', 'console.error("install is corrupt"); process.exit(127)'],
      3000,
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe(127);
    expect(result.error).toContain('install is corrupt');
  });

  it('reports a missing executable without throwing', async () => {
    const result = await probeProcess(join(dir, 'does-not-exist'), ['--version'], 3000);

    expect(result.ok).toBe(false);
    expect(result.timedOut).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it('bounds a blocking command and reports the timeout', async () => {
    const started = Date.now();
    const result = await probeProcess(
      process.execPath,
      ['-e', 'setTimeout(() => {}, 30000)'],
      400,
    );
    const elapsed = Date.now() - started;

    expect(result.ok).toBe(false);
    expect(result.timedOut).toBe(true);
    expect(result.error).toContain('probe timeout after 400ms');
    expect(elapsed).toBeLessThan(5000);
    // probeProcess terminates the process tree on timeout; no POSIX pkill needed.
  }, 15000);

  it('does not leak a grandchild that would pin the event loop open', async () => {
    if (process.platform === 'win32') return; // POSIX process-group semantics only

    const hang = fixture('hang-tree', '#!/bin/sh\n( sleep 30 ) &\nsleep 30\n');

    // Run inside a real process: the defect is a failure to exit, not a
    // failure to resolve, so it can only be observed from outside.
    const entry = join(dir, 'entry.ts');
    writeFileSync(entry, `import { probeProcess } from '${join(process.cwd(), 'src/core/agents/universal/probeProcess.ts')}';
probeProcess(process.env.FIXTURE as string, [], 400).then((r) => console.log('RESULT timedOut=' + r.timedOut));
`, 'utf8');
    const bundle = join(dir, 'probe.cjs');
    execFileSync(require.resolve('esbuild/bin/esbuild'), [
      entry, '--bundle', '--platform=node', '--format=cjs',
      '--outfile=' + bundle, '--log-level=error',
    ]);

    let stdout = '';
    let timedOut = false;
    try {
      stdout = execFileSync(process.execPath, [bundle], {
        env: { ...process.env, FIXTURE: hang },
        timeout: 15000,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      const err = error as { stdout?: string; signal?: string; killed?: boolean };
      timedOut = Boolean(err.killed) || err.signal === 'SIGTERM';
      stdout = err.stdout ?? '';
    }
    try { execFileSync('pkill', ['-f', hang]); } catch { /* gone */ }

    expect(timedOut).toBe(false);
    expect(stdout).toContain('RESULT timedOut=true');
  }, 30000);
});
