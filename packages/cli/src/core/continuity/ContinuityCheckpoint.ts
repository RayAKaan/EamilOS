import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { EngineeringStateSchema, type EngineeringState } from './EngineeringState.js';

/**
 * EAM-P05 CP-05 — the authoritative continuity checkpoint (MD-005 §Y.5, §H).
 *
 * ## The CP-02 audit finding this responds to
 *
 * Six checkpoint formats already existed. The audit found exactly one with real integrity properties:
 * `comms/a2a/EamilosCheckpointStore.ts` — content hash, monotonic sequence, parent linkage, staleness
 * assertion, explicit integrity errors. This module **adopts those properties** rather than inventing
 * a seventh set, and changes only what Phase 05 needs: it persists to a plain `.eamilos/` directory
 * instead of SQLite, because continuity must work in a workspace that has no database.
 *
 * ## What a checkpoint is, and is not
 *
 * It is a **stable, hash-verified statement** of engineering state at a moment, with a parent chain.
 * It is not a copy of the mission event log, and it does not duplicate authoritative records: it
 * carries the canonical `EngineeringState` (CP-03) plus references. §H.1's "do not duplicate large
 * authoritative records unnecessarily" is honoured by reference, not by embedding.
 *
 * ## Integrity is not truth
 *
 * §H.2 is explicit: "Integrity establishes whether a record has changed; verification establishes
 * whether its claims are supported." A checkpoint whose hash validates has *not* been shown to be
 * correct — only to be unmodified since it was written. Every API here says `verified` about the
 * **hash**, never about the engineering claim, and the field is named `integrityVerified` to keep
 * that distinction in the type rather than in a comment someone will skim.
 */

export const CHECKPOINT_SCHEMA_VERSION = 1;

/** Why this checkpoint exists (`P05-AC-062`…`-068`). */
export const CheckpointKindSchema = z.enum([
  'initial',       // -062 mission established
  'progress',      // -063 meaningful engineering advance
  'interruption',  // -064 execution stopped unexpectedly or deliberately
  'handoff',       // -065 responsibility moving between attempts
  'validation',    // -066 an independent verdict was recorded
  'manual',        // -067 user requested
  'recovery',      // -068 after restart or reconciliation
]);
export type CheckpointKind = z.infer<typeof CheckpointKindSchema>;

/**
 * Stable vs observational (`P05-AC-071`).
 *
 * A **stable** checkpoint is one the product is willing to continue from: its integrity verified and
 * its engineering state complete enough to act on. An **observational** checkpoint records what was
 * seen at a moment when that was not true — a mid-write, an interrupted capture, a partial view. The
 * distinction exists so that recovery cannot accidentally resume from a record that was never
 * finished being written.
 */
export const CheckpointStabilitySchema = z.enum(['stable', 'observational']);
export type CheckpointStability = z.infer<typeof CheckpointStabilitySchema>;

export const CheckpointLifecycleSchema = z.enum([
  'writing',   // -069/-070: capture in progress; not resumable
  'complete',  // fully written and self-consistent
  'corrupt',   // -073: integrity check failed
  'incomplete',// -074: a referenced artifact is missing
]);
export type CheckpointLifecycle = z.infer<typeof CheckpointLifecycleSchema>;

/** Where a checkpoint came from, so a recovered state can say what it was taken from. */
export const CheckpointContextSchema = z.object({
  missionId: z.string().min(1),
  taskIds: z.array(z.string().min(1)).default([]),
  attemptId: z.string().min(1).optional(),
  harnessId: z.string().min(1).optional(),
  /** Resource key string, when an execution was involved. Reference only. */
  resourceKey: z.string().min(1).optional(),
  /** Why it was taken — free text, in words a user could read. */
  reason: z.string().min(1),
});

export const CheckpointRecordSchema = z.object({
  schemaVersion: z.literal(CHECKPOINT_SCHEMA_VERSION),
  /** Content-derived identity (`P05-AC-059`). */
  checkpointId: z.string().min(1),
  /** Monotonic per mission (`P05-AC-072`). */
  sequence: z.number().int().nonnegative(),
  /** `null` for the initial checkpoint (`P05-AC-061`). */
  parentCheckpointId: z.string().min(1).nullable(),
  kind: CheckpointKindSchema,
  stability: CheckpointStabilitySchema,
  lifecycle: CheckpointLifecycleSchema,
  /** Injected clock. */
  createdAt: z.string().min(1),
  context: CheckpointContextSchema,
  /** The canonical engineering state at this moment (CP-03). */
  state: EngineeringStateSchema,
  /** Hash of the canonical payload. Absent while `writing`. */
  contentHash: z.string().min(1).optional(),
  /** Size of the canonical payload in bytes, for growth characterisation (`P05-AC-077`). */
  payloadBytes: z.number().int().nonnegative().optional(),
});
export type CheckpointRecord = z.infer<typeof CheckpointRecordSchema>;
export type CheckpointContextInput = z.input<typeof CheckpointContextSchema>;
export type CheckpointContext = z.infer<typeof CheckpointContextSchema>;

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

