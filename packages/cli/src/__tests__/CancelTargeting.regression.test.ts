import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, chmodSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { UniversalHarnessAdapter } from '../core/execution/UniversalHarnessAdapter.js';
import { UniversalAgentRegistry } from '../core/agents/universal/UniversalAgentRegistry.js';
import { ExecutionStore } from '../core/agents/universal/ExecutionStore.js';
import { UniversalAgentRuntime } from '../core/agents/universal/AgentRuntime.js';
import { UNIVERSAL_AGENT_CATALOG } from '../core/agents/universal/catalog.js';

/**
 * EAM-P02-DEF-201 (P0) — cancel() stopped an unrelated execution.
 *
 * The old implementation was
 *   sessions.find(s => s.id === executionId || s.status === 'running')
 * so a cancel for an execution that had no matching session fell through to
 * whichever session was running, and killed it.
 *
 * This test spawns TWO real long-lived child processes through two adapters and
 * asserts liveness at the OS level (process.kill(pid, 0)). It does not use timers,
 * latency or promise resolution as evidence: those cannot distinguish "killed"
 * from "slow". The processes are shell scripts; they are fixture harnesses, not
 * real AI harnesses, and that is all they claim to be.
 */

const sleep = async (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForFile(path: string, timeoutMs = 8000): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      const pid = Number.parseInt(readFileSync(path, 'utf8').trim(), 10);
      if (Number.isInteger(pid) && pid > 0) return pid;
    }
    await sleep(25);
  }
  throw new Error(`child pid file was never written: ${path}`);
}

describe('EAM-P02-DEF-201: cancellation targets only the requested execution', { timeout: 30000 }, () => {
  let workDir: string;
  const spawned: number[] = [];

  /**
   * A long-lived fixture child that records its own pid and then sleeps.
   * The pid path is written into the script rather than read from the environment:
   * the terminal layer does not forward arbitrary parent env vars, so an env-based
   * handshake would silently never happen and the test would "pass" by never
   * creating a process at all.
   */
  const makeExecutable = (name: string): { executable: string; pidFile: string } => {
    const pidFile = join(workDir, `${name}.pid`);
    if (process.platform === 'win32') {
      const jsPath = join(workDir, `${name}.js`);
      writeFileSync(jsPath, [
        "const fs = require('node:fs');",
        `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
        'setInterval(() => {}, 1000);',
      ].join('\n'), 'utf8');
      const executable = join(workDir, `${name}.cmd`);
      writeFileSync(executable, `@echo off\r\n"${process.execPath}" "${jsPath}"\r\n`, 'utf8');
      return { executable, pidFile };
    }
    const executable = join(workDir, name);
    writeFileSync(executable, ['#!/bin/sh', `echo $$ > "${pidFile}"`, 'sleep 300', ''].join('\n'), 'utf8');
    chmodSync(executable, 0o755);
    return { executable, pidFile };
  };

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), 'eamilos-cancel-'));
  });

  afterEach(async () => {
    for (const pid of spawned.splice(0)) {
      try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
    }
    if (workDir && existsSync(workDir)) {
      rmSync(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  const buildAdapter = (id: string) => {
    const definition = { ...UNIVERSAL_AGENT_CATALOG[0], id, name: id };
    const registry = new UniversalAgentRegistry([definition]);
    const store = new ExecutionStore();
    return new UniversalHarnessAdapter(definition, registry, store);
  };

  it('does not stop a running session when the requested execution has no session', async () => {
    const adapter = buildAdapter('fixture-a');
    const { executable, pidFile } = makeExecutable('fixture-a');

    // The adapter builds its runtime inside start(). Attach a real runtime the same
    // way production does, so cancel() sees genuine live sessions.
    const definition = { ...UNIVERSAL_AGENT_CATALOG[0], id: 'fixture-a', name: 'fixture-a' };
    const runtime = new UniversalAgentRuntime(definition, { workingDir: workDir, executable });
    (adapter as unknown as { runtime?: UniversalAgentRuntime }).runtime = runtime;

    const session = await runtime.createSession();
    const pid = await waitForFile(pidFile);
    spawned.push(pid);
    expect(isAlive(pid)).toBe(true);

    // Cancel an execution that matches no session at all.
    await adapter.cancel('execution-that-does-not-exist');

    // DEF-201 regression: the unrelated running child must survive.
    await sleep(150);
    expect(isAlive(pid)).toBe(true);
    expect(runtime.getSessions().find((s) => s.id === session.id)?.status).toBe('running');
    await runtime.stop(session.id);
  });

  it('does stop the session that actually belongs to the cancelled execution', async () => {
    const adapter = buildAdapter('fixture-b');
    const { executable, pidFile } = makeExecutable('fixture-b');

    const definition = { ...UNIVERSAL_AGENT_CATALOG[0], id: 'fixture-b', name: 'fixture-b' };
    const runtime = new UniversalAgentRuntime(definition, { workingDir: workDir, executable });
    (adapter as unknown as { runtime?: UniversalAgentRuntime }).runtime = runtime;

    const session = await runtime.createSession();
    const pid = await waitForFile(pidFile);
    spawned.push(pid);
    expect(isAlive(pid)).toBe(true);

    // session.id is what cancel() resolves for a real execution.
    await adapter.cancel(session.id);

    await sleep(300);
    expect(isAlive(pid)).toBe(false);
    expect(runtime.getSessions().find((s) => s.id === session.id)?.status).toBe('stopped');
  });
});
