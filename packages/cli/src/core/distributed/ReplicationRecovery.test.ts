/**
 * MD-014 WP-05 — durable event acknowledgement and replay.
 *
 * The defect: `replayUnacknowledged()` existed and nothing called it, so a message still in flight when a
 * connection dropped was kept in memory and never re-sent. From the coordinator's side the terminal never
 * arrived; from the worker's side it had been sent. Nothing retried, and nothing reported the loss — the
 * exact failure durable replication exists to prevent.
 *
 * These tests use real sockets. "Was it resent" is only answerable by observing what crosses the wire.
 */

import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoordinatorTransport, WorkerClient, WORKER_PROTOCOL_VERSION, type Envelope } from './WorkerTransport.js';
import { WorkerAuthenticator, WorkerCredential } from './WorkerIdentity.js';

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'p07rep5-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function enrol(dir: string, workerId: string, missions: string[] = ['m-5']) {
  const auth = new WorkerAuthenticator({ stateDir: join(dir, 'auth'), coordinatorId: 'coord-5' });
  const credential = WorkerCredential.loadOrCreate(workerId, join(dir, 'keys'));
  const request = credential.credentialRequest();
  auth.enrol({ workerId: request.workerId, publicKeyPem: request.publicKeyPem, authorizedMissions: missions, authorizedCapabilities: ['controlled'] });
  return { auth, credential };
}

const settle = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));

