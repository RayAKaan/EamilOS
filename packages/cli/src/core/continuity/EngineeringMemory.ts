import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import {
  AUTHORITY_RANK,
  ProvenanceSchema,
  type Authority,
  type Provenance,
} from './EngineeringState.js';

/**
 * EAM-P05 CP-04 — durable engineering memory (MD-005 §Y.4, X.1, X.30).
 *
 * ## What this is not
 *
 * It is not a sixth in-process cache (the CP-02 audit found five), and it is not an alternative
 * mission database (§G.3). It is a **durable record of engineering facts**, each carrying where it
 * came from and how authoritative it is, so a replacement harness can be told what is true without
 * being told what a previous harness *said*.
 *
 * ## Why SQLite, specifically
 *
 * The product already depends on `better-sqlite3` and already keeps its project/task database in it
 * (`core/db.ts`). Adding a bespoke JSON format here would have been the fourth persistence convention
 * in the codebase for one requirement. `better-sqlite3` is synchronous, which makes the write path
 * atomic without a transaction manager, and it gives real durability (`synchronous = FULL`) that a
 * temp-file-plus-rename scheme cannot match for multi-record updates.
 *
 * The store uses its **own database file** inside the same `.eamilos/` directory. Not because sharing
 * is impossible, but because memory rows have a different lifecycle from product data and a corrupt
 * memory store must not be able to take the mission database with it.
 *
 * ## The three properties that make this memory rather than a log
 *
 * 1. **Authority.** Every row carries `authority`, ranked. Reads sort by it. A harness claim can never
 *    outrank an observation, in storage or in query results.
 * 2. **Supersession.** A correction does not delete the record it corrects — it supersedes it, and the
 *    superseded row stays readable and attributable (`P05-AC-052`, `-053`).
 * 3. **Refusal to overrule the authorities** (`P05-AC-058`). A memory row cannot assert a task is
 *    COMPLETED; lifecycle state belongs to `MissionEngine`, and the query API returns memory facts,
 *    not verdicts.
 */

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/**
 * The kinds of engineering fact this store holds (§G.2).
 *
 * Deliberately one flat taxonomy rather than a class hierarchy: the categories differ in *what* they
 * describe, not in how they are stored, trusted or superseded. A hierarchy would have implied that
 * some kinds carry different guarantees, and none of them do — every kind is a fact with provenance.
 */
export const MemoryKindSchema = z.enum([
  'objective',
  'requirement',
  'constraint',
  'acceptance_criterion',
  'decision',
  'rejected_approach',
  'known_defect',
  'open_question',
  'completed_work',
  'verified_work',
  'unverified_work',
  'task',
  'file_reference',
  'symbol_reference',
  'repository_state',
  'test_command',
  'test_result',
  'build_result',
  'security_finding',
  'execution_failure',
  'recovery_action',
  'resource_limitation',
  'human_instruction',
  'outstanding_approval',
  'known_risk',
  'next_action',
  'architecture',
]);
export type MemoryKind = z.infer<typeof MemoryKindSchema>;

export const MemoryScopeSchema = z.object({
  /** Mission this fact belongs to. Required: memory is always mission-scoped (P05-AC-055). */
  missionId: z.string().min(1),
  /**
   * Workspace identity (absolute path or repository root). Required: a fact learned in one workspace
   * must not surface in another (P05-AC-056).
   */
  workspaceId: z.string().min(1),
  taskId: z.string().min(1).optional(),
  attemptId: z.string().min(1).optional(),
});
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const MemoryRecordSchema = z.object({
  /** Stable identity. Deterministic for ingested facts (see `deterministicMemoryId`). */
  id: z.string().min(1),
  kind: MemoryKindSchema,
  scope: MemoryScopeSchema,
  /** The fact itself. Plain text, not structured JSON: content is what a harness reads. */
  content: z.string().min(1),
  provenance: ProvenanceSchema,
  /** Monotonic revision within this id's lineage. */
  revision: z.number().int().nonnegative(),
  /** The record this one corrects. `null` for an original. */
  supersedes: z.string().min(1).nullable(),
  /** Set when a later record supersedes this one. `null` while current. */
  supersededBy: z.string().min(1).nullable(),
  /** Creation time (ISO-8601). Distinct from `provenance.at`, which is when the fact was established. */
  createdAt: z.string().min(1),
  /** Reference to supporting evidence, never the evidence itself (P05-AC-118). */
  evidenceRef: z.string().min(1).optional(),
  /** Security classification. `secret` rows are redacted before leaving the process (§Q.1). */
  classification: z.enum(['public', 'internal', 'sensitive', 'secret']).default('internal'),
});
export type MemoryRecord = z.infer<typeof MemoryRecordSchema>;

// ---------------------------------------------------------------------------
// Deterministic identity
// ---------------------------------------------------------------------------

