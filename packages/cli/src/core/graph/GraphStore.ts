/**
 * Durable storage for authored graphs and pinned revisions.
 *
 * ## What this store is, and is not
 *
 * It holds *intent*: the graph document a user edits and the immutable revisions they publish. It holds no
 * execution state. Whether a node ran, what it produced and whether it was verified are facts the mission runtime
 * owns; this store must never be able to contradict them (MD-008 §8). A graph execution record references a
 * revision id and a mission id, and everything else is read from the mission.
 *
 * ## Why atomic writes
 *
 * A crash mid-write must not leave a half-written graph that later fails to parse. Every write goes to a temp file
 * in the same directory and is renamed into place, which is atomic within a filesystem. `rename` is also what makes
 * a revision effectively immutable: publishing is a create, and an existing revision id is never overwritten
 * because identical content produces an identical id.
 */
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { statePath } from '../stateRoot.js';
import { validateGraph } from './GraphValidator.js';
import {
  createRevision,
  verifyRevisionIntegrity,
  type GraphDocument,
  type GraphId,
  type GraphRevision,
  type GraphRevisionId,
} from './types.js';

export class GraphStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GraphStoreError';
  }
}

function writeAtomic(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, content, 'utf8');
  renameSync(temp, path);
}

export interface GraphStoreOptions {
  /** Defaults to `statePath('graphs')`. Tests pass a temp directory. */
  readonly root?: string;
}

export class GraphStore {
  private readonly root: string;

  constructor(options: GraphStoreOptions = {}) {
    this.root = options.root ?? statePath('graphs');
  }

  private draftsDir(): string {
    return join(this.root, 'drafts');
  }

  private revisionsDir(): string {
    return join(this.root, 'revisions');
  }

  private draftPath(id: GraphId): string {
    // Graph ids are `graph_<uuid>`; the guard keeps a caller-supplied id from escaping the store directory.
    if (!/^graph_[0-9a-fA-F-]{36}$/.test(id)) {
      throw new GraphStoreError(`refusing unsafe graph id '${id}'`);
    }
    return join(this.draftsDir(), `${id}.json`);
  }

  private revisionPath(id: GraphRevisionId): string {
    if (!/^grev_[0-9a-f]{64}$/.test(id)) {
      throw new GraphStoreError(`refusing unsafe revision id '${id}'`);
    }
    return join(this.revisionsDir(), `${id}.json`);
  }

  saveDraft(document: GraphDocument): void {
    writeAtomic(this.draftPath(document.id), JSON.stringify(document, null, 2));
  }

  loadDraft(id: GraphId): GraphDocument | undefined {
    const path = this.draftPath(id);
    if (!existsSync(path)) return undefined;
    try {
      return JSON.parse(readFileSync(path, 'utf8')) as GraphDocument;
    } catch (error) {
      throw new GraphStoreError(`graph draft ${id} is unreadable: ${(error as Error).message}`);
    }
  }

  listDrafts(): GraphDocument[] {
    if (!existsSync(this.draftsDir())) return [];
    return readdirSync(this.draftsDir())
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try {
          return JSON.parse(readFileSync(join(this.draftsDir(), f), 'utf8')) as GraphDocument;
        } catch {
          return undefined;
        }
      })
      .filter((d): d is GraphDocument => d !== undefined);
  }

  deleteDraft(id: GraphId): boolean {
    const path = this.draftPath(id);
    if (!existsSync(path)) return false;
    rmSync(path);
    return true;
  }

  /**
   * Publish an immutable revision.
   *
   * Idempotent by content: publishing identical content twice is not an error and does not create a second record.
   * Publishing *different* content under an id that already exists cannot happen, because the id is derived from
   * the content — so there is no overwrite path to guard.
   */
  publish(document: GraphDocument, now: string = new Date().toISOString()): GraphRevision {
    const revision = createRevision(document, now);
    const path = this.revisionPath(revision.id);
    if (!existsSync(path)) {
      writeAtomic(path, JSON.stringify(revision, null, 2));
    }
    return revision;
  }

  /**
   * Load a pinned revision and verify its integrity.
   *
   * A revision that fails the digest check is refused rather than used. Recovery depends on this: the stored graph
   * must be provably the one that was pinned, or a resumed execution could continue under different semantics.
   */
  loadRevision(id: GraphRevisionId): GraphRevision {
    const path = this.revisionPath(id);
    if (!existsSync(path)) throw new GraphStoreError(`graph revision not found: ${id}`);
    const revision = JSON.parse(readFileSync(path, 'utf8')) as GraphRevision;
    if (!verifyRevisionIntegrity(revision)) {
      throw new GraphStoreError(
        `graph revision ${id} failed its integrity check; refusing to use it`,
      );
    }
    return revision;
  }

  hasRevision(id: GraphRevisionId): boolean {
    return existsSync(this.revisionPath(id));
  }

  /** Export only portable authored intent; execution records, machine paths and mutable drafts are excluded. */
  exportPortable(id: GraphRevisionId): string {
    const revision = this.loadRevision(id);
    return JSON.stringify({
      format: 'eamilos.workflow',
      formatVersion: 1,
      revisionId: revision.id,
      document: revision.document,
    }, null, 2);
  }

  /**
   * Import a portable workflow as a newly verified immutable revision. No execution state is imported.
   * Content identity is recomputed, then the same graph validator used by publication gates the import.
   */
  importPortable(serialized: string, now: string = new Date().toISOString()): GraphRevision {
    if (Buffer.byteLength(serialized, 'utf8') > 10 * 1024 * 1024) {
      throw new GraphStoreError('portable workflow exceeds the 10 MiB import limit');
    }
    let bundle: unknown;
    try {
      bundle = JSON.parse(serialized);
    } catch (error) {
      throw new GraphStoreError(`portable workflow is not valid JSON: ${(error as Error).message}`);
    }
    if (bundle === null || typeof bundle !== 'object' || Array.isArray(bundle)) {
      throw new GraphStoreError('portable workflow must be a JSON object');
    }
    const candidate = bundle as Record<string, unknown>;
    if (candidate.format !== 'eamilos.workflow' || candidate.formatVersion !== 1) {
      throw new GraphStoreError('unsupported portable workflow format or version');
    }
    if (typeof candidate.revisionId !== 'string' || candidate.document === null || typeof candidate.document !== 'object' || Array.isArray(candidate.document)) {
      throw new GraphStoreError('portable workflow must include a revisionId and graph document');
    }
    const document = candidate.document as GraphDocument;
    const revision = createRevision(document, now);
    if (revision.id !== candidate.revisionId) {
      throw new GraphStoreError(`portable workflow content does not match pinned revision ${candidate.revisionId}`);
    }
    const validation = validateGraph(revision.document);
    if (!validation.valid) {
      throw new GraphStoreError(`portable workflow failed validation: ${validation.diagnostics.filter((item) => item.severity === 'error').map((item) => `${item.code}: ${item.message}`).join('; ')}`);
    }
    this.publish(revision.document, now);
    return revision;
  }

  listRevisions(graphId?: GraphId): GraphRevision[] {
    if (!existsSync(this.revisionsDir())) return [];
    const all = readdirSync(this.revisionsDir())
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try {
          return JSON.parse(readFileSync(join(this.revisionsDir(), f), 'utf8')) as GraphRevision;
        } catch {
          return undefined;
        }
      })
      .filter((r): r is GraphRevision => r !== undefined);
    const filtered = graphId === undefined ? all : all.filter((r) => r.graphId === graphId);
    return filtered.sort((a, b) => a.pinnedAt.localeCompare(b.pinnedAt));
  }

  root_(): string {
    return this.root;
  }
}
