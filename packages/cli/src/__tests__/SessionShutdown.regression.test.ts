import { describe, expect, it, afterEach } from 'vitest';
import { TerminalSessionManager } from '../core/terminal/TerminalSessionManager.js';

/**
 * EAM-P01-DEF-013 (P1) — session stop waited a flat 3s, never escalated, and
 * leaked grandchildren.
 *
 * Observed before the repair:
 *   - a session that exits immediately on SIGINT still blocked shutdown 3001ms
 *   - a session spawning `sleep 300` left that child alive after stop
 *   - the survivor inherited the stdio pipes and kept the host process alive
 *     indefinitely, so the test harness itself needed a hard kill
 *
 * A stop that leaves processes running is not a shutdown. These tests use real
 * processes and check the OS, not a mock.
 */
describe('EAM-P01-DEF-013: session shutdown is prompt, escalating and complete', () => {
  const managers: TerminalSessionManager[] = [];

  const mkManager = (): TerminalSessionManager => {
    const m = new TerminalSessionManager();
    managers.push(m);
    return m;
  };

  afterEach(async () => {
    // Never let a failing test leak into the next one or pin the runner.
    await Promise.allSettled(managers.map((m) => m.stopAll()));
    managers.length = 0;
  });

  const alive = (pid: number): boolean => {
    try { process.kill(pid, 0); return true; } catch { return false; }
  };

  it('returns promptly when the process exits on the first signal', async () => {
    if (process.platform === 'win32') return;
    const mgr = mkManager();
    const session = await mgr.createSession('fixture', '/bin/sh', ['-c', "trap 'exit 0' INT; while true; do sleep 1; done"], '/tmp', 'execution' as never);
    await new Promise((r) => setTimeout(r, 300));

    const started = Date.now();
    await mgr.stopSession(session.id);
    const elapsed = Date.now() - started;

    // Was a flat ~3000ms regardless of behaviour.
    expect(elapsed).toBeLessThan(800);
  }, 20000);

  it('escalates past a process that ignores SIGINT', async () => {
    if (process.platform === 'win32') return;
    const mgr = mkManager();
    const session = await mgr.createSession('fixture', '/bin/sh', ['-c', "trap '' INT; while true; do sleep 1; done"], '/tmp', 'execution' as never);
    await new Promise((r) => setTimeout(r, 300));

    await mgr.stopSession(session.id);
    await new Promise((r) => setTimeout(r, 200));

    expect(session.pid).toBeDefined();
    expect(alive(session.pid as number)).toBe(false);
  }, 20000);

  it('escalates all the way to SIGKILL for a process that ignores INT and TERM', async () => {
    if (process.platform === 'win32') return;
    const mgr = mkManager();
    const session = await mgr.createSession('fixture', '/bin/sh', ['-c', "trap '' INT TERM; while true; do sleep 1; done"], '/tmp', 'execution' as never);
    await new Promise((r) => setTimeout(r, 300));

    const started = Date.now();
    await mgr.stopSession(session.id);
    const elapsed = Date.now() - started;
    await new Promise((r) => setTimeout(r, 200));

    expect(alive(session.pid as number)).toBe(false);
    // SIGINT window (1.5s) + SIGTERM window (1.5s) + SIGKILL settle (1s).
    expect(elapsed).toBeLessThan(5000);
  }, 20000);

  it('does not leak a grandchild after stopping the session', async () => {
    if (process.platform === 'win32') return;
    const mgr = mkManager();
    const pidFile = `/tmp/eamilos-def013-grandchild-${process.pid}-${Date.now()}.txt`;
    const session = await mgr.createSession(
      'fixture', '/bin/sh',
      ['-c', `sh -c 'sleep 300' & echo $! > ${pidFile}; while true; do sleep 1; done`],
      '/tmp', 'execution' as never,
    );
    await new Promise((r) => setTimeout(r, 500));

    const { readFileSync } = await import('node:fs');
    const grandchildPid = Number(readFileSync(pidFile, 'utf8').trim());
    expect(grandchildPid).toBeGreaterThan(0);
    expect(alive(grandchildPid)).toBe(true);

    await mgr.stopSession(session.id);
    await new Promise((r) => setTimeout(r, 300));

    // Pre-repair this stayed alive, inheriting the pipes.
    expect(alive(grandchildPid)).toBe(false);
    try { (await import('node:fs')).unlinkSync(pidFile); } catch { /* ignore */ }
  }, 20000);
});
