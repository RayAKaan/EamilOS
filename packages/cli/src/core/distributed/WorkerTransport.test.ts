import { describe, it, expect, afterEach } from 'vitest';
import { CoordinatorTransport, WorkerClient, WORKER_PROTOCOL_VERSION, type Envelope, type Refusal } from './WorkerTransport.js';
import { WorkerAuthenticator, WorkerCredential } from './WorkerIdentity.js';

/**
 * MD-013 §6 — the coordinator↔worker transport, over real sockets.
 *
 * Every test uses an actual TCP connection and an actual Ed25519 handshake. Nothing is simulated in
 * process: a message that arrives has crossed a socket, and a peer that is refused was refused by the
 * coordinator's own dispatch path.
 */

const open: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  for (const item of open.splice(0)) await item.close().catch(() => undefined);
});

interface Fixture {
  readonly transport: CoordinatorTransport;
  readonly port: number;
  readonly credentials: Map<string, WorkerCredential>;
  readonly refusals: Refusal[];
  readonly received: Envelope[];
}

async function fixture(workers: Array<{ workerId: string; missions: string[] }>): Promise<Fixture> {
  const authenticator = new WorkerAuthenticator({ coordinatorId: 'test-coordinator' });
  const credentials = new Map<string, WorkerCredential>();
  for (const worker of workers) {
    const credential = WorkerCredential.generate(worker.workerId);
    credentials.set(worker.workerId, credential);
    authenticator.enrol({ workerId: worker.workerId, publicKeyPem: credential.publicKeyPem, authorizedMissions: worker.missions });
  }
  const refusals: Refusal[] = [];
  const received: Envelope[] = [];
  const transport = new CoordinatorTransport({
    authenticator,
    onMessage: (message) => received.push(message),
    onRefusal: (refusal) => refusals.push(refusal),
  });
  const port = await transport.listen();
  open.push({ close: () => transport.close() });
  return { transport, port, credentials, refusals, received };
}

function clientFor(
  port: number,
  workerId: string,
  credential: WorkerCredential,
  incarnationId = 'inc-1',
  onMessage?: (message: Envelope) => void,
): WorkerClient {
  const client = new WorkerClient({
    workerId,
    incarnationId,
    credential,
    port,
    heartbeatMs: 60_000,
    ...(onMessage === undefined ? {} : { onMessage }),
  });
  open.push({ close: () => client.close() });
  return client;
}

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not met within timeout');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('transport: authentication gates the connection', () => {
  it('an enrolled worker completes the handshake over a real socket', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    const result = await client.connect();
    expect(result.authenticated).toBe(true);
    expect(result.detail).toContain('authenticated as worker-a');
    expect(client.authenticated).toBe(true);
  });

  it('a worker with no enrolment is refused and told which failure it was', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-unknown', WorkerCredential.generate('worker-unknown'));
    const result = await client.connect();
    expect(result.authenticated).toBe(false);
    // The refusal names the code, so an operator can tell "not enrolled" from "wrong key".
    expect(result.detail).toMatch(/unknown_worker/);
  });

  it('a peer signing with a key that is not the enrolled one is refused', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const impostor = WorkerCredential.generate('worker-a');
    const client = clientFor(f.port, 'worker-a', impostor);
    const result = await client.connect();
    expect(result.authenticated).toBe(false);
    expect(result.detail).toMatch(/signature_invalid/);
  });

  it('a message before authentication is refused and drops the connection', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    // A raw socket that never performs the handshake at all.
    const net = await import('node:net');
    const socket = net.connect({ port: f.port, host: '127.0.0.1' });
    open.push({ close: async () => { socket.destroy(); } });
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    socket.write(`${JSON.stringify({ v: WORKER_PROTOCOL_VERSION, id: 'x1', seq: 1, type: 'assignment:accept', at: Date.now(), missionId: 'm-1', taskId: 't-1', generation: 1 })}\n`);
    await waitFor(() => f.refusals.some((r) => r.code === 'unauthenticated'));
    const refusal = f.refusals.find((r) => r.code === 'unauthenticated')!;
    expect(refusal.detail).toContain("'assignment:accept' before authentication");
  });

  it('two connections claiming one incarnation do not both hold authority', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const first = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await first.connect();
    const second = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await second.connect();
    // Only one live connection is retained for a given worker incarnation.
    await waitFor(() => f.transport.connected().length === 1);
    expect(f.transport.connected()).toHaveLength(1);
  });
});