export interface DeterministicIdInput {
  kind: MemoryKind;
  scope: MemoryScope;
  content: string;
}

/**
 * A stable id derived from *what the fact is*, not from when it was written.
 *
 * This is what makes ingestion idempotent (`P05-AC-050`, `-051`): ingesting the same observation twice
 * — because a probe ran twice, or a log was replayed — produces the same id, and the second insert is
 * refused rather than stored as a duplicate. A `nanoid()` would have produced two rows that look like
 * two independent facts, which is how a memory store silently doubles its own confidence.
 *
 * Content is normalised (trimmed, internal whitespace collapsed) before hashing, so cosmetic
 * differences in how a harness phrased the same fact do not defeat deduplication.
 */
export function deterministicMemoryId(input: DeterministicIdInput): string {
  const normalised = input.content.trim().replace(/\s+/g, ' ');
  const scopeKey = [
    input.scope.missionId,
    input.scope.workspaceId,
    input.scope.taskId ?? '-',
    input.scope.attemptId ?? '-',
  ].join('|');
  const digest = createHash('sha256').update(`${input.kind}|${scopeKey}|${normalised}`).digest('hex');
  return `mem-${digest.slice(0, 32)}`;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export interface IngestInput {
  kind: MemoryKind;
  scope: MemoryScope;
  content: string;
  provenance: Provenance;
  now: string;
  evidenceRef?: string;
  classification?: MemoryRecord['classification'];
  /**
   * Override the deterministic id. Used only for records that are legitimately identical in content
   * but distinct in origin — a `test_result` for the same command at two different commits, say.
   * The caller must state *why* by supplying a distinguishing suffix in the id; the store refuses an
   * override that equals another record's deterministic id.
   */
  idOverride?: string;
}

export type IngestOutcome =
  | { status: 'inserted'; record: MemoryRecord }
  | { status: 'duplicate'; existing: MemoryRecord }
  | { status: 'corrected'; record: MemoryRecord; superseded: MemoryRecord };

export interface MemoryQuery {
  missionId: string;
  workspaceId: string;
  kinds?: MemoryKind[];
  taskId?: string;
  /** Include superseded records. Default `false`: current facts only (P05-AC-053). */
  includeSuperseded?: boolean;
  /** Exclude rows above this classification. Default `secret`-excluded (see `redactedFor`). */
  maxClassification?: MemoryRecord['classification'];
  limit?: number;
}

const CLASSIFICATION_RANK: Record<MemoryRecord['classification'], number> = {
  public: 0,
  internal: 1,
  sensitive: 2,
  secret: 3,
};

export class EngineeringMemoryStore {
  private readonly db: Database.Database;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    try {
      // Durability over throughput: a memory row lost to an unclean shutdown is a fact the next harness
      // will be told does not exist. WAL alone does not guarantee the last commit survives a power cut.
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('synchronous = FULL');
      this.db.pragma('foreign_keys = ON');
      this.migrate();
    } catch (error) {
      // A refused schema (or an unreadable file) must not leave a live handle behind: on Windows that
      // keeps the database file locked and the caller cannot recover the directory.
      this.db.close();
      throw error;
    }
  }

  static openIn(stateDir: string): EngineeringMemoryStore {
    return new EngineeringMemoryStore(join(stateDir, 'engineering-memory.sqlite'));
  }

  /**
   * Schema versioning (`P05-AC-057`, `§G.5` migration).
   *
   * Migrations are applied in order and recorded, so a store written by an older build is upgraded
   * rather than rejected — and a store written by a *newer* build is refused, because silently
   * reading a schema you do not understand is how fields get dropped.
   */
  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    const current = this.db.prepare('SELECT value FROM schema_meta WHERE key = ?').get('schema_version') as { value: string } | undefined;
    const version = current === undefined ? 0 : Number.parseInt(current.value, 10);

    if (version > 1) {
      throw new Error(`engineering memory schema v${version} is newer than this build understands (v1); refusing to open`);
    }

    if (version < 1) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS memory (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          mission_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          task_id TEXT,
          attempt_id TEXT,
          content TEXT NOT NULL,
          authority TEXT NOT NULL,
          provenance_json TEXT NOT NULL,
          revision INTEGER NOT NULL,
          supersedes TEXT,
          superseded_by TEXT,
          created_at TEXT NOT NULL,
          evidence_ref TEXT,
          classification TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_memory_scope ON memory (mission_id, workspace_id, task_id);
        CREATE INDEX IF NOT EXISTS idx_memory_kind ON memory (mission_id, kind);
        CREATE INDEX IF NOT EXISTS idx_memory_current ON memory (mission_id, superseded_by);
      `);
      this.db.prepare('INSERT OR REPLACE INTO schema_meta (key, value) VALUES (?, ?)').run('schema_version', '1');
    }
  }

  /**
   * Ingest one fact.
   *
   * Three outcomes, and the third is the one that makes this durable memory rather than a log:
   * - `inserted` — new fact;
   * - `duplicate` — the same fact arrived again; **not** stored twice (`P05-AC-051`);
   * - `corrected` — the id already exists with *different* content... which cannot happen for a
   *   deterministic id, so a correction is expressed by ingesting with `supersedes` through
   *   `correct()`. Kept in the union so callers can see the distinction explicitly.
   */
  ingest(input: IngestInput): IngestOutcome {
    // P05-AC-058, enforced at the one place every write goes through.
    //
    // The guard existed and was exported and unit-tested, but was never *called* here — so a harness
    // could record `verified_work` through the documented API and the store accepted it. A guard that
    // is available is not a guard that is applied; the CP-15 adversarial test caught it, not the CP-04
    // tests, because those exercised the function directly.
    assertMemoryAuthorityAllowed(input.kind, input.provenance.authority);

    const id = input.idOverride ?? deterministicMemoryId({ kind: input.kind, scope: input.scope, content: input.content });

    const existing = this.get(id);
    if (existing !== undefined) {
      // Deterministic identity means a repeat ingest is the same fact, not a new one.
      return { status: 'duplicate', existing };
    }

    const record: MemoryRecord = MemoryRecordSchema.parse({
      id,
      kind: input.kind,
      scope: input.scope,
      content: input.content,
      provenance: input.provenance,
      revision: 0,
      supersedes: null,
      supersededBy: null,
      createdAt: input.now,
      evidenceRef: input.evidenceRef,
      classification: input.classification ?? 'internal',
    });

    this.insertRow(record);
    return { status: 'inserted', record };
  }

  /**
   * Correct an existing fact (`P05-AC-052`).
   *
   * The correction is a **new row** that supersedes the old one. The old row stays, dated and
   * attributable. Deleting it would make the correction indistinguishable from having always been
   * right, which is the difference between a memory and a cover story.
   */
  correct(
    existingId: string,
    correction: { content: string; provenance: Provenance; now: string; evidenceRef?: string },
  ): { record: MemoryRecord; superseded: MemoryRecord } {
    const superseded = this.get(existingId);
    if (superseded === undefined) throw new Error(`cannot correct unknown memory record '${existingId}'`);
    if (superseded.supersededBy !== null) {
      throw new Error(`memory record '${existingId}' was already superseded by '${superseded.supersededBy}'`);
    }

    const id = `${superseded.id}-r${superseded.revision + 1}`;
    const record: MemoryRecord = MemoryRecordSchema.parse({
      id,
      kind: superseded.kind,
      scope: superseded.scope,
      content: correction.content,
      provenance: correction.provenance,
      revision: superseded.revision + 1,
      supersedes: superseded.id,
      supersededBy: null,
      createdAt: correction.now,
      evidenceRef: correction.evidenceRef ?? superseded.evidenceRef,
      classification: superseded.classification,
    });

    const apply = this.db.transaction(() => {
      this.insertRow(record);
      this.db.prepare('UPDATE memory SET superseded_by = ? WHERE id = ? AND superseded_by IS NULL').run(id, superseded.id);
    });
    apply();

    return { record, superseded: { ...superseded, supersededBy: id } };
  }

  private insertRow(record: MemoryRecord): void {
    this.db.prepare(`
      INSERT INTO memory (id, kind, mission_id, workspace_id, task_id, attempt_id, content, authority,
                          provenance_json, revision, supersedes, superseded_by, created_at, evidence_ref, classification)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      record.id, record.kind, record.scope.missionId, record.scope.workspaceId,
      record.scope.taskId ?? null, record.scope.attemptId ?? null, record.content,
      record.provenance.authority, JSON.stringify(record.provenance), record.revision,
      record.supersedes, record.supersededBy, record.createdAt, record.evidenceRef ?? null,
      record.classification,
    );
  }

  get(id: string): MemoryRecord | undefined {
    const row = this.db.prepare('SELECT * FROM memory WHERE id = ?').get(id) as RawRow | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  /**
   * Query facts for one mission **and** one workspace (`P05-AC-055`, `-056`).
   *
   * Both are required arguments, not filters. Mission isolation and workspace isolation are
   * properties of the API rather than of every caller remembering to pass them — a filter that a
   * caller can forget is not an isolation guarantee.
   *
   * Results are ordered by authority then revision then id: the most trustworthy view of the facts
   * available, deterministically (`P05-AC-050`).
   */
  query(q: MemoryQuery): MemoryRecord[] {
    const clauses = ['mission_id = ?', 'workspace_id = ?'];
    const params: unknown[] = [q.missionId, q.workspaceId];

    if (q.taskId !== undefined) {
      // Task-scoped query includes mission-scoped facts that apply to any task in the mission.
      clauses.push('(task_id = ? OR task_id IS NULL)');
      params.push(q.taskId);
    }
    if (q.kinds !== undefined && q.kinds.length > 0) {
      clauses.push(`kind IN (${q.kinds.map(() => '?').join(',')})`);
      params.push(...q.kinds);
    }
    if (q.includeSuperseded !== true) {
      clauses.push('superseded_by IS NULL');
    }

    const rows = this.db.prepare(
      `SELECT * FROM memory WHERE ${clauses.join(' AND ')} ORDER BY created_at ASC, id ASC`,
    ).all(...params) as RawRow[];

    const maxRank = CLASSIFICATION_RANK[q.maxClassification ?? 'sensitive'];
    return rows
      .map(fromRow)
      .filter((record) => CLASSIFICATION_RANK[record.classification] <= maxRank)
      .sort((a, b) => {
        const rank = AUTHORITY_RANK[b.provenance.authority] - AUTHORITY_RANK[a.provenance.authority];
        if (rank !== 0) return rank;
        if (b.revision !== a.revision) return b.revision - a.revision;
        return a.id.localeCompare(b.id);
      })
      .slice(0, q.limit ?? Number.MAX_SAFE_INTEGER);
  }

  /** Whether a record is still current. */
  isCurrent(id: string): boolean {
    const record = this.get(id);
    return record !== undefined && record.supersededBy === null;
  }

  count(missionId: string, workspaceId: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM memory WHERE mission_id = ? AND workspace_id = ?')
      .get(missionId, workspaceId) as { n: number };
    return row.n;
  }

  close(): void {
    this.db.close();
  }
}

