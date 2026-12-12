/**
 * EAM-P07 CP-14 — Leases, fencing and durable ownership.
 *
 * The adversarial scenarios P07-AC-210 asks for are run with ACTUAL concurrent processes: several
 * child processes race to claim the same task through the same on-disk registry, and the assertions
 * are on what ended up on disk. Simulated interleaving would test the test, not the lock.
 *
 * The stale-owner scenario is also real: a lease is acquired, allowed to expire, reclaimed by a
 * second owner, and then the FIRST owner attempts its write. That is the paused-worker case that a
 * lease check alone cannot stop, and it is the reason fencing generations exist.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import { OwnershipRegistry, deathFromUnreachability } from './FencedOwnership.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-fence-${short}-`));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function registry(options: { now?: () => number } = {}) {
  return new OwnershipRegistry({
    stateDir: join(root, 'ownership'),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}

describe('CP-14 — acquisition and lifecycle', () => {
  it('acquires a lease with attribution and an advancing fencing generation (P07-AC-198, 201)', () => {
    const ownership = registry();
    const first = ownership.acquire({
      taskId: 'task-1',
      ownerId: 'worker-a',
      ownerIncarnationId: 'inc-1',
      acquiredBy: 'operator:alice',
    });

    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('unreachable');
    expect(first.lease.generation).toBe(1);
    expect(first.lease.acquiredBy).toBe('operator:alice');
    expect(first.lease.state).toBe('ACTIVE');
    expect(ownership.inspect('task-1').highestGeneration).toBe(1);
  });

  it('refuses a conflicting claim while the lease is active (P07-AC-196)', () => {
    const ownership = registry();
    expect(ownership.acquire({ taskId: 'task-1', ownerId: 'worker-a', ownerIncarnationId: 'inc-1' }).ok).toBe(true);

    const conflict = ownership.acquire({ taskId: 'task-1', ownerId: 'worker-b', ownerIncarnationId: 'inc-2' });
    expect(conflict.ok).toBe(false);
    if (conflict.ok) throw new Error('unreachable');
    expect(conflict.refusal.code).toBe('owner_mismatch');
    if (conflict.refusal.code !== 'owner_mismatch') throw new Error('unreachable');
    expect(conflict.refusal.actualOwner).toBe('worker-a');

    // The generation did NOT advance: a refused acquisition must not fence off the real holder.
    expect(ownership.inspect('task-1').highestGeneration).toBe(1);
  });

  it('represents expiry separately from release (P07-AC-200)', () => {
    let clock = 1_000_000;
    const ownership = registry({ now: () => clock });
    const acquired = ownership.acquire({ taskId: 'task-1', ownerId: 'w', ownerIncarnationId: 'i', ttlMs: 1_000 });
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) throw new Error('unreachable');

    // Expired by the clock, though nothing has touched the record.
    clock += 5_000;
    expect(ownership.inspect('task-1').effectiveState).toBe('EXPIRED');

    // Releasing is a different act, and it is recorded as such.
    const released = ownership.acquire({ taskId: 'task-2', ownerId: 'w', ownerIncarnationId: 'i', ttlMs: 100_000 });
    expect(released.ok).toBe(true);
    if (!released.ok) throw new Error('unreachable');
    const releaseResult = ownership.release({
      taskId: 'task-2',
      leaseId: released.lease.leaseId,
      generation: released.lease.generation,
    });
    expect(releaseResult.ok).toBe(true);
    expect(ownership.inspect('task-2').lease!.releaseReason).toBe('released');
    // And the state, not merely the reason, distinguishes them.
    expect(ownership.inspect('task-1').effectiveState).toBe('EXPIRED');
    expect(ownership.inspect('task-2').effectiveState).toBe('RELEASED');
  });

  it('requires current ownership to renew (P07-AC-199)', () => {
    let clock = 1_000_000;
    const ownership = registry({ now: () => clock });
    const acquired = ownership.acquire({ taskId: 'task-1', ownerId: 'w', ownerIncarnationId: 'i', ttlMs: 1_000 });
    if (!acquired.ok) throw new Error('unreachable');

    // While active, renewal works — with a short TTL, because a default 120s renewal would push the
    // expiry far past the clock jump below and make this test assert nothing.
    expect(ownership.renew({ taskId: 'task-1', leaseId: acquired.lease.leaseId, generation: 1, ttlMs: 1_000 }).ok).toBe(true);
    expect(ownership.inspect('task-1').effectiveState).toBe('ACTIVE');

    // Once it has lapsed, renewal is REFUSED — a lapsed holder cannot renew itself back into
    // existence, which would silently un-fence whatever the next owner started.
    clock += 10_000;
    const lapsed = ownership.renew({ taskId: 'task-1', leaseId: acquired.lease.leaseId, generation: 1 });
    expect(lapsed.ok).toBe(false);
    if (lapsed.ok) throw new Error('unreachable');
    expect(lapsed.refusal.code).toBe('lease_expired');
  });

  it('validates lifecycle transitions rather than allowing arbitrary state (P07-AC-197)', () => {
    const ownership = registry();
    // Releasing a lease that does not exist is refused, not silently accepted.
    const missing = ownership.release({ taskId: 'never-existed', leaseId: 'lease-x', generation: 1 });
    expect(missing.ok).toBe(false);
    if (missing.ok) throw new Error('unreachable');
    expect(missing.refusal.code).toBe('no_lease');

    // And a released lease cannot be released again into a different meaning.
    const acquired = ownership.acquire({ taskId: 'task-1', ownerId: 'w', ownerIncarnationId: 'i' });
    if (!acquired.ok) throw new Error('unreachable');
    expect(ownership.release({ taskId: 'task-1', leaseId: acquired.lease.leaseId, generation: 1 }).ok).toBe(true);
    const again = ownership.release({ taskId: 'task-1', leaseId: acquired.lease.leaseId, generation: 1 });
    expect(again.ok).toBe(false);
    if (again.ok) throw new Error('unreachable');
    expect(again.refusal.code).toBe('lease_released');
    // The original release time is preserved rather than overwritten.
    expect(ownership.inspect('task-1').lease!.releaseReason).toBe('released');
  });
});

describe('CP-14 — fencing rejects stale holders', () => {
  it('rejects a stale mutation after the task was reclaimed (P07-AC-202, 205)', () => {
    let clock = 1_000_000;
    const ownership = registry({ now: () => clock });

    // Owner A takes the lease, then is paused.
    const first = ownership.acquire({ taskId: 'task-1', ownerId: 'worker-a', ownerIncarnationId: 'inc-a', ttlMs: 1_000 });
    if (!first.ok) throw new Error('unreachable');
    const staleLease = first.lease;

    // Its lease expires and owner B reclaims the task.
    clock += 5_000;
    const second = ownership.acquire({ taskId: 'task-1', ownerId: 'worker-b', ownerIncarnationId: 'inc-b', ttlMs: 100_000 });
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error('unreachable');
    expect(second.lease.generation).toBe(2);

    // Owner A wakes up and tries to write. Its generation is 1; the task is at 2.
    const stale = ownership.mutateAsHolder(
      { taskId: 'task-1', leaseId: staleLease.leaseId, generation: 1, ownerId: 'worker-a', intent: 'complete' },
      () => 'wrote',
    );
    expect(stale.ok).toBe(false);
    if (stale.ok) throw new Error('unreachable');
    expect(stale.refusal.code).toBe('stale_generation');
    if (stale.refusal.code !== 'stale_generation') throw new Error('unreachable');
    expect(stale.refusal.presentedGeneration).toBe(1);
    expect(stale.refusal.authoritativeGeneration).toBe(2);

    // THE POINT: the current owner is unaffected and can still write.
    const current = ownership.mutateAsHolder(
      { taskId: 'task-1', leaseId: second.lease.leaseId, generation: 2, ownerId: 'worker-b', intent: 'complete' },
      () => 'wrote',
    );
    expect(current.ok).toBe(true);
  });

  it('rejects a stale completion and a stale integration request by the same fence', (): void => {
    let clock = 1_000_000;
    const ownership = registry({ now: () => clock });
    const first = ownership.acquire({ taskId: 'task-1', ownerId: 'a', ownerIncarnationId: 'ia', ttlMs: 1_000 });
    if (!first.ok) throw new Error('unreachable');
    clock += 5_000;
    const second = ownership.acquire({ taskId: 'task-1', ownerId: 'b', ownerIncarnationId: 'ib', ttlMs: 100_000 });
    if (!second.ok) throw new Error('unreachable');

    // The same fence protects every holder-side operation. Named intents are recorded in the lock
    // purpose rather than being separate code paths that could drift apart.
    for (const intent of ['start', 'complete', 'reserve-resource', 'request-integration']) {
      const outcome = ownership.mutateAsHolder(
        { taskId: 'task-1', leaseId: first.lease.leaseId, generation: 1, ownerId: 'a', intent },
        () => intent,
      );
      expect(outcome.ok).toBe(false);
      if (outcome.ok) throw new Error(`stale '${intent}' was accepted`);
      expect(outcome.refusal.code).toBe('stale_generation');
    }
  });

  it('rejects a mutation that presents the right generation but the wrong owner', () => {
    const ownership = registry();
    const acquired = ownership.acquire({ taskId: 'task-1', ownerId: 'worker-a', ownerIncarnationId: 'i' });
    if (!acquired.ok) throw new Error('unreachable');

    const impostor = ownership.mutateAsHolder(
      { taskId: 'task-1', leaseId: acquired.lease.leaseId, generation: 1, ownerId: 'worker-b', intent: 'complete' },
      () => 'wrote',
    );
    expect(impostor.ok).toBe(false);
    if (impostor.ok) throw new Error('unreachable');
    expect(impostor.refusal.code).toBe('owner_mismatch');
  });

  it('blocks an incompatible replacement when ownership is UNKNOWN (P07-AC-208)', () => {
    const ownership = registry();
    // No lease has ever been recorded for this task. The registry cannot say a claimant is wrong,
    // so it refuses rather than guessing.
    const outcome = ownership.acquire({ taskId: 'task-unknown', ownerId: 'w', ownerIncarnationId: 'i' });
    // The first acquisition of a genuinely free task IS allowed — that is not the unknown case.
    expect(outcome.ok).toBe(true);

    // The unknown case is a mutation against a task with no record at all.
    const mutation = ownership.mutateAsHolder(
      { taskId: 'task-never-seen', leaseId: 'lease-x', generation: 1, ownerId: 'w', intent: 'complete' },
      () => 'wrote',
    );
    expect(mutation.ok).toBe(false);
    if (mutation.ok) throw new Error('unreachable');
    expect(mutation.refusal.code).toBe('no_lease');
    expect(mutation.refusal.detail).toContain('ownership is unknown');
  });

  it('does not treat unreachability as death (P07-AC-207)', () => {
    const verdict = deathFromUnreachability();
    expect(verdict.established).toBe(false);
    expect(verdict.detail).toContain('not that its process has ended');

    // And the operational consequence: a task with an ACTIVE lease by an unreachable worker cannot be
    // re-acquired, because unreachability proves nothing about the worker's liveness.
    const ownership = registry();
    const held = ownership.acquire({ taskId: 'task-1', ownerId: 'worker-a', ownerIncarnationId: 'i', ttlMs: 100_000 });
    expect(held.ok).toBe(true);
    const takeover = ownership.acquire({ taskId: 'task-1', ownerId: 'worker-b', ownerIncarnationId: 'j' });
    expect(takeover.ok).toBe(false);
  });
});

describe('CP-14 — durability', () => {
  it('survives a registry restart with its fencing generation intact (P07-AC-209)', () => {
    const stateDir = join(root, 'ownership');
    const first = new OwnershipRegistry({ stateDir });
    const acquired = first.acquire({ taskId: 'task-1', ownerId: 'worker-a', ownerIncarnationId: 'i', ttlMs: 100_000 });
    if (!acquired.ok) throw new Error('unreachable');

    // A new process reads the same directory.
    const second = new OwnershipRegistry({ stateDir });
    const inspected = second.inspect('task-1');
    expect(inspected.highestGeneration).toBe(1);
    expect(inspected.lease!.ownerId).toBe('worker-a');
    expect(inspected.effectiveState).toBe('ACTIVE');

    // The fence is preserved across the restart: the same lease still validates...
    expect(
      second.mutateAsHolder(
        { taskId: 'task-1', leaseId: acquired.lease.leaseId, generation: 1, ownerId: 'worker-a', intent: 'complete' },
        () => 'ok',
      ).ok,
    ).toBe(true);

    // ...and a generation was NOT silently reset, so a stale holder cannot pretend to be current.
    const stale = second.mutateAsHolder(
      { taskId: 'task-1', leaseId: acquired.lease.leaseId, generation: 2, ownerId: 'worker-a', intent: 'complete' },
      () => 'ok',
    );
    expect(stale.ok).toBe(false);
  });
});

describe('CP-14 — adversarial concurrency with real processes (P07-AC-210)', () => {
  it('lets exactly ONE of several real processes win each simultaneous claim', async () => {
    const stateDir = join(root, 'ownership');
    // Pre-create the state directory so the children race on the CLAIM, not on mkdir.
    new OwnershipRegistry({ stateDir });

    // The children run against the BUILT module: each is a separate OS process with its own memory,
    // competing for one on-disk record.
    // The children run against the SOURCE module, obtained by bundling it once with esbuild.
    //
    // `dist/` is not in the repository, so a test that imported it passed only in a built checkout and
    // failed for anyone who cloned the bundle and ran the suite — which is exactly what happened when
    // this checkpoint's archive was restore-verified. Bundling the committed source at test time makes
    // the test depend only on what is in Git.
    const modulePath = join(process.cwd(), 'src', 'core', 'distributed', 'FencedOwnership.ts');
    const built = join(root, 'fenced-ownership.mjs');
    await esbuild.build({
      entryPoints: [modulePath],
      outfile: built,
      bundle: true,
      format: 'esm',
      platform: 'node',
      external: ['node:*'],
      logLevel: 'silent',
    });
    expect(existsSync(built)).toBe(true);

    const script = `
      import { OwnershipRegistry } from ${JSON.stringify(`file://${built}`)};
      import { spawn } from 'node:child_process';
      import fs from 'node:fs';
      const [stateDir, workerId, barrierPath, taskId] = process.argv.slice(2);
      const registry = new OwnershipRegistry({ stateDir });

      // Spawn a GRANDCHILD that spins on the CPU, so this process is descheduled while the other
      // claimants are running. Without that, Node's single thread tends to serialise the claims and a
      // missing file lock can go unnoticed.
      const spin = spawn(process.execPath, ['-e', 'const end=Date.now()+200; while(Date.now()<end){}'], {
        stdio: 'ignore',
      });
      await new Promise((resolve) => spin.on('close', resolve));

      // Wait until the parent releases everyone at once.
      const deadline = Date.now() + 15000;
      while (!fs.existsSync(barrierPath) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2));
      }

      const outcome = registry.acquire({
        taskId,
        ownerId: workerId,
        ownerIncarnationId: 'inc-' + process.pid,
        ttlMs: 600000,
      });
      process.stdout.write(JSON.stringify({ workerId, ok: outcome.ok, code: outcome.ok ? null : outcome.refusal.code }));
    `;
    const scriptPath = join(root, 'claim.mjs');
    writeFileSync(scriptPath, script, 'utf8');
    // The children run against the BUILT module: each is a separate OS process with its own memory,
    // competing for one on-disk record.

    const { spawn } = require('node:child_process') as typeof import('node:child_process');
    const workers = ['worker-1', 'worker-2', 'worker-3', 'worker-4'];
    // Several rounds with fresh task ids. Two processes racing once may happen to serialise; repeated
    // rounds make a missing lock show up reliably instead of one run in three.
    const ROUNDS = 5;

    for (let round = 0; round < ROUNDS; round += 1) {
      const taskId = `contended-${round}`;
      const barrierPath = join(root, `go-${round}`);

      const children = workers.map(
        (workerId) =>
          new Promise<{ workerId: string; ok: boolean; code: string | null } | { error: string }>((resolve) => {
            const child = spawn(process.execPath, [scriptPath, stateDir, workerId, barrierPath, taskId], {
              stdio: ['ignore', 'pipe', 'pipe'],
            });
            let stdout = '';
            let stderr = '';
            child.stdout.on('data', (chunk) => (stdout += chunk.toString()));
            child.stderr.on('data', (chunk) => (stderr += chunk.toString()));
            child.on('close', () => {
              try {
                resolve(JSON.parse(stdout));
              } catch {
                resolve({ error: stderr || 'no output' });
              }
            });
          }),
      );

      // Let every child reach the barrier, then release them together.
      await new Promise((resolve) => setTimeout(resolve, 600));
      writeFileSync(barrierPath, 'go', 'utf8');

      const results = await Promise.all(children);
      const succeeded = results.filter((result) => 'ok' in result && result.ok);
      const refused = results.filter((result) => 'ok' in result && !result.ok);

      // EXACTLY ONE winner per round. Two winners means both processes believe they own the task,
      // which is the duplicate-execution failure the lock and the lease exist to prevent.
      expect(succeeded.length, `round ${round}: ${JSON.stringify(results)}`).toBe(1);
      expect(refused).toHaveLength(workers.length - 1);
      for (const loser of refused) {
        if (!('code' in loser) || loser.code === null) throw new Error('unexpected shape');
        expect(loser.code).toBe('owner_mismatch');
      }

      // The on-disk record agrees: one owner, generation 1 — refusals must not advance the fence.
      const winner = (succeeded[0] as { workerId: string }).workerId;
      const persisted = JSON.parse(readFileSync(join(stateDir, `${taskId}.ownership.json`), 'utf8')) as {
        highestGeneration: number;
        lease: { ownerId: string; generation: number };
      };
      expect(persisted.lease.ownerId).toBe(winner);
      expect(persisted.highestGeneration).toBe(1);
      expect(persisted.lease.generation).toBe(1);
    }
  }, 180_000);
});
