/**
 * Durable worker-side replication of observed execution — MD-013 §8.
 *
 * ## The gap
 *
 * After a harness exits, the worker sends `execution:terminal` once and writes a journal line. Two things
 * follow from that, both bad:
 *
 *   1. **The observation is not durable in a form anyone can read back as state.** The journal records
 *      `status` and `exitCode`; it does not record what the harness produced, how long it took, or which
 *      artifacts exist. If the coordinator is gone when the message is sent, the only surviving account of
 *      the run is a log line. §8 requires the worker's own account of what it did to survive a restart.
 *   2. **A redelivered terminal is indistinguishable from a new attempt** unless something deduplicates it.
 *      The daemon's journal answers "did I already run this?" for in-flight decisions, but not "have I
 *      already reported this result?".
 *
 * ## What this is not
 *
 * It is **not** a second mission authority, scheduler, or event history (§§3, 8.6). It is a per-worker,
 * append-only, idempotent record of executions *this worker performed*, with per-attempt atomic commit.
 * The mission's authoritative event history remains the mission engine's; this store is keyed by attempt
 * and never decides mission state.
 *
 * ## Why per-attempt files rather than one append log
 *
 * A crash during a write to a single append log can leave a torn final line, and a reader that skips the
 * torn line loses exactly the record that mattered. One file per attempt, written to a temporary name and
 * `rename`d into place, means a record either exists completely or does not exist at all. `rename` within a
 * directory is atomic on POSIX and on Windows via `MoveFileEx`, so no partial record is ever observable.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ReplicatedTerminalRecord {
  readonly attemptId: string;
  readonly missionId: string;
  readonly taskId: string;
  readonly generation: number;
  readonly workerId: string;
  readonly incarnationId: string;
  readonly harnessId: string;
  readonly status: 'COMPLETED' | 'FAILED';
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly harnessPid: number | null;
  readonly durationMs: number;
  readonly output: string;
  /** Paths and sizes the worker observed under its own workspace. Never a coordinator-side assumption. */
  readonly artifacts: ReadonlyArray<{ path: string; bytes: number }>;
  readonly host: string;
  readonly observedAt: string;
  /** Digest of the record body, so a corrupted or reordered file is detectable rather than trusted. */
  readonly digest: string;
}

export interface ReplicationOutcome {
  /** `recorded` on first observation, `duplicate` when this attempt was already committed. */
  readonly status: 'recorded' | 'duplicate';
  readonly path: string;
  /** The record as stored — for a duplicate, the *original*, which is what the caller should re-send. */
  readonly record: ReplicatedTerminalRecord;
}

const RECORD_VERSION = 1;

/** Directory holding one file per attempt. */
function ledgerDir(stateDir: string): string {
  return join(stateDir, 'replication');
}

function attemptFile(stateDir: string, attemptId: string): string {
  // Attempt ids are engine-generated (`att-<epoch>-<n>`), but a path component must never be trusted: a
  // separator or `..` here would write outside the state directory.
  const safe = attemptId.replace(/[^A-Za-z0-9._-]/g, '_');
  if (safe !== attemptId || safe.startsWith('.')) {
    throw new Error(`attempt id '${attemptId}' is not safe as a filename component; refusing to write`);
  }
  return join(ledgerDir(stateDir), `${safe}.json`);
}

function digestOf(body: Omit<ReplicatedTerminalRecord, 'digest'>): string {
  // Canonical field order so the digest is a function of the content rather than of serialisation order.
  const canonical = [
    body.attemptId, body.missionId, body.taskId, String(body.generation), body.workerId,
    body.incarnationId, body.harnessId, body.status, String(body.exitCode), String(body.signal),
    String(body.harnessPid), String(body.durationMs), body.output, body.host, body.observedAt,
    body.artifacts.map((item) => `${item.path}:${item.bytes}`).join(','),
  ].join('\u0000');
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Record one observed terminal state durably.
 *
 * Idempotent by attempt id: a redelivered terminal returns the record already on disk rather than
 * overwriting it. That matters because the coordinator may legitimately ask again after a reconnect, and
 * the second answer must be the first fact — not a recomputed one that might differ (a re-listed directory
 * after the harness wrote another file, say).
 */
export function recordTerminal(
  stateDir: string,
  input: Omit<ReplicatedTerminalRecord, 'digest' | 'observedAt'> & { observedAt?: string },
): ReplicationOutcome {
  mkdirSync(ledgerDir(stateDir), { recursive: true });
  const path = attemptFile(stateDir, input.attemptId);

  if (existsSync(path)) {
    const existing = readRecord(path);
    if (existing !== null) return { status: 'duplicate', path, record: existing };
    // An unreadable record is neither a duplicate nor absent. Overwriting it would destroy the only
    // evidence that something went wrong, so it is reported as an error.
    throw new Error(`replication record '${path}' exists but is unreadable; refusing to overwrite it`);
  }

  const body = {
    attemptId: input.attemptId,
    missionId: input.missionId,
    taskId: input.taskId,
    generation: input.generation,
    workerId: input.workerId,
    incarnationId: input.incarnationId,
    harnessId: input.harnessId,
    status: input.status,
    exitCode: input.exitCode,
    signal: input.signal,
    harnessPid: input.harnessPid,
    durationMs: input.durationMs,
    output: input.output,
    artifacts: input.artifacts,
    host: input.host,
    observedAt: input.observedAt ?? new Date().toISOString(),
  };
  const record: ReplicatedTerminalRecord = { ...body, digest: digestOf(body) };

  // Write-then-rename: the record is either fully present or absent, never torn.
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify({ version: RECORD_VERSION, ...record })}\n`, { encoding: 'utf8', mode: 0o600 });
  renameSync(temporary, path);

  return { status: 'recorded', path, record };
}

function readRecord(path: string): ReplicatedTerminalRecord | null {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as ReplicatedTerminalRecord & { version?: number };
    if (parsed.version !== undefined && parsed.version !== RECORD_VERSION) return null;
    const { digest, version: _version, ...body } = parsed as ReplicatedTerminalRecord & { version?: number };
    // A record whose digest does not match its content has been altered; treating it as valid would make
    // this store a way to forge a worker's account of what it did.
    if (digestOf(body) !== digest) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Read every committed record, sorted by attempt id for determinism. */
export function readReplicatedTerminals(stateDir: string): ReplicatedTerminalRecord[] {
  const dir = ledgerDir(stateDir);
  if (!existsSync(dir)) return [];
  const records: ReplicatedTerminalRecord[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const record = readRecord(join(dir, name));
    if (record !== null) records.push(record);
  }
  return records;
}

/**
 * Records observed for one mission, in attempt order.
 *
 * Used after a restart to answer the coordinator's "what did you actually run?" without re-executing
 * anything — the whole purpose of durable replication.
 */
export function replicatedForMission(stateDir: string, missionId: string): ReplicatedTerminalRecord[] {
  return readReplicatedTerminals(stateDir).filter((record) => record.missionId === missionId);
}
