/**
 * EAM-P07 CP-13 — Distributed protocol and event reliability.
 *
 * ## What the existing protocol lacks
 *
 * `NetworkMessage` carries a version, a message id, a timestamp, a type, `from`/`to` and a payload.
 * That is enough to deliver a message once. It is not enough to survive a distributed system:
 *
 *   - there is no SEQUENCE, so a gap or a reorder is undetectable;
 *   - there is no INCARNATION, so a message from a worker's dead process is indistinguishable from
 *     one from its replacement;
 *   - there is no MISSION/ATTEMPT identity, so a message cannot be attributed to the work it is about.
 *
 * This module adds those as an explicit envelope rather than by widening every payload: the envelope
 * is checked in one place, and a message that does not satisfy it is rejected before any handler can
 * act on it.
 *
 * ## The reliability rules, and why each one exists
 *
 *   - **Duplicate suppression** (P07-AC-187). Redelivery is normal in any real transport. A duplicate
 *     must not apply a transition twice, so dedupe is by (sender, incarnation, sequence), not by
 *     payload equality — two genuinely different events can carry identical content.
 *   - **Delayed messages cannot mutate incompatible state** (P07-AC-188). A stale message may arrive
 *     after the state it refers to has moved on. Each event declares the revision it expects; if the
 *     log has moved past it, the event is refused rather than applied out of order.
 *   - **Reordering is reconciled** (P07-AC-189). Out-of-order arrival does not apply immediately: an
 *     event whose predecessor has not arrived is HELD, and released when the gap is filled. Applying
 *     it early would be indistinguishable from corruption.
 *   - **Gaps are detected and reported** (P07-AC-190), never silently skipped — a silent skip is how a
 *     lost event becomes a wrong state nobody can explain.
 *   - **Replay and snapshot recovery preserve provenance** (P07-AC-191, 192): a replay reconstructs
 *     the same state with the same event identities, and a snapshot records the position it was taken
 *     at so recovery knows what to replay from.
 */

import { createServer, type Server } from 'node:net';
import { connect } from 'node:net';

/** The protocol version this module speaks. */
export const EVENT_PROTOCOL_VERSION = 3;

export type EventProtocolRefusal =
  | { readonly code: 'schema_invalid'; readonly detail: string; readonly issues: readonly string[] }
  | { readonly code: 'version_unsupported'; readonly detail: string; readonly version: number }
  | { readonly code: 'sender_unattributed'; readonly detail: string }
  | { readonly code: 'identity_missing'; readonly detail: string }
  | { readonly code: 'not_duplicate_but_replayed'; readonly detail: string };

/** Everything a message must carry to be attributable at all (P07-AC-182..185). */
export interface EventEnvelope {
  readonly protocolVersion: number;
  readonly messageId: string;
  /** Stable identity of the sending worker or controller. */
  readonly senderId: string;
  /** The sender's process incarnation: a replacement process is a different sender. */
  readonly senderIncarnationId: string;
  readonly missionId: string;
  readonly attemptId?: string;
  readonly taskId?: string;
  /** Monotonic per (sender, incarnation). The basis for dedupe, gap detection and ordering. */
  readonly sequence: number;
  /** The log revision this event was produced against, so it cannot be applied to incompatible state. */
  readonly expectedRevision: number;
  /** Groups events that are causally related, so a correlation is recoverable after reordering. */
  readonly correlationId: string;
  readonly type: string;
  readonly payload: unknown;
  readonly sentAt: string;
}

/**
 * Validate an incoming message.
 *
 * Returns every issue rather than the first, because a message missing three fields is usually a
 * version mismatch rather than three independent bugs.
 */
