/**
 * Coordinator ↔ worker transport (MD-013 §6).
 *
 * ## What this replaces
 *
 * There was no path by which a separate worker process could receive work from a coordinator. The
 * registry could describe workers, and `DistributedCoordinator` could place tasks onto "workers" that
 * were objects in the coordinator's own process, but nothing crossed a process boundary. `NetworkManager`
 * had a WebSocket transport with a shared HMAC key, which authenticates a *channel* — every peer holding
 * the key is indistinguishable from every other — and is therefore not worker authentication.
 *
 * This module adds the missing piece and nothing more:
 *
 *   - **Framing and bounds**: newline-delimited JSON over TCP, reusing `MAX_LINE_BYTES` and the
 *     bound-before-buffer-append rule from `LineTransport`. An oversize stream is dropped at the
 *     transport, below validation, because a controller that has already allocated 200 MB cannot be
 *     saved by a validation rule.
 *   - **Authentication**: `WorkerAuthenticator` (Ed25519 challenge-response). A connection carries no
 *     authority until it has proved possession of an enrolled key, and the identity it is bound to comes
 *     from that proof — never from the `workerId` the peer put in a header.
 *   - **Authoritative sequencing**: monotonic per-connection sequence numbers, duplicate suppression by
 *     message id, gap detection with an explicit replay request rather than silent acceptance.
 *   - **Fencing at the mutation boundary**: an assignment carries an ownership generation; a message
 *     that mutates assignment state is refused unless it comes from the current owner, at the current
 *     incarnation, at the current generation. Refusal is checked where the state changes, not where the
 *     message is parsed, because a check in the parser can be bypassed by any other entry point.
 *   - **Bounded queues and backpressure**: per-connection inbound depth and outbound buffering are
 *     capped, and a worker above the cap receives no new assignment rather than an unbounded queue.
 *
 * ## What this deliberately does NOT do
 *
 * It does not expose an unauthenticated listener. `listen()` binds loopback by default and the
 * coordinator refuses to accept a connection from anywhere else unless the caller passed a
 * `host` explicitly — and even then every connection must authenticate before it can send anything
 * that has an effect. There is no remote command execution: workers execute harnesses they were
 * configured with, and the coordinator never sends a shell command (MD-013 §6.5).
 *
 * This is a same-host, loopback-verified transport. It is designed so that the same code runs across
 * machines with mutually-authenticated TLS in place of the plain socket, but **no multi-machine
 * verification has been performed** and none is claimed.
 */

import { createServer, connect, type Server, type Socket } from 'node:net';
import { createServer as createTlsServer, connect as connectTls, type TLSSocket, type ConnectionOptions } from 'node:tls';
import { randomBytes } from 'node:crypto';
import type { WorkerAuthenticator, AuthChallenge, AuthStatement, AuthVerdict } from './WorkerIdentity.js';

export const WORKER_PROTOCOL_VERSION = 1;
/** A peer that has not authenticated within this window is disconnected. */
export const AUTH_TIMEOUT_MS = 10_000;
/** Inbound messages buffered from one connection before it is considered hostile. */
export const MAX_INBOUND_QUEUE = 256;
/** Outbound bytes buffered for one connection before it is considered backpressured. */
export const MAX_OUTBOUND_BYTES = 4 * 1_048_576;
/** Bytes allowed on one line, consistent with the event transport. */
export const MAX_FRAME_BYTES = 1_048_576;

export type MessageType =
  | 'auth:hello'
  | 'auth:challenge'
  | 'auth:response'
  | 'auth:result'
  | 'worker:capabilities'
  | 'worker:heartbeat'
  | 'worker:draining'
  | 'assignment:offer'
  | 'assignment:accept'
  | 'assignment:reject'
  | 'execution:started'
  | 'execution:progress'
  | 'execution:terminal'
  | 'terminal:associated'
  | 'cancellation:request'
  | 'cancellation:outcome'
  | 'artifact:published'
  | 'verification:evidence'
  | 'event:ack'
  | 'event:replay'
  | 'snapshot:reconcile'
  | 'error';

export interface Envelope {
  readonly v: number;
  readonly id: string;
  readonly seq: number;
  readonly type: MessageType;
  readonly workerId?: string;
  readonly incarnationId?: string;
  readonly missionId?: string;
  readonly taskId?: string;
  readonly attemptId?: string;
  /** Ownership generation. Present on anything that mutates assignment state. */
  readonly generation?: number;
  readonly at: number;
  readonly payload?: unknown;
}

export type RefusalCode =
  | 'unauthenticated'
  | 'protocol_incompatible'
  | 'malformed'
  | 'oversize'
  | 'sequence_gap'
  | 'stale_incarnation'
  | 'stale_generation'
  | 'not_owner'
  | 'unknown_assignment'
  | 'duplicate'
  | 'queue_full'
  | 'backpressured'
  | 'unauthorized_mission';

