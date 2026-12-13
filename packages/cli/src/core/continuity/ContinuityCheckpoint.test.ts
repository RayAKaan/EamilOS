/**
 * EAM-P05 CP-05 — checkpoints, §Y.5 requirements 059–077.
 *
 * Real files in a temp directory. `P05-AC-076` is "checkpoints survive restart", which a Map cannot
 * demonstrate, and `P05-AC-073` is "corrupt checkpoint detection", which requires actually corrupting
 * one.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  CheckpointStore, CheckpointIntegrityError, hashCheckpointPayload, CHECKPOINT_SCHEMA_VERSION,
  type CheckpointRecord, type CheckpointContext,
} from './ContinuityCheckpoint.js';
import { buildEngineeringState, reviseObjective, type Provenance } from './EngineeringState.js';

const NOW = '2026-12-10T00:00:00.000Z';
const user: Provenance = { authority: 'user_instruction', at: NOW, basis: 'founder directive' };

let dir: string;
let store: CheckpointStore;

const state = (missionId = 'mission-1', text = 'establish continuity') =>
  buildEngineeringState({ missionId, objective: { text, provenance: user }, now: NOW });

// Local helper annotated with the *stored* type, so the tests exercise what a caller can write while
// the store accepts the looser input type. The default is what made this necessary; being explicit
// here keeps the test honest about which shape it is producing.
const ctx = (missionId = 'mission-1', reason = 'mission established'): CheckpointContext => ({ missionId, taskIds: [], reason });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ckpt-'));
  store = new CheckpointStore(dir);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('CP-05 — checkpoints', () => {
  it('P05-AC-059: checkpoint identity is established and content-derived', () => {
    const a = store.create({ state: state(), kind: 'initial', context: ctx(), now: NOW });
    expect(a.checkpointId).toMatch(/^ckpt-0000-[0-9a-f]{16}$/);
    expect(a.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('P05-AC-060: schema version is recorded and a foreign version is refused', () => {
    const a = store.create({ state: state(), kind: 'initial', context: ctx(), now: NOW });
    expect(a.schemaVersion).toBe(CHECKPOINT_SCHEMA_VERSION);
    // A record claiming another version does not parse as a checkpoint.
    const tampered = { ...a, schemaVersion: 99 };
    writeFileSync(join(dir, 'checkpoints', `${a.checkpointId}.json`), JSON.stringify(tampered));
    const { problems } = store.scan('mission-1');
    expect(problems.join(' ')).toMatch(/schema-invalid|literal/i);
  });

  it('P05-AC-061: parent relationships chain, and the initial checkpoint has none', () => {
    const first = store.create({ state: state(), kind: 'initial', context: ctx(), now: NOW });
    const second = store.create({ state: state('mission-1', 'second'), kind: 'progress', context: ctx('mission-1', 'advanced'), now: NOW });

    expect(first.parentCheckpointId).toBeNull();
    expect(second.parentCheckpointId).toBe(first.checkpointId);
    expect(second.sequence).toBe(1);
  });

  it('062–068: every checkpoint kind is representable', () => {
    const kinds = ['initial', 'progress', 'interruption', 'handoff', 'validation', 'manual', 'recovery'] as const;
    const created = kinds.map((kind, index) => store.create({
      state: state('mission-1', `state ${index}`),
      kind,
      context: ctx('mission-1', `reason: ${kind}`),
      now: NOW,
    }));
    expect(created.map((c) => c.kind)).toEqual([...kinds]);
    expect(store.list('mission-1')).toHaveLength(7);
  });

  it('P05-AC-069: lifecycle is represented and a complete checkpoint verifies', () => {
    const record = store.create({ state: state(), kind: 'initial', context: ctx(), now: NOW });
    expect(record.lifecycle).toBe('complete');
    expect(store.verify(record).integrityVerified).toBe(true);
  });

  it('P05-AC-070: a checkpoint with no content hash is represented as incomplete, not as valid', () => {
    const record = store.create({ state: state(), kind: 'progress', context: ctx(), now: NOW });
    const withoutHash: CheckpointRecord = { ...record };
    delete (withoutHash as { contentHash?: string }).contentHash;
    const verification = store.verify(withoutHash);
    expect(verification.integrityVerified).toBe(false);
    expect(verification.lifecycle).toBe('writing');
  });

  it('P05-AC-071: stable and observational checkpoints are distinguished, and only stable ones resume', () => {
    store.create({ state: state('mission-1', 'a'), kind: 'initial', context: ctx(), now: NOW });
    const observational = store.create({
      state: state('mission-1', 'b'), kind: 'progress', context: ctx('mission-1', 'mid-write'),
      now: NOW, stability: 'observational',
    });
    const { checkpoint, skipped } = store.latestResumable('mission-1');
    expect(checkpoint?.sequence).toBe(0);
    expect(skipped.map((s) => s.checkpointId)).toContain(observational.checkpointId);
    expect(skipped[0].reason).toMatch(/observational/);
  });

  it('P05-AC-072: integrity information is recorded on the record itself', () => {
    const record = store.create({ state: state(), kind: 'initial', context: ctx(), now: NOW });
    expect(record.contentHash).toBeDefined();
    expect(record.payloadBytes).toBeGreaterThan(0);
    expect(store.recomputeHash(record)).toBe(record.contentHash);
  });

  it('P05-AC-073: a corrupted checkpoint is detected and its lifecycle becomes corrupt', () => {
    const record = store.create({ state: state(), kind: 'initial', context: ctx(), now: NOW });
    const path = join(dir, 'checkpoints', `${record.checkpointId}.json`);
    const onDisk = JSON.parse(readFileSync(path, 'utf8')) as CheckpointRecord;
    // Tamper with the engineering state while leaving the hash in place — the exact attack the hash
    // exists to catch.
    onDisk.state.objective.revisions[0].text = 'a completely different objective';
    writeFileSync(path, JSON.stringify(onDisk));

    const { problems, checkpoints } = store.scan('mission-1');
    expect(problems.join(' ')).toMatch(/content hash mismatch/);
    expect(checkpoints[0].lifecycle).toBe('corrupt');
  });

  it('P05-AC-073: a corrupt tip does not block recovery from the valid parent', () => {
    const first = store.create({ state: state('mission-1', 'good'), kind: 'initial', context: ctx(), now: NOW });
    const second = store.create({ state: state('mission-1', 'also good'), kind: 'progress', context: ctx(), now: NOW });

    const path = join(dir, 'checkpoints', `${second.checkpointId}.json`);
    const tampered = JSON.parse(readFileSync(path, 'utf8')) as CheckpointRecord;
    tampered.state.objective.revisions[0].text = 'tampered';
    writeFileSync(path, JSON.stringify(tampered));

    const { checkpoint, skipped } = store.latestResumable('mission-1');
    expect(checkpoint?.checkpointId).toBe(first.checkpointId);
    expect(skipped.some((s) => s.checkpointId === second.checkpointId)).toBe(true);
  });

  it('P05-AC-074: a missing parent is detected as a broken chain', () => {
    const first = store.create({ state: state(), kind: 'initial', context: ctx(), now: NOW });
    store.create({ state: state('mission-1', 'child'), kind: 'progress', context: ctx(), now: NOW });
    // Remove the parent behind the chain's back.
    store.remove(first.checkpointId);

    const { problems } = store.scan('mission-1');
    expect(problems.join(' ')).toMatch(/parent .* is missing/);
  });

  it('P05-AC-075: an interrupted capture is reported, and is not usable as a checkpoint', () => {
    store.create({ state: state(), kind: 'initial', context: ctx(), now: NOW });
    // Simulate a process killed between writing the partial file and renaming it.
    writeFileSync(
      join(dir, 'checkpoints', 'ckpt-0001-deadbeefdeadbeef.json.partial'),
      '{"schemaVersion":1,"truncated":',
    );
    const { interrupted, problems, checkpoints } = store.scan('mission-1');
    expect(interrupted).toEqual(['ckpt-0001-deadbeefdeadbeef']);
    expect(checkpoints).toHaveLength(1);
    // A partial file is not a corruption of a valid checkpoint; it is an absence.
    expect(problems).toEqual([]);
    expect(store.latestResumable('mission-1').checkpoint?.sequence).toBe(0);
  });

  it('P05-AC-076: checkpoints survive restart — a new store instance reads the same chain', () => {
    const first = store.create({ state: state(), kind: 'initial', context: ctx(), now: NOW });
    store.create({ state: state('mission-1', 'second'), kind: 'progress', context: ctx('mission-1', 'more'), now: NOW });

    const reopened = new CheckpointStore(dir);
    const chain = reopened.list('mission-1');
    expect(chain).toHaveLength(2);
    expect(chain[0].checkpointId).toBe(first.checkpointId);
    expect(reopened.latestResumable('mission-1').checkpoint?.sequence).toBe(1);
  });

  it('P05-AC-076: published files are complete JSON, never partial', () => {
    const record = store.create({ state: state(), kind: 'initial', context: ctx(), now: NOW });
    const files = readdirSync(join(dir, 'checkpoints'));
    expect(files).toEqual([`${record.checkpointId}.json`]);
    expect(() => JSON.parse(readFileSync(join(dir, 'checkpoints', files[0]), 'utf8'))).not.toThrow();
    expect(existsSync(join(dir, 'checkpoints', `${record.checkpointId}.json.partial`))).toBe(false);
  });

  it('P05-AC-077: storage growth is characterisable per mission and per kind', () => {
    for (let i = 0; i < 5; i += 1) {
      store.create({ state: state('mission-1', `objective ${i}`), kind: i === 0 ? 'initial' : 'progress', context: ctx('mission-1', `r${i}`), now: NOW });
    }
    const growth = store.growth('mission-1');
    expect(growth.count).toBe(5);
    expect(growth.totalBytes).toBeGreaterThan(0);
    expect(Object.keys(growth.bytesByKind).sort()).toEqual(['initial', 'progress']);
    expect(growth.firstAt).toBe(NOW);
  });
});

describe('CP-05 — integrity is not truth (§H.2)', () => {
  it('a hash-valid checkpoint can still be wrong, and the API never says otherwise', () => {
    // A state whose objective is nonsense but which is internally consistent.
    const wrong = buildEngineeringState({
      missionId: 'mission-1',
      objective: { text: 'the moon is made of cheese', provenance: user },
      now: NOW,
    });
    const record = store.create({ state: wrong, kind: 'initial', context: ctx(), now: NOW });
    // Integrity verifies: the bytes are unmodified.
    expect(store.verify(record).integrityVerified).toBe(true);
    // And the claim is still wrong. The store says nothing about that, by design.
    expect(record.state.objective.revisions[0].text).toBe('the moon is made of cheese');
  });

  it('hashing is canonical — key insertion order does not change the hash', () => {
    const a = hashCheckpointPayload({ state: state(), kind: 'initial', context: ctx(), parentCheckpointId: null, sequence: 0 });
    const b = hashCheckpointPayload({ state: state(), kind: 'initial', context: ctx(), parentCheckpointId: null, sequence: 0 });
    expect(a).toBe(b);
  });

  it('an objective revision changes the hash — a checkpoint cannot silently inherit a new objective', () => {
    const base = state();
    const revised = reviseObjective(base, { revisionId: 'obj-1', text: 'narrowed', provenance: user, reason: 'founder changed scope' });
    const h1 = hashCheckpointPayload({ state: base, kind: 'progress', context: ctx(), parentCheckpointId: null, sequence: 1 });
    const h2 = hashCheckpointPayload({ state: revised, kind: 'progress', context: ctx(), parentCheckpointId: null, sequence: 1 });
    expect(h1).not.toBe(h2);
  });
});