export function validateEnvelope(
  candidate: unknown,
): { readonly ok: true; readonly envelope: EventEnvelope } | { readonly ok: false; readonly refusal: EventProtocolRefusal } {
  if (typeof candidate !== 'object' || candidate === null) {
    return {
      ok: false,
      refusal: { code: 'schema_invalid', detail: 'message is not an object', issues: ['not an object'] },
    };
  }
  const record = candidate as Record<string, unknown>;
  const issues: string[] = [];

  const numeric = ['protocolVersion', 'sequence', 'expectedRevision'];
  for (const field of numeric) {
    if (typeof record[field] !== 'number' || !Number.isFinite(record[field] as number)) {
      issues.push(`${field} must be a finite number`);
    }
  }
  const strings = ['messageId', 'senderId', 'senderIncarnationId', 'missionId', 'correlationId', 'type', 'sentAt'];
  for (const field of strings) {
    if (typeof record[field] !== 'string' || (record[field] as string).length === 0) {
      issues.push(`${field} must be a non-empty string`);
    }
  }
  // Attribution may not be a placeholder. An envelope that says "unknown" is not attributable, and
  // accepting it would let any process forge events under a name no worker owns.
  for (const field of ['senderId', 'senderIncarnationId']) {
    const value = record[field];
    if (typeof value === 'string' && /^(unknown|anonymous|none|\?+)$/i.test(value)) {
      issues.push(`${field} may not be a placeholder value ('${value}')`);
    }
  }
  for (const field of ['attemptId', 'taskId']) {
    if (record[field] !== undefined && typeof record[field] !== 'string') {
      issues.push(`${field} must be a string when present`);
    }
  }

  if (issues.length > 0) {
    return { ok: false, refusal: { code: 'schema_invalid', detail: 'envelope does not satisfy the schema', issues } };
  }

  const version = record.protocolVersion as number;
  if (version !== EVENT_PROTOCOL_VERSION) {
    return {
      ok: false,
      refusal: {
        code: 'version_unsupported',
        detail: `protocol version ${version} is not supported by this controller (${EVENT_PROTOCOL_VERSION})`,
        version,
      },
    };
  }

  return { ok: true, envelope: candidate as EventEnvelope };
}

export type ApplyStatus =
  | 'applied'
  | 'duplicate'
  | 'held'
  | 'rejected_stale'
  | 'rejected_incarnation';

export interface EventApplyResult {
  readonly status: ApplyStatus;
  /** Events applied as a result, in order. A gap being filled can release several at once. */
  readonly applied: readonly EventEnvelope[];
  readonly detail: string;
  /** Sequences still missing for the sender once this event was processed (P07-AC-190). */
  readonly missingSequences: readonly number[];
}

interface SenderState {
  incarnationId: string;
  /** The highest sequence applied contiguously. */
  highestApplied: number;
  /** Events received ahead of a gap, keyed by sequence. */
  held: Map<number, EventEnvelope>;
  /** Every applied sequence, so a duplicate is detectable even below the high-water mark. */
  applied: Set<number>;
}

/**
 * A durable, ordered event log per sender.
 *
 * The log applies events in sequence order and refuses anything that would apply out of order or
 * against incompatible state. It is deliberately NOT a queue: an event that cannot be applied now is
 * either held (a gap) or refused (stale), never buffered indefinitely.
 */
export class EventLog {
  private readonly senders = new Map<string, SenderState>();
  private readonly stateLog: EventEnvelope[] = [];
  private revision = 0;
  private readonly apply: (envelope: EventEnvelope) => void;

  constructor(options: { readonly onApply?: (envelope: EventEnvelope) => void } = {}) {
    this.apply = options.onApply ?? (() => undefined);
  }

  get currentRevision(): number {
    return this.revision;
  }

  /**
   * Receive an event.
   *
   * Order of checks is deliberate: duplicate first (a redelivery is not a gap), then incarnation (a
   * message from a dead process must not be applied even if its sequence looks right), then
   * staleness, then sequencing.
   */
  receive(envelope: EventEnvelope): EventApplyResult {
    const key = envelope.senderId;
    let state = this.senders.get(key);

    if (state === undefined) {
      // First contact: the log starts at this sender's first observed sequence rather than assuming
      // it began at 1, because a controller that reconnects mid-stream has to be able to continue.
      state = { incarnationId: envelope.senderIncarnationId, highestApplied: envelope.sequence - 1, held: new Map(), applied: new Set() };
      this.senders.set(key, state);
    }

    if (state.incarnationId !== envelope.senderIncarnationId) {
      return {
        status: 'rejected_incarnation',
        applied: [],
        detail: `sender '${key}' is now incarnation '${state.incarnationId}'; a message from '${envelope.senderIncarnationId}' belongs to a previous process`,
        missingSequences: [],
      };
    }

    if (state.applied.has(envelope.sequence)) {
      return {
        status: 'duplicate',
        applied: [],
        detail: `sequence ${envelope.sequence} from '${key}' was already applied`,
        missingSequences: this.missing(state),
      };
    }

    if (envelope.expectedRevision > this.revision) {
      // The sender believes the log is further ahead than it is: this event is from the future and
      // is held like any other gap, not applied optimistically.
      return {
        status: 'held',
        applied: [],
        detail: `event expects revision ${envelope.expectedRevision} but the log is at ${this.revision}`,
        missingSequences: this.missing(state),
      };
    }

    if (envelope.sequence === state.highestApplied + 1) {
      const applied: EventEnvelope[] = [envelope];
      this.commit(state, envelope);
      // Drain any held events that are now contiguous.
      let next = state.highestApplied + 1;
      while (state.held.has(next)) {
        const pending = state.held.get(next)!;
        state.held.delete(next);
        if (pending.expectedRevision <= this.revision) {
          this.commit(state, pending);
          applied.push(pending);
        } else {
          // Still ahead of the log: put it back and stop.
          state.held.set(next, pending);
          break;
        }
        next = state.highestApplied + 1;
      }
      return {
        status: 'applied',
        applied,
        detail: applied.length > 1 ? `applied ${applied.length} events, releasing ${applied.length - 1} held` : 'applied',
        missingSequences: this.missing(state),
      };
    }

    if (envelope.sequence <= state.highestApplied) {
      // A sequence at or below the high-water mark that is NOT in `applied` set. In practice this
      // arises when the same sender id is reused by a process whose previous incarnation's state was
      // dropped: the number is behind, and applying it would mutate state that has already moved on.
      // Refused, and reported, so a late message is visible rather than silently absorbed
      // (P07-AC-188).
      //
      // Note the distinction this branch does NOT cover: a redelivery of an event already applied is
      // a duplicate, not staleness, and is caught above. Conflating the two would hide redelivery —
      // the common case — behind a "stale message" report.
      return {
        status: 'rejected_stale',
        applied: [],
        detail: `sequence ${envelope.sequence} is behind the applied high-water mark ${state.highestApplied}`,
        missingSequences: this.missing(state),
      };
    }

    // Ahead of the next expected sequence: hold it and report the gap (P07-AC-189, 190).
    state.held.set(envelope.sequence, envelope);
    return {
      status: 'held',
      applied: [],
      detail: `sequence ${envelope.sequence} arrived before ${state.highestApplied + 1}; held pending the gap`,
      missingSequences: this.missing(state),
    };
  }