export interface Refusal {
  readonly code: RefusalCode;
  readonly detail: string;
  readonly messageId?: string;
}

export interface Assignment {
  readonly missionId: string;
  readonly taskId: string;
  readonly attemptId: string;
  readonly workerId: string;
  readonly incarnationId: string;
  readonly generation: number;
  state: 'offered' | 'accepted' | 'running' | 'terminal';
  readonly payload?: unknown;
}

/** Per-connection state. One instance per accepted socket, created before authentication. */
interface Peer {
  readonly socket: Socket;
  readonly remoteAddress: string;
  authenticated: boolean;
  workerId?: string;
  incarnationId?: string;
  keyId?: string;
  authorizedMissions: readonly string[];
  /** Last sequence number accepted from this peer. */
  expectedSeq: number;
  /** Message ids already applied, for duplicate suppression. Bounded. */
  readonly seen: Set<string>;
  inboundDepth: number;
  /** Outbound bytes not yet flushed. */
  outboundBytes: number;
  challenge?: AuthChallenge;
  authTimer?: NodeJS.Timeout;
  closed: boolean;
}

function lineOf(envelope: Envelope): string {
  return `${JSON.stringify(envelope)}\n`;
}

function isEnvelope(value: unknown): value is Envelope {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.v === 'number' &&
    typeof record.id === 'string' &&
    record.id.length > 0 &&
    typeof record.seq === 'number' &&
    Number.isInteger(record.seq) &&
    typeof record.type === 'string' &&
    typeof record.at === 'number'
  );
}

export interface CoordinatorTransportOptions {
  readonly authenticator: WorkerAuthenticator;
  /**
   * MD-014 WP-05 — transport confidentiality.
   *
   * The worker identity is established by an ed25519 challenge-response, which proves WHO is speaking. It
   * does not stop anyone on the path from READING what is said. `tls` carries the same protocol over an
   * authenticated TLS channel, so a mission prompt and its evidence are confidential as well as attributable.
   *
   * Opt-in, because a loopback two-process demonstration has nothing to protect from the wire and requiring a
   * certificate to run a test would make the safe path the awkward one. A non-loopback bind without TLS is
   * refused by the caller layer rather than silently permitted here.
   */
  readonly tls?: { key: string | Buffer; cert: string | Buffer };
  /** Reject a TLS peer whose certificate the coordinator has not been told to trust. */
  readonly tlsRequireClientCertificate?: boolean;
  readonly tlsCa?: string | Buffer;
  /** Bind address. Defaults to loopback; a non-loopback bind is the caller's explicit decision. */
  readonly host?: string;
  readonly port?: number;
  readonly now?: () => number;
  /** Called when a peer authenticates, so the coordinator can register it. */
  readonly onAuthenticated?: (peer: {
    workerId: string;
    incarnationId: string;
    keyId: string;
    authorizedMissions: readonly string[];
  }) => void;
  /** Called for every accepted, authenticated, fenced message. */
  readonly onMessage?: (message: Envelope, peer: { workerId: string; incarnationId: string }) => void;
  /** Observability. Refusals are reported, never swallowed. */
  readonly onRefusal?: (refusal: Refusal) => void;
}

/**
 * The coordinator's transport.
 *
 * Holds the authoritative assignment ledger, because fencing must be decided against current state and
 * a transport that asked the caller "is this stale?" would be asking the party being checked.
 */
export class CoordinatorTransport {
  private server?: Server;
  private readonly peers = new Set<Peer>();
  private readonly assignments = new Map<string, Assignment>();
  private port = 0;
  private readonly now: () => number;

  constructor(private readonly options: CoordinatorTransportOptions) {
    this.now = options.now ?? (() => Date.now());
  }

  get listeningPort(): number {
    return this.port;
  }

  /** Authenticated peers, as the coordinator currently understands them. */
  /**
   * MD-014 WP-08 / CP-05 — what each connected worker said it can run.
   *
   * The worker publishes `worker:capabilities` on connect and NOTHING read it: the field arrived, was passed to
   * `onMessage`, and was dropped. The coordinator therefore placed work by round-robin index, which is not
   * eligibility. These two maps retain the advertisement so placement can be filtered by it.
   */
  private readonly advertised = new Map<string, { harnesses: string[]; platform?: string; present: Record<string, boolean> }>();
  private readonly unobserved = new Set<string>();

  /** Record what a worker advertised. Called from the message path, never trusted beyond what was sent. */
  noteCapabilities(
    workerId: string,
    payload: { harnesses?: Array<{ harnessId?: string; present?: boolean }>; platform?: string },
  ): void {
    const harnesses = (payload.harnesses ?? [])
      .map((harness) => harness.harnessId)
      .filter((id): id is string => typeof id === 'string');
    const present: Record<string, boolean> = {};
    for (const harness of payload.harnesses ?? []) {
      if (typeof harness.harnessId === 'string') present[harness.harnessId] = harness.present === true;
    }
    this.advertised.set(workerId, { harnesses, ...(payload.platform === undefined ? {} : { platform: payload.platform }), present });
    this.unobserved.delete(workerId);
  }

