/**
 * Skill store — immutable content objects plus the skill/revision registry.
 *
 * ## Layout
 *
 * ```
 * skills/
 *   objects/<digest>/            content-addressed file blobs
 *   skills/<skillId>.json        the skill record and its revision list
 *   revisions/<srevId>.json      immutable revision manifests
 * ```
 *
 * Content objects are keyed by digest, so two skills that share a file store one copy. That is not a storage
 * optimisation so much as an integrity property: the object's name *is* the proof of its content, and a mismatch
 * on read is detectable rather than silent.
 *
 * ## Reference-safe deletion
 *
 * Removing a skill that a pinned graph revision references would break that graph's reproducibility. The store
 * therefore refuses, and names the referrers, rather than deleting and letting the failure surface later at
 * execution time when the cause is far from the act.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { statePath } from '../../stateRoot.js';
import {
  SkillError,
  sha256Hex,
  type SkillFile,
  type SkillId,
  type SkillRecord,
  type SkillRevision,
  type SkillRevisionId,
  type SkillMetadata,
  type SkillSource,
} from './types.js';
import type { ImportedSkill } from './SkillImporter.js';

export interface SkillStoreOptions {
  readonly root?: string;
}

export interface PublishResult {
  readonly skill: SkillRecord;
  readonly revision: SkillRevision;
  /** True when the content already existed and no new object was written. */
  readonly deduplicated: boolean;
}

function writeAtomic(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, content, 'utf8');
  renameSync(temp, path);
}

export class SkillStore {
  private readonly root: string;

  constructor(options: SkillStoreOptions = {}) {
    this.root = options.root ?? statePath('skills');
  }

  private objectsDir(): string {
    return join(this.root, 'objects');
  }
  private skillsDir(): string {
    return join(this.root, 'skills');
  }
  private revisionsDir(): string {
    return join(this.root, 'revisions');
  }

  private assertSkillId(id: string): void {
    if (!/^skill_[0-9a-fA-F-]{36}$/.test(id)) throw new SkillError(`unsafe skill id '${id}'`, 'unsafe_id');
  }
  private assertRevisionId(id: string): void {
    if (!/^srev_[0-9a-f]{64}$/.test(id)) throw new SkillError(`unsafe revision id '${id}'`, 'unsafe_id');
  }

  /**
   * Publish an import.
   *
   * Objects are written first and the revision manifest last, so a crash can leave unreferenced objects (harmless,
   * swept later) but never a revision that points at content that is not there.
   */
  publish(
    skillId: SkillId,
    imported: ImportedSkill,
    contents: Readonly<Record<string, Buffer>>,
    options: { displayName?: string; metadata?: Partial<SkillMetadata>; tags?: readonly string[] } = {},
  ): PublishResult {
    this.assertSkillId(skillId);
    // Every declared file must have content, and every content digest must match the manifest.
    for (const file of imported.files) {
      const content = contents[file.path];
      if (content === undefined) throw new SkillError(`missing content for ${file.path}`, 'incomplete_import');
      if (sha256Hex(content) !== file.digest) {
        throw new SkillError(`content for ${file.path} does not match its digest`, 'digest_mismatch');
      }
    }

    let deduplicated = true;
    for (const file of imported.files) {
      const objectPath = join(this.objectsDir(), file.digest);
      if (!existsSync(objectPath)) {
        deduplicated = false;
        mkdirSync(this.objectsDir(), { recursive: true });
        writeAtomic(objectPath, '');
        // Overwrite with the raw bytes: writeAtomic is for text, so write the buffer directly and atomically.
        const temp = `${objectPath}.tmp-${process.pid}`;
        writeFileSync(temp, contents[file.path]);
        renameSync(temp, objectPath);
      }
    }

    const existing = this.getSkill(skillId);
    const revision: SkillRevision = {
      id: imported.revisionId,
      skillId,
      digest: imported.digest,
      files: imported.files,
      entryPath: imported.entryPath,
      metadata: { ...imported.metadata, ...(options.metadata ?? {}) },
      source: imported.source,
      importedAt: imported.source.importedAt,
      validation: { ok: true, checks: imported.checks },
    };

    if (!existsSync(join(this.revisionsDir(), `${revision.id}.json`))) {
      writeAtomic(join(this.revisionsDir(), `${revision.id}.json`), JSON.stringify(revision, null, 2));
    }

    const revisions = existing === undefined
      ? [revision.id]
      : Array.from(new Set([...existing.revisions, revision.id]));

    const record: SkillRecord = {
      id: skillId,
      displayName: options.displayName ?? existing?.displayName ?? revision.metadata.name,
      description: existing?.description ?? revision.metadata.description,
      sourceType: imported.source.type,
      createdAt: existing?.createdAt ?? imported.source.importedAt,
      revisions,
      currentRevision: revision.id,
      // Tags come from the skill's own front matter when the caller does not override them, so searching by a
      // tag the author declared actually finds the skill.
      tags: options.tags === undefined ? (existing?.tags?.length ? existing.tags : [...(revision.metadata.tags ?? [])]) : [...options.tags],
    };
    writeAtomic(join(this.skillsDir(), `${skillId}.json`), JSON.stringify(record, null, 2));

    return { skill: record, revision, deduplicated };
  }