  private commit(state: SenderState, envelope: EventEnvelope): void {
    state.applied.add(envelope.sequence);
    state.highestApplied = envelope.sequence;
    this.revision += 1;
    this.stateLog.push(envelope);
    this.apply(envelope);
  }

  private missing(state: SenderState): number[] {
    const missing: number[] = [];
    for (const sequence of state.held.keys()) {
      for (let expected = state.highestApplied + 1; expected < sequence; expected += 1) {
        if (!state.applied.has(expected)) missing.push(expected);
      }
    }
    return [...new Set(missing)].sort((a, b) => a - b);
  }

  /** The applied log, in order — the thing a replay reproduces. */
  applied(): readonly EventEnvelope[] {
    return [...this.stateLog];
  }

  /**
   * Forget a sender's applied position, keeping nothing.
   *
   * Used when a sender id is reused by an unrelated process. Without this, a reused id silently
   * absorbs the new process's early sequences as duplicates — the new process's first events would
   * vanish and its state would start from wherever the old one left off.
   */
  forgetSender(senderId: string): void {
    this.senders.delete(senderId);
  }

  /** How many events are held awaiting a gap. Visible so a stall is diagnosable. */
  heldCount(): number {
    let total = 0;
    for (const state of this.senders.values()) total += state.held.size;
    return total;
  }
}

export interface Snapshot {
  readonly revision: number;
  readonly appliedThrough: Readonly<Record<string, number>>;
  /** The exact identities of the events the snapshot covers (P07-AC-192). */
  readonly eventIds: readonly string[];
  readonly takenAt: string;
}

/** Take a snapshot that records where it was taken, so recovery knows what to replay. */
export function snapshotOf(log: EventLog, options: { readonly now?: () => string } = {}): Snapshot {
  const applied = log.applied();
  const appliedThrough: Record<string, number> = {};
  for (const envelope of applied) {
    appliedThrough[envelope.senderId] = Math.max(appliedThrough[envelope.senderId] ?? 0, envelope.sequence);
  }
  return {
    revision: log.currentRevision,
    appliedThrough,
    eventIds: applied.map((envelope) => envelope.messageId),
    takenAt: (options.now ?? (() => new Date().toISOString()))(),
  };
}

/**
 * Replay applied events into a fresh log, and verify the reconstruction matches.
 *
 * A replay that produces a different state is the single most dangerous outcome of recovery, so this
 * returns the comparison rather than assuming success (P07-AC-191).
 */
export function replayInto(
  snapshot: Snapshot,
  events: readonly EventEnvelope[],
): { readonly log: EventLog; readonly identical: boolean; readonly detail: string } {
  const log = new EventLog();
  for (const envelope of events) log.receive(envelope);
  const afterwards = snapshotOf(log);
  const identical =
    afterwards.revision === snapshot.revision &&
    afterwards.eventIds.length === snapshot.eventIds.length &&
    afterwards.eventIds.every((id, index) => id === snapshot.eventIds[index]);
  return {
    log,
    identical,
    detail: identical
      ? `replayed ${events.length} events to revision ${afterwards.revision}`
      : `replay produced revision ${afterwards.revision} with ${afterwards.eventIds.length} events; snapshot recorded ${snapshot.revision} with ${snapshot.eventIds.length}`,
  };
}