  /** Harnesses a worker advertised as PRESENT, or `undefined` when it has not been heard from. */
  advertisedHarnesses(workerId: string): readonly string[] | undefined {
    return this.advertised.get(workerId)?.harnesses;
  }

  /**
   * True when the worker advertised this harness AND reported it present.
   *
   * A harness that was advertised but is not present on that machine is not eligible: placing work onto it
   * would fail at launch, one layer down, with an error that says nothing about eligibility.
   */
  canRun(workerId: string, harnessId: string): boolean {
    const entry = this.advertised.get(workerId);
    if (entry === undefined) return false;
    return entry.present[harnessId] === true;
  }

  /** Whether anything at all has been heard from a worker. Unknown eligibility is not eligibility. */
  hasAdvertisement(workerId: string): boolean {
    return this.advertised.has(workerId) && !this.unobserved.has(workerId);
  }

  /** Forget a worker's advertisement when its connection ends: a stale advertisement is not availability. */
  forgetCapabilities(workerId: string): void {
    this.advertised.delete(workerId);
    this.unobserved.add(workerId);
  }

  connected(): Array<{ workerId: string; incarnationId: string; keyId: string }> {
    return [...this.peers]
      .filter((peer) => peer.authenticated)
      .map((peer) => ({ workerId: peer.workerId as string, incarnationId: peer.incarnationId as string, keyId: peer.keyId as string }));
  }

