/**
 * EAM-P07 CP-20 — security and authorization (P07-AC-286…300).
 *
 * ## Shape of this file
 *
 * Every test is a REFUSAL. The components already have happy-path tests; what CP-20 requires is evidence
 * that the negative paths refuse, for the stated reason, at the stated boundary. Where a protection is
 * ordered (authentication before authorisation, for example) the ordering itself is asserted, because a
 * refusal that reports the wrong reason still leaks information about which check failed.
 *
 * ## What is NOT covered here, stated plainly
 *
 * There is no network transport authentication in this system: the distributed protocol runs over a
 * local line transport, and multi-machine peer authentication does not exist. These tests therefore
 * establish same-host authorization, not transport security. That gap is recorded in the ledger rather
 * than being papered over by testing the parts that do exist.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { OwnershipRegistry } from './FencedOwnership.js';
import { WorkerRegistry, buildRegistration } from './WorkerRegistry.js';
import { EVENT_PROTOCOL_VERSION, MAX_LINE_BYTES, LineTransport, validateEnvelope } from './EventProtocol.js';
import { authoriseWorker } from './testAuth.js';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'eam-p07-cp20-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function registration(overrides: {
  workerId?: string;
  authenticated?: boolean;
  missions?: string[];
  protocolVersion?: number;
  taskSlots?: number;
} = {}) {
  return buildRegistration({
    workerId: overrides.workerId ?? 'worker-a',
    incarnationId: 'inc-1',
    runtime: { nodeVersion: process.version, platform: process.platform, arch: process.arch, cpus: 1 },
    terminalBackends: [{ kind: 'pty', available: true }],
    harnesses: [],
    resource: { poolId: 'local', nodeId: 'n1' },
    // A caller can no longer assert authentication; the helper performs the handshake. `authenticated:
    // false` in the old signature is expressed by passing a failed verdict explicitly.
    authentication:
      overrides.authenticated === false
        ? { authenticated: false, code: 'signature_invalid', detail: 'signature does not verify' }
        : authoriseWorker(overrides.workerId ?? 'worker-a', { missions: overrides.missions ?? ['m-1'], incarnationId: 'inc-1' }).verdict,
    taskSlots: overrides.taskSlots ?? 2,
    ...(overrides.protocolVersion === undefined ? {} : { protocolVersion: overrides.protocolVersion }),
  });
}

describe('CP-20 §4.2 — worker authorization (P07-AC-286, 287, 288)', () => {
  it('P07-AC-286: an unauthenticated worker is refused registration authority', () => {
    const registry = new WorkerRegistry({ stateDir: root });
    registry.register(registration({ authenticated: false }));
    const result = registry.canAccept('worker-a', 'm-1');
    expect(result.accepted).toBe(false);
    if (!result.accepted) expect(result.refusal.code).toBe('not_authenticated');
  });

  it('P07-AC-287: a worker authorised for one mission cannot accept work for another', () => {
    const registry = new WorkerRegistry({ stateDir: root });
    registry.register(registration({ missions: ['m-1'] }));
    // Knowing an identifier is not authorisation for it. This is the exact bypass the directive names.
    const other = registry.canAccept('worker-a', 'm-2');
    expect(other.accepted).toBe(false);
    if (!other.accepted) {
      expect(other.refusal.code).toBe('not_authorized');
      if (other.refusal.code === 'not_authorized') expect(other.refusal.missionId).toBe('m-2');
    }
    expect(registry.canAccept('worker-a', 'm-1').accepted).toBe(true);
  });

  it('P07-AC-288: an unregistered worker is refused without being told which missions exist', () => {
    const registry = new WorkerRegistry({ stateDir: root });
    const result = registry.canAccept('worker-ghost', 'm-1');
    expect(result.accepted).toBe(false);
    if (!result.accepted) {
      expect(result.refusal.code).toBe('not_authenticated');
      // The refusal must not enumerate missions: an unauthorised caller learns nothing.
      expect(result.refusal.detail).not.toContain('m-');
    }
  });

  it('reports authentication before authorisation, so a refusal does not leak scope', () => {
    const registry = new WorkerRegistry({ stateDir: root });
    registry.register(registration({ authenticated: false, missions: [] }));
    const result = registry.canAccept('worker-a', 'm-secret');
    expect(result.accepted).toBe(false);
    // Both checks would refuse. Reporting `not_authorized` would confirm the mission exists.
    if (!result.accepted) expect(result.refusal.code).toBe('not_authenticated');
  });

  it('refuses an incompatible protocol version rather than guessing', () => {
    const registry = new WorkerRegistry({ stateDir: root });
    registry.register(registration({ protocolVersion: 0 }));
    const result = registry.canAccept('worker-a', 'm-1');
    expect(result.accepted).toBe(false);
    if (!result.accepted) expect(result.refusal.code).toBe('protocol_incompatible');
  });
});

describe('CP-20 §4.3 — protocol validation (P07-AC-290, 291, 292)', () => {
  const valid = {
    protocolVersion: EVENT_PROTOCOL_VERSION,
    messageId: 'msg-1',
    senderId: 'worker-a',
    senderIncarnationId: 'inc-1',
    missionId: 'm-1',
    correlationId: 'c-1',
    type: 'task.completed',
    sentAt: new Date().toISOString(),
    sequence: 1,
    expectedRevision: 0,
    payload: {},
  };

  it('accepts a well-formed envelope, so the refusals below mean something', () => {
    expect(validateEnvelope(valid).ok).toBe(true);
  });

  it('P07-AC-291: rejects malformed messages without throwing', () => {
    const malformed: unknown[] = [
      null,
      undefined,
      42,
      'a string',
      [],
      {},
      { ...valid, messageId: '' },
      { ...valid, sequence: 'one' },
      { ...valid, protocolVersion: Number.NaN },
      { ...valid, sentAt: 1234 },
    ];
    for (const candidate of malformed) {
      // The contract is a refusal, not an exception: a coordinator that throws on a bad message is a
      // coordinator any peer can stop.
      expect(() => validateEnvelope(candidate)).not.toThrow();
      expect(validateEnvelope(candidate).ok).toBe(false);
    }
  });

  it('P07-AC-291: refuses a placeholder sender, which would let anyone forge attribution', () => {
    for (const placeholder of ['unknown', 'anonymous', 'none', '???']) {
      const result = validateEnvelope({ ...valid, senderId: placeholder });
      expect(result.ok).toBe(false);
    }
  });

  it('P07-AC-292: bounds an inbound line at the transport, before validation can run', () => {
    // The bound must exist and must be small enough to be a real bound.
    expect(MAX_LINE_BYTES).toBeGreaterThan(0);
    expect(MAX_LINE_BYTES).toBeLessThanOrEqual(16 * 1024 * 1024);
  });

  it('P07-AC-292: drops a peer that exceeds the bound, and reports it', async () => {
    const oversize: { bytes: number; limit: number }[] = [];
    const transport = new LineTransport({ onOversize: (detail) => oversize.push(detail) });
    const received: string[] = [];
    transport.onLine((line) => received.push(line));
    const port = await transport.listen(0);

    const { connect } = await import('node:net');
    await new Promise<void>((resolve) => {
      const socket = connect({ port, host: '127.0.0.1' }, () => {
        // A single line larger than the bound, with no newline: an endless-line attack.
        socket.write('x'.repeat(MAX_LINE_BYTES + 1024), () => {
          setTimeout(() => {
            socket.destroy();
            resolve();
          }, 200);
        });
      });
      socket.on('error', () => resolve());
    });

    expect(oversize).toHaveLength(1);
    expect(oversize[0]!.limit).toBe(MAX_LINE_BYTES);
    // Nothing was delivered: a partial line is not a message.
    expect(received).toHaveLength(0);
    await transport.close();
  }, 30_000);

  it('P07-AC-292: still delivers well-formed lines intact after a normal chunk sequence', async () => {
    const transport = new LineTransport();
    const received: string[] = [];
    transport.onLine((line) => received.push(line));
    const port = await transport.listen(0);

    const { connect } = await import('node:net');
    await new Promise<void>((resolve) => {
      const socket = connect({ port, host: '127.0.0.1' }, () => {
        socket.write('first\nsec');
        setTimeout(() => socket.write('ond\n'), 50);
        setTimeout(() => {
          socket.destroy();
          resolve();
        }, 200);
      });
      socket.on('error', () => resolve());
    });

    expect(received).toEqual(['first', 'second']);
    await transport.close();
  }, 30_000);
});

describe('CP-20 §4.3 — replay cannot restore stale authority (P07-AC-290)', () => {
  it('refuses a claim at an older generation', () => {
    const registry = new OwnershipRegistry({ stateDir: join(root, 'ownership') });
    const first = registry.acquire({ taskId: 't1', ownerId: 'a', ownerIncarnationId: 'i1', ttlMs: 1000 });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    registry.release({ taskId: 't1', leaseId: first.lease.leaseId, generation: first.lease.generation });
    const second = registry.acquire({ taskId: 't1', ownerId: 'b', ownerIncarnationId: 'i2', ttlMs: 1000 });
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    // Generation advanced. A replay of the FIRST owner's message must not win.
    expect(second.lease.generation).toBeGreaterThan(first.lease.generation);
    // The replay: the first owner re-presents its old lease at its old generation.
    const replayed = registry.renew({ taskId: 't1', leaseId: first.lease.leaseId, generation: first.lease.generation });
    expect(replayed.ok).toBe(false);
    // The authoritative state is still the second owner's.
    expect(registry.inspect('t1').lease!.ownerId).toBe('b');
  });

  it('CF-4: the SAME lease presented at a stale generation is refused', () => {
    /**
     * The generation check is the LAST of the fence's checks: `no_lease`, then leaseId, then released,
     * then expired, then generation. A replay that reuses the SAME lease id with an old generation is
     * the only shape that reaches it, and the first version of this test used a different lease id —
     * which was refused at the leaseId check, so removing the generation comparison changed nothing
     * and the counterfactual came back green. The fixture now isolates the one check under test.
     */
    const registry = new OwnershipRegistry({ stateDir: join(root, 'ownership3') });
    const acquired = registry.acquire({ taskId: 't-fence', ownerId: 'a', ownerIncarnationId: 'i1', ttlMs: 60_000 });
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) return;

    // Same lease, same owner, but a generation from before this lease existed.
    const stale = acquired.lease.generation - 1;
    const result = registry.renew({ taskId: 't-fence', leaseId: acquired.lease.leaseId, generation: stale });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.code).toBe('stale_generation');
      if (result.refusal.code === 'stale_generation') {
        // Naming both generations is what makes the refusal diagnosable rather than mysterious.
        expect(result.refusal.presentedGeneration).toBe(stale);
        expect(result.refusal.authoritativeGeneration).toBe(acquired.lease.generation);
      }
    }
    // The current generation still works, so the refusal is about the generation and nothing else.
    expect(registry.renew({ taskId: 't-fence', leaseId: acquired.lease.leaseId, generation: acquired.lease.generation }).ok).toBe(true);
  });

  it('advances the fence on every acquisition, so an old holder is never silently current', () => {
    const registry = new OwnershipRegistry({ stateDir: join(root, 'ownership2') });
    const generations: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      const acquired = registry.acquire({ taskId: 't1', ownerId: `w${round}`, ownerIncarnationId: `i${round}`, ttlMs: 1000 });
      expect(acquired.ok).toBe(true);
      if (!acquired.ok) return;
      generations.push(acquired.lease.generation);
      registry.release({ taskId: 't1', leaseId: acquired.lease.leaseId, generation: acquired.lease.generation });
    }
    expect(generations).toEqual([...generations].sort((a, b) => a - b));
    expect(new Set(generations).size).toBe(3);
  });
});
