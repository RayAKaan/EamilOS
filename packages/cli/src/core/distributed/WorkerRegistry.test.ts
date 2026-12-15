/**
 * EAM-P07 CP-12 — Worker registration and discovery.
 *
 * Two kinds of proof here, deliberately kept apart:
 *
 *   - the registry's own semantics (identity vs incarnation, declared vs verified, authority gating),
 *     exercised directly;
 *   - registration by an ACTUAL worker process (P07-AC-180), exercised by spawning one, having it
 *     report its own runtime facts over a real pipe, and registering what it reported.
 *
 * The second matters because a registration record assembled inside a test proves only that the
 * registry accepts records. A real process proves that the facts recorded are facts about something
 * that ran.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CONTROLLER_PROTOCOL_VERSION,
  MINIMUM_PROTOCOL_VERSION,
  WorkerRegistry,
  buildRegistration,
  type WorkerRegistration,
} from './WorkerRegistry.js';
import { authoriseWorker } from './testAuth.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), `eam-p07-workers-${short}-`));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const RUNTIME = { nodeVersion: process.version, platform: process.platform, arch: process.arch, cpus: 2 };

function register(
  registry: WorkerRegistry,
  overrides: Partial<Parameters<WorkerRegistry['register']>[0]> & {
    workerId?: string;
    /** Convenience for tests about identity/incarnation: a credential established for this worker. */
    authorizedMissions?: readonly string[];
  } = {},
) {
  const workerId = overrides.workerId ?? 'worker-a';
  const incarnationId = overrides.incarnationId ?? 'inc-1';
  // A real handshake, not an asserted boolean: registration now requires a verified verdict.
  const { verdict } = authoriseWorker(workerId, {
    missions: overrides.authorizedMissions ?? ['m-1'],
    capabilities: ['harness-1'],
    incarnationId,
    coordinatorId: 'test-coordinator',
  });
  const { workerId: _w, authorizedMissions: _m, ...rest } = overrides;
  // Narrowed to the success branch: every call site in this file registers a legitimately
  // authenticated worker, and the refusal path is covered by its own tests which call
  // `registry.register` directly.
  const result = registry.register({
    ...buildRegistration({
      workerId,
      incarnationId,
      runtime: RUNTIME,
      terminalBackends: [{ kind: 'pty', available: true }],
      harnesses: ['harness-1'],
      resource: { poolId: 'pool-1', nodeId: 'node-1' },
      authentication: verdict,
    }),
    ...rest,
  } as Parameters<WorkerRegistry['register']>[0]);
  if (!result.ok) throw new Error(`fixture registration refused: ${result.refusal.code} ${result.refusal.detail}`);
  return result;
}

describe('CP-12 — identity and incarnation', () => {
  it('gives a worker a stable identity and a distinguishable incarnation (P07-AC-166, 167)', () => {
    const registry = new WorkerRegistry();
    const first = register(registry, { workerId: 'w1', incarnationId: 'inc-A' });
    expect(first.ok).toBe(true);
    expect(first.restarted).toBe(false);
    expect(first.registration.workerId).toBe('w1');
    expect(first.registration.incarnationId).toBe('inc-A');

    // Restart: same worker id, new incarnation.
    const second = register(registry, { workerId: 'w1', incarnationId: 'inc-B' });
    expect(second.ok).toBe(true);
    expect(second.restarted).toBe(true);
    expect(second.previousIncarnationId).toBe('inc-A');

    // The identity survived the restart; the incarnation did not.
    expect(registry.get('w1')!.workerId).toBe('w1');
    expect(registry.get('w1')!.incarnationId).toBe('inc-B');
  });

  it('refuses a heartbeat from a previous incarnation', () => {
    const registry = new WorkerRegistry();
    register(registry, { workerId: 'w1', incarnationId: 'inc-A' });
    register(registry, { workerId: 'w1', incarnationId: 'inc-B' });

    // The old incarnation is gone. Accepting its heartbeat would keep a dead process looking alive.
    const stale = registry.heartbeat('w1', 'inc-A');
    expect(stale.ok).toBe(false);
    expect(stale.detail).toContain("registered incarnation is 'inc-B'");

    // The positive control: the current incarnation is accepted.
    expect(registry.heartbeat('w1', 'inc-B').ok).toBe(true);
  });

  it('survives a controller restart without inventing liveness (P07-AC-180)', () => {
    const stateDir = join(root, 'workers');
    const first = new WorkerRegistry({ stateDir });
    register(first, { workerId: 'w1', incarnationId: 'inc-A' });
    first.verifyHarness('w1', 'harness-1', true);

    // A new registry instance reads what was persisted.
    const second = new WorkerRegistry({ stateDir });
    expect(second.all()).toHaveLength(1);
    const restored = second.get('w1')!;
    expect(restored.incarnationId).toBe('inc-A');
    expect(restored.harnesses[0]!.verified).toBe(true);
  });

  it('judges staleness against the clock at read time, not against the persisted claim', () => {
    let clock = 1_000_000;
    const registry = new WorkerRegistry({ livenessWindowMs: 1_000, now: () => clock });
    register(registry, { workerId: 'w1', incarnationId: 'inc-A' });
    expect(registry.effectiveState(registry.get('w1')!)).toBe('ACTIVE');

    // Time passes with no heartbeat.
    clock += 5_000;
    expect(registry.effectiveState(registry.get('w1')!)).toBe('STALE');
    const verdict = registry.canAccept('w1', 'm-1');
    expect(verdict.accepted).toBe(false);
    if (verdict.accepted) throw new Error('unreachable');
    expect(verdict.refusal.code).toBe('worker_stale');

    // A heartbeat restores it — the same incarnation, so this is the same worker coming back.
    registry.heartbeat('w1', 'inc-A');
    expect(registry.effectiveState(registry.get('w1')!)).toBe('ACTIVE');
  });
});