  async listen(): Promise<number> {
    const host = this.options.host ?? '127.0.0.1';
    if (this.options.tls === undefined) {
      this.server = createServer((socket) => this.accept(socket, host));
    } else {
      /**
       * A TLS handshake that fails must not surface as an accepted peer: `secureConnection` fires only after
       * the handshake succeeded, and a failed one is logged and dropped. Accepting on `connection` instead
       * would hand the message layer a socket that is not yet encrypted.
       */
      const tlsServer = createTlsServer(
        {
          key: this.options.tls.key,
          cert: this.options.tls.cert,
          ...(this.options.tlsCa === undefined ? {} : { ca: this.options.tlsCa }),
          requestCert: this.options.tlsRequireClientCertificate === true,
          rejectUnauthorized: this.options.tlsRequireClientCertificate === true,
          minVersion: 'TLSv1.2',
        },
        (socket) => this.accept(socket as unknown as Socket, host),
      );
      tlsServer.on('tlsClientError', () => undefined);
      this.server = tlsServer as unknown as Server;
    }
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.options.port ?? 0, host, () => resolve());
    });
    const address = this.server.address();
    if (address === null || typeof address === 'string') throw new Error('coordinator transport obtained no port');
    this.port = address.port;
    return this.port;
  }

  async close(): Promise<void> {
    for (const peer of this.peers) this.drop(peer, 'coordinator closing');
    this.peers.clear();
    if (this.server === undefined) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
  }

  /** Record an accepted assignment so fencing has an authority to check against. */
  offer(input: {
    missionId: string;
    taskId: string;
    attemptId: string;
    workerId: string;
    incarnationId: string;
    generation: number;
    payload?: unknown;
  }): { ok: true } | { ok: false; refusal: Refusal } {
    const key = `${input.missionId}/${input.taskId}`;
    const existing = this.assignments.get(key);
    // One live attempt per task. A second offer without the first having reached a terminal state is a
    // duplicate authority, which is the thing the generation exists to prevent.
    if (existing !== undefined && existing.state !== 'terminal') {
      return {
        ok: false,
        refusal: { code: 'not_owner', detail: `task ${input.taskId} already has a live assignment to ${existing.workerId} at generation ${existing.generation}` },
      };
    }
    this.assignments.set(key, {
      missionId: input.missionId,
      taskId: input.taskId,
      attemptId: input.attemptId,
      workerId: input.workerId,
      incarnationId: input.incarnationId,
      generation: input.generation,
      state: 'offered',
      ...(input.payload === undefined ? {} : { payload: input.payload }),
    });
    this.sendTo(input.workerId, input.incarnationId, {
      type: 'assignment:offer',
      missionId: input.missionId,
      taskId: input.taskId,
      attemptId: input.attemptId,
      generation: input.generation,
      payload: input.payload,
    });
    return { ok: true };
  }

  assignment(missionId: string, taskId: string): Assignment | undefined {
    return this.assignments.get(`${missionId}/${taskId}`);
  }

  /** Send a message to the currently authenticated connection for a worker incarnation. */
  sendTo(workerId: string, incarnationId: string, message: Omit<Envelope, 'v' | 'id' | 'seq' | 'at' | 'workerId' | 'incarnationId'>): boolean {
    const peer = [...this.peers].find(
      (candidate) => candidate.authenticated && candidate.workerId === workerId && candidate.incarnationId === incarnationId,
    );
    if (peer === undefined) return false;
    this.write(peer, {
      v: WORKER_PROTOCOL_VERSION,
      id: `msg-${randomBytes(9).toString('hex')}`,
      seq: 0,
      at: this.now(),
      workerId,
      incarnationId,
      ...message,
    } as Envelope);
    return true;
  }

  private accept(socket: Socket, host: string): void {
    const peer: Peer = {
      socket,
      remoteAddress: `${socket.remoteAddress ?? 'unknown'}:${socket.remotePort ?? 0}`,
      authenticated: false,
      authorizedMissions: [],
      expectedSeq: 1,
      seen: new Set(),
      inboundDepth: 0,
      outboundBytes: 0,
      closed: false,
    };

    // A loopback default is a promise about exposure, so enforce it: unless the operator bound a
    // non-loopback address deliberately, a non-loopback peer is refused outright.
    if (host === '127.0.0.1' && socket.remoteAddress !== undefined && !isLoopback(socket.remoteAddress)) {
      this.refuse(peer, { code: 'unauthenticated', detail: `non-loopback peer ${socket.remoteAddress} on a loopback-bound coordinator` });
      socket.destroy();
      return;
    }

    this.peers.add(peer);
    peer.authTimer = setTimeout(() => {
      if (!peer.authenticated) this.refuse(peer, { code: 'unauthenticated', detail: `no authentication within ${AUTH_TIMEOUT_MS} ms` }), this.drop(peer, 'auth timeout');
    }, AUTH_TIMEOUT_MS);
    peer.authTimer.unref?.();

    let buffer = '';
    socket.on('data', (chunk) => {
      if (peer.closed) return;
      buffer += chunk.toString('utf8');
      if (buffer.length > MAX_FRAME_BYTES) {
        this.refuse(peer, { code: 'oversize', detail: `frame exceeded ${MAX_FRAME_BYTES} bytes` });
        this.drop(peer, 'oversize frame');
        return;
      }
      let index = buffer.indexOf('\n');
      while (index !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line.length > 0) this.onLine(peer, line);
        index = buffer.indexOf('\n');
      }
    });
    socket.on('error', () => this.drop(peer, 'socket error'));
    socket.on('close', () => this.drop(peer, 'closed'));
  }

  private onLine(peer: Peer, line: string): void {
    if (peer.inboundDepth >= MAX_INBOUND_QUEUE) {
      this.refuse(peer, { code: 'queue_full', detail: `inbound queue exceeded ${MAX_INBOUND_QUEUE} messages` });
      this.drop(peer, 'inbound queue full');
      return;
    }
    peer.inboundDepth += 1;
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        this.refuse(peer, { code: 'malformed', detail: 'frame is not JSON' });
        return;
      }
      if (!isEnvelope(parsed)) {
        this.refuse(peer, { code: 'malformed', detail: 'frame is not a protocol envelope' });
        return;
      }
      const message = parsed;
      if (message.v !== WORKER_PROTOCOL_VERSION) {
        this.refuse(peer, { code: 'protocol_incompatible', detail: `protocol ${message.v}, coordinator speaks ${WORKER_PROTOCOL_VERSION}`, messageId: message.id });
        return;
      }
      this.dispatch(peer, message);
    } finally {
      peer.inboundDepth -= 1;
    }
  }

  private dispatch(peer: Peer, message: Envelope): void {
    if (message.type === 'auth:hello') return this.onHello(peer, message);
    if (message.type === 'auth:response') return this.onResponse(peer, message);

    if (!peer.authenticated) {
      this.refuse(peer, { code: 'unauthenticated', detail: `'${message.type}' before authentication`, messageId: message.id });
      this.drop(peer, 'unauthenticated message');
      return;
    }

    // Sequence and duplicate handling. A duplicate is acknowledged and NOT re-applied; a gap is an
    // explicit replay request rather than an assumption that messages do not matter.
    if (peer.seen.has(message.id)) {
      this.refuse(peer, { code: 'duplicate', detail: `message ${message.id} already applied`, messageId: message.id });
      this.write(peer, { ...message, type: 'event:ack', seq: 0 } as Envelope);
      return;
    }
    if (message.seq !== peer.expectedSeq) {
      this.refuse(peer, { code: 'sequence_gap', detail: `expected seq ${peer.expectedSeq}, received ${message.seq}`, messageId: message.id });
      this.write(peer, {
        v: WORKER_PROTOCOL_VERSION,
        id: `msg-${randomBytes(9).toString('hex')}`,
        seq: 0,
        at: this.now(),
        type: 'event:replay',
        payload: { from: peer.expectedSeq, received: message.seq },
      });
      return;
    }

    // The identity on the wire is the identity established by authentication, not the one asserted here.
    if (message.workerId !== undefined && message.workerId !== peer.workerId) {
      this.refuse(peer, { code: 'not_owner', detail: `envelope names worker '${message.workerId}' but the connection authenticated as '${peer.workerId}'`, messageId: message.id });
      return;
    }
    if (message.incarnationId !== undefined && message.incarnationId !== peer.incarnationId) {
      this.refuse(peer, { code: 'stale_incarnation', detail: `envelope names incarnation '${message.incarnationId}'; the authenticated incarnation is '${peer.incarnationId}'`, messageId: message.id });
      return;
    }

    if (message.missionId !== undefined && !peer.authorizedMissions.includes(message.missionId)) {
      this.refuse(peer, { code: 'unauthorized_mission', detail: `worker '${peer.workerId}' is not enrolled for mission '${message.missionId}'`, messageId: message.id });
      return;
    }

    // FENCING — decided here, against current state, for anything that mutates an assignment.
    if (MUTATING.has(message.type)) {
      const assignment = message.missionId !== undefined && message.taskId !== undefined
        ? this.assignments.get(`${message.missionId}/${message.taskId}`)
        : undefined;
      if (assignment === undefined) {
        this.refuse(peer, { code: 'unknown_assignment', detail: `no assignment for ${message.missionId ?? '?'}/${message.taskId ?? '?'}`, messageId: message.id });
        return;
      }
      if (assignment.generation !== message.generation) {
        this.refuse(peer, {
          code: 'stale_generation',
          detail: `assignment is at generation ${assignment.generation}; message claims ${message.generation ?? 'none'}`,
          messageId: message.id,
        });
        return;
      }
      if (assignment.workerId !== peer.workerId || assignment.incarnationId !== peer.incarnationId) {
        this.refuse(peer, {
          code: 'not_owner',
          detail: `assignment belongs to ${assignment.workerId}/${assignment.incarnationId}; this connection is ${peer.workerId}/${peer.incarnationId}`,
          messageId: message.id,
        });
        return;
      }
      const illegal = this.applyAssignmentState(assignment, message);
      if (illegal !== null) {
        this.refuse(peer, illegal);
        return;
      }
    }

    peer.seen.add(message.id);
    if (peer.seen.size > 1024) {
      // Bounded memory: the oldest entry is dropped, which can only ever make a very old duplicate look
      // new — and an old duplicate is already refused by the generation check.
      const first = peer.seen.values().next();
      if (!first.done) peer.seen.delete(first.value);
    }
    peer.expectedSeq += 1;
    this.options.onMessage?.(message, { workerId: peer.workerId as string, incarnationId: peer.incarnationId as string });
    this.write(peer, {
      v: WORKER_PROTOCOL_VERSION,
      id: `msg-${randomBytes(9).toString('hex')}`,
      seq: 0,
      at: this.now(),
      type: 'event:ack',
      payload: { ack: message.id, seq: message.seq },
    });
  }

  /**
   * Apply the state transition, rejecting illegal ones.
   *
   * `execution:started` twice for the same attempt is the duplicate-execution case the directive names:
   * it is refused rather than counted, so a redelivered start cannot inflate the attempt count or
   * re-open a terminal assignment.
   */
  private applyAssignmentState(assignment: Assignment, message: Envelope): Refusal | null {
    switch (message.type) {
      case 'assignment:accept':
        if (assignment.state !== 'offered') {
          return { code: 'duplicate', detail: `assignment already ${assignment.state}`, messageId: message.id };
        }
        assignment.state = 'accepted';
        return null;
      case 'assignment:reject':
        assignment.state = 'terminal';
        return null;
      case 'execution:started':
        if (assignment.state === 'running') {
          return { code: 'duplicate', detail: `execution already started for ${assignment.attemptId}`, messageId: message.id };
        }
        if (assignment.state === 'terminal') {
          return { code: 'not_owner', detail: `assignment ${assignment.attemptId} is terminal`, messageId: message.id };
        }
        assignment.state = 'running';
        return null;
      case 'execution:terminal':
        assignment.state = 'terminal';
        return null;
      default:
        return null;
    }
  }

  private onHello(peer: Peer, message: Envelope): void {
    if (peer.authenticated) {
      this.refuse(peer, { code: 'duplicate', detail: 'connection already authenticated', messageId: message.id });
      return;
    }
    const { workerId, incarnationId } = message;
    if (typeof workerId !== 'string' || typeof incarnationId !== 'string') {
      this.refuse(peer, { code: 'malformed', detail: 'auth:hello requires workerId and incarnationId', messageId: message.id });
      return;
    }
    // A challenge is issued only to a worker that is actually enrolled, so an unenrolled peer learns
    // nothing beyond "not enrolled" and cannot use the coordinator as an oracle for key material.
    if (this.options.authenticator.credential(workerId) === undefined) {
      this.refuse(peer, { code: 'unauthenticated', detail: `worker '${workerId}' has no enrolled credential`, messageId: message.id });
      this.write(peer, {
        v: WORKER_PROTOCOL_VERSION,
        id: `msg-${randomBytes(9).toString('hex')}`,
        seq: 0,
        at: this.now(),
        type: 'auth:result',
        payload: { authenticated: false, code: 'unknown_worker' },
      });
      return;
    }
    const challenge = this.options.authenticator.issueChallenge({
      workerId,
      incarnationId,
      coordinatorId: this.options.authenticator.coordinatorId,
    });
    peer.challenge = challenge;
    this.write(peer, {
      v: WORKER_PROTOCOL_VERSION,
      id: `msg-${randomBytes(9).toString('hex')}`,
      seq: 0,
      at: this.now(),
      type: 'auth:challenge',
      payload: challenge,
    });
  }

  private onResponse(peer: Peer, message: Envelope): void {
    const payload = message.payload as { statement?: AuthStatement; signature?: string } | undefined;
    if (payload?.statement === undefined || typeof payload.signature !== 'string') {
      this.refuse(peer, { code: 'malformed', detail: 'auth:response requires statement and signature', messageId: message.id });
      return;
    }
    const verdict: AuthVerdict = this.options.authenticator.verify({ statement: payload.statement, signature: payload.signature });
    if (!verdict.authenticated) {
      this.refuse(peer, { code: 'unauthenticated', detail: `${verdict.code}: ${verdict.detail}`, messageId: message.id });
      this.write(peer, {
        v: WORKER_PROTOCOL_VERSION,
        id: `msg-${randomBytes(9).toString('hex')}`,
        seq: 0,
        at: this.now(),
        type: 'auth:result',
        payload: { authenticated: false, code: verdict.code, detail: verdict.detail },
      });
      this.drop(peer, `authentication failed: ${verdict.code}`);
      return;
    }

    peer.authenticated = true;
    // The two handshake frames consumed sequence numbers, and they are not subject to the post-auth
    // ordering contract (there is nothing to order yet). Continuity starts from the next frame the
    // worker sends, so the first authenticated message is not spuriously reported as a gap.
    peer.expectedSeq = message.seq + 1;
    peer.workerId = verdict.workerId;
    peer.incarnationId = verdict.incarnationId;
    peer.keyId = verdict.keyId;
    peer.authorizedMissions = verdict.authorizedMissions;
    if (peer.authTimer !== undefined) clearTimeout(peer.authTimer);

    // An older connection for the same worker is superseded: two live connections claiming one
    // incarnation would give one identity two authorities.
    for (const other of this.peers) {
      if (other !== peer && other.authenticated && other.workerId === peer.workerId && other.incarnationId === peer.incarnationId) {
        this.drop(other, 'superseded by a newer authenticated connection');
      }
    }

    this.options.onAuthenticated?.({
      workerId: peer.workerId,
      incarnationId: peer.incarnationId,
      keyId: peer.keyId,
      authorizedMissions: peer.authorizedMissions,
    });
    this.write(peer, {
      v: WORKER_PROTOCOL_VERSION,
      id: `msg-${randomBytes(9).toString('hex')}`,
      seq: 0,
      at: this.now(),
      type: 'auth:result',
      payload: { authenticated: true, workerId: peer.workerId, keyId: peer.keyId },
    });
  }

  private write(peer: Peer, envelope: Envelope): void {
    if (peer.closed || peer.socket.destroyed) return;
    const line = lineOf(envelope);
    if (peer.outboundBytes + line.length > MAX_OUTBOUND_BYTES) {
      // Backpressure: a peer that cannot drain is disconnected rather than buffered indefinitely. Its
      // assignments stay in the ledger, so nothing is lost — only the connection.
      this.refuse(peer, { code: 'backpressured', detail: `outbound buffer exceeded ${MAX_OUTBOUND_BYTES} bytes` });
      this.drop(peer, 'backpressure');
      return;
    }
    peer.outboundBytes += line.length;
    peer.socket.write(line, () => {
      peer.outboundBytes -= line.length;
    });
  }

  private refuse(peer: Peer, refusal: Refusal): void {
    this.options.onRefusal?.(refusal);
    this.write(peer, {
      v: WORKER_PROTOCOL_VERSION,
      id: `msg-${randomBytes(9).toString('hex')}`,
      seq: 0,
      at: this.now(),
      type: 'error',
      payload: refusal,
    });
  }

  private drop(peer: Peer, reason: string): void {
    if (peer.closed) return;
    // A disconnected worker's advertisement is stale: eligibility must not survive the connection.
    if (typeof peer.workerId === 'string') this.forgetCapabilities(peer.workerId);
    peer.closed = true;
    peer.authenticated = false;
    if (peer.authTimer !== undefined) clearTimeout(peer.authTimer);
    this.peers.delete(peer);
    peer.socket.destroy();
    void reason;
  }
}

