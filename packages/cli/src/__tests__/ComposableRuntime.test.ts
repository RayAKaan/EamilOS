import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PluginRuntime } from '../core/runtime/PluginRuntime.js';
import { InvariantRegistry } from '../core/runtime/InvariantRegistry.js';
import { EventSourcedSession } from '../core/session/EventSourcedSession.js';
import { ToolRuntime } from '../core/tools/ToolRuntime.js';

// EAM-P01-DEF-004: this suite previously wrote its event log to a fixed
// repository-relative path ('.eamilos/test-session-events') and never cleaned
// up. The log is append-only and `append()` replays existing events, so the
// test passed exactly once on a clean tree and failed on every later run
// (expected length 2, got 4, then 6...). CI hid this because every job starts
// clean. Each test now gets its own temp directory, removed afterwards.
const tempRoots: string[] = [];

function makeTempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'eamilos-session-test-'));
  tempRoots.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('DeepSeek-inspired composable runtime', () => {
  it('installs and disposes plugins with scoped effects', async () => {
    const runtime = new PluginRuntime();
    let disposed = false;
    const uninstall = await runtime.use({
      name: 'test-plugin',
      setup: (ctx) => {
        ctx.set('value', 42);
        return () => { disposed = true; };
      },
    });
    expect(runtime.getService('value')).toBe(42);
    await uninstall();
    expect(disposed).toBe(true);
    await runtime.dispose();
  });

  it('keeps session state reconstructable from an append-only event log', async () => {
    const session = new EventSourcedSession('test-runtime-session', { count: 0 }, makeTempRoot());
    await session.append('turn/start', { prompt: 'hello' });
    await session.append('assistant/message', { text: 'world' });
    expect(session.eventsSnapshot()).toHaveLength(2);
    const state = session.reduce({ apply: (current: { count: number }, event) => ({
      count: current.count + (event.type === 'assistant/message' ? 1 : 0),
    }) }, { count: 0 });
    expect(state.count).toBe(1);
  });

  it('enforces monotonic tool guards before execution', async () => {
    const tools = new ToolRuntime();
    let executed = false;
    tools.register({
      name: 'dangerous',
      description: 'test',
      execute: async () => {
        executed = true;
        return 'done';
      },
    });
    tools.guard(() => 'denied');
    const result = await tools.execute('dangerous', {}, new AbortController().signal);
    expect(result.ok).toBe(false);
    expect(executed).toBe(false);
  });

  it('attributes invariant failures to their owner', async () => {
    const invariants = new InvariantRegistry();
    invariants.register('test.owner', (fail) => fail('broken relation'));
    const failures = await invariants.verify();
    expect(failures[0]?.owner).toBe('test.owner');
    expect(failures[0]?.code).toBe('INVARIANT');
  });
});