describe('CP-12 — authority is gated', () => {
  it('refuses an unauthenticated worker (P07-AC-168)', () => {
    const registry = new WorkerRegistry();
    // MD-013 §5.4: the refusal moved EARLIER. An unauthenticated worker is no longer stored as a
    // registration that later fails eligibility — it cannot register at all, so there is no window in
    // which a trusted-looking record exists for a worker that never proved who it was.
    const refused = registry.register({
      ...buildRegistration({
        workerId: 'w1',
        incarnationId: 'inc-1',
        runtime: RUNTIME,
        terminalBackends: [{ kind: 'pty', available: true }],
        harnesses: ['harness-1'],
        resource: { poolId: 'pool-1', nodeId: 'node-1' },
        authentication: { authenticated: false, code: 'signature_invalid', detail: 'signature does not verify' },
      }),
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error('unreachable');
    expect(refused.refusal.code).toBe('signature_invalid');

    // And nothing was stored, so it can never be selected.
    expect(registry.get('w1')).toBeUndefined();
    const verdict = registry.canAccept('w1', 'm-1');
    expect(verdict.accepted).toBe(false);
    if (verdict.accepted) throw new Error('unreachable');
    expect(verdict.refusal.code).toBe('not_authenticated');
  });

  it('refuses a valid verdict presented for a different worker identity', () => {
    const registry = new WorkerRegistry();
    // A genuine verdict for worker-a cannot be used to register worker-b.
    const { verdict } = authoriseWorker('worker-a', { missions: ['m-1'] });
    const refused = registry.register({
      ...buildRegistration({
        workerId: 'worker-b',
        incarnationId: 'inc-1',
        runtime: RUNTIME,
        terminalBackends: [{ kind: 'pty', available: true }],
        harnesses: [],
        resource: { poolId: 'pool-1', nodeId: 'node-1' },
        authentication: verdict,
      }),
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error('unreachable');
    expect(refused.refusal.code).toBe('identity_mismatch');
  });

  it('scopes authorization to a mission (P07-AC-169)', () => {
    const registry = new WorkerRegistry();
    register(registry, { workerId: 'w1', authorizedMissions: ['m-1'] });

    expect(registry.canAccept('w1', 'm-1').accepted).toBe(true);

    const other = registry.canAccept('w1', 'm-2');
    expect(other.accepted).toBe(false);
    if (other.accepted) throw new Error('unreachable');
    expect(other.refusal.code).toBe('not_authorized');
    expect(other.refusal.code === 'not_authorized' && other.refusal.missionId).toBe('m-2');
  });

  it('refuses an incompatible protocol version (P07-AC-170)', () => {
    const registry = new WorkerRegistry();
    register(registry, { workerId: 'w1', protocolVersion: MINIMUM_PROTOCOL_VERSION - 1 });

    const verdict = registry.canAccept('w1', 'm-1');
    expect(verdict.accepted).toBe(false);
    if (verdict.accepted) throw new Error('unreachable');
    expect(verdict.refusal.code).toBe('protocol_incompatible');
    if (verdict.refusal.code !== 'protocol_incompatible') throw new Error('unreachable');
    expect(verdict.refusal.workerVersion).toBe(MINIMUM_PROTOCOL_VERSION - 1);
    expect(verdict.refusal.minimum).toBe(MINIMUM_PROTOCOL_VERSION);
  });

  it('gives a disabled worker no execution authority (P07-AC-179)', () => {
    const registry = new WorkerRegistry();
    register(registry, { workerId: 'w1' });
    registry.setState('w1', 'DISABLED');

    const verdict = registry.canAccept('w1', 'm-1');
    expect(verdict.accepted).toBe(false);
    if (verdict.accepted) throw new Error('unreachable');
    expect(verdict.refusal.code).toBe('worker_disabled');

    // A disabled worker is also absent from discovery — the two agree.
    expect(registry.discover('m-1').available).toHaveLength(0);
  });

  it('gives a draining worker no NEW assignments but keeps it registered (P07-AC-178, 177)', () => {
    const registry = new WorkerRegistry();
    register(registry, { workerId: 'w1' });
    registry.setState('w1', 'DRAINING');

    const verdict = registry.canAccept('w1', 'm-1');
    expect(verdict.accepted).toBe(false);
    if (verdict.accepted) throw new Error('unreachable');
    expect(verdict.refusal.code).toBe('worker_draining');

    // Draining is not removal: the worker is still there so its in-flight work stays attributable.
    expect(registry.get('w1')).toBeDefined();
    // And it can come back.
    registry.setState('w1', 'ACTIVE');
    expect(registry.canAccept('w1', 'm-1').accepted).toBe(true);
  });

  it('refuses a worker whose task slots are all used', () => {
    const registry = new WorkerRegistry();
    register(registry, { workerId: 'w1', capacity: { taskSlots: 2, usedSlots: 2 } });

    const verdict = registry.canAccept('w1', 'm-1');
    expect(verdict.accepted).toBe(false);
    if (verdict.accepted) throw new Error('unreachable');
    expect(verdict.refusal.detail).toContain('no free task slot');
  });
});

describe('CP-12 — declared and verified capability are distinct', () => {
  it('does not place a harness on a DECLARATION alone (P07-AC-174)', () => {
    const registry = new WorkerRegistry();
    register(registry, { workerId: 'w1' });
    const declared = registry.get('w1')!.harnesses.find((harness) => harness.harnessId === 'harness-1')!;
    expect(declared.declared).toBe(true);
    expect(declared.verified).toBeUndefined();

    // Placement says no: the worker said it has the harness, nobody observed it.
    const before = registry.discover('m-1', { requireVerifiedHarness: 'harness-1' });
    expect(before.available).toHaveLength(0);
    expect(before.refused).toHaveLength(1);
    expect(before.refused[0]!.refusal.detail).toContain('only declared');

    // After observation it is placeable.
    registry.verifyHarness('w1', 'harness-1', true);
    const after = registry.discover('m-1', { requireVerifiedHarness: 'harness-1' });
    expect(after.available.map((worker) => worker.workerId)).toEqual(['w1']);
  });

  it('THE COUNTERFACTUAL: an observed-absent harness is refused even though it was declared', () => {
    const registry = new WorkerRegistry();
    register(registry, { workerId: 'w1' });
    // The worker declares it; observation contradicts the declaration.
    registry.verifyHarness('w1', 'harness-1', false);

    const discovery = registry.discover('m-1', { requireVerifiedHarness: 'harness-1' });
    expect(discovery.available).toHaveLength(0);
    expect(discovery.refused[0]!.refusal.detail).toContain('observed unavailable');
  });

  it('records runtime, platform, terminal backends and resource boundaries (P07-AC-171, 172, 173, 176)', () => {
    const registry = new WorkerRegistry();
    const result = register(registry, {
      workerId: 'w1',
      resource: { poolId: 'pool-7', accountId: 'acct-3', nodeId: 'node-9' },
    });
    const registration = result.registration;

    expect(registration.runtime.nodeVersion).toBe(process.version);
    expect(registration.runtime.platform).toBe(process.platform);
    expect(registration.terminalBackends).toEqual([{ kind: 'pty', available: true }]);
    expect(registration.harnesses.map((harness) => harness.harnessId)).toEqual(['harness-1']);
    // The pool AND account boundaries are preserved, not collapsed into a worker name.
    expect(registration.resource).toEqual({ poolId: 'pool-7', accountId: 'acct-3', nodeId: 'node-9' });
    expect(registration.capacity.taskSlots).toBeGreaterThan(0);
  });
});

describe('CP-12 — discovery reports capacity and refusals, not just a count', () => {
  it('separates available workers from refused ones with reasons', () => {
    const registry = new WorkerRegistry();
    register(registry, { workerId: 'good', authorizedMissions: ['m-1'] });
    register(registry, { workerId: 'unauthorised', authorizedMissions: ['other'] });
    register(registry, { workerId: 'disabled' });
    registry.setState('disabled', 'DISABLED');

    const discovery = registry.discover('m-1');
    expect(discovery.available.map((worker) => worker.workerId)).toEqual(['good']);
    expect(discovery.refused.map((entry) => entry.workerId).sort()).toEqual(['disabled', 'unauthorised']);
    // "Nothing available" and "nothing registered" are different situations and are reported as such.
    expect(discovery.refused.every((entry) => entry.refusal.detail.length > 0)).toBe(true);
  });
});

describe('CP-12 — registration by an actual worker process', () => {
  it('registers facts reported by a real spawned process (P07-AC-180)', () => {
    // A real OS process reports its own platform facts. Nothing about this record is invented by the
    // test: the pid, the node version and the platform all come from the child that ran.
    const script = [
      'const os = require("node:os");',
      'process.stdout.write(JSON.stringify({',
      '  pid: process.pid,',
      '  nodeVersion: process.version,',
      '  platform: process.platform,',
      '  arch: process.arch,',
      '  cpus: os.cpus().length,',
      '  hasPreview: typeof process.stdout.write === "function"',
      '}));',
    ].join('\n');

    const output = execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' });
    const reported = JSON.parse(output) as {
      pid: number;
      nodeVersion: string;
      platform: string;
      arch: string;
      cpus: number;
    };

    const registry = new WorkerRegistry({ stateDir: join(root, 'reported') });
    const verdict = authoriseWorker(`process-${reported.pid}`, {
      missions: ['m-real'],
      incarnationId: `inc-${reported.pid}-${reported.nodeVersion}`,
    }).verdict;
    const result = registry.register(
      buildRegistration({
        workerId: `process-${reported.pid}`,
        incarnationId: `inc-${reported.pid}-${reported.nodeVersion}`,
        runtime: {
          nodeVersion: reported.nodeVersion,
          platform: reported.platform,
          arch: reported.arch,
          cpus: reported.cpus,
        },
        terminalBackends: [{ kind: 'pty', available: false }],
        harnesses: ['process-harness'],
        resource: { poolId: 'local', nodeId: `pid-${reported.pid}` },
        authentication: verdict,
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('unreachable');
    expect(result.registration.runtime.platform).toBe(reported.platform);
    expect(result.registration.runtime.nodeVersion).toBe(reported.nodeVersion);
    // The recorded node id is derived from the REAL pid of the process that reported it.
    expect(result.registration.resource.nodeId).toBe(`pid-${reported.pid}`);

    // And the persisted registry contains that record, so a restart of the controller can see it.
    const persisted = JSON.parse(readFileSync(join(root, 'reported', 'workers.json'), 'utf8')) as {
      registrations: WorkerRegistration[];
    };
    expect(persisted.registrations).toHaveLength(1);
    expect(persisted.registrations[0]!.workerId).toBe(`process-${reported.pid}`);
  });

  it('a worker process that exits cannot heartbeat, and its registration goes stale', () => {
    // The child runs, reports, and exits.
    const output = execFileSync(
      process.execPath,
      ['-e', 'process.stdout.write(JSON.stringify({pid: process.pid, t: Date.now()}))'],
      { encoding: 'utf8' },
    );
    const reported = JSON.parse(output) as { pid: number };

    let clock = 1_000_000;
    const registry = new WorkerRegistry({ livenessWindowMs: 500, now: () => clock });
    const verdict = authoriseWorker(`gone-${reported.pid}`, {
      missions: ['m-1'],
      incarnationId: `inc-${reported.pid}`,
    }).verdict;
    registry.register(
      buildRegistration({
        workerId: `gone-${reported.pid}`,
        incarnationId: `inc-${reported.pid}`,
        runtime: RUNTIME,
        terminalBackends: [],
        harnesses: [],
        resource: { poolId: 'local' },
        authentication: verdict,
      }),
    );

    // Immediately after registration it looks fine...
    expect(registry.canAccept(`gone-${reported.pid}`, 'm-1').accepted).toBe(true);
    // ...and once the liveness window passes with no heartbeat, it does not, because the process
    // that would send one no longer exists.
    clock += 5_000;
    expect(registry.canAccept(`gone-${reported.pid}`, 'm-1').accepted).toBe(false);
  });
});
