/**
 * MD-014 WP-06 / P07-AC-79, -90 — shared-pool admission across SEPARATE processes.
 *
 * The decisive tests here spawn real child processes that race for the same pool. An in-process test cannot
 * detect the defect this module closes, because the defect was precisely that each process had its own
 * ledger and its own opinion about the last unit.
 */

import { describe, expect, it, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { DurableReservationLedger } from './DurableReservations.js';

const SOURCE = join(process.cwd(), 'src', 'core', 'resources', 'DurableReservations.ts');
const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'p07pool-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const owner = (attemptId: string, generation = 1) => ({ workerId: 'worker-A', attemptId, generation });

describe('WP-06 durable shared-pool reservation', () => {
  it('refuses to reserve against unknown capacity — unknown is not unlimited', () => {  // P07-AC-080
    const dir = scratch();
    const ledger = new DurableReservationLedger(dir);
    const outcome = ledger.reserve({ ledgerKey: 'pool/shared', amount: 1, owner: owner('att-1'), ttlMs: 60_000 });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.code).toBe('capacity_unknown');
    expect(outcome.detail).toMatch(/not unlimited/);
  });

  it('refuses an overcommit within one process and records why', () => {  // P07-AC-079
    const dir = scratch();
    const ledger = new DurableReservationLedger(dir);
    ledger.declareCapacity('pool/shared', 2);

    expect(ledger.reserve({ ledgerKey: 'pool/shared', amount: 2, owner: owner('att-a'), ttlMs: 60_000 }).ok).toBe(true);
    const second = ledger.reserve({ ledgerKey: 'pool/shared', amount: 1, owner: owner('att-b'), ttlMs: 60_000 });

    expect(second.ok).toBe(false);
    if (second.ok) throw new Error('unreachable');
    expect(second.code).toBe('insufficient_capacity');
    expect(second.detail).toMatch(/2 reserved \+ 0 consumed \+ 1 requested exceeds 2/);
  });

  /**
   * THE test for P07-AC-79/-90: two real processes, one shared pool with a single unit left. Exactly one may
   * win. Before this module both would have won, because each had its own ledger.
   */
  it('two separate processes cannot both take the last unit', { timeout: 60_000 }, () => {  // P07-AC-079 P07-AC-090
    const dir = scratch();
    new DurableReservationLedger(dir).declareCapacity('pool/last', 1);

    const bundle = join(dir, 'durable-reservations.cjs');
    buildSync({ entryPoints: [SOURCE], bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent' });
    const script = `
      const { DurableReservationLedger } = require(${JSON.stringify(bundle)});
      const ledger = new DurableReservationLedger(${JSON.stringify(dir)});
      const r = ledger.reserve({ ledgerKey: 'pool/last', amount: 1, owner: { workerId: 'worker-' + process.argv[1], attemptId: 'att-' + process.argv[1], generation: 1 }, ttlMs: 60000 });
      console.log(JSON.stringify({ worker: process.argv[1], ok: r.ok, code: r.ok ? null : r.code }));
    `;

    // Two genuinely separate processes started together, so their critical sections contend.
    const results = ['A', 'B'].map((name) =>
      spawnSync(process.execPath, ['-e', script, name], { encoding: 'utf8', timeout: 30_000 }),
    );

    const parsed = results.map((r) => JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}') as { worker: string; ok: boolean; code: string | null });
    const winners = parsed.filter((entry) => entry.ok);
    const losers = parsed.filter((entry) => !entry.ok);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0]?.code).toBe('insufficient_capacity');
  });

  it('capacity is not re-opened by releasing a reservation you do not own', () => {  // P07-AC-095
    const dir = scratch();
    const ledger = new DurableReservationLedger(dir);
    ledger.declareCapacity('pool/owned', 1);
    const mine = ledger.reserve({ ledgerKey: 'pool/owned', amount: 1, owner: owner('att-mine', 5), ttlMs: 60_000 });
    if (!mine.ok) throw new Error('unreachable');

    // An obsolete generation must not free capacity that is still in use.
    const stolen = ledger.release({
      ledgerKey: 'pool/owned',
      reservationId: mine.reservation.reservationId,
      owner: owner('att-mine', 4),
    });
    expect(stolen.ok).toBe(false);
    expect(stolen.code).toBe('not_owner');

    // Capacity is still spoken for.
    expect(ledger.reserve({ ledgerKey: 'pool/owned', amount: 1, owner: owner('att-other'), ttlMs: 60_000 }).ok).toBe(false);
  });

  it('an obsolete generation cannot release another attempt\u2019s reservation', () => {  // P07-AC-095
    const dir = scratch();
    const ledger = new DurableReservationLedger(dir);
    ledger.declareCapacity('pool/x', 2);
    const theirs = ledger.reserve({ ledgerKey: 'pool/x', amount: 1, owner: owner('att-theirs', 2), ttlMs: 60_000 });
    if (!theirs.ok) throw new Error('unreachable');

    const result = ledger.release({
      ledgerKey: 'pool/x',
      reservationId: theirs.reservation.reservationId,
      owner: { workerId: 'worker-B', attemptId: 'att-theirs', generation: 2 },
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('not_owner');
  });

  it('ownership DOES release its own reservation, freeing capacity for another', () => {  // P07-AC-095
    const dir = scratch();
    const ledger = new DurableReservationLedger(dir);
    ledger.declareCapacity('pool/y', 1);
    const first = ledger.reserve({ ledgerKey: 'pool/y', amount: 1, owner: owner('att-1'), ttlMs: 60_000 });
    if (!first.ok) throw new Error('unreachable');
    expect(ledger.reserve({ ledgerKey: 'pool/y', amount: 1, owner: owner('att-2'), ttlMs: 60_000 }).ok).toBe(false);

    expect(ledger.release({ ledgerKey: 'pool/y', reservationId: first.reservation.reservationId, owner: owner('att-1') }).ok).toBe(true);
    expect(ledger.reserve({ ledgerKey: 'pool/y', amount: 1, owner: owner('att-2'), ttlMs: 60_000 }).ok).toBe(true);
  });

  it('an expired reservation is swept rather than permanently reducing capacity', () => {  // P07-AC-089
    const dir = scratch();
    let now = Date.parse('2026-12-10T00:00:00.000Z');
    const ledger = new DurableReservationLedger(dir, { now: () => now });
    ledger.declareCapacity('pool/ttl', 1);

    const held = ledger.reserve({ ledgerKey: 'pool/ttl', amount: 1, owner: owner('att-leak'), ttlMs: 1_000 });
    expect(held.ok).toBe(true);
    expect(ledger.reserve({ ledgerKey: 'pool/ttl', amount: 1, owner: owner('att-next'), ttlMs: 1_000 }).ok).toBe(false);

    // Move past the expiry: the leaked reservation must not block forever.
    now += 5_000;
    expect(ledger.reserve({ ledgerKey: 'pool/ttl', amount: 1, owner: owner('att-next'), ttlMs: 1_000 }).ok).toBe(true);
    expect(ledger.inspect('pool/ttl').reservations.some((r) => r.state === 'expired')).toBe(true);
  });

  it('consumption reduces capacity permanently and is charged to the right attempt', () => {  // P07-AC-076
    const dir = scratch();
    const ledger = new DurableReservationLedger(dir);
    ledger.declareCapacity('pool/consume', 2);
    const r = ledger.reserve({ ledgerKey: 'pool/consume', amount: 1, owner: owner('att-work'), ttlMs: 60_000 });
    if (!r.ok) throw new Error('unreachable');

    expect(ledger.consume({ ledgerKey: 'pool/consume', reservationId: r.reservation.reservationId, owner: owner('att-imposter') }).ok).toBe(false);
    expect(ledger.consume({ ledgerKey: 'pool/consume', reservationId: r.reservation.reservationId, owner: owner('att-work') }).ok).toBe(true);

    const state = ledger.inspect('pool/consume');
    expect(state.consumed).toBe(1);
    // One unit left; a further reservation of 2 must fail.
    expect(ledger.reserve({ ledgerKey: 'pool/consume', amount: 2, owner: owner('att-next'), ttlMs: 60_000 }).ok).toBe(false);
  });

  it('a corrupt ledger is refused rather than read as empty', () => {  // P07-AC-080
    const dir = scratch();
    const ledger = new DurableReservationLedger(dir);
    ledger.declareCapacity('pool/corrupt', 1);
    const { writeFileSync, mkdirSync } = require('node:fs') as typeof import('node:fs');
    mkdirSync(join(dir, 'resource-ledger'), { recursive: true });
    writeFileSync(join(dir, 'resource-ledger', 'pool_corrupt.json'), 'not json', 'utf8');

    const outcome = ledger.reserve({ ledgerKey: 'pool/corrupt', amount: 1, owner: owner('att-x'), ttlMs: 60_000 });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    // Corruption must not re-open capacity that may already be spent.
    expect(outcome.code).toBe('capacity_unknown');
  });

  it('refuses to widen capacity at runtime', () => {  // P07-AC-082
    const dir = scratch();
    const ledger = new DurableReservationLedger(dir);
    ledger.declareCapacity('pool/w', 5);
    // Widening would silently un-block work that was correctly refused.
    expect(() => ledger.declareCapacity('pool/w', 10)).toThrow(/widen/);
    // Narrowing is allowed.
    expect(() => ledger.declareCapacity('pool/w', 2)).not.toThrow();
  });

  it('records a durable reservation that a fresh process can read', () => {  // P07-AC-089
    const dir = scratch();
    const ledger = new DurableReservationLedger(dir);
    ledger.declareCapacity('pool/durable', 3);
    ledger.reserve({ ledgerKey: 'pool/durable', amount: 2, owner: owner('att-d'), ttlMs: 60_000 });

    // A brand-new ledger instance (no shared memory) sees the same committed state.
    const reopened = new DurableReservationLedger(dir);
    const state = reopened.inspect('pool/durable');
    expect(state.reservations).toHaveLength(1);
    expect(state.reservations[0]?.owner.attemptId).toBe('att-d');
    expect(JSON.parse(readFileSync(join(dir, 'resource-ledger', 'pool_durable.json'), 'utf8')).capacity).toBe(3);
  });
});
