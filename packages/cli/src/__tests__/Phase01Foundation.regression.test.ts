import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkDependencies } from '../commands/doctor.js';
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
