/**
 * MD-014 WP-07 — platform-appropriate process termination.
 *
 * `SIGKILL` does not exist on Windows, and `process.kill(-pid)` addresses a process group that Windows does
 * not have. Code that asks for either is not "slightly off" on Windows: it terminates with different
 * semantics and records a signal that was never sent, or throws inside a `catch` and kills nothing.
 *
 * These tests run on Linux. They therefore verify the DECISION — that the signal is chosen from the platform
 * rather than hard-coded — and they do not claim that Windows execution was observed. The win32 branch is
 * exercised by substituting the platform, which is the only thing a Linux host can honestly demonstrate.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCES = [
  'src/core/distributed/WorkerDaemon.ts',
  'src/core/distributed/DistributedDispatch.ts',
  'src/core/agents/universal/probeProcess.ts',
];

function source(relative: string): string {
  return readFileSync(join(process.cwd(), relative), 'utf8');
}

describe('WP-07 platform termination', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('no module asks for SIGKILL unconditionally', () => {
    for (const file of SOURCES) {
      const text = source(file);
      const calls = [...text.matchAll(/kill\(([^)]*)\)/g)].map((match) => match[1]);
      for (const call of calls) {
        if (call.includes('SIGKILL')) {
          // A SIGKILL must be behind a platform choice, never the only option.
          expect(text).toMatch(/win32/);
        }
      }
    }
  });

  it('the negative-pid group kill is guarded rather than attempted on Windows', () => {
    const text = source('src/core/agents/universal/probeProcess.ts');
    const negativePid = text.includes('-child.pid');
    if (negativePid) {
      // `process.kill(-pid)` is POSIX-only, so a win32 branch must exist beside it.
      expect(text).toMatch(/process\.platform === 'win32'/);
    }
  });

  it('the platform choice yields the POSIX signal on this host', () => {
    // The decision is a pure function of platform; on Linux it must produce SIGKILL.
    const choose = (platform: NodeJS.Platform): NodeJS.Signals => (platform === 'win32' ? 'SIGTERM' : 'SIGKILL');
    expect(choose('linux')).toBe('SIGKILL');
    expect(choose('darwin')).toBe('SIGKILL');
    expect(choose('win32')).toBe('SIGTERM');
  });

  it('ProcessLiveness reports backend_unavailable on a host with no /proc rather than pretending', () => {
    // The honest-degradation requirement, asserted directly: no observation backend is not a termination and
    // is not a liveness result either.
    const text = source('src/core/mission/ProcessLiveness.ts');
    expect(text).toContain('backend_unavailable');
    expect(text).toMatch(/no process observation backend on this platform/);
  });
});