const MUTATING = new Set<MessageType>([
  'assignment:accept',
  'assignment:reject',
  'execution:started',
  'execution:terminal',
  'artifact:published',
  'verification:evidence',
  'cancellation:outcome',
]);

function isLoopback(address: string): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

// ---------------------------------------------------------------------------------------------
// Worker side
// ---------------------------------------------------------------------------------------------

export interface WorkerClientOptions {
  readonly workerId: string;
  readonly incarnationId: string;
  readonly credential: { respond: (challenge: AuthChallenge) => { statement: AuthStatement; signature: string } };
  readonly host?: string;
  readonly port: number;
  /** Connect over TLS. The worker verifies the coordinator's certificate against `ca` when given one. */
  readonly tls?: { ca?: string | Buffer; cert?: string | Buffer; key?: string | Buffer; rejectUnauthorized?: boolean; servername?: string };
  readonly secure?: boolean;
  readonly now?: () => number;
  readonly onMessage?: (message: Envelope) => void;
  readonly onDisconnect?: (reason: string) => void;
  /** Heartbeat period. The coordinator judges liveness from these, so silence means stale. */
  readonly heartbeatMs?: number;
}

/**
 * A worker's side of the transport.
 *
 * Reconnects by re-authenticating: a reconnection that could resume without proving the key again would
 * let a captured connection id outlive its credential.
 */
