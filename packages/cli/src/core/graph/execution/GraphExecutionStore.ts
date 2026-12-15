/**
 * Durable graph execution identity.
 *
 * ## Why this record exists at all
 *
 * A graph execution is the join between an immutable intent (the pinned revision) and a mutable run (the mission).
 * Every question recovery has to answer — which revision was running, which tasks belong to it, which skills were
 * pinned, which branch was taken — is answerable only if those facts were written down *before* execution began.
 * Anything reconstructed afterwards is a guess.
 *
 * ## What it deliberately does not hold
 *
 * No node status, no exit codes, no verification results. Those are the mission runtime's facts. This record holds
 * the mapping and the pins; it must never be able to contradict the mission (MD-008 §8, §53). A projection reads
 * `mission.tasks` for state and joins it through `nodeToTask`.
 */
import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, readdirSync, rmSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { statePath } from '../../stateRoot.js';

export type GraphExecutionState =
  | 'ACCEPTED'
  | 'RUNNING'
  | 'WAITING'
  | 'BLOCKED'
  | 'FAILED'
  | 'CANCELLED'
  | 'VERIFIED_COMPLETE';

export interface BranchDecision {
  readonly conditionNodeId: string;
  readonly conditionTaskId: string;
  readonly expression: string;
  readonly selected: boolean;
  readonly selectedPort: 'true' | 'false';
  readonly sourceTaskIds: readonly string[];
  readonly sourceDigest: string;
  readonly evaluatedAt: string;
}

export interface SkillPin {
  readonly nodeId: string;
  readonly skillId: string;
  readonly revision: string;
  readonly activation: 'required' | 'optional';
}

export interface AuthorizedCommandInvocation {
  readonly nodeId: string;
  readonly executable: string;
  readonly argumentFingerprint: string;
}

export interface ExpansionInstance {
  readonly runtimeNodeId: string;
  readonly taskId: string;
  readonly itemKey: string;
  readonly item: unknown;
  readonly objective: string;
}

export interface ExpansionRecord {
  readonly fanoutNodeId: string;
  readonly parentTaskId: string;
  readonly sourceNodeId: string;
  readonly sourcePort: string;
  readonly collectionFingerprint: string;
  readonly maxItems: number;
  readonly maxConcurrency: number;
  readonly instances: readonly ExpansionInstance[];
  readonly createdAt: string;
}

export interface GraphExecutionRecord {
  readonly id: string;
  readonly graphId: string;
  readonly revisionId: string;
  /** Fingerprint of the compiled plan, so a recompile that would differ is detectable. */
  readonly planFingerprint: string;
  /** Canonical caller request identity bound to the idempotency key. */
  readonly requestFingerprint: string;
  readonly inputs: Readonly<Record<string, unknown>>;
  /** Explicit caller grants bound to the idempotent request; never inferred from graph configuration. */
  readonly permissions?: readonly string[];
  /** Exact node/executable/argument pins authorized by the caller's executable-level consent. */
  readonly authorizedCommandInvocations?: readonly AuthorizedCommandInvocation[];
  readonly expansions?: readonly ExpansionRecord[];
  readonly missionId: string;
  readonly parentExecutionId?: string;
  readonly invocationNodeId?: string;
  readonly nodeToTask: Readonly<Record<string, string>>;
  readonly taskToNode: Readonly<Record<string, string>>;
  readonly skillPins: readonly SkillPin[];
  readonly branchDecisions: readonly BranchDecision[];
  /** Explicit wait-node continuation decisions; authoritative and append-only across process restarts. */
  readonly resumedNodeIds?: readonly string[];
  /** First-observed, immutable time gates, persisted so restarts cannot reset the delay. */
  readonly waitDeadlines?: Readonly<Record<string, string>>;
  readonly resourcePolicy?: Readonly<Record<string, unknown>>;
  readonly approvalRequired: boolean;
  readonly createdAt: string;
  updatedAt: string;
  state: GraphExecutionState;
  /** Why it is in its current state, in the words of the authority that decided it. */
  reason?: string;
  /**
   * Idempotency: the key a caller supplied. Two starts with the same key must resolve to the same execution, and
   * two genuinely different requests must not be collapsed. Both directions matter and only the key distinguishes
   * them.
   */
  readonly idempotencyKey?: string;
}

