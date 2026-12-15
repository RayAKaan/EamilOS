/**
 * EAM-P07 CP-03 — an inter-process lock for read-modify-write cycles on shared state files.
 *
 * ## The defect this closes
 *
 * `TaskStore.persist()` writes to a temp file and renames, which makes an individual *write* atomic.
 * The **read-modify-write cycle** around it is not:
 *
 *   process A: loadAll() → claim(X) → persist()
 *   process B: loadAll() → claim(Y) → persist()      ← B's load happened before A's persist
 *
 * Both succeed. The second `persist()` overwrites the file with a copy that never saw the first
 * claim, so **one claim silently vanishes** — and a vanished claim is a mission that can be launched
 * twice. This was recorded as the sharpest open correctness gap in the Phase 07 predecessor review,
 * and it is the reason CP-06's atomic admission could not honestly be claimed first.
 *
 * ## Why a lock file rather than a lock library
 *
 * §V.8 forbids unnecessary distributed-infrastructure dependencies. `open(..., 'wx')` is atomic on
 * every POSIX filesystem and on Windows, and is the whole mechanism. There is no consensus protocol
 * here because there is no consensus problem: one filesystem, one coordinator.
 *
 * ## What this lock is NOT
 *
 * It does not fence a live process. A process that is `SIGKILL`ed while holding the lock leaves the
 * file behind; the stale-timeout reclaims it after `staleMs`. That is a **liveness** guarantee, not a
 * correctness one: the reclaim window must be longer than any legitimate critical section. Callers
 * must therefore keep critical sections short — a claim, not an execution.
 *
 * A lock is not execution ownership. Holding this lock for 50 ms says nothing about whether an
 * attempt is still running; that remains the durable registry's question (§Q.4).
 */

import { openSync, closeSync, writeSync, readFileSync, unlinkSync, statSync, existsSync } from 'node:fs';

export interface FileLockOptions {
  /** How long to wait for the lock before giving up. */
  readonly timeoutMs?: number;
  /** Age after which a lock is considered abandoned by a dead holder. */
  readonly staleMs?: number;
  /** Poll interval while waiting. */
  readonly pollMs?: number;
}

export class LockTimeoutError extends Error {
  constructor(lockPath: string, waitedMs: number) {
    super(
      `could not acquire ${lockPath} within ${waitedMs}ms. Another process holds it. ` +
        'Refusing to proceed without the lock: a read-modify-write without it can silently discard ' +
        'another process\'s claim, and a discarded claim permits duplicate execution.',
    );
    this.name = 'LockTimeoutError';
  }
}

interface LockPayload {
  readonly pid: number;
  readonly acquiredAt: number;
  readonly purpose: string;
}

function sleep(ms: number): void {
  // Synchronous on purpose: callers are in a read-modify-write cycle and an async yield would widen
  // the very window the lock exists to close.
  const shared = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(shared), 0, 0, ms);
}

/**
 * Run `fn` while holding an exclusive lock at `lockPath`.
 *
 * Synchronous by design: the whole point is that nothing can interleave between the read and the
 * write, and yielding to the event loop inside that window would defeat it.
 */
export function withFileLock<T>(
  lockPath: string,
  purpose: string,
  fn: () => T,
  options: FileLockOptions = {},
): T {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const staleMs = options.staleMs ?? 10_000;
  const pollMs = options.pollMs ?? 25;

  const started = Date.now();
  let handle: number | undefined;

  while (handle === undefined) {
    try {
      // 'wx' = create exclusively; fails if the file exists. This is the atomic primitive.
      handle = openSync(lockPath, 'wx');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;

      if (code !== 'EEXIST') {
        // Anything other than "someone else has it" is a real problem and must be surfaced, not
        // retried into a timeout that makes the cause invisible.
        throw error;
      }

      if (reclaimIfStale(lockPath, staleMs)) continue;

      if (Date.now() - started >= timeoutMs) {
        throw new LockTimeoutError(lockPath, Date.now() - started);
      }
      sleep(pollMs);
    }
  }

  const payload: LockPayload = { pid: process.pid, acquiredAt: Date.now(), purpose };
  try {
    writeSync(handle, JSON.stringify(payload));
  } catch {
    // A lock we cannot describe is still a lock we hold; the file's existence is what excludes others.
  } finally {
    closeSync(handle);
  }

  try {
    return fn();
  } finally {
    releaseIfOurs(lockPath);
  }
}