describe('transport: protocol invariants', () => {
  it('a mismatched worker identity on the wire is refused, whatever the payload says', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await client.connect();
    // The connection authenticated as worker-a; the envelope claims to be worker-b.
    client.send('worker:heartbeat', {}, { workerId: 'worker-b' });
    await waitFor(() => f.refusals.some((r) => r.code === 'not_owner'));
    expect(f.refusals.find((r) => r.code === 'not_owner')!.detail).toContain('worker-b');
  });

  it('an incompatible protocol version is refused', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await client.connect();
    client.send('worker:heartbeat', {}, { v: WORKER_PROTOCOL_VERSION + 1 } as never);
    await waitFor(() => f.refusals.some((r) => r.code === 'protocol_incompatible'));
    expect(f.refusals.some((r) => r.code === 'protocol_incompatible')).toBe(true);
  });

  it('an oversize frame drops the connection at the transport, below validation', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await client.connect();
    const socket = (client as unknown as { socket: { write: (data: string) => void } }).socket;
    socket.write('x'.repeat(2 * 1_048_576));
    await waitFor(() => f.refusals.some((r) => r.code === 'oversize'));
    expect(f.refusals.find((r) => r.code === 'oversize')!.detail).toContain('bytes');
  });

  it('a message for a mission the worker is not enrolled for is refused', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await client.connect();
    client.send('worker:capabilities', { harnesses: [] }, { missionId: 'm-other' });
    await waitFor(() => f.refusals.some((r) => r.code === 'unauthorized_mission'));
    expect(f.refusals.find((r) => r.code === 'unauthorized_mission')!.detail).toContain('m-other');
  });

  it('a malformed frame is refused without dropping an otherwise honest peer', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await client.connect();
    const socket = (client as unknown as { socket: { write: (data: string) => void } }).socket;
    socket.write('not json at all\n');
    await waitFor(() => f.refusals.some((r) => r.code === 'malformed'));
    expect(f.refusals.some((r) => r.code === 'malformed')).toBe(true);
  });
});

