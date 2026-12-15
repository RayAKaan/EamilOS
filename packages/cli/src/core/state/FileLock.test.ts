/**
 * EAM-P07 CP-03 — inter-process locking, and the lost update it prevents.
 *
 * ## The defect, stated concretely
 *
 * `persist()` writes a temp file and renames, so one *write* is atomic. The read-modify-write around
 * it is not:
 *
 *     A: load { }            B: load { }
 *     A: add claim-X         B: add claim-Y
 *     A: persist {X}         B: persist {Y}     ← X is gone
 *
 * Both processes report success. The claim that vanished permits a second process on the same
 * mission. This is why CP-06's atomic admission could not honestly be claimed before this.
 *
 * ## Why these tests spawn real processes
 *
 * Two `TaskStore` objects in one process share the event loop and cannot genuinely interleave inside
 * a synchronous call — an in-process test cannot reproduce the race at all, and would pass whether or
 * not the lock existed. The concurrency here is **real child processes** interleaving through the
 * filesystem. Added latency is the cost of the assertion meaning anything (§J.2's standard).
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import * as esbuild from 'esbuild';

import { LockTimeoutError, withFileLock, withFileLockAsync } from './FileLock.js';
import { TaskStore } from '../distributed/TaskStore.js';

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eam-p07-lock-'));
});

afterEach(() => {
  if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
});

/**
 * The children below bundle the committed SOURCE with esbuild instead of importing `dist/`.
 *
 * `dist/` is build output and is not in the repository. Importing it meant these "real process"
 * tests passed only in a built checkout and failed on a fresh clone of the recovery archive — the
 * CP-14 restore verification caught exactly that (`ERR_MODULE_NOT_FOUND`), and this CP-03 file had
 * the same latent defect: its lost-update test failed in a clean clone while passing locally.
 */
const bundleCache = new Map<string, string>();

async function bundleSource(entry: string): Promise<string> {
  const cached = bundleCache.get(entry);
  if (cached) return cached;
  const outfile = join(mkdtempSync(join(tmpdir(), 'eam-p07-bundle-')), 'module.mjs');
  await esbuild.build({
    entryPoints: [join(process.cwd(), 'src', entry)],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['node:*'],
    logLevel: 'silent',
  });
  bundleCache.set(entry, outfile);
  return outfile;
}