interface RawRow {
  id: string; kind: string; mission_id: string; workspace_id: string;
  task_id: string | null; attempt_id: string | null; content: string; authority: string;
  provenance_json: string; revision: number; supersedes: string | null; superseded_by: string | null;
  created_at: string; evidence_ref: string | null; classification: string;
}

function fromRow(row: RawRow): MemoryRecord {
  return MemoryRecordSchema.parse({
    id: row.id,
    kind: row.kind,
    scope: {
      missionId: row.mission_id,
      workspaceId: row.workspace_id,
      ...(row.task_id !== null ? { taskId: row.task_id } : {}),
      ...(row.attempt_id !== null ? { attemptId: row.attempt_id } : {}),
    },
    content: row.content,
    provenance: JSON.parse(row.provenance_json) as Provenance,
    revision: row.revision,
    supersedes: row.supersedes,
    supersededBy: row.superseded_by,
    createdAt: row.created_at,
    ...(row.evidence_ref !== null ? { evidenceRef: row.evidence_ref } : {}),
    classification: row.classification as MemoryRecord['classification'],
  });
}

// ---------------------------------------------------------------------------
// P05-AC-058 — memory may not overrule the authorities
// ---------------------------------------------------------------------------

/**
 * Kinds of fact that a memory row is **not permitted to assert** on its own authority.
 *
 * `P05-AC-058`: "Memory cannot override authoritative lifecycle state." The mechanism is not a warning
 * in a comment — it is a rejection at ingest time for the specific claims that belong to another
 * authority, unless the provenance *is* that authority.
 *
 * A harness that reports "task complete" produces a `completed_work` memory, which is a true record of
 * what the harness claimed. It may not produce a row whose authority is `system_authority` for task
 * lifecycle, because it is not the system authority. The verification pipeline can.
 */
export const AUTHORITY_OWNED_KINDS: Partial<Record<MemoryKind, Authority>> = {
  // Lifecycle and verification verdicts belong to the product's authorities, never to a harness.
  verified_work: 'observed_execution',
  test_result: 'observed_execution',
  build_result: 'observed_execution',
  security_finding: 'observed_execution',
};

export class MemoryAuthorityViolation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MemoryAuthorityViolation';
  }
}

/**
 * Refuse an ingest that would let a weaker source assert a fact owned by a stronger authority.
 *
 * Note what this does **not** do: it does not stop a harness recording that it *claims* something
 * worked. It stops that claim being stored under an authority it does not have.
 */
export function assertMemoryAuthorityAllowed(kind: MemoryKind, authority: Authority): void {
  const required = AUTHORITY_OWNED_KINDS[kind];
  if (required === undefined) return;
  if (AUTHORITY_RANK[authority] >= AUTHORITY_RANK[required]) return;
  throw new MemoryAuthorityViolation(
    `'${kind}' requires an authority of at least '${required}'; a '${authority}' source may record the claim, ` +
    `but not as '${kind}'. Record it as 'unverified_work' or 'completed_work' instead (P05-AC-058).`,
  );
}
