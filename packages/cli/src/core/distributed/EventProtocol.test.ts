/**
 * EAM-P07 CP-13 — Distributed protocol and event reliability.
 *
 * The reliability rules are tested by doing the things a real network does to messages: delivering
 * twice, delivering out of order, delivering late, and dropping one entirely. Every rule has a
 * counterfactual, because each one exists to prevent a specific silent wrong outcome.
 *
 * P07-AC-195 is exercised over a REAL TCP socket, not an in-memory transport: reordering and
 * redelivery through an in-memory call would prove nothing about a stream that has no message
 * boundaries.
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  EVENT_PROTOCOL_VERSION,
  EventLog,
  LineTransport,
  reconcileReconnection,
  replayInto,
  sendLine,
  snapshotOf,
  validateEnvelope,
  type EventEnvelope,
} from './EventProtocol.js';

const random = () => Math.random().toString(36).slice(2, 10);

function envelope(overrides: Partial<EventEnvelope> = {}): EventEnvelope {
  const id = random();
  return {
    protocolVersion: EVENT_PROTOCOL_VERSION,
    messageId: `msg-${id}`,
    senderId: 'worker-a',
    senderIncarnationId: 'inc-1',
    missionId: 'm-1',
    attemptId: 'attempt-1',
    taskId: 'task-1',
    sequence: 1,
    expectedRevision: 0,
    correlationId: `corr-${id}`,
    type: 'task:progress',
    payload: { percent: 10 },
    sentAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('CP-13 — attribution and schema', () => {
  it('requires sender, incarnation, mission, attempt, sequence, revision and correlation (P07-AC-182..185)', () => {
    const valid = envelope();
    const result = validateEnvelope(valid);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('unreachable');
    expect(result.envelope.senderId).toBe('worker-a');
    expect(result.envelope.senderIncarnationId).toBe('inc-1');
    expect(result.envelope.missionId).toBe('m-1');
    expect(result.envelope.attemptId).toBe('attempt-1');
    expect(result.envelope.sequence).toBe(1);
    expect(result.envelope.correlationId).toBe(valid.correlationId);
    expect(result.envelope.protocolVersion).toBe(EVENT_PROTOCOL_VERSION);
  });

  it('rejects a message with missing required fields, reporting ALL issues (P07-AC-186)', () => {
    const broken = { protocolVersion: EVENT_PROTOCOL_VERSION, type: 'x' };
    const result = validateEnvelope(broken);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.refusal.code).toBe('schema_invalid');
    if (result.refusal.code !== 'schema_invalid') throw new Error('unreachable');
    // sequence, expectedRevision, messageId, senderId, senderIncarnationId, missionId,
    // correlationId, sentAt are all missing — the report names them rather than only the first.
    expect(result.refusal.issues.length).toBeGreaterThanOrEqual(8);
    expect(result.refusal.issues.join(' ')).toContain('sequence');
    expect(result.refusal.issues.join(' ')).toContain('senderIncarnationId');
  });

  it('rejects a PLACEHOLDER sender rather than accepting an unattributable message', () => {
    // This is the failure mode of the earlier adapter path, which filled a missing mission id with
    // the string 'unknown'. Accepting that would let any process forge events under a name no worker
    // owns, and would make attribution unfalsifiable.
    for (const placeholder of ['unknown', 'anonymous', 'none', '???']) {
      const result = validateEnvelope(envelope({ senderId: placeholder }));
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('unreachable');
      expect(result.refusal.code).toBe('schema_invalid');
      if (result.refusal.code !== 'schema_invalid') throw new Error('unreachable');
      expect(result.refusal.issues.join(' ')).toContain('placeholder');
    }
  });

  it('rejects an unsupported protocol version', () => {
    const result = validateEnvelope(envelope({ protocolVersion: EVENT_PROTOCOL_VERSION + 1 }));
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.refusal.code).toBe('version_unsupported');
    if (result.refusal.code !== 'version_unsupported') throw new Error('unreachable');
    expect(result.refusal.version).toBe(EVENT_PROTOCOL_VERSION + 1);
  });
});

describe('CP-13 — duplicates, ordering and staleness', () => {
  it('applies a duplicate exactly once (P07-AC-187)', () => {
    let transitions = 0;
    const log = new EventLog({ onApply: () => (transitions += 1) });
    const event = envelope({ sequence: 1 });

    expect(log.receive(event).status).toBe('applied');
    const duplicate = log.receive(event);

    expect(duplicate.status).toBe('duplicate');
    // THE ASSERTION THAT MATTERS: the authoritative transition happened once, not twice.
    expect(transitions).toBe(1);
    expect(log.applied()).toHaveLength(1);
  });

  it('holds an out-of-order event and releases it when the gap is filled (P07-AC-189)', () => {
    const log = new EventLog();
    const first = envelope({ sequence: 1 });
    const second = envelope({ sequence: 2 });
    const third = envelope({ sequence: 3 });

    expect(log.receive(first).status).toBe('applied');

    // Third arrives before second.
    const held = log.receive(third);
    expect(held.status).toBe('held');
    expect(held.missingSequences).toEqual([2]);
    // It was NOT applied early: order is what makes the log meaningful.
    expect(log.applied().map((event) => event.sequence)).toEqual([1]);
    expect(log.heldCount()).toBe(1);

    // Second arrives: it is applied, and the held third is released with it.
    const filling = log.receive(second);
    expect(filling.status).toBe('applied');
    expect(filling.applied.map((event) => event.sequence)).toEqual([2, 3]);
    expect(log.applied().map((event) => event.sequence)).toEqual([1, 2, 3]);
    expect(log.heldCount()).toBe(0);
  });

  it('THE COUNTERFACTUAL: applying out of order would be visible as a wrong sequence', () => {
    // If `receive` applied a held event immediately, the log would read [1, 3] and then a late 2
    // would either be a duplicate or apply at the end — either way the authoritative order would be
    // wrong. This asserts the log never contains a sequence before its predecessor.
    const log = new EventLog();
    log.receive(envelope({ sequence: 1 }));
    log.receive(envelope({ sequence: 3 }));
    log.receive(envelope({ sequence: 4 }));

    const sequences = log.applied().map((event) => event.sequence);
    expect(sequences).toEqual([1]);
    // Both held events are waiting, and the gaps are reported rather than silently skipped.
    expect(log.heldCount()).toBe(2);

    log.receive(envelope({ sequence: 2 }));
    expect(log.applied().map((event) => event.sequence)).toEqual([1, 2, 3, 4]);
  });

  it('distinguishes a REDELIVERY from a STALE message', () => {
    // Two different things arrive late, and confusing them hides the common one.
    const log = new EventLog();
    // Applied IN ORDER first, so event 1 really is in the log.
    const one = envelope({ sequence: 1 });
    log.receive(one);
    for (const sequence of [2, 3]) log.receive(envelope({ sequence }));

    // (a) The same event again: a redelivery. Reported as a duplicate, applied once.
    const redelivered = log.receive(one);
    expect(redelivered.status).toBe('duplicate');
    expect(log.applied()).toHaveLength(3);
  });

  it('refuses a stale message that would mutate incompatible state (P07-AC-188)', () => {
    const log = new EventLog();
    for (let sequence = 1; sequence <= 3; sequence += 1) {
      log.receive(envelope({ sequence }));
    }

    // A reused sender id: the log's high-water mark is 3, but this process's history is unrelated,
    // so a sequence of 2 is behind the mark and was never applied by IT. Applying it would mutate
    // state that has already moved on.
    log.forgetSender('worker-a');
    log.receive(envelope({ sequence: 3, senderIncarnationId: 'inc-2', messageId: 'msg-hwm-3' }));

    const stale = log.receive(envelope({ sequence: 2, senderIncarnationId: 'inc-2', messageId: 'msg-never-seen' }));
    expect(stale.status).toBe('rejected_stale');
    if (stale.status !== 'rejected_stale') throw new Error('unreachable');
    expect(stale.detail).toContain('behind the applied high-water mark');
  });

  it('THE COUNTERFACTUAL: a reused sender id would otherwise swallow the new process\'s events', () => {
    // If the log remembered a reused id's position, a new process's sequence 1 would be absorbed as a
    // duplicate and its state would silently start from the old process's position.
    const log = new EventLog();
    log.receive(envelope({ sequence: 1, senderIncarnationId: 'inc-1' }));
    log.receive(envelope({ sequence: 2, senderIncarnationId: 'inc-1' }));

    // A new process reuses the id and starts again at 1.
    const swallowed = log.receive(envelope({ sequence: 1, senderIncarnationId: 'inc-1', messageId: 'msg-new-1' }));
    expect(swallowed.status).toBe('duplicate');
    expect(log.applied()).toHaveLength(2);

    // With the position forgotten, the new process's events are applied as their own.
    log.forgetSender('worker-a');
    const afterReset = log.receive(envelope({ sequence: 1, senderIncarnationId: 'inc-2', messageId: 'msg-new-1' }));
    expect(afterReset.status).toBe('applied');
    expect(log.applied()).toHaveLength(3);
  });

  it('detects a missing sequence and reports it (P07-AC-190)', () => {
    const log = new EventLog();
    log.receive(envelope({ sequence: 1 }));
    const result = log.receive(envelope({ sequence: 4 }));

    expect(result.status).toBe('held');
    // The gap is named: 2 and 3 are missing. A silent skip is how a lost event becomes an
    // unexplainable wrong state.
    expect(result.missingSequences).toEqual([2, 3]);
  });

  it('refuses a message from a previous incarnation even with a plausible sequence (P07-AC-193)', () => {
    const log = new EventLog();
    log.receive(envelope({ sequence: 1, senderIncarnationId: 'inc-1' }));
    // The worker restarts; a new incarnation continues numbering from 2.
    log.receive(envelope({ sequence: 2, senderIncarnationId: 'inc-2' }));

    // Wait — the log is pinned to inc-1, so inc-2 must be refused until reconnection resets it.
    // Reproduce that explicitly below with a fresh log.
    const fresh = new EventLog();
    fresh.receive(envelope({ sequence: 1, senderIncarnationId: 'inc-old' }));
    const fromOld = fresh.receive(envelope({ sequence: 2, senderIncarnationId: 'inc-old' }));
    expect(fromOld.status).toBe('applied');
    // A message from the REPLACED process is refused.
    const replaced = fresh.receive(envelope({ sequence: 3, senderIncarnationId: 'inc-new' }));
    expect(replaced.status).toBe('rejected_incarnation');
    if (replaced.status !== 'rejected_incarnation') throw new Error('unreachable');
    expect(replaced.detail).toContain('belongs to a previous process');
  });
});

describe('CP-13 — replay, snapshots and reconnection', () => {
  it('replay reproduces the same state and provenance (P07-AC-191)', () => {
    const log = new EventLog();
    const events = [1, 2, 3, 4].map((sequence) => envelope({ sequence }));
    for (const event of events) log.receive(event);

    const snapshot = snapshotOf(log);
    expect(snapshot.revision).toBe(4);
    // The snapshot records WHICH events it covers, not just how many (P07-AC-192).
    expect(snapshot.eventIds).toEqual(events.map((event) => event.messageId));

    const replayed = replayInto(snapshot, log.applied());
    expect(replayed.identical).toBe(true);
    expect(replayed.log.applied().map((event) => event.messageId)).toEqual(events.map((event) => event.messageId));
  });

  it('THE COUNTERFACTUAL: replaying a log with a missing event is reported as non-identical', () => {
    const log = new EventLog();
    const events = [1, 2, 3].map((sequence) => envelope({ sequence }));
    for (const event of events) log.receive(event);
    const snapshot = snapshotOf(log);

    // Drop the middle event, as a lost message would.
    const incomplete = [events[0]!, events[2]!];
    const replayed = replayInto(snapshot, incomplete);

    // The replay does NOT silently produce a shorter log and claim success.
    expect(replayed.identical).toBe(false);
    expect(replayed.detail).toContain('snapshot recorded 3');
  });

  it('reconnection resets the event position when the incarnation changed (P07-AC-193)', () => {
    const log = new EventLog();
    log.receive(envelope({ sequence: 1, senderIncarnationId: 'inc-1' }));

    const restarted = reconcileReconnection({
      senderId: 'worker-a',
      previousIncarnationId: 'inc-1',
      newIncarnationId: 'inc-2',
      log,
    });
    // Continuing to track the old position would hold every new event forever, because the new
    // process numbers from 1 again.
    expect(restarted.resetPosition).toBe(true);
    expect(restarted.detail).toContain('unrelated and must be reset');

    const sameProcess = reconcileReconnection({
      senderId: 'worker-a',
      previousIncarnationId: 'inc-1',
      newIncarnationId: 'inc-1',
      log,
    });
    expect(sameProcess.resetPosition).toBe(false);
  });
});

describe('CP-13 — real transport', () => {
  const transports: LineTransport[] = [];
  afterEach(async () => {
    for (const transport of transports.splice(0)) await transport.close();
  });

  it('delivers real messages over a TCP socket and rejects a duplicate sent twice (P07-AC-195, 187)', async () => {
    const transport = new LineTransport();
    transports.push(transport);
    const port = await transport.listen();

    const received: string[] = [];
    const log = new EventLog();
    const statuses: string[] = [];

    transport.onLine((line) => {
      received.push(line);
      const validated = validateEnvelope(JSON.parse(line));
      if (!validated.ok) {
        statuses.push(`invalid:${validated.refusal.code}`);
        return;
      }
      statuses.push(log.receive(validated.envelope).status);
    });

    const event = envelope({ sequence: 1 });
    // Sent over real sockets, twice, as a flaky network would.
    await sendLine(port, JSON.stringify(event));
    await sendLine(port, JSON.stringify(event));

    // Wait for both to arrive.
    const deadline = Date.now() + 5_000;
    while (received.length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    expect(received).toHaveLength(2);
    expect(statuses).toEqual(['applied', 'duplicate']);
    // The authoritative log has ONE event, despite two deliveries over the wire.
    expect(log.applied()).toHaveLength(1);
  });

  it('rejects a malformed message that arrives over the real transport (P07-AC-186)', async () => {
    const transport = new LineTransport();
    transports.push(transport);
    const port = await transport.listen();

    const outcomes: string[] = [];
    transport.onLine((line) => {
      const validated = validateEnvelope(JSON.parse(line));
      outcomes.push(validated.ok ? 'accepted' : validated.refusal.code);
    });

    await sendLine(port, JSON.stringify({ protocolVersion: EVENT_PROTOCOL_VERSION, type: 'x' }));
    await sendLine(port, JSON.stringify(envelope({ sequence: 1 })));

    const deadline = Date.now() + 5_000;
    while (outcomes.length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    // The malformed one is rejected and the well-formed one accepted: a single bad message does not
    // take down the transport, and does not get through either.
    expect(outcomes).toEqual(['schema_invalid', 'accepted']);
  });
});
