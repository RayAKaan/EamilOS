import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManualClock, ResourceObservationStore } from './ResourceObservation.js';
import { ResourceStateStore, restoreObservations, redactForDisplay, type ResourceStateFile } from './ResourceStore.js';

/**
 * EAM-P04 CP-13 — persistence, stale ownership, restart recovery, redaction.
 */

const T0 = Date.parse('2026-12-10T09:00:00.000Z');
const dir = () => mkdtempSync(join(tmpdir(), 'eamilos-res-'));

const emptyState = (over: Partial<Omit<ResourceStateFile, 'version' | 'revision' | 'updatedAt'>> = {}) => ({
  policies: { active: ['free_only' as const] },
  observations: [],
  decisions: [],
  reservations: [],
  waits: [],
  axesSnapshot: {},
  ...over,
});

describe('restart recovery (P04-AC-058, -189)', () => {
  it('restores observations and recomputes derived state', () => {
    const stateDir = dir();
    const clock = new ManualClock(T0);
    const store = new ResourceStateStore(stateDir, clock);

    const observations = new ResourceObservationStore(clock);
    observations.ingest({
      observationId: 'o1', key: 'k', unit: 'requests', remaining: 250, limit: 1000,
      observedAt: new Date(T0).toISOString(), source: 'synthetic_fixture',
    });

    const saved = store.save({ ...emptyState(), observations: observations.toJSON().observations }, null);
    expect(saved.ok).toBe(true);

    // A new process, same directory.
    const reloaded = new ResourceStateStore(stateDir, new ManualClock(T0 + 60_000)).load();
    expect(reloaded.state).not.toBeNull();
    const { store: restored } = restoreObservations(reloaded.state!, new ManualClock(T0 + 60_000));
    const snapshot = restored.snapshot('k', 'requests');
    expect(snapshot.reported).toBe(250);
    expect(snapshot.estimated).toBe(750);
  });

  it('does not persist derived state — a fingerprint over facts is clock-invariant', () => {
    const stateDir = dir();
    const clock = new ManualClock(T0);
    const store = new ResourceStateStore(stateDir, clock);
    const observations = new ResourceObservationStore(clock);
    observations.ingest({
      observationId: 'o1', key: 'k', unit: 'requests', remaining: 250, limit: 1000,
      observedAt: new Date(T0).toISOString(), source: 'synthetic_fixture',
    });
    store.save({ ...emptyState(), observations: observations.toJSON().observations }, null);
    const fingerprint = store.fingerprint();

    // Hours later, without a write, the persisted facts are identical: nothing derived leaked in.
    const later = new ResourceStateStore(stateDir, new ManualClock(T0 + 6 * 3_600_000));
    expect(later.fingerprint()).toBe(fingerprint);
  });

  it('drops observations that outlived their usefulness on restore (V.26)', () => {
    const stateDir = dir();
    const store = new ResourceStateStore(stateDir, new ManualClock(T0));
    store.save({
      ...emptyState(),
      observations: [{
        observationId: 'o1', key: 'k', unit: 'requests', remaining: 900, limit: 1000,
        observedAt: new Date(T0).toISOString(), source: 'synthetic_fixture',
      }],
    }, null);

    const loaded = new ResourceStateStore(stateDir, new ManualClock(T0)).load();
    const { store: restored, dropped } = restoreObservations(loaded.state!, new ManualClock(T0 + 48 * 3_600_000), 3_600_000);
    expect(restored.snapshot('k', 'requests').neverObserved).toBe(true);
    expect(dropped).toBeGreaterThan(0);
  });
});