export class GraphExecutionStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GraphExecutionStoreError';
  }
}

function writeAtomic(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, content, 'utf8');
  renameSync(temp, path);
}

export class GraphExecutionStore {
  private readonly root: string;

  constructor(options: { root?: string } = {}) {
    this.root = options.root ?? statePath('graph-executions');
  }

  private path(id: string): string {
    if (!/^gexec_[0-9a-fA-F-]{36}$/.test(id)) {
      throw new GraphExecutionStoreError(`refusing unsafe graph execution id '${id}'`);
    }
    return join(this.root, `${id}.json`);
  }

  save(record: GraphExecutionRecord): void {
    writeAtomic(this.path(record.id), JSON.stringify(record, null, 2));
  }

  get(id: string): GraphExecutionRecord | undefined {
    const path = this.path(id);
    if (!existsSync(path)) return undefined;
    return JSON.parse(readFileSync(path, 'utf8')) as GraphExecutionRecord;
  }

  require(id: string): GraphExecutionRecord {
    const record = this.get(id);
    if (record === undefined) throw new GraphExecutionStoreError(`graph execution not found: ${id}`);
    return record;
  }

  /**
   * Cross-process exclusive lock for an idempotency identity. A dead owner is reclaimed only when the OS confirms
   * ESRCH; permission errors and malformed locks remain blocking rather than being treated as stale.
   */
  acquireIdempotencyLock(key: string, waitMs = 30_000): () => void {
    mkdirSync(this.root, { recursive: true });
    const digest = createHash('sha256').update(key, 'utf8').digest('hex');
    const lockPath = join(this.root, `.start-${digest}.lock`);
    const token = randomUUID();
    const deadline = Date.now() + waitMs;
    const sleeper = new Int32Array(new SharedArrayBuffer(4));
    while (true) {
      try {
        const fd = openSync(lockPath, 'wx', 0o600);
        writeFileSync(fd, JSON.stringify({ token, pid: process.pid, createdAt: new Date().toISOString() }), 'utf8');
        return () => {
          try { closeSync(fd); } catch { /* already closed */ }
          try {
            const current = JSON.parse(readFileSync(lockPath, 'utf8')) as { token?: string };
            if (current.token === token) unlinkSync(lockPath);
          } catch { /* do not remove a lock we cannot prove we own */ }
        };
      } catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
        try {
          const current = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: number };
          if (!Number.isInteger(current.pid) || (current.pid ?? 0) <= 0) throw new Error('lock owner is unknown');
          try {
            process.kill(current.pid as number, 0);
          } catch (probe) {
            if (probe instanceof Error && 'code' in probe && probe.code === 'ESRCH') {
              unlinkSync(lockPath);
              continue;
            }
            throw new Error('lock owner liveness is unknown');
          }
        } catch {
          // A malformed or unreadable lock is not permission to create a concurrent start.
        }
        if (Date.now() >= deadline) throw new GraphExecutionStoreError(`timed out waiting for idempotency lock '${digest.slice(0, 12)}'`);
        Atomics.wait(sleeper, 0, 0, 10);
      }
    }
  }

  /** Look up by idempotency key. Returns the existing record so a repeated start cannot duplicate a mission. */
  findByIdempotencyKey(key: string): GraphExecutionRecord | undefined {
    return this.list().find((record) => record.idempotencyKey === key);
  }

  list(): GraphExecutionRecord[] {
    if (!existsSync(this.root)) return [];
    return readdirSync(this.root)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try {
          return JSON.parse(readFileSync(join(this.root, f), 'utf8')) as GraphExecutionRecord;
        } catch {
          return undefined;
        }
      })
      .filter((r): r is GraphExecutionRecord => r !== undefined)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  update(
    id: string,
    patch: Partial<Omit<GraphExecutionRecord, 'id' | 'graphId' | 'revisionId' | 'planFingerprint' | 'requestFingerprint' | 'inputs' | 'permissions' | 'missionId' | 'nodeToTask' | 'taskToNode' | 'skillPins' | 'branchDecisions' | 'idempotencyKey' | 'createdAt'>>,
  ): GraphExecutionRecord {
    const current = this.require(id);
    const next = { ...current, ...patch, id, updatedAt: new Date().toISOString() };
    writeAtomic(this.path(id), JSON.stringify(next, null, 2));
    return next;
  }

  appendExpansion(id: string, expansion: ExpansionRecord): GraphExecutionRecord {
    const current = this.require(id);
    const expansions = current.expansions ?? [];
    const prior = expansions.find((entry) => entry.fanoutNodeId === expansion.fanoutNodeId);
    if (prior) {
      if (prior.collectionFingerprint === expansion.collectionFingerprint
        && prior.maxItems === expansion.maxItems
        && prior.maxConcurrency === expansion.maxConcurrency
        && JSON.stringify(prior.instances) === JSON.stringify(expansion.instances)) return current;
      throw new GraphExecutionStoreError(`fan-out expansion for ${expansion.fanoutNodeId} conflicts with its durable record`);
    }
    const next = { ...current, expansions: [...expansions, expansion], updatedAt: new Date().toISOString() };
    writeAtomic(this.path(id), JSON.stringify(next, null, 2));
    return next;
  }

  appendBranchDecision(id: string, decision: BranchDecision): GraphExecutionRecord {
    const current = this.require(id);
    const prior = current.branchDecisions.find((entry) => entry.conditionNodeId === decision.conditionNodeId);
    if (prior !== undefined) {
      if (prior.expression === decision.expression && prior.selected === decision.selected && prior.sourceDigest === decision.sourceDigest) return current;
      throw new GraphExecutionStoreError(`conditional decision for node ${decision.conditionNodeId} conflicts with durable evidence`);
    }
    const next: GraphExecutionRecord = {
      ...current,
      branchDecisions: [...current.branchDecisions, decision],
      updatedAt: new Date().toISOString(),
    };
    writeAtomic(this.path(id), JSON.stringify(next, null, 2));
    return next;
  }

  setWaitDeadline(id: string, nodeId: string, delayMs: number, observedAt = Date.now()): GraphExecutionRecord {
    if (!nodeId.trim() || !Number.isInteger(delayMs) || delayMs < 0 || delayMs > 86_400_000) {
      throw new GraphExecutionStoreError('wait deadline requires a node id and an integer delay from 0 to 86400000 ms');
    }
    const current = this.require(id);
    const deadlines = current.waitDeadlines ?? {};
    const prior = deadlines[nodeId];
    if (prior !== undefined) return current;
    const deadline = new Date(observedAt + delayMs).toISOString();
    const next: GraphExecutionRecord = { ...current, waitDeadlines: { ...deadlines, [nodeId]: deadline }, updatedAt: new Date().toISOString() };
    writeAtomic(this.path(id), JSON.stringify(next, null, 2));
    return next;
  }

  appendResumeDecision(id: string, nodeId: string): GraphExecutionRecord {
    if (!nodeId.trim()) throw new GraphExecutionStoreError('resume node id is required');
    const current = this.require(id);
    const resumedNodeIds = current.resumedNodeIds ?? [];
    if (resumedNodeIds.includes(nodeId)) return current;
    const next: GraphExecutionRecord = {
      ...current,
      resumedNodeIds: [...resumedNodeIds, nodeId],
      updatedAt: new Date().toISOString(),
    };
    writeAtomic(this.path(id), JSON.stringify(next, null, 2));
    return next;
  }

  /** Remove an execution record whose mission was never created — used when start fails before committing. */
  discard(id: string): void {
    const path = this.path(id);
    if (existsSync(path)) rmSync(path);
  }

  root_(): string {
    return this.root;
  }
}
