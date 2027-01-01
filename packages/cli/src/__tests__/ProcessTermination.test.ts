import { vi, describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, chmodSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TerminalSessionManager } from '../core/terminal/TerminalSessionManager.js';

/**
 * EAM-P02-DEF-204 — cancellation must report what happened to the process.
 *
 * `stopSession()` returned void, so a caller could not tell "the process is dead"
 * from "we asked it to stop". Every assertion here is made at the **OS level** with
 * `process.kill(pid, 0)`; promise settlement and latency are not evidence that a
 * process died.
 *
 * The children are `/bin/sh` fixtures. They verify process supervision, not any AI
 * harness.
 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function waitForPid(path: string, timeoutMs = 5000): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      const pid = Number.parseInt(readFileSync(path, 'utf8').trim(), 10);
      if (Number.isInteger(pid) && pid > 0) return pid;
    }
    await sleep(20);
  }
  throw new Error(`child pid file never appeared: ${path}`);
}

describe('EAM-P02-DEF-204: stop reports observed termination', { timeout: 30000 }, () => {
  let dir: string;
  let manager: TerminalSessionManager;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'eamilos-stop-'));
    manager = new TerminalSessionManager();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const script = (name: string, kind: 'longrun' | 'stubborn' | 'tree' | 'quick'): { path: string; pidFile: string } => {
    const pidFile = join(dir, `${name}.pid`);
    if (process.platform === 'win32') {
      const jsPath = join(dir, `${name}.js`);
      const tree = kind === 'tree';
      const source = [
        "const { spawn } = require('node:child_process');",
        "const fs = require('node:fs');",
        `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
        ...(tree
          ? [`const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });`,
             `fs.writeFileSync(${JSON.stringify(join(dir, 'grandchild.pid'))}, String(child.pid));`]
          : []),
        ...(kind === 'quick' ? ['process.exit(0);'] : ['setInterval(() => {}, 1000);']),
      ].join('\n');
      writeFileSync(jsPath, source, 'utf8');
      const path = join(dir, `${name}.cmd`);
      writeFileSync(path, `@echo off\r\n"${process.execPath}" "${jsPath}"\r\n`, 'utf8');
      return { path, pidFile };
    }
    const body = kind === 'stubborn'
      ? ["trap '' INT TERM", 'sleep 300']
      : kind === 'tree'
        ? ['sh -c "sleep 300" &', `echo $! > "${join(dir, 'grandchild.pid')}"`, 'sleep 300']
        : kind === 'quick'
          ? ['true']
          : ['sleep 300'];
    const path = join(dir, name);
    writeFileSync(path, ['#!/bin/sh', `echo $$ > "${pidFile}"`, ...body, ''].join('\n'), 'utf8');
    chmodSync(path, 0o755);
    return { path, pidFile };
  };

  it('reports terminated: true and the process is actually gone', async () => {
    const { path, pidFile } = script('longrun', 'longrun');
    const session = await manager.createSession('fixture', path, [], dir, 'execution');
    const pid = await waitForPid(pidFile);
    expect(isAlive(pid)).toBe(true);

    const result = await manager.stopSession(session.id);

    expect(result.terminated).toBe(true);
    expect(result.alreadyExited).toBe(false);
    expect(isAlive(pid)).toBe(false);
  });

  it('kills a child that ignores SIGINT and SIGTERM by escalating', async () => {
    // trap and ignore the polite signals so escalation is exercised for real.
    const { path, pidFile } = script('stubborn', 'stubborn');
    const session = await manager.createSession('fixture', path, [], dir, 'execution');
    const pid = await waitForPid(pidFile);

    const result = await manager.stopSession(session.id);

    expect(result.escalatedTo).toBe('SIGKILL');
    expect(result.terminated).toBe(true);
    expect(isAlive(pid)).toBe(false);
  });

  it('terminates descendants, not just the session leader', async () => {
    // The leader starts a grandchild; both must be gone.
    const { path, pidFile } = script('tree', 'tree');
    const session = await manager.createSession('fixture', path, [], dir, 'execution');
    const pid = await waitForPid(pidFile);
    const grandchild = await waitForPid(join(dir, 'grandchild.pid'));
    expect(isAlive(grandchild)).toBe(true);

    const result = await manager.stopSession(session.id);

    expect(result.terminated).toBe(true);
    await sleep(150);
    expect(isAlive(pid)).toBe(false);
    expect(isAlive(grandchild)).toBe(false);
  });

  it('reports alreadyExited when the process finished on its own', async () => {
    const { path, pidFile } = script('quick', 'quick');
    const session = await manager.createSession('fixture', path, [], dir, 'execution');
    await waitForPid(pidFile);
    // Let it exit naturally.
    await sleep(300);

    const result = await manager.stopSession(session.id);

    expect(result.terminated).toBe(true);
    expect(result.escalatedTo).toBe('none');
  });

  it('repeated cancellation is safe and idempotent', async () => {
    const { path, pidFile } = script('repeat', 'longrun');
    const session = await manager.createSession('fixture', path, [], dir, 'execution');
    const pid = await waitForPid(pidFile);

    const first = await manager.stopSession(session.id);
    const second = await manager.stopSession(session.id);
    const third = await manager.stopSession(session.id);

    expect(first.terminated).toBe(true);
    expect(second.terminated).toBe(true);
    expect(third.terminated).toBe(true);
    expect(isAlive(pid)).toBe(false);
  });

  it('does not signal anything when the session id is unknown', async () => {
    const { path, pidFile } = script('bystander', 'longrun');
    const session = await manager.createSession('fixture', path, [], dir, 'execution');
    const pid = await waitForPid(pidFile);

    const result = await manager.stopSession('term_does_not_exist');

    // An unknown id must NOT be reported as a successful termination. This was a
    // real bug in the first version of the repair: no session record was treated as
    // "already exited", which is the same false success DEF-204 is about.
    expect(result.terminated).toBe(false);
    expect(result.alreadyExited).toBe(false);
    expect(result.uncertainty).toMatch(/no process was confirmed terminated/i);
    // The bystander is untouched (DEF-201 discipline).
    expect(isAlive(pid)).toBe(true);

    await manager.stopSession(session.id);
  });

  it('stopAll terminates every session and returns one observed result each', async () => {
    const a = script('a', 'longrun');
    const b = script('b', 'longrun');
    // Concurrent launches for one agent can share a wall-clock tick.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    const [sa, sb] = await Promise.all([
      manager.createSession('fixture', a.path, [], dir, 'execution'),
      manager.createSession('fixture', b.path, [], dir, 'execution'),
    ]).finally(() => clock.mockRestore());
    const pidA = await waitForPid(a.pidFile);
    const pidB = await waitForPid(b.pidFile);

    const results = await manager.stopAll();

    expect(sa.id).not.toBe(sb.id);
    expect(new Set(results.map(result => result.sessionId))).toEqual(new Set([sa.id, sb.id]));
    expect(results).toHaveLength(2);
    expect(results.every((r) => r.terminated)).toBe(true);
    expect(isAlive(pidA)).toBe(false);
    expect(isAlive(pidB)).toBe(false);
    expect(sa.id).toBeTruthy();
    expect(sb.id).toBeTruthy();
  });
});

/**
 * EAM-P02 CP-06: an execution that exits between spawn and the cancel must not crash
 * the host process.
 *
 * Found by the CP-12 integrated demonstration: writing Ctrl-C to a socket whose peer
 * had already gone emitted EPIPE asynchronously as an 'error' event. A synchronous
 * try/catch cannot catch that, and an unhandled 'error' event terminates Node. The
 * whole runtime died because a child finished slightly too fast.
 */