describe('CP-03 — the lock excludes a second holder', () => {
  it('refuses to enter a critical section already held, and says why', () => {
    const lockPath = join(dir, 'held.lock');
    writeFileSync(lockPath, JSON.stringify({ pid: process.ppid, acquiredAt: Date.now(), purpose: 'other' }));

    expect(() =>
      withFileLock(lockPath, 'test', () => 'entered', { timeoutMs: 150, staleMs: 60_000 }),
    ).toThrow(LockTimeoutError);
  });

  it('explains the consequence rather than only the timeout', () => {
    const lockPath = join(dir, 'held2.lock');
    writeFileSync(lockPath, JSON.stringify({ pid: process.ppid, acquiredAt: Date.now(), purpose: 'other' }));

    try {
      withFileLock(lockPath, 'test', () => 1, { timeoutMs: 100, staleMs: 60_000 });
      throw new Error('should not have acquired');
    } catch (error) {
      expect(error).toBeInstanceOf(LockTimeoutError);
      expect((error as Error).message).toContain('silently discard');
    }
  });

  it('releases the lock even when the critical section throws', () => {
    const lockPath = join(dir, 'throw.lock');
    expect(() =>
      withFileLock(lockPath, 'test', () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    // A lock leaked on the error path would deadlock every later claim.
    expect(existsSync(lockPath)).toBe(false);
  });

  it('reclaims a lock left by a dead process', () => {
    const lockPath = join(dir, 'stale.lock');
    // PID 2^22 is above the default pid_max on Linux and cannot be alive.
    writeFileSync(lockPath, JSON.stringify({ pid: 4_194_304, acquiredAt: Date.now() - 60_000, purpose: 'dead' }));

    const result = withFileLock(lockPath, 'test', () => 'reclaimed', { timeoutMs: 1_000, staleMs: 1 });
    expect(result).toBe('reclaimed');
  });

  it('does NOT reclaim a lock held by a live process, however old', () => {
    const lockPath = join(dir, 'live.lock');
    // Our own parent is alive; age alone must not be treated as death.
    writeFileSync(lockPath, JSON.stringify({ pid: process.ppid, acquiredAt: Date.now() - 60_000, purpose: 'alive' }));

    expect(() =>
      withFileLock(lockPath, 'test', () => 'entered', { timeoutMs: 150, staleMs: 1 }),
    ).toThrow(LockTimeoutError);
  });
});

describe('CP-03 — two real processes cannot lose each other\'s claim', () => {
  it('every claim survives when four separate processes save concurrently', async () => {
    // Each child is a fresh Node process writing a distinct claim to the same store.
    const taskStore = await bundleSource('core/distributed/TaskStore.ts');
    const script = join(dir, 'claim.mjs');
    writeFileSync(
      script,
      `
      import { existsSync } from 'node:fs';
      import { TaskStore } from ${JSON.stringify(`file://${taskStore}`)};
      // Spin until the parent releases the barrier so the reads genuinely overlap.
      while (!existsSync(process.argv[3])) { /* wait */ }
      const store = new TaskStore({ persistPath: ${JSON.stringify(dir)} });
      store.save({ taskId: process.argv[2], agentId: process.argv[2], model: 'n/a',
                   status: 'running', assignedNode: 'local', timestamp: Date.now(), attempts: 1 });
      `,
      'utf8',
    );

    /**
     * ALL children start before any is awaited.
     *
     * The first version of this test used `execFileSync`, which blocks — so the four "concurrent"
     * claims ran strictly one after another, never overlapped, and the test passed **with the lock
     * bypassed**. It was measuring sequential writes and calling them concurrent.
     *
     * A barrier file makes the overlap real: every child waits for it to appear, then all four enter
     * the read-modify-write within milliseconds of each other.
     */
    const barrier = join(dir, 'go');
    const run = (id: string) =>
      new Promise<number>((resolve, reject) => {
        const child = spawn(process.execPath, [script, id, barrier], { stdio: 'ignore' });
        child.on('error', reject);
        child.on('exit', (code) => resolve(code ?? -1));
      });

    const all = ['claim-A', 'claim-B', 'claim-C', 'claim-D'].map(run);
    // Wait until every child is alive and blocked on the barrier, then release them together.
    await new Promise((resolve) => setTimeout(resolve, 600));
    writeFileSync(barrier, 'go');

    const codes = await Promise.all(all);
    expect(codes).toEqual([0, 0, 0, 0]);

    const raw = JSON.parse(readFileSync(join(dir, 'tasks.json'), 'utf8')) as Record<string, unknown>;
    // Without the lock this is 1 record: whichever process wrote last won.
    expect(Object.keys(raw).sort()).toEqual(['claim-A', 'claim-B', 'claim-C', 'claim-D']);
  }, 60_000);

  it('a concurrent claim does not erase a previously recorded one', () => {
    // Construct BOTH stores before either writes. Each therefore holds a snapshot that predates the
    // other's write — the exact stale-read shape that loses an update.
    const first = new TaskStore({ persistPath: dir });
    const second = new TaskStore({ persistPath: dir });
    expect(first.get('existing')).toBeUndefined();
    expect(second.get('existing')).toBeUndefined();

    first.save({ taskId: 'existing', agentId: 'existing', model: 'n/a', status: 'running', assignedNode: 'local', timestamp: Date.now(), attempts: 1 });
    second.save({ taskId: 'later', agentId: 'later', model: 'n/a', status: 'running', assignedNode: 'local', timestamp: Date.now(), attempts: 1 });

    const raw = JSON.parse(readFileSync(join(dir, 'tasks.json'), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(['existing', 'later']);
  });

  it('leaves no lock file behind after normal operation', () => {
    const store = new TaskStore({ persistPath: dir });
    store.save({ taskId: 'x', agentId: 'x', model: 'n/a', status: 'running', assignedNode: 'local', timestamp: Date.now(), attempts: 1 });
    expect(existsSync(join(dir, 'tasks.json.lock'))).toBe(false);
  });
});

describe('CP-17 — the asynchronous lock flavour actually holds an async critical section', () => {
  it('D-32: withFileLock releases as soon as an async callback returns its promise — the defect', () => {
    // This documents WHY withFileLockAsync exists. If withFileLock ever learns to await, this test
    // will fail and the two flavours should be reconsidered deliberately.
    const lockPath = join(dir, 'sync-contract.lock');
    let releasedBeforeWorkFinished = false;

    const promise = withFileLock(lockPath, 'sync-flavour', async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      // By now the lock is already gone, because `return fn()` returned a promise immediately.
      releasedBeforeWorkFinished = !existsSync(lockPath);
      return 'done';
    });

    return promise.then(() => {
      expect(releasedBeforeWorkFinished).toBe(true);
    });
  });

  it('D-32: withFileLockAsync holds the lock for the whole asynchronous body', async () => {
    const lockPath = join(dir, 'async-contract.lock');
    let heldThroughout = true;

    await withFileLockAsync(lockPath, 'async-flavour', async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (!existsSync(lockPath)) heldThroughout = false;
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (!existsSync(lockPath)) heldThroughout = false;
      return 'done';
    });

    expect(heldThroughout).toBe(true);
    // And it is released at the end.
    expect(existsSync(lockPath)).toBe(false);
  });

  it('D-32: two concurrent async holders are serialised, not interleaved', async () => {
    const lockPath = join(dir, 'async-serial.lock');
    const events: string[] = [];

    const body = (name: string) => async () => {
      events.push(`${name}:enter`);
      await new Promise((resolve) => setTimeout(resolve, 30));
      events.push(`${name}:exit`);
      return name;
    };

    await Promise.all([
      withFileLockAsync(lockPath, 'first', body('first')),
      withFileLockAsync(lockPath, 'second', body('second')),
    ]);

    // Strictly nested: first enters and exits before second enters.
    expect(events).toEqual(['first:enter', 'first:exit', 'second:enter', 'second:exit']);
  });
});