describe('transport: assignment lifecycle and fencing', () => {
  it('an offer reaches the assigned worker, and its acceptance is applied', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const received: Envelope[] = [];
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!, 'inc-1', (message) => received.push(message));
    await client.connect();

    const offer = f.transport.offer({
      missionId: 'm-1', taskId: 't-1', attemptId: 'a-1',
      workerId: 'worker-a', incarnationId: 'inc-1', generation: 1,
      payload: { objective: 'write a file' },
    });
    expect(offer.ok).toBe(true);

    await waitFor(() => received.some((message) => message.type === 'assignment:offer'));
    const delivered = received.find((message) => message.type === 'assignment:offer')!;
    expect(delivered.generation).toBe(1);
    expect(delivered.taskId).toBe('t-1');

    client.send('assignment:accept', {}, { missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', generation: 1 });
    await waitFor(() => f.transport.assignment('m-1', 't-1')?.state === 'accepted');
    expect(f.transport.assignment('m-1', 't-1')!.state).toBe('accepted');
  });

  it('a STALE GENERATION cannot mutate the assignment', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await client.connect();

    f.transport.offer({ missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', workerId: 'worker-a', incarnationId: 'inc-1', generation: 3 });
    client.send('assignment:accept', {}, { missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', generation: 2 });
    await waitFor(() => f.refusals.some((r) => r.code === 'stale_generation'));
    expect(f.refusals.find((r) => r.code === 'stale_generation')!.detail).toContain('generation 3');
    // And the state did not move.
    expect(f.transport.assignment('m-1', 't-1')!.state).toBe('offered');
  });

  it('a DUPLICATE execution start is refused, so a redelivered start cannot double-count', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await client.connect();

    f.transport.offer({ missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', workerId: 'worker-a', incarnationId: 'inc-1', generation: 1 });
    client.send('assignment:accept', {}, { missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', generation: 1 });
    await waitFor(() => f.transport.assignment('m-1', 't-1')?.state === 'accepted');

    client.send('execution:started', {}, { missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', generation: 1 });
    await waitFor(() => f.transport.assignment('m-1', 't-1')?.state === 'running');

    client.send('execution:started', {}, { missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', generation: 1 });
    await waitFor(() => f.refusals.some((r) => r.code === 'duplicate' && r.detail.includes('already started')));
    expect(f.refusals.some((r) => r.code === 'duplicate' && r.detail.includes('already started'))).toBe(true);
  });

  it('a delayed terminal event from a prior generation cannot complete the replacement assignment', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await client.connect();
    f.transport.offer({ missionId: 'm-1', taskId: 't-stale-terminal', attemptId: 'attempt-old', workerId: 'worker-a', incarnationId: 'inc-1', generation: 1 });
    client.send('assignment:accept', {}, { missionId: 'm-1', taskId: 't-stale-terminal', attemptId: 'attempt-old', generation: 1 });
    await waitFor(() => f.transport.assignment('m-1', 't-stale-terminal')?.state === 'accepted');
    client.send('execution:started', {}, { missionId: 'm-1', taskId: 't-stale-terminal', attemptId: 'attempt-old', generation: 1 });
    await waitFor(() => f.transport.assignment('m-1', 't-stale-terminal')?.state === 'running');
    client.send('execution:terminal', { status: 'RECOVERABLE' }, { missionId: 'm-1', taskId: 't-stale-terminal', attemptId: 'attempt-old', generation: 1 });
    await waitFor(() => f.transport.assignment('m-1', 't-stale-terminal')?.state === 'terminal');

    f.transport.offer({ missionId: 'm-1', taskId: 't-stale-terminal', attemptId: 'attempt-new', workerId: 'worker-a', incarnationId: 'inc-1', generation: 2 });
    client.send('assignment:accept', {}, { missionId: 'm-1', taskId: 't-stale-terminal', attemptId: 'attempt-new', generation: 2 });
    await waitFor(() => f.transport.assignment('m-1', 't-stale-terminal')?.state === 'accepted');
    client.send('execution:started', {}, { missionId: 'm-1', taskId: 't-stale-terminal', attemptId: 'attempt-new', generation: 2 });
    await waitFor(() => f.transport.assignment('m-1', 't-stale-terminal')?.state === 'running');
    client.send('execution:terminal', { status: 'COMPLETED' }, { missionId: 'm-1', taskId: 't-stale-terminal', attemptId: 'attempt-old', generation: 1 });
    await waitFor(() => f.refusals.some((refusal) => refusal.code === 'stale_generation'));
    expect(f.refusals.some((refusal) => refusal.code === 'stale_generation')).toBe(true);
    expect(f.transport.assignment('m-1', 't-stale-terminal')).toMatchObject({ attemptId: 'attempt-new', generation: 2, state: 'running' });
  });

  it('a second live offer for the same task is refused rather than creating two authorities', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }, { workerId: 'worker-b', missions: ['m-1'] }]);
    const first = f.transport.offer({ missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', workerId: 'worker-a', incarnationId: 'inc-1', generation: 1 });
    expect(first.ok).toBe(true);
    const second = f.transport.offer({ missionId: 'm-1', taskId: 't-1', attemptId: 'a-2', workerId: 'worker-b', incarnationId: 'inc-1', generation: 1 });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.refusal.detail).toContain('already has a live assignment');
  });

  it('another worker cannot act on an assignment that belongs to someone else', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }, { workerId: 'worker-b', missions: ['m-1'] }]);
    const a = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await a.connect();
    const b = clientFor(f.port, 'worker-b', f.credentials.get('worker-b')!);
    await b.connect();

    f.transport.offer({ missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', workerId: 'worker-a', incarnationId: 'inc-1', generation: 1 });
    // B knows the assignment id and the correct generation, and still may not touch it.
    b.send('assignment:accept', {}, { missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', generation: 1 });
    await waitFor(() => f.refusals.some((r) => r.code === 'not_owner'));
    expect(f.refusals.find((r) => r.code === 'not_owner')!.detail).toContain('belongs to worker-a');
    expect(f.transport.assignment('m-1', 't-1')!.state).toBe('offered');
  });

  it('an obsolete incarnation cannot mutate: the connection is bound to its authenticated incarnation', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }]);
    const client = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!, 'inc-NEW');
    await client.connect();

    f.transport.offer({ missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', workerId: 'worker-a', incarnationId: 'inc-NEW', generation: 1 });
    // The frame claims to be the OLD incarnation, which would otherwise inherit the live assignment.
    client.send('assignment:accept', {}, { missionId: 'm-1', taskId: 't-1', attemptId: 'a-1', generation: 1, incarnationId: 'inc-OLD' });
    await waitFor(() => f.refusals.some((r) => r.code === 'stale_incarnation'));
    expect(f.refusals.some((r) => r.code === 'stale_incarnation')).toBe(true);
    expect(f.transport.assignment('m-1', 't-1')!.state).toBe('offered');
  });

  it('two authenticated workers are both known to the coordinator', async () => {
    const f = await fixture([{ workerId: 'worker-a', missions: ['m-1'] }, { workerId: 'worker-b', missions: ['m-1'] }]);
    const a = clientFor(f.port, 'worker-a', f.credentials.get('worker-a')!);
    await a.connect();
    const b = clientFor(f.port, 'worker-b', f.credentials.get('worker-b')!);
    await b.connect();
    await waitFor(() => f.transport.connected().length === 2);
    expect(f.transport.connected().map((peer) => peer.workerId).sort()).toEqual(['worker-a', 'worker-b']);
  });
});
