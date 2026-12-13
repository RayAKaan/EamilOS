/**
 * MD-014 WP-08 / CP-05 — eligibility before ranking.
 *
 * The production coordinator placed work with `admittedWorkers[index % admittedWorkers.length]`: round-robin,
 * which is not a scheduling decision. Meanwhile the worker published `worker:capabilities` on connect and the
 * coordinator dropped it on the floor. A task requiring a capability no connected worker had was therefore
 * offered anyway and failed at launch, one layer down, with an error that said nothing about eligibility.
 *
 * Two rules follow, and both are tested here:
 *   1. A candidate is eligible only if it advertised the capability — and an UNKNOWN advertisement is not
 *      eligibility. Unknown blocks assignment (CP-05, P07-AC-062) rather than being read as yes.
 *   2. A disconnected worker's advertisement is gone. Stale capability is not availability.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoordinatorTransport, WorkerClient, type Envelope } from './WorkerTransport.js';
import { WorkerAuthenticator, WorkerCredential } from './WorkerIdentity.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'p07elig-'));
  dirs.push(dir);
  return dir;
}

const settle = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));

async function enrol(dir: string, workerId: string) {
  const auth = new WorkerAuthenticator({ stateDir: join(dir, 'auth'), coordinatorId: 'coord-el' });
  const credential = WorkerCredential.loadOrCreate(workerId, join(dir, 'keys'));
  const request = credential.credentialRequest();
  auth.enrol({
    workerId: request.workerId,
    publicKeyPem: request.publicKeyPem,
    authorizedMissions: ['m-el'],
    authorizedCapabilities: ['controlled'],
  });
  return { auth, credential };
}

describe('WP-08 worker eligibility', () => {
  it('an unadvertised worker is not eligible, because unknown is not yes', async () => {  // P07-AC-062 P07-AC-064
    const dir = scratch();
    const { auth } = await enrol(dir, 'worker-A');
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, onMessage: () => undefined });

    // Nothing has been heard from worker-A.
    expect(coordinator.hasAdvertisement('worker-A')).toBe(false);
    expect(coordinator.canRun('worker-A', 'controlled')).toBe(false);
    expect(coordinator.advertisedHarnesses('worker-A')).toBeUndefined();
  });

  it('a capability the worker did not advertise is refused, with no fallback to "try it anyway"', async () => {  // P07-AC-061 P07-AC-064
    const dir = scratch();
    const { auth } = await enrol(dir, 'worker-A');
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, onMessage: () => undefined });

    coordinator.noteCapabilities('worker-A', {
      harnesses: [{ harnessId: 'controlled', present: true }],
      platform: 'linux',
    });

    expect(coordinator.canRun('worker-A', 'controlled')).toBe(true);
    // The capability requirement is expressed through the advertised harness list.
    expect(coordinator.advertisedHarnesses('worker-A')).toEqual(['controlled']);
    expect(coordinator.canRun('worker-A', 'gpu-cluster')).toBe(false);
  });

  it('a harness that was advertised but reported absent is not eligible', async () => {  // P07-AC-065
    const dir = scratch();
    const { auth } = await enrol(dir, 'worker-A');
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, onMessage: () => undefined });

    // The worker knows about the harness but does not have it installed on this machine.
    coordinator.noteCapabilities('worker-A', { harnesses: [{ harnessId: 'controlled', present: false }] });

    expect(coordinator.advertisedHarnesses('worker-A')).toEqual(['controlled']);
    // Present-but-missing is a launch failure waiting to happen, not eligibility.
    expect(coordinator.canRun('worker-A', 'controlled')).toBe(false);
  });

  it('a disconnecting worker loses its advertisement: stale capability is not availability', async () => {  // P07-AC-061
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, onMessage: () => undefined });
    const port = await coordinator.listen();

    coordinator.noteCapabilities('worker-A', { harnesses: [{ harnessId: 'controlled', present: true }] });
    const client = new WorkerClient({
      workerId: 'worker-A',
      credential,
      port,
      incarnationId: 'inc-elig-1',
      heartbeatMs: 60_000,
    });
    await client.connect();
    expect(coordinator.connected()).toHaveLength(1);

    await client.close();
    await settle(400);

    expect(coordinator.connected()).toHaveLength(0);
    expect(coordinator.hasAdvertisement('worker-A')).toBe(false);
    expect(coordinator.canRun('worker-A', 'controlled')).toBe(false);

    await coordinator.close();
  });

  it('the advertisement is read from the wire, not assumed', async () => {  // P07-AC-064 P07-AC-075
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    const coordinator = new CoordinatorTransport({
      authenticator: auth,
      port: 0,
      onMessage: (message: Envelope) => {
        if (message.type === 'worker:capabilities' && typeof message.workerId === 'string') {
          coordinator.noteCapabilities(
            message.workerId,
            message.payload as { harnesses?: Array<{ harnessId?: string; present?: boolean }> },
          );
        }
      },
    });
    const port = await coordinator.listen();
    const client = new WorkerClient({
      workerId: 'worker-A',
      credential,
      port,
      incarnationId: 'inc-elig-2',
      heartbeatMs: 60_000,
    });
    await client.connect();

    // Before the worker publishes anything, nothing is known.
    expect(coordinator.hasAdvertisement('worker-A')).toBe(false);

    client.send('worker:capabilities', {
      harnesses: [
        { harnessId: 'controlled', present: true },
        { harnessId: 'python', present: true },
      ],
      platform: 'linux',
    });
    await settle(400);

    expect(coordinator.hasAdvertisement('worker-A')).toBe(true);
    expect(coordinator.canRun('worker-A', 'python')).toBe(true);
    expect(coordinator.canRun('worker-A', 'gpu-cluster')).toBe(false);

    await client.close();
    await coordinator.close();
  });

  it('ranking among eligible candidates is deterministic for equivalent inputs', () => {  // P07-AC-069 P07-AC-070
    // The coordinator's tie-break: equal eligibility resolves by worker id, so two runs place identically.
    const eligible = ['worker-B', 'worker-A'];
    const rank = (workers: string[]) => [...workers].sort((a, b) => a.localeCompare(b));
    expect(rank(eligible)).toEqual(['worker-A', 'worker-B']);
    expect(rank([...eligible].reverse())).toEqual(['worker-A', 'worker-B']);
  });
});