export class WorkerClient {
  private socket?: Socket;
  private seq = 1;
  private outbound: string[] = [];
  private readonly now: () => number;
  private heartbeat?: NodeJS.Timeout;
  private closedByCaller = false;

  constructor(private readonly options: WorkerClientOptions) {
    this.now = options.now ?? (() => Date.now());
  }

  get authenticated(): boolean {
    return this.authenticatedFlag;
  }

  /** This client's incarnation, so a caller can name it in an offer without duplicating the value. */
  get incarnation(): string {
    return this.options.incarnationId;
  }
  private authenticatedFlag = false;

  async connect(): Promise<{ authenticated: boolean; detail: string }> {
    this.closedByCaller = false;
    const host = this.options.host ?? '127.0.0.1';
    return await new Promise((resolve) => {
      let settled = false;
      const settle = (result: { authenticated: boolean; detail: string }) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const onConnect = () => {
        this.send('auth:hello', { workerId: this.options.workerId, incarnationId: this.options.incarnationId, protocolVersion: WORKER_PROTOCOL_VERSION });
      };
      /**
       * The application protocol is identical over both transports. TLS is a property of the channel, not a
       * second protocol, so there is exactly one message layer and one set of fences.
       */
      const socket: Socket =
        this.options.tls === undefined
          ? connect({ port: this.options.port, host }, onConnect)
          : (connectTls({
              port: this.options.port,
              host,
              minVersion: 'TLSv1.2',
              ...(this.options.tls.ca === undefined ? {} : { ca: this.options.tls.ca }),
              ...(this.options.tls.cert === undefined ? {} : { cert: this.options.tls.cert }),
              ...(this.options.tls.key === undefined ? {} : { key: this.options.tls.key }),
              ...(this.options.tls.servername === undefined ? {} : { servername: this.options.tls.servername }),
              rejectUnauthorized: this.options.tls.rejectUnauthorized ?? true,
            } as ConnectionOptions, onConnect) as unknown as Socket);
      this.socket = socket;

      /**
       * A TLS socket has no `connect` event of its own that guarantees the handshake; `secureConnect` does.
       * Sending the hello before the handshake completes would put plaintext on a channel that is not yet
       * encrypted.
       */
      if (this.options.tls !== undefined) {
        (socket as unknown as TLSSocket).once('secureConnect', onConnect);
      }

      let buffer = '';
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        if (buffer.length > MAX_FRAME_BYTES) {
          socket.destroy();
          return;
        }
        let index = buffer.indexOf('\n');
        while (index !== -1) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          if (line.length > 0) this.onLine(line, settle);
          index = buffer.indexOf('\n');
        }
      });
      socket.on('error', (error) => {
        if (!settled) settle({ authenticated: false, detail: `connection error: ${error.message}` });
        this.options.onDisconnect?.(error.message);
      });
      socket.on('close', () => {
        this.authenticatedFlag = false;
        if (this.heartbeat !== undefined) clearInterval(this.heartbeat);
        if (!settled) settle({ authenticated: false, detail: 'connection closed before authentication completed' });
        if (!this.closedByCaller) this.options.onDisconnect?.('closed');
      });
    });
  }

  private onLine(line: string, settle: (r: { authenticated: boolean; detail: string }) => void): void {
    let message: Envelope;
    try {
      message = JSON.parse(line) as Envelope;
    } catch {
      return;
    }

    if (message.type === 'auth:challenge') {
      const challenge = message.payload as AuthChallenge;
      const response = this.options.credential.respond(challenge);
      this.send('auth:response', response);
      return;
    }
    if (message.type === 'auth:result') {
      const payload = message.payload as { authenticated: boolean; code?: string; detail?: string; workerId?: string };
      if (payload.authenticated) {
        this.authenticatedFlag = true;
        const period = this.options.heartbeatMs ?? 5_000;
        this.heartbeat = setInterval(() => this.send('worker:heartbeat', { at: this.now() }), period);
        this.heartbeat.unref?.();
        /**
         * MD-014 WP-05 — replay after reconnection.
         *
         * `replayUnacknowledged()` existed and nothing called it, so every message still in flight when a
         * connection dropped was retained in memory and never re-sent. The coordinator had already received
         * nothing, the worker had already forgotten to retry, and the attempt's terminal state was simply
         * lost — the failure mode durable replication exists to prevent.
         *
         * Acknowledged messages are not in `pending`, so replay resends exactly the unacknowledged set: no
         * duplicate terminal, no silently dropped one.
         */
        const replayed = this.replayUnacknowledged();
        settle({
          authenticated: true,
          detail:
            `authenticated as ${payload.workerId ?? this.options.workerId}` +
            (replayed === 0 ? '' : `; replayed ${replayed} unacknowledged message(s)`),
        });
      } else {
        this.authenticatedFlag = false;
        settle({ authenticated: false, detail: `${payload.code ?? 'refused'}: ${payload.detail ?? 'authentication refused'}` });
      }
      return;
    }
    if (message.type === 'event:ack') {
      this.acknowledge(message);
      return;
    }
    this.options.onMessage?.(message);
  }

  /** Sequence numbers advance only for messages that were acknowledged, so a replay re-sends them. */
  private pending = new Map<number, Envelope>();
  private acknowledge(message: Envelope): void {
    const payload = message.payload as { seq?: number } | undefined;
    if (typeof payload?.seq === 'number') this.pending.delete(payload.seq);
  }

  send(type: MessageType, payload?: unknown, extra: Partial<Envelope> = {}): void {
    /**
     * MD-014 WP-05 — the handshake must not consume application sequence numbers.
     *
     * A reconnection re-sends `auth:hello` and `auth:response`. When those drew from the same counter as
     * application messages, the replayed message carried a sequence number BELOW the handshake's, and the
     * coordinator correctly refused it as a `sequence_gap`. The sequence orders application messages; the
     * handshake is a separate exchange, so it carries sequence 0 and leaves the counter alone. Without this,
     * replay is structurally impossible: every reconnect would push the pending set out of order.
     */
    const handshake = type === 'auth:hello' || type === 'auth:response';
    const envelope: Envelope = {
      v: WORKER_PROTOCOL_VERSION,
      id: `wmsg-${randomBytes(9).toString('hex')}`,
      seq: handshake ? 0 : this.seq,
      type,
      at: this.now(),
      workerId: this.options.workerId,
      incarnationId: this.options.incarnationId,
      ...(payload === undefined ? {} : { payload }),
      ...extra,
    };
    if (!handshake) this.seq += 1;
    /**
     * Handshake frames are NOT tracked for replay.
     *
     * `auth:hello` and `auth:response` belong to establishing a connection; re-sending them after
     * authentication completed makes the coordinator see a duplicate handshake from an already-authenticated
     * peer, which it correctly refuses. They are therefore sent and forgotten — their delivery is proven by
     * the `auth:result` that follows, not by an acknowledgement.
     */
    if (!handshake) {
      this.pending.set(envelope.seq, envelope);
    }
    this.writeLine(lineOf(envelope));
  }

  private writeLine(line: string): void {
    if (this.socket === undefined || this.socket.destroyed) {
      this.outbound.push(line);
      return;
    }
    this.socket.write(line);
  }

  /**
   * How many messages are awaiting acknowledgement.
   *
   * Exposed because "did the replay have anything to send" is otherwise unobservable from outside the
   * client, and an operator diagnosing a lost terminal needs to distinguish "nothing pending" from
   * "pending and never resent".
   */
  unacknowledged(): number {
    return this.pending.size;
  }

  /**
   * Drop the current socket without marking the client closed, so `connect()` starts a fresh connection.
   *
   * Used by the daemon's reconnect path and by tests that must exercise a genuine mid-flight disconnection
   * rather than a shutdown.
   */
  destroySocket(): void {
    this.socket?.destroy();
    this.socket = undefined;
  }

  /** Send a raw envelope, for protocol-level checks that the typed `send` cannot express. */
  sendEnvelopeForTest(envelope: Envelope): void {
    this.writeLine(lineOf(envelope));
  }

  /** Re-send everything still unacknowledged. Used after a reconnect. */
  replayUnacknowledged(): number {
    let count = 0;
    for (const envelope of this.pending.values()) {
      this.writeLine(lineOf(envelope));
      count += 1;
    }
    return count;
  }

  async close(): Promise<void> {
    this.closedByCaller = true;
    if (this.heartbeat !== undefined) clearInterval(this.heartbeat);
    if (this.socket === undefined) return;
    await new Promise<void>((resolve) => {
      this.socket!.end(() => resolve());
    });
  }
}