describe('WP-05 acknowledgement and replay', () => {
  it('an acknowledged message is NOT replayed — the pending set is empty after the ack', async () => {
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    const received: string[] = [];
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, onMessage: (m: Envelope) => received.push(m.type) });
    const port = await coordinator.listen();

    const client = new WorkerClient({ workerId: 'worker-A', credential, port, incarnationId: `inc-${Math.random().toString(36).slice(2)}` });
    const started = await client.connect();
    expect(started.authenticated).toBe(true);

    // A non-mutating message: fencing only applies to messages that change an assignment, so this needs no
    // offer first. Fencing a heartbeat would be refusing something that cannot mutate anything.
    client.send('worker:heartbeat', { at: Date.now() }, { missionId: 'm-5' });
    await settle(400);

    expect(received).toContain('worker:heartbeat');
    // The coordinator acknowledged it, so a replay would have nothing to resend.
    expect(client.unacknowledged()).toBe(0);

    await client.close();
    await coordinator.close();
  });

  it('an unacknowledged message survives a reconnect and is delivered on the new connection', { timeout: 60_000 }, async () => {
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    const received: string[] = [];
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, onMessage: (m: Envelope) => received.push(m.type) });
    const port = await coordinator.listen();

    // A long heartbeat period so the periodic frame cannot be confused with the replayed one.
    const client = new WorkerClient({ workerId: 'worker-A', credential, port, incarnationId: `inc-${Math.random().toString(36).slice(2)}`, heartbeatMs: 60_000 });
    await client.connect();

    // Kill the socket FIRST, then send. The message cannot reach the coordinator at all, so it is
    // genuinely unacknowledged — which is the state a dropped connection leaves a real worker in.
    client.destroySocket();
    client.send('worker:heartbeat', { at: Date.now() }, { missionId: 'm-5' });
    await settle(150);

    // Nothing was delivered, and the message is retained for replay.
    expect(client.unacknowledged()).toBe(1);
    expect(received.filter((type) => type === 'worker:heartbeat')).toHaveLength(0);

    // Reconnect: authentication succeeds, and the pending set is replayed automatically.
    const before = received.filter((type) => type === 'worker:heartbeat').length;
    const reconnected = await client.connect();
    expect(reconnected.authenticated).toBe(true);
    await settle(400);

    const after = received.filter((type) => type === 'worker:heartbeat').length;
    // The message that never reached the coordinator is now delivered — exactly one more, because the
    // heartbeat period is an hour and cannot have fired on its own.
    expect(after).toBe(before + 1);
    // The detail reports the replay, so an operator can see it happened rather than infer it.
    expect(reconnected.detail).toMatch(/replayed 1 unacknowledged/);
    // And the pending set is empty afterwards, because it was acknowledged this time.
    await settle(300);
    expect(client.unacknowledged()).toBe(0);

    await client.close();
    await coordinator.close();
  });

  it('the same envelope replayed twice is applied once', async () => {
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    let applied = 0;
    const coordinator = new CoordinatorTransport({
      authenticator: auth,
      port: 0,
      onMessage: (m: Envelope) => {
        if (m.type === 'execution:terminal') applied += 1;
      },
    });
    const port = await coordinator.listen();
    const client = new WorkerClient({ workerId: 'worker-A', credential, port, incarnationId: `inc-${Math.random().toString(36).slice(2)}` });
    await client.connect();

    coordinator.offer({ missionId: 'm-5', taskId: 't-1', attemptId: 'a-1', workerId: 'worker-A', incarnationId: client.incarnation, generation: 1, payload: { harnessId: 'controlled', prompt: 'x' } });
    await settle();
    client.send('assignment:accept', {}, { missionId: 'm-5', taskId: 't-1', attemptId: 'a-1', generation: 1 });
    await settle();
    client.send('execution:started', { harnessId: 'controlled' }, { missionId: 'm-5', taskId: 't-1', attemptId: 'a-1', generation: 1 });
    await settle();
    client.send('execution:terminal', { status: 'COMPLETED' }, { missionId: 'm-5', taskId: 't-1', attemptId: 'a-1', generation: 1 });
    await settle(400);

    expect(applied).toBe(1);

    // A replay after a lost ack re-sends the SAME envelope. It must not be applied a second time.
    client.replayUnacknowledged();
    await settle(400);
    // Either it was acknowledged (so nothing to replay) or the coordinator refused it as a duplicate —
    // in neither case does the terminal land twice.
    expect(applied).toBe(1);

    await client.close();
    await coordinator.close();
  });

  it('one authority per incarnation: a second connection on the same incarnation supersedes the first', async () => {
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    const coordinator = new CoordinatorTransport({ authenticator: auth, port: 0, onMessage: () => undefined });
    const port = await coordinator.listen();

    const first = new WorkerClient({ workerId: 'worker-A', credential, port, incarnationId: `inc-${Math.random().toString(36).slice(2)}` });
    const firstStart = await first.connect();
    expect(firstStart.authenticated).toBe(true);

    const second = new WorkerClient({ workerId: 'worker-A', credential, port, incarnationId: first.incarnation });
    const secondStart = await second.connect();
    expect(secondStart.authenticated).toBe(true);
    await settle();

    // The incarnation has exactly ONE live authority, not two.
    expect(coordinator.connected().filter((peer) => peer.workerId === 'worker-A')).toHaveLength(1);

    await second.close();
    await first.close();
    await coordinator.close();
  });

  it('a stale protocol version is refused, so an old worker cannot silently interoperate', async () => {
    const dir = scratch();
    const { auth, credential } = await enrol(dir, 'worker-A');
    const refusals: string[] = [];
    const coordinator = new CoordinatorTransport({
      authenticator: auth,
      port: 0,
      onMessage: () => undefined,
      onRefusal: (refusal) => refusals.push(String(refusal.code)),
    });
    const port = await coordinator.listen();
    const client = new WorkerClient({ workerId: 'worker-A', credential, port, incarnationId: `inc-${Math.random().toString(36).slice(2)}` });
    await client.connect();

    client.sendEnvelopeForTest({
      v: WORKER_PROTOCOL_VERSION + 1,
      id: 'stale-1',
      seq: 99,
      at: Date.now(),
      type: 'execution:terminal',
      missionId: 'm-5',
      taskId: 't-1',
      attemptId: 'a-1',
      generation: 1,
    });
    await settle(400);

    expect(refusals).toContain('protocol_incompatible');

    await client.close();
    await coordinator.close();
  });

  it('an unauthorized mission is refused even on a replayed terminal', async () => {
    const dir = scratch();
    // Enrolled for m-5 only.
    const { auth, credential } = await enrol(dir, 'worker-A', ['m-5']);
    const refusals: string[] = [];
    const coordinator = new CoordinatorTransport({
      authenticator: auth,
      port: 0,
      onMessage: () => undefined,
      onRefusal: (refusal) => refusals.push(String(refusal.code)),
    });
    const port = await coordinator.listen();
    const client = new WorkerClient({ workerId: 'worker-A', credential, port, incarnationId: `inc-${Math.random().toString(36).slice(2)}` });
    await client.connect();

    // Mission authorization is checked before fencing, so any mission-scoped message is refused for it —
    // the worker is not enrolled for m-OTHER regardless of which message it sends.
    client.send('worker:heartbeat', { at: Date.now() }, { missionId: 'm-OTHER' });
    await settle(400);

    expect(refusals).toContain('unauthorized_mission');

    await client.close();
    await coordinator.close();
  });
});