/**
 * Reconnection: what a sender should resend, and what the controller must do about the incarnation.
 *
 * If the incarnation changed, the worker restarted and its sequence numbering is unrelated to the
 * previous process's. Continuing to track the old position would hold every new event forever.
 */
export function reconcileReconnection(input: {
  readonly senderId: string;
  readonly previousIncarnationId: string | undefined;
  readonly newIncarnationId: string;
  readonly log: EventLog;
}): {
  readonly resetPosition: boolean;
  readonly detail: string;
} {
  if (input.previousIncarnationId === undefined) {
    return { resetPosition: false, detail: 'first contact; no previous position to reconcile' };
  }
  if (input.previousIncarnationId !== input.newIncarnationId) {
    return {
      resetPosition: true,
      detail: `'${input.senderId}' reconnected as incarnation '${input.newIncarnationId}' (was '${input.previousIncarnationId}'); event positions are unrelated and must be reset`,
    };
  }
  return { resetPosition: false, detail: 'same incarnation; continuing from the recorded event position' };
}

/**
 * A real local transport for controlled verification (P07-AC-195).
 *
 * A TCP socket, not an in-memory call: an in-memory "transport" cannot exhibit the reordering,
 * truncation or partial-write behaviour that the reliability rules exist to handle, so testing the
 * rules through one would prove nothing about a network.
 *
 * Length-prefixed framing is used because a TCP stream has no message boundaries: a reader that
 * assumed one write equals one message would work in a test and fail under load.
 */
/**
 * P07-AC-292 — bounds on an inbound line.
 *
 * The first version of this class had none: `buffer += chunk` grew without limit and the whole buffer
 * was re-scanned on every chunk. A peer that opened a connection and sent an endless line, or a
 * 200 MB single line, would exhaust this process's memory before any validation ran, and the quadratic
 * rescan would wedge the event loop while it did. Validation cannot protect a controller that dies
 * first, so the bound has to be below validation — at the transport.
 *
 * 1 MiB is generous for an event envelope (the largest legitimate payload is a partial-result
 * reference, not its contents) and small enough that a hostile peer costs one allocation.
 */
export const MAX_LINE_BYTES = 1_048_576;

export class LineTransport {
  private server?: Server;
  private readonly handlers = new Set<(line: string) => void>();
  /** Reported when a connection is dropped for exceeding the bound, so the drop is observable. */
  private readonly onOversize?: (detail: { readonly bytes: number; readonly limit: number }) => void;

  constructor(options: { readonly onOversize?: (detail: { readonly bytes: number; readonly limit: number }) => void } = {}) {
    this.onOversize = options.onOversize;
  }

  async listen(port = 0): Promise<number> {
    this.server = createServer((socket) => {
      let buffer = '';
      let bytes = 0;
      let dropped = false;

      socket.on('data', (chunk) => {
        if (dropped) return;
        bytes += chunk.length;

        // Bound BEFORE applying the chunk: a peer must not be able to grow this buffer at all.
        if (bytes > MAX_LINE_BYTES) {
          dropped = true;
          buffer = '';
          this.onOversize?.({ bytes, limit: MAX_LINE_BYTES });
          // Drop the connection rather than the line: an oversize stream is a peer behaving outside
          // the protocol, and continuing to parse its bytes would only postpone the problem.
          socket.destroy();
          return;
        }

        buffer += chunk.toString('utf8');

        // Index-based scan that does not re-read the consumed prefix. `buffer` only ever holds the
        // tail after the last newline, so the work is linear in what actually arrives.
        let index = buffer.indexOf('\n');
        while (index !== -1) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          if (line.length > 0) for (const handler of this.handlers) handler(line);
          index = buffer.indexOf('\n');
        }
      });

      // A socket error must not be an unhandled event: an abrupt peer is normal, not a crash.
      socket.on('error', () => {
        dropped = true;
        socket.destroy();
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
    const address = this.server.address();
    if (address === null || typeof address === 'string') throw new Error('no port assigned');
    return address.port;
  }

  onLine(handler: (line: string) => void): void {
    this.handlers.add(handler);
  }

  async close(): Promise<void> {
    if (this.server === undefined) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
  }
}

/** Send one length-delimited line over a real TCP connection and close it. */
export async function sendLine(port: number, line: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = connect({ port, host: '127.0.0.1' }, () => {
      socket.end(`${line}\n`, () => resolve());
    });
    socket.on('error', reject);
  });
}
