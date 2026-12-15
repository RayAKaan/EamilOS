import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CallsignRegistry } from '../core/identity/CallsignRegistry.js';

describe('CallsignRegistry', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'eamilos-callsign-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('should assign callsigns in order', async () => {
    // EAM-P01-DEF-011: this previously used './.eamilos/test_session.json',
    // a repository-relative path, so every run wrote into the checkout.
    const registry = new CallsignRegistry(join(dir, 'session.json'));
    await registry.assign(['claude-cli', 'opencode']);
    expect(registry.callsignFor('claude-cli')).toBe('Alpha');
    expect(registry.callsignFor('opencode')).toBe('Beta');
    expect(registry.resolve('Alpha')).toBe('claude-cli');
  });
});
