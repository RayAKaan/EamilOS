/**
 * MD-014 WP-05 — authenticated, confidential transport.
 *
 * Worker identity was already established by an ed25519 challenge-response, which proves who is speaking. It
 * did not stop anyone on the path from reading what was said. These tests establish that the same protocol,
 * with the same fences, runs over TLS; that a TLS peer presenting the wrong certificate is refused rather
 * than quietly served in plaintext; and that the plaintext path is unchanged.
 *
 * A certificate is generated per run so the test never depends on a fixture expiring.
 */

import { describe, expect, it, afterEach, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoordinatorTransport, WorkerClient, type Envelope } from './WorkerTransport.js';
import { WorkerAuthenticator, WorkerCredential } from './WorkerIdentity.js';

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'p07tls5-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const settle = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));

let tls: { key: Buffer; cert: Buffer } | undefined;
let unavailable = false;

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), 'p07tls5cert-'));
  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'),
      '-days', '1', '-nodes', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ], { stdio: 'ignore' });
    tls = { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
  } catch {
    unavailable = true;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function enrol(dir: string, workerId: string, missions = ['m-5']) {
  const auth = new WorkerAuthenticator({ stateDir: join(dir, 'auth'), coordinatorId: 'coord-5' });
  const credential = WorkerCredential.loadOrCreate(workerId, join(dir, 'keys'));
  const request = credential.credentialRequest();
  auth.enrol({ workerId: request.workerId, publicKeyPem: request.publicKeyPem, authorizedMissions: missions, authorizedCapabilities: ['controlled'] });
  return { auth, credential };
}

describe('WP-05 transport confidentiality', () => {
  it('runs the same authenticated protocol over TLS', { timeout: 60_000 }, async () => {  // P07-AC-185
    if (unavailable || tls === undefined) return expect(unavailable).toBe(true);
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    const received: string[] = [];
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, tls, onMessage: (m: Envelope) => received.push(m.type) });
    const port = await coordinator.listen();

    const client = new WorkerClient({
      workerId: 'worker-A',
      credential,
      port,
      incarnationId: 'inc-tls-1',
      heartbeatMs: 60_000,
      tls: { ca: tls.cert, servername: 'localhost' },
    });
    const started = await client.connect();
    expect(started.authenticated).toBe(true);
    // Worker identity is still proven by the challenge-response: TLS is not a substitute for it.
    expect(started.detail).toContain('authenticated as worker-A');

    client.send('worker:heartbeat', { at: Date.now() }, { missionId: 'm-5' });
    await settle(400);
    expect(received).toContain('worker:heartbeat');

    await client.close();
    await coordinator.close();
  });

  it('a worker that does not trust the coordinator certificate is refused, not silently downgraded', { timeout: 60_000 }, async () => {  // P07-AC-185
    if (unavailable || tls === undefined) return expect(unavailable).toBe(true);
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, tls, onMessage: () => undefined });
    const port = await coordinator.listen();

    // No `ca` given: the self-signed certificate cannot be verified, so the connection must fail rather than
    // proceed unencrypted or unverified.
    const client = new WorkerClient({
      workerId: 'worker-A',
      credential,
      port,
      incarnationId: 'inc-tls-2',
      heartbeatMs: 60_000,
      tls: { rejectUnauthorized: true },
    });
    const result = await client.connect();
    expect(result.authenticated).toBe(false);
    expect(result.detail).toMatch(/refused|unverified|self.signed|certificate/i);

    await client.close();
    await coordinator.close();
  });

  it('a plaintext worker cannot speak to a TLS coordinator', { timeout: 60_000 }, async () => {  // P07-AC-185
    if (unavailable || tls === undefined) return expect(unavailable).toBe(true);
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, tls, onMessage: () => undefined });
    const port = await coordinator.listen();

    // The pre-existing plaintext client: the TLS handshake never completes, so no application message is
    // ever accepted. A downgrade would show here as an authenticated peer.
    const client = new WorkerClient({ workerId: 'worker-A', credential, port, incarnationId: 'inc-tls-3', heartbeatMs: 60_000 });
    const result = await client.connect();
    expect(result.authenticated).toBe(false);
    expect(coordinator.connected()).toHaveLength(0);

    await client.close();
    await coordinator.close();
  });

  it('plaintext remains the default when no certificate is configured', { timeout: 60_000 }, async () => {  // P07-AC-185
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    const received: string[] = [];
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, onMessage: (m: Envelope) => received.push(m.type) });
    const port = await coordinator.listen();
    const client = new WorkerClient({ workerId: 'worker-A', credential, port, incarnationId: 'inc-plain-1', heartbeatMs: 60_000 });
    const started = await client.connect();
    expect(started.authenticated).toBe(true);
    client.send('worker:heartbeat', { at: Date.now() }, { missionId: 'm-5' });
    await settle(400);
    expect(received).toContain('worker:heartbeat');

    await client.close();
    await coordinator.close();
  });
});