describe('atomic writes and corrupt files', () => {
  it('leaves no temporary file behind', () => {
    const stateDir = dir();
    const store = new ResourceStateStore(stateDir, new ManualClock(T0));
    store.save(emptyState(), null);
    expect(existsSync(`${store.filePath}.tmp-${process.pid}`)).toBe(false);
    expect(() => JSON.parse(readFileSync(store.filePath, 'utf8'))).not.toThrow();
  });

  it('reports a corrupt file instead of crashing or pretending it was empty', () => {
    const stateDir = dir();
    const store = new ResourceStateStore(stateDir, new ManualClock(T0));
    writeFileSync(store.filePath, '{not json');
    const loaded = store.load();
    expect(loaded.state).toBeNull();
    expect(loaded.problems[0]).toMatch(/not valid JSON/);
  });

  it('refuses a file from a different schema version rather than guessing', () => {
    const stateDir = dir();
    const store = new ResourceStateStore(stateDir, new ManualClock(T0));
    writeFileSync(store.filePath, JSON.stringify({ version: 99, revision: 1, observations: [] }));
    const loaded = store.load();
    expect(loaded.state).toBeNull();
    expect(loaded.problems[0]).toMatch(/version 99/);
  });
});

describe('stale ownership (P04-AC-176)', () => {
  it('rejects a write based on an outdated revision', () => {
    const stateDir = dir();
    const clock = new ManualClock(T0);
    const first = new ResourceStateStore(stateDir, clock);
    const second = new ResourceStateStore(stateDir, clock);

    expect(first.save(emptyState(), null).ok).toBe(true); // revision 1
    expect(second.load().state?.revision).toBe(1);

    // First process writes again: now revision 2.
    expect(first.save(emptyState(), 1).ok).toBe(true);

    // Second process still believes it is at revision 1. Its write must not silently win.
    const stale = second.save(emptyState(), 1);
    expect(stale.ok).toBe(false);
    expect(stale.reason).toMatch(/stale ownership/);
    expect(second.load().state?.revision).toBe(2);
  });

  it('increments the revision on each successful write', () => {
    const stateDir = dir();
    const store = new ResourceStateStore(stateDir, new ManualClock(T0));
    expect(store.save(emptyState(), null).revision).toBe(1);
    expect(store.save(emptyState(), 1).revision).toBe(2);
    expect(store.save(emptyState(), 2).revision).toBe(3);
  });
});

describe('persisted decisions and waits survive (P04-AC-171..174, -140)', () => {
  it('round-trips a routing decision with its evidence', () => {
    const stateDir = dir();
    const store = new ResourceStateStore(stateDir, new ManualClock(T0));
    store.save({
      ...emptyState(),
      decisions: [{
        decidedAt: new Date(T0).toISOString(),
        policy: 'free_only',
        resource: 'harness-free|vendor|acct|model',
        outcome: 'selected',
        explanation: 'selected because it is free',
        assumptions: [],
        rejections: ['metered-harness: resource is metered'],
      }],
    }, null);

    const loaded = store.load().state!;
    expect(loaded.decisions[0].rejections[0]).toMatch(/metered/);
    expect(loaded.policies.active).toEqual(['free_only']);
  });

  it('round-trips a waiting state with its honesty about confidence', () => {
    const stateDir = dir();
    const store = new ResourceStateStore(stateDir, new ManualClock(T0));
    store.save({
      ...emptyState(),
      waits: [{
        key: 'k', resource: 'r', reason: 'allowance exhausted',
        wakeAt: new Date(T0 + 3_600_000).toISOString(),
        confidence: 'provider_stated',
        attemptedWithoutConfirmation: false,
        createdAt: new Date(T0).toISOString(),
      }],
    }, null);

    const loaded = store.load().state!;
    expect(loaded.waits[0].confidence).toBe('provider_stated');
  });
});

describe('redaction (V.29)', () => {
  it('removes credential-shaped substrings from display output', () => {
    expect(redactForDisplay('key is sk-ant-api03-ABCDEFGHIJKLMNOP')).toContain('[redacted-api-key]');
    expect(redactForDisplay('Authorization: Bearer abcdefghijklmnop')).toContain('Bearer [redacted]');
    expect(redactForDisplay('plain text stays plain')).toBe('plain text stays plain');
  });
});