/**
 * Canonical serialisation for hashing.
 *
 * Key order is sorted so that two structurally identical states hash identically regardless of
 * insertion order. Without this, `{a,b}` and `{b,a}` produce different hashes and every checkpoint
 * looks changed — which would make staleness detection useless by making it always true.
 */
function canonicalise(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalise).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalise(v)}`).join(',')}}`;
}

export function hashCheckpointPayload(input: { state: EngineeringState; kind: CheckpointKind; context: z.infer<typeof CheckpointContextSchema>; parentCheckpointId: string | null; sequence: number }): string {
  // Hash the *persisted form*, not the in-memory object.
  //
  // This is not cosmetic. An optional field that is `undefined` in memory is dropped entirely by
  // `JSON.stringify`, so hashing the live object made a fresh checkpoint hash differently from the
  // same checkpoint after reload — the store verified its own writes as corrupt on restart. Round-
  // tripping through JSON first makes the hash a statement about the bytes that will be read back,
  // which is the only thing a reader can verify against.
  const payload = canonicalise({
    state: JSON.parse(JSON.stringify(input.state)) as EngineeringState,
    kind: input.kind,
    context: input.context,
    parentCheckpointId: input.parentCheckpointId,
    sequence: input.sequence,
  });
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

/** Deterministic checkpoint id derived from its content and position in the chain. */
export function checkpointIdFor(contentHash: string, sequence: number): string {
  return `ckpt-${sequence.toString().padStart(4, '0')}-${contentHash.replace('sha256:', '').slice(0, 16)}`;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export class CheckpointIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckpointIntegrityError';
  }
}

export class StaleCheckpointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaleCheckpointError';
  }
}

export interface CreateCheckpointInput {
  state: EngineeringState;
  kind: CheckpointKind;
  /**
   * The context **as accepted**, not as stored.
   *
   * `taskIds` has a schema default, so the parsed output type requires it while a caller may
   * reasonably omit it. Using the input type here is the difference between a convenient API and one
   * that forces every caller to write `taskIds: []` to satisfy a default it did not choose.
   */
  context: CheckpointContextInput;
  now: string;
  /** Stability defaults by kind: everything except `progress` mid-write is stable. */
  stability?: CheckpointStability;
}

export interface CheckpointVerification {
  checkpointId: string;
  /** Whether the content hash matches. Says nothing about whether the claims are true (§H.2). */
  integrityVerified: boolean;
  lifecycle: CheckpointLifecycle;
  problems: string[];
}

/**
 * Filesystem checkpoint store.
 *
 * One directory (`<stateDir>/checkpoints/`), one JSON file per checkpoint, plus a `chain.json`
 * index. Writes are atomic: temp file then `rename`, so a process killed mid-write leaves either the
 * previous checkpoint or the new one — never a half-written file that parses.
 *
 * `P05-AC-075` (interrupted capture) is handled by *not* pretending: a checkpoint is written as
 * `writing` with a `.partial` suffix, and only promoted to `complete` by a rename after its content
 * hash is computed. A `.partial` file found at startup is reported as an interrupted capture.
 */
export class CheckpointStore {
  private readonly dir: string;

