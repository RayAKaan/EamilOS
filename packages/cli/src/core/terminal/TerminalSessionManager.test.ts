import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TerminalSessionManager } from './TerminalSessionManager.js';

let directory: string | undefined;
afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = undefined;
});

function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

describe('TerminalSessionManager waitForExit timeout', () => {
  it('bounds retained output while preserving truncation evidence', async () => {
    const manager = new TerminalSessionManager();
    const session = await manager.createSession('bounded-output', process.execPath, ['-e', "process.stdout.write('x'.repeat(10000)); process.stderr.write('y'.repeat(10000))"], process.cwd(), 'execution', {}, 128);
    const finished = await manager.waitForExit(session.id, 5_000);
    expect(Buffer.byteLength(finished.stdout)).toBeLessThanOrEqual(128);
    expect(Buffer.byteLength(finished.stderr)).toBeLessThanOrEqual(128);
    expect(finished.stdoutTruncated).toBe(true);
    expect(finished.stderrTruncated).toBe(true);
  });

  it('waits for the real process-tree stop and does not report success while a child survives', async () => {
    directory = mkdtempSync(join(tmpdir(), 'terminal-timeout-'));
    const pidFile = join(directory, 'pids.json');
    const manager = new TerminalSessionManager();
    const source = [
      "const { spawn } = require('node:child_process');",
      "const fs = require('node:fs');",
      "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      "fs.writeFileSync(process.argv[1] + '.tmp', JSON.stringify({ parent: process.pid, child: child.pid }));",
      "fs.renameSync(process.argv[1] + '.tmp', process.argv[1]);",
      'setInterval(() => {}, 1000);',
    ].join('\n');
    const session = await manager.createSession('timeout-regression', process.execPath, ['-e', source, pidFile], directory, 'execution');

    const waitStartedAt = Date.now();
    const timeoutWait = manager.waitForExit(session.id, 250);
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline) {
      try { readFileSync(pidFile, 'utf8'); break; }
      catch { await new Promise((resolve) => setTimeout(resolve, 10)); }
    }
    const pids = JSON.parse(readFileSync(pidFile, 'utf8')) as { parent: number; child: number };
    await expect(timeoutWait).rejects.toThrow(/exceeded 250ms and was stopped/);
    expect(Date.now() - waitStartedAt).toBeGreaterThanOrEqual(250);
    expect(manager.getSession(session.id)?.status).toBe('exited');

    const cleanupDeadline = Date.now() + 1_000;
    while (Date.now() < cleanupDeadline && (isAlive(pids.parent) || isAlive(pids.child))) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(isAlive(pids.parent)).toBe(false);
    expect(isAlive(pids.child)).toBe(false);
  });
});