  /**
   * Read one file of a revision, verifying its digest on the way out.
   *
   * A stored object that no longer matches its digest is refused rather than returned. Silent corruption of a
   * skill's instructions would mean a node executing methodology the user never approved.
   */
  readFile(skillId: SkillId, revisionId: SkillRevisionId, path: string): Buffer {
    const revision = this.getRevision(revisionId);
    const file = revision.files.find((f) => f.path === path);
    if (file === undefined) throw new SkillError(`revision ${revisionId} has no file '${path}'`, 'missing_file');
    const objectPath = join(this.objectsDir(), file.digest);
    if (!existsSync(objectPath)) {
      throw new SkillError(`content object ${file.digest} for '${path}' is missing`, 'corrupt_content');
    }
    const content = readFileSync(objectPath);
    if (sha256Hex(content) !== file.digest) {
      throw new SkillError(`content object for '${path}' failed its integrity check`, 'corrupt_content');
    }
    return content;
  }

  /** Read the entry point (SKILL.md) of a revision. This is what gets delivered to a harness. */
  readEntry(skillId: SkillId, revisionId: SkillRevisionId): string {
    const revision = this.getRevision(revisionId);
    return this.readFile(skillId, revisionId, revision.entryPath).toString('utf8');
  }

  getSkill(id: SkillId): SkillRecord | undefined {
    this.assertSkillId(id);
    const path = join(this.skillsDir(), `${id}.json`);
    if (!existsSync(path)) return undefined;
    return JSON.parse(readFileSync(path, 'utf8')) as SkillRecord;
  }

  requireSkill(id: SkillId): SkillRecord {
    const record = this.getSkill(id);
    if (record === undefined) throw new SkillError(`unknown skill '${id}'`, 'not_found');
    return record;
  }

  getRevision(id: SkillRevisionId): SkillRevision {
    this.assertRevisionId(id);
    const path = join(this.revisionsDir(), `${id}.json`);
    if (!existsSync(path)) throw new SkillError(`skill revision not found: ${id}`, 'revision_not_found');
    return JSON.parse(readFileSync(path, 'utf8')) as SkillRevision;
  }

  hasRevision(id: SkillRevisionId): boolean {
    return /^srev_[0-9a-f]{64}$/.test(id) && existsSync(join(this.revisionsDir(), `${id}.json`));
  }

  listSkills(): SkillRecord[] {
    if (!existsSync(this.skillsDir())) return [];
    return readdirSync(this.skillsDir())
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try {
          return JSON.parse(readFileSync(join(this.skillsDir(), f), 'utf8')) as SkillRecord;
        } catch {
          return undefined;
        }
      })
      .filter((s): s is SkillRecord => s !== undefined)
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  /**
   * Ordinary metadata search. No embeddings, no inference: a user with hundreds of skills must not pay a model
   * invocation to open their own library (MD-008 §28).
   */
  search(query: string): SkillRecord[] {
    const needle = query.trim().toLowerCase();
    if (needle.length === 0) return this.listSkills();
    return this.listSkills().filter((skill) => {
      if (skill.displayName.toLowerCase().includes(needle)) return true;
      if (skill.description.toLowerCase().includes(needle)) return true;
      if (skill.tags.some((tag) => tag.toLowerCase().includes(needle))) return true;
      return skill.revisions.some((revId) => {
        const rev = this.getRevision(revId);
        return rev.metadata.name.toLowerCase().includes(needle);
      });
    });
  }

  /** Adopt a new current revision without touching any revision a graph has pinned. */
  adoptRevision(skillId: SkillId, revisionId: SkillRevisionId): SkillRecord {
    const record = this.requireSkill(skillId);
    this.getRevision(revisionId); // throws if absent
    const updated: SkillRecord = { ...record, currentRevision: revisionId, revisions: Array.from(new Set([...record.revisions, revisionId])) };
    writeAtomic(join(this.skillsDir(), `${skillId}.json`), JSON.stringify(updated, null, 2));
    return updated;
  }

  /**
   * Delete a skill, refusing if any revision is referenced.
   *
   * `referencingRevisions` is supplied by the caller (the graph store's index) because the skill store must not
   * reach into the graph store — that would be a second dependency direction and a second source of truth about
   * what exists.
   */
  deleteSkill(skillId: SkillId, referencingRevisions: readonly string[] = []): void {
    this.requireSkill(skillId);
    if (referencingRevisions.length > 0) {
      throw new SkillError(
        `skill ${skillId} is referenced by ${referencingRevisions.length} graph revision(s): ${referencingRevisions.slice(0, 5).join(', ')}`,
        'referenced',
      );
    }
    rmSync(join(this.skillsDir(), `${skillId}.json`));
  }

  /** Remove content objects no revision references. Safe to run; never removes a referenced object. */
  sweepObjects(): number {
    if (!existsSync(this.objectsDir())) return 0;
    const referenced = new Set<string>();
    if (existsSync(this.revisionsDir())) {
      for (const f of readdirSync(this.revisionsDir()).filter((x) => x.endsWith('.json'))) {
        const revision = JSON.parse(readFileSync(join(this.revisionsDir(), f), 'utf8')) as SkillRevision;
        for (const file of revision.files) referenced.add(file.digest);
      }
    }
    let removed = 0;
    for (const object of readdirSync(this.objectsDir())) {
      if (!referenced.has(object)) {
        rmSync(join(this.objectsDir(), object), { force: true });
        removed += 1;
      }
    }
    return removed;
  }

  root_(): string {
    return this.root;
  }
}

export type { SkillFile };
