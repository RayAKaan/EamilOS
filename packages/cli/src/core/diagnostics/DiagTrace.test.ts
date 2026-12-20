import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { diagTrace, installDiagResourceSampler } from './DiagTrace.js';

const dirs: string[] = [];
function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'eamilos-diag-'));
  dirs.push(dir);
  return join(dir, 'trace.jsonl');
}

const previous = { diag: process.env.EAMILOS_DIAG, file: process.env.EAMILOS_DIAG_FILE };
afterEach(() => {
  if (previous.diag === undefined) delete process.env.EAMILOS_DIAG;
  else process.env.EAMILOS_DIAG = previous.diag;
  if (previous.file === undefined) delete process.env.EAMILOS_DIAG_FILE;
  else process.env.EAMILOS_DIAG_FILE = previous.file;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('DiagTrace', () => {
  it('writes nothing unless EAMILOS_DIAG=1', () => {
    delete process.env.EAMILOS_DIAG;
    const file = tempFile();
    process.env.EAMILOS_DIAG_FILE = file;
    diagTrace('loop.start');
    expect(existsSync(file)).toBe(false);
  });

  it('appends bounded JSON rows with monotonic elapsed time and active resources', () => {
    const file = tempFile();
    process.env.EAMILOS_DIAG = '1';
    process.env.EAMILOS_DIAG_FILE = file;
    diagTrace('loop.start', { executeThroughHarnesses: false });
    for (let i = 0; i < 100; i += 1) diagTrace('loop.observe', { iteration: i });

    const rows = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    const first = rows[0]!;
    expect(first.phase).toBe('loop.start');
    expect(first.executeThroughHarnesses).toBe(false);
    expect(typeof first.elapsedMs).toBe('number');
    expect(Array.isArray(first.resources)).toBe(true);
    // Per-phase output is capped rather than growing with the loop.
    expect(rows.filter((row) => row.phase === 'loop.observe')).toHaveLength(40);
  });

  it('never throws on an unserialisable extra', () => {
    process.env.EAMILOS_DIAG = '1';
    process.env.EAMILOS_DIAG_FILE = tempFile();
    expect(() => diagTrace('loop.start', { bad: 1n })).not.toThrow();
  });

  it('samples resources from an unref\'ed timer', async () => {
    const file = tempFile();
    process.env.EAMILOS_DIAG = '1';
    process.env.EAMILOS_DIAG_FILE = file;
    installDiagResourceSampler([5]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const rows = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(rows.some((row) => row.phase === 'sample.resources' && row.sampleAtMs === 5)).toBe(true);
  });
});