/**
 * Acquire the same lock, but hold it across an ASYNCHRONOUS critical section (EAM-P07 CP-17).
 *
 * ## Why this exists
 *
 * `withFileLock` is synchronous, and its `try { return fn() } finally { release() }` releases the
 * moment `fn()` returns. If `fn` is `async`, that is the moment it returns its *promise* — the lock is
 * gone before any of the awaited work has run. CP-17's integration calls `withFileLock` around
 * `git checkout` and `git merge`, which are awaited, so two integrators were both inside the critical
 * section and the second failed with `MERGE_HEAD exists` instead of waiting. The lock looked present
 * and excluded nothing.
 *
 * Fixing `withFileLock` itself to detect promises would make an existing synchronous primitive
 * conditionally asynchronous, which callers cannot see from its type. A separate function is the
 * honest change: the name says which contract you are getting.
 */
export async function withFileLockAsync<T>(
  lockPath: string,
  purpose: string,
  fn: () => Promise<T>,
  options: FileLockOptions = {},
): Promise<T> {
  const started = Date.now();
  let handle: number | undefined;

  // The spin MUST yield. `sleep()` blocks the thread, so two integrators in one event loop — the
  // ordinary case for two concurrent tasks in this process — deadlock: the holder cannot resume to
  // release while the waiter refuses to give up the thread. Awaiting a timer lets the holder finish.
  while (handle === undefined) {
    try {
      handle = openSync(lockPath, 'wx');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw error;
      if (reclaimIfStale(lockPath, options.staleMs ?? 10_000)) continue;
      if (Date.now() - started >= (options.timeoutMs ?? 5_000)) {
        throw new LockTimeoutError(lockPath, Date.now() - started);
      }
      await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 25));
    }
  }

  const payload: LockPayload = { pid: process.pid, acquiredAt: Date.now(), purpose };
  try {
    writeSync(handle, JSON.stringify(payload));
  } catch {
    // A lock we cannot describe is still a lock we hold; the file's existence is what excludes others.
  } finally {
    closeSync(handle);
  }

  try {
    return await fn();
  } finally {
    releaseIfOurs(lockPath);
  }
}

/** Remove a lock whose holder is gone or whose age exceeds `staleMs`. Returns true if reclaimed. */
function reclaimIfStale(lockPath: string, staleMs: number): boolean {
  try {
    const stats = statSync(lockPath);
    const age = Date.now() - stats.mtimeMs;
    if (age < staleMs) return false;

    // Age alone is not proof. A live holder slow enough to exceed staleMs is a caller error, but
    // deleting its lock would be worse than waiting, so the holder's liveness is checked directly.
    const holder = readHolder(lockPath);
    if (holder !== undefined && isAlive(holder.pid)) {
      return false;
    }

    unlinkSync(lockPath);
    return true;
  } catch {
    // Someone else already reclaimed or released it; the retry will make progress.
    return true;
  }
}

function readHolder(lockPath: string): LockPayload | undefined {
  try {
    const parsed = JSON.parse(readFileSync(lockPath, 'utf8')) as LockPayload;
    return typeof parsed.pid === 'number' ? parsed : undefined;
  } catch {
    // Unreadable payload usually means a holder that died mid-write; treat as unknown, not as alive.
    return undefined;
  }
}

function isAlive(pid: number): boolean {
  if (pid === process.pid) return true;
  try {
    // Signal 0 tests existence without delivering anything.
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function releaseIfOurs(lockPath: string): void {
  const holder = readHolder(lockPath);
  // Only remove a lock we own. If ours was reclaimed as stale and another process took it, deleting
  // it would release *their* lock.
  if (holder !== undefined && holder.pid !== process.pid) return;
  if (holder === undefined && !existsSync(lockPath)) return;
  try {
    unlinkSync(lockPath);
  } catch {
    // Already gone.
  }
}