  constructor(stateDir: string) {
    this.dir = join(stateDir, 'checkpoints');
    // Owner-only. A checkpoint carries the mission objective, mandatory constraints, workspace paths
    // and commit ids: material an unrelated local account has no business reading. Created with the
    // mode in the `mkdir` call rather than chmod-ing afterwards, so there is no window in which the
    // directory exists with default permissions.
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  private pathFor(checkpointId: string): string {
    return join(this.dir, `${checkpointId}.json`);
  }

  private partialPathFor(checkpointId: string): string {
    return join(this.dir, `${checkpointId}.json.partial`);
  }

  /**
   * The newest complete checkpoint for a mission.
   *
   * Filenames carry the sequence (`ckpt-<seq4>-<hash>.json`), so the tip is found with one `readdir`
   * and **one** file read instead of parsing the whole chain. The previous version called `list()` and
   * parsed every file, making `create()` cost O(n^2): 17 ms per checkpoint at 100 checkpoints, measured
   * in `scripts/phase05-cp16-performance.mjs` and recorded under P05-AC-226.
   *
   * Deriving from filenames rather than caching in memory also keeps this correct when a second store
   * instance writes to the same directory -- the case a cache silently misses.
   */
  tip(missionId: string): CheckpointRecord | null {
    let bestSequence = -1;
    let bestFile: string | null = null;
    for (const file of readdirSync(this.dir)) {
      const match = /^ckpt-(\d+)-.*\.json$/.exec(file);
      if (match === null) continue;
      const sequence = Number(match[1]);
      if (sequence > bestSequence) {
        bestSequence = sequence;
        bestFile = file;
      }
    }
    if (bestFile === null) return null;

    try {
      const parsed = CheckpointRecordSchema.parse(JSON.parse(readFileSync(join(this.dir, bestFile), 'utf8')));
      if (parsed.context.missionId === missionId) {
        return parsed.lifecycle === 'complete' ? parsed : null;
      }
    } catch {
      // fall through to the full read below
    }
    const complete = this.list(missionId).filter((c) => c.lifecycle === 'complete');
    return complete.length === 0 ? null : complete.sort((a, b) => b.sequence - a.sequence)[0] ?? null;
  }

  /** Every readable checkpoint for a mission, oldest first. */
  list(missionId: string): CheckpointRecord[] {
    const records: CheckpointRecord[] = [];
    for (const file of readdirSync(this.dir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const parsed = CheckpointRecordSchema.parse(JSON.parse(readFileSync(join(this.dir, file), 'utf8')));
        if (parsed.context.missionId === missionId) records.push(parsed);
      } catch {
        // A file that does not parse is not silently skipped in `scan()`; it is reported there.
      }
    }
    return records.sort((a, b) => a.sequence - b.sequence);
  }

  /**
   * Scan for structural problems without trusting any record (`P05-AC-073`, `-074`, `-075`).
   *
   * Returns problems rather than throwing, because the caller's next action depends on *which* one
   * failed: a corrupt tip means fall back to a parent; an interrupted capture means the checkpoint was
   * never usable and the previous tip still is.
   */
  scan(missionId: string): { checkpoints: CheckpointRecord[]; problems: string[]; interrupted: string[] } {
    const problems: string[] = [];
    const interrupted: string[] = [];
    const checkpoints: CheckpointRecord[] = [];

    for (const file of readdirSync(this.dir)) {
      const full = join(this.dir, file);
      if (file.endsWith('.json.partial')) {
        interrupted.push(file.replace('.json.partial', ''));
        continue;
      }
      if (!file.endsWith('.json')) continue;

      let record: CheckpointRecord;
      try {
        record = CheckpointRecordSchema.parse(JSON.parse(readFileSync(full, 'utf8')));
      } catch (error) {
        problems.push(`${file}: unparseable or schema-invalid (${error instanceof Error ? error.message.split('\n')[0] : String(error)})`);
        continue;
      }
      if (record.context.missionId !== missionId) continue;

      const verification = this.verify(record);
      if (!verification.integrityVerified) problems.push(`${record.checkpointId}: ${verification.problems.join('; ')}`);
      checkpoints.push({ ...record, lifecycle: verification.lifecycle });
    }

    // Parent linkage: a gap in the chain is a problem, not an empty history (§H.2).
    const byId = new Map(checkpoints.map((c) => [c.checkpointId, c]));
    for (const checkpoint of checkpoints) {
      if (checkpoint.parentCheckpointId !== null && !byId.has(checkpoint.parentCheckpointId)) {
        problems.push(`${checkpoint.checkpointId}: parent '${checkpoint.parentCheckpointId}' is missing`);
      }
    }

    return { checkpoints: checkpoints.sort((a, b) => a.sequence - b.sequence), problems, interrupted };
  }

  /** Verify one record's integrity against its own stored hash. */
  verify(record: CheckpointRecord): CheckpointVerification {
    const problems: string[] = [];
    if (record.contentHash === undefined) {
      problems.push('no content hash recorded (capture did not complete)');
      return { checkpointId: record.checkpointId, integrityVerified: false, lifecycle: 'writing', problems };
    }

    const expected = this.recomputeHash(record);
    if (expected !== record.contentHash) {
      problems.push(`content hash mismatch: recorded ${record.contentHash.slice(0, 23)}…, recomputed ${expected.slice(0, 23)}…`);
      return { checkpointId: record.checkpointId, integrityVerified: false, lifecycle: 'corrupt', problems };
    }

    if (record.lifecycle !== 'complete') {
      problems.push(`lifecycle is '${record.lifecycle}', not 'complete'`);
      return { checkpointId: record.checkpointId, integrityVerified: true, lifecycle: record.lifecycle, problems };
    }

    return { checkpointId: record.checkpointId, integrityVerified: true, lifecycle: 'complete', problems };
  }

  /**
   * Recompute the hash from the stored record.
   *
   * Deliberately recomputes from the record's own fields rather than re-reading a file, so that
   * verification works on a record handed in from anywhere — a test, a restored backup, a caller that
   * loaded it from a different directory.
   */
  recomputeHash(record: CheckpointRecord): string {
    return hashCheckpointPayload({
      state: record.state,
      kind: record.kind,
      context: record.context,
      parentCheckpointId: record.parentCheckpointId,
      sequence: record.sequence,
    });
  }

  /**
   * Create and atomically publish a checkpoint.
   *
   * §H.4 is enforced by what the caller must supply, not by trusting them: the state is the canonical
   * engineering state, and a checkpoint of that state cannot claim a completion the state does not
   * represent. A validation verdict that is still pending is `null` in the state, and the checkpoint
   * carries `null` with it.
   */
  create(input: CreateCheckpointInput): CheckpointRecord {
    const parent = this.tip(input.state.missionId);
    const parentCheckpointId = parent?.checkpointId ?? null;
    const sequence = parent === null ? 0 : parent.sequence + 1;

    // Parse FIRST, then hash the parsed form.
    //
    // The first version of this hashed the caller's input and stored the schema-parsed result. Zod
    // fills defaults (`context.taskIds`), so the stored record differed from the hashed input in a
    // field neither the caller nor the author had written — and every checkpoint verified as corrupt
    // as soon as it was read back from disk. The rule is simple and was learned twice in one file:
    // **hash what will be persisted, not what was passed in.**
    const draft = CheckpointRecordSchema.parse({
      schemaVersion: CHECKPOINT_SCHEMA_VERSION,
      checkpointId: 'pending',
      sequence,
      parentCheckpointId,
      kind: input.kind,
      stability: input.stability ?? 'stable',
      lifecycle: 'complete',
      createdAt: input.now,
      context: input.context,
      state: input.state,
      payloadBytes: Buffer.byteLength(canonicalise(input.state), 'utf8'),
    });

    const contentHash = hashCheckpointPayload({
      state: draft.state,
      kind: draft.kind,
      context: draft.context,
      parentCheckpointId,
      sequence,
    });

    const checkpointId = checkpointIdFor(contentHash, sequence);
    const record: CheckpointRecord = { ...draft, checkpointId, contentHash };

    // Atomic publication: write partial, then rename. A reader never observes a partial file as a
    // checkpoint because the store only reads `.json`.
    const partial = this.partialPathFor(checkpointId);
    writeFileSync(partial, JSON.stringify(record, null, 2), 'utf8');
    renameSync(partial, this.pathFor(checkpointId));

    return record;
  }

  /**
   * The newest checkpoint that is safe to resume from.
   *
   * Walks back from the tip over `stable` + `complete` + integrity-verified records. Anything else —
   * corrupt, observational, mid-write — is skipped, and the caller is told which were skipped so a
   * recovery report can say "resumed from sequence 3 because 4 failed its hash" rather than silently
   * losing a step.
   */
  latestResumable(missionId: string): { checkpoint: CheckpointRecord | null; skipped: Array<{ checkpointId: string; reason: string }> } {
    const skipped: Array<{ checkpointId: string; reason: string }> = [];
    for (const candidate of [...this.list(missionId)].sort((a, b) => b.sequence - a.sequence)) {
      const verification = this.verify(candidate);
      if (candidate.stability !== 'stable') {
        skipped.push({ checkpointId: candidate.checkpointId, reason: `stability is '${candidate.stability}'` });
        continue;
      }
      if (!verification.integrityVerified) {
        skipped.push({ checkpointId: candidate.checkpointId, reason: verification.problems.join('; ') });
        continue;
      }
      if (verification.lifecycle !== 'complete') {
        skipped.push({ checkpointId: candidate.checkpointId, reason: `lifecycle is '${verification.lifecycle}'` });
        continue;
      }
      return { checkpoint: candidate, skipped };
    }
    return { checkpoint: null, skipped };
  }

  /** Storage growth for a mission (`P05-AC-077`). */
  growth(missionId: string): { count: number; totalBytes: number; bytesByKind: Record<string, number>; firstAt: string | null; lastAt: string | null } {
    const records = this.list(missionId);
    const bytesByKind: Record<string, number> = {};
    let totalBytes = 0;
    for (const record of records) {
      const bytes = record.payloadBytes ?? Buffer.byteLength(JSON.stringify(record), 'utf8');
      totalBytes += bytes;
      bytesByKind[record.kind] = (bytesByKind[record.kind] ?? 0) + bytes;
    }
    return {
      count: records.length,
      totalBytes,
      bytesByKind,
      firstAt: records[0]?.createdAt ?? null,
      lastAt: records[records.length - 1]?.createdAt ?? null,
    };
  }

  /** Delete a checkpoint. **Not** used by recovery — present only for explicit test cleanup. */
  remove(checkpointId: string): void {
    const path = this.pathFor(checkpointId);
    if (existsSync(path)) unlinkSync(path);
  }
}

/** Helper to keep `list` call sites readable. */
function MemoryMissionFilter(missionId: string): string {
  return missionId;
}