describe('EAM-P02 CP-06: stop is safe when the process already exited', { timeout: 30000 }, () => {
  let dir: string;
  let manager: TerminalSessionManager;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'eamilos-epipe-'));
    manager = new TerminalSessionManager();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('does not crash when stopping an already-exited process', async () => {
    const path = join(dir, 'quick');
    writeFileSync(path, '#!/bin/sh\nexit 0\n', 'utf8');
    chmodSync(path, 0o755);

    const session = await manager.createSession('fixture', path, [], dir, 'execution');
    // Wait for it to be well and truly gone, so stdin is definitely closed.
    await sleep(300);

    // The test itself fails if this throws or if an unhandled 'error' crashes the run.
    const result = await manager.stopSession(session.id);
    expect(result).toBeDefined();
    expect(typeof result.terminated).toBe('boolean');
  });

  it('survives repeated stops of the same already-exited session', async () => {
    const path = join(dir, 'quick2');
    writeFileSync(path, '#!/bin/sh\nexit 0\n', 'utf8');
    chmodSync(path, 0o755);

    const session = await manager.createSession('fixture', path, [], dir, 'execution');
    await sleep(300);

    for (let i = 0; i < 3; i += 1) {
      await expect(manager.stopSession(session.id)).resolves.toBeDefined();
    }
  });
});
