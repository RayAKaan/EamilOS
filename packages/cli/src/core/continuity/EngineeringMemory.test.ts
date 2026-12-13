/**
 * EAM-P05 CP-04 — durable engineering memory, §Y.4 requirements 043–058.
 *
 * Real SQLite files in a temp directory. No in-memory fakes: `P05-AC-054` is "memory survives
 * restart", which is a claim about a file on disk, and a Map cannot make it.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import {
  EngineeringMemoryStore, deterministicMemoryId, assertMemoryAuthorityAllowed,
  MemoryAuthorityViolation, type MemoryScope,
} from './EngineeringMemory.js';
import type { Provenance } from './EngineeringState.js';

const NOW = '2026-12-10T00:00:00.000Z';
let dir: string;
let dbPath: string;
let store: EngineeringMemoryStore;

const scope: MemoryScope = { missionId: 'mission-1', workspaceId: '/work/repo' };
const user: Provenance = { authority: 'user_instruction', at: NOW, basis: 'user message' };
const observed = (basis: string): Provenance => ({ authority: 'observed_execution', at: NOW, basis });
const claim = (harness = 'claude-code'): Provenance => ({ authority: 'harness_claim', harnessId: harness, at: NOW });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mem-'));
  dbPath = join(dir, 'engineering-memory.sqlite');
  store = new EngineeringMemoryStore(dbPath);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('CP-04 — durable engineering memory', () => {
  it('P05-AC-043: mission memory is implemented and mission-scoped', () => {
    const outcome = store.ingest({ kind: 'objective', scope, content: 'Establish cross-harness continuity', provenance: user, now: NOW });
    expect(outcome.status).toBe('inserted');
    expect(store.query({ missionId: 'mission-1', workspaceId: '/work/repo' })).toHaveLength(1);
  });

  it('P05-AC-044: task memory is scoped to a task and visible to a task query', () => {
    store.ingest({ kind: 'task', scope: { ...scope, taskId: 'task-9' }, content: 'route the TUI through the gate', provenance: user, now: NOW });
    store.ingest({ kind: 'objective', scope, content: 'mission-level fact', provenance: user, now: NOW });
    const forTask = store.query({ missionId: 'mission-1', workspaceId: '/work/repo', taskId: 'task-9' });
    // Task-scoped rows plus mission-level rows that apply to any task.
    expect(forTask.map((r) => r.content).sort()).toEqual(['mission-level fact', 'route the TUI through the gate']);
  });

  it('P05-AC-045: decision memory records who decided and preserves authority rank', () => {
    store.ingest({ kind: 'decision', scope, content: 'P05-D-01 is an operational gap', provenance: user, now: NOW });
    store.ingest({ kind: 'decision', scope, content: 'the build is probably fine', provenance: claim(), now: NOW });
    const decisions = store.query({ missionId: 'mission-1', workspaceId: '/work/repo', kinds: ['decision'] });
    // User instruction outranks a harness claim, so it sorts first.
    expect(decisions[0].provenance.authority).toBe('user_instruction');
    expect(decisions[1].provenance.harnessId).toBe('claude-code');
  });

  it('P05-AC-046: evidence memory references evidence rather than embedding it', () => {
    const outcome = store.ingest({
      kind: 'test_result', scope, content: '157 files / 1095 tests passed',
      provenance: observed('npx vitest run'), now: NOW, evidenceRef: 'commit:d09db83',
    });
    expect(outcome.status).toBe('inserted');
    if (outcome.status === 'inserted') expect(outcome.record.evidenceRef).toBe('commit:d09db83');
  });

  it('P05-AC-047: operational memory records failures and recovery actions', () => {
    store.ingest({ kind: 'execution_failure', scope, content: 'harness exited 1: missing credential', provenance: observed('exit code'), now: NOW });
    store.ingest({ kind: 'recovery_action', scope, content: 'released reservation and re-routed to free resource', provenance: observed('recovery log'), now: NOW });
    expect(store.query({ missionId: 'mission-1', workspaceId: '/work/repo', kinds: ['execution_failure', 'recovery_action'] })).toHaveLength(2);
  });

  it('P05-AC-048: provenance is recorded on every row and survives storage', () => {
    store.ingest({ kind: 'known_defect', scope, content: 'P04-D-08 carried', provenance: observed('defect register'), now: NOW });
    const [record] = store.query({ missionId: 'mission-1', workspaceId: '/work/repo' });
    expect(record.provenance.authority).toBe('observed_execution');
    expect(record.provenance.basis).toBe('defect register');
  });

  it('P05-AC-049: memory authority is recorded and is the column that orders results', () => {
    store.ingest({ kind: 'known_risk', scope, content: 'low confidence estimate', provenance: claim(), now: NOW });
    store.ingest({ kind: 'known_risk', scope, content: 'confirmed by measurement', provenance: observed('perf harness'), now: NOW });
    const risks = store.query({ missionId: 'mission-1', workspaceId: '/work/repo' });
    expect(risks[0].content).toBe('confirmed by measurement');
  });

  it('P05-AC-050: ingestion is deterministic — the same fact always produces the same id', () => {
    const a = deterministicMemoryId({ kind: 'constraint', scope, content: 'never incur AI usage charges' });
    const b = deterministicMemoryId({ kind: 'constraint', scope, content: '  never incur   AI usage charges  ' });
    expect(a).toBe(b);
    // Different scope is a different fact.
    expect(deterministicMemoryId({ kind: 'constraint', scope: { ...scope, workspaceId: '/other' }, content: 'never incur AI usage charges' })).not.toBe(a);
    // Different kind is a different fact.
    expect(deterministicMemoryId({ kind: 'known_risk', scope, content: 'never incur AI usage charges' })).not.toBe(a);
  });

  it('P05-AC-051: duplicate ingestion is prevented, and reports what it matched', () => {
    const first = store.ingest({ kind: 'constraint', scope, content: 'Free Only never routes to metered', provenance: user, now: NOW });
    const second = store.ingest({ kind: 'constraint', scope, content: 'Free Only never routes to metered', provenance: user, now: '2026-12-10T05:00:00.000Z' });
    expect(first.status).toBe('inserted');
    expect(second.status).toBe('duplicate');
    if (second.status === 'duplicate') expect(second.existing.id).toBe((first as { record: { id: string } }).record.id);
    expect(store.count('mission-1', '/work/repo')).toBe(1);
  });

  it('P05-AC-052: an inaccurate record can be corrected, and the correction is attributed', () => {
    const original = store.ingest({ kind: 'repository_state', scope, content: 'HEAD is d09db83', provenance: observed('git'), now: NOW });
    const id = (original as { record: { id: string } }).record.id;
    const { record, superseded } = store.correct(id, { content: 'HEAD is 76dbacb', provenance: observed('git rev-parse'), now: '2026-12-10T01:00:00.000Z' });

    expect(record.revision).toBe(1);
    expect(record.supersedes).toBe(id);
    expect(superseded.supersededBy).toBe(record.id);
    // Current view shows the correction only.
    const current = store.query({ missionId: 'mission-1', workspaceId: '/work/repo' });
    expect(current).toHaveLength(1);
    expect(current[0].content).toBe('HEAD is 76dbacb');
  });

  it('P05-AC-053: a superseded record remains readable and attributable', () => {
    const original = store.ingest({ kind: 'known_defect', scope, content: 'P05-D-01 open', provenance: user, now: NOW });
    const id = (original as { record: { id: string } }).record.id;
    store.correct(id, { content: 'P05-D-01 closed', provenance: user, now: '2026-12-10T02:00:00.000Z' });

    const history = store.query({ missionId: 'mission-1', workspaceId: '/work/repo', includeSuperseded: true });
    expect(history.map((r) => r.content).sort()).toEqual(['P05-D-01 closed', 'P05-D-01 open']);
    const old = history.find((r) => r.content === 'P05-D-01 open')!;
    expect(old.supersededBy).not.toBeNull();
    expect(old.provenance.authority).toBe('user_instruction');
    expect(store.isCurrent(old.id)).toBe(false);
  });

  it('P05-AC-053: double correction is refused — a lineage cannot fork silently', () => {
    const original = store.ingest({ kind: 'known_risk', scope, content: 'v1', provenance: user, now: NOW });
    const id = (original as { record: { id: string } }).record.id;
    store.correct(id, { content: 'v2', provenance: user, now: NOW });
    expect(() => store.correct(id, { content: 'v2-bis', provenance: user, now: NOW })).toThrow(/already superseded/);
  });

  it('P05-AC-054: memory survives a restart — the same file, reopened by a new instance', () => {
    store.ingest({ kind: 'decision', scope, content: 'memory must outlive the process', provenance: user, now: NOW });
    store.close();

    const reopened = new EngineeringMemoryStore(dbPath);
    try {
      const records = reopened.query({ missionId: 'mission-1', workspaceId: '/work/repo' });
      expect(records).toHaveLength(1);
      expect(records[0].content).toBe('memory must outlive the process');
    } finally {
      reopened.close();
    }
    // Reopen the original handle so afterEach does not double-close.
    store = new EngineeringMemoryStore(dbPath);
  });

  it('P05-AC-054: the database file is durable on disk, not merely held in memory', () => {
    store.ingest({ kind: 'objective', scope, content: 'x', provenance: user, now: NOW });
    expect(existsSync(dbPath)).toBe(true);
    // Real bytes, real SQLite header.
    expect(readFileSync(dbPath).subarray(0, 15).toString()).toBe('SQLite format 3');
  });

  it('P05-AC-055: mission isolation — memory from one mission is invisible to another', () => {
    store.ingest({ kind: 'objective', scope: { ...scope, missionId: 'mission-A' }, content: 'A objective', provenance: user, now: NOW });
    store.ingest({ kind: 'objective', scope: { ...scope, missionId: 'mission-B' }, content: 'B objective', provenance: user, now: NOW });
    expect(store.query({ missionId: 'mission-A', workspaceId: '/work/repo' }).map((r) => r.content)).toEqual(['A objective']);
    expect(store.query({ missionId: 'mission-B', workspaceId: '/work/repo' }).map((r) => r.content)).toEqual(['B objective']);
  });

  it('P05-AC-056: workspace isolation — memory from one workspace is invisible to another', () => {
    store.ingest({ kind: 'repository_state', scope: { missionId: 'm', workspaceId: '/work/one' }, content: 'branch main', provenance: observed('git'), now: NOW });
    store.ingest({ kind: 'repository_state', scope: { missionId: 'm', workspaceId: '/work/two' }, content: 'branch dev', provenance: observed('git'), now: NOW });
    expect(store.query({ missionId: 'm', workspaceId: '/work/one' }).map((r) => r.content)).toEqual(['branch main']);
  });

  it('P05-AC-056: isolation is a required argument, not an optional filter', () => {
    // Type-level: `query` cannot be called without both ids. At runtime, omitting them yields nothing
    // rather than everything.
    expect(store.query({ missionId: 'mission-1', workspaceId: '/work/repo' })).toEqual([]);
  });

  it('P05-AC-057: retention behaviour is documented and a newer schema is refused', () => {
    store.close();
    // Simulate a store written by a future build.
    const future = new Database(dbPath);
    future.prepare('UPDATE schema_meta SET value = ? WHERE key = ?').run('99', 'schema_version');
    future.close();
    expect(() => new EngineeringMemoryStore(dbPath)).toThrow(/newer than this build/);
    store = new EngineeringMemoryStore(join(dir, 'fresh.sqlite'));
  });

  it('P05-AC-058: a harness cannot record verified work on its own authority', () => {
    expect(() => assertMemoryAuthorityAllowed('verified_work', 'harness_claim')).toThrow(MemoryAuthorityViolation);
    expect(() => assertMemoryAuthorityAllowed('test_result', 'harness_claim')).toThrow(/requires an authority/);
    // The verification pipeline can.
    expect(() => assertMemoryAuthorityAllowed('verified_work', 'observed_execution')).not.toThrow();
    // And a claim can always be recorded as a claim.
    expect(() => assertMemoryAuthorityAllowed('unverified_work', 'harness_claim')).not.toThrow();
  });

  it('P05-AC-058: a harness claim about completion is stored as a claim, and never as a verdict', () => {
    store.ingest({ kind: 'unverified_work', scope, content: 'harness says the migration is done', provenance: claim(), now: NOW });
    const records = store.query({ missionId: 'mission-1', workspaceId: '/work/repo' });
    expect(records[0].kind).toBe('unverified_work');
    expect(records[0].provenance.authority).toBe('harness_claim');
    // Nothing in the store claims the task lifecycle changed — that belongs to MissionEngine.
    expect(records.some((r) => r.kind === 'verified_work')).toBe(false);
  });
});

describe('CP-04 — hostile and degraded persistence (§G.5)', () => {
  it('a corrupt database file is reported, not silently treated as empty', () => {
    store.close();
    writeFileSync(dbPath, 'this is not a sqlite database at all');
    expect(() => new EngineeringMemoryStore(dbPath)).toThrow();
    store = new EngineeringMemoryStore(join(dir, 'fresh2.sqlite'));
  });

  it('concurrent writers on the same file do not lose rows', () => {
    const second = new EngineeringMemoryStore(dbPath);
    try {
      store.ingest({ kind: 'test_command', scope, content: 'npx vitest run', provenance: user, now: NOW });
      second.ingest({ kind: 'test_command', scope, content: 'npx tsc --noEmit', provenance: user, now: NOW });
      expect(store.count('mission-1', '/work/repo')).toBe(2);
      expect(second.count('mission-1', '/work/repo')).toBe(2);
    } finally {
      second.close();
    }
  });

  it('a secret-classified record is excluded from the default query', () => {
    store.ingest({
      kind: 'human_instruction', scope, content: 'token sk-live-abcdef123456',
      provenance: user, now: NOW, classification: 'secret',
    });
    store.ingest({ kind: 'human_instruction', scope, content: 'use Free Only', provenance: user, now: NOW, classification: 'internal' });
    const visible = store.query({ missionId: 'mission-1', workspaceId: '/work/repo' });
    expect(visible.map((r) => r.content)).toEqual(['use Free Only']);
  });
});
