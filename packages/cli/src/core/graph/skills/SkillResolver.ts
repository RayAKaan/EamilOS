/**
 * Skill resolution — turn pinned bindings into a delivery package, or refuse.
 *
 * ## The rule that makes this a feature rather than a formality
 *
 * A required skill that cannot be resolved blocks the attempt. Not "warns", not "omits the skill and continues":
 * blocks. If a node's methodology is required and unavailable, running the node anyway would execute work under
 * different instructions while reporting that the methodology was applied — which is worse than not running.
 *
 * ## Why resolution is separate from prompt construction
 *
 * `buildCollaborativePrompt` composes mission context for collaborative roles. That is one consumer of skills, not
 * the authority over them. Resolution has to work identically for a sequential node, a parallel branch, a
 * competitive candidate and a future loop stage, so it lives here and any prompt builder *consumes* it.
 */
import { SkillStore } from './SkillStore.js';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { deriveSkillRevisionId, SkillError, sha256Hex, type SkillId, type SkillRevisionId } from './types.js';
import type { SkillBinding } from '../types.js';

export interface ResolvedSkill {
  readonly skillId: SkillId;
  readonly revision: SkillRevisionId;
  readonly displayName: string;
  readonly activation: 'required' | 'optional';
  readonly order: number;
  /** SKILL.md content, digest-verified on read. */
  readonly instructions: string;
  /** Package-relative resource paths, so a prompt can reference them without inlining megabytes. */
  readonly resources: readonly string[];
  /** Script paths present in the package. Listed, never executed by resolution. */
  readonly scripts: readonly string[];
  readonly digest: string;
  /** Where the content can be materialized for the attempt. */
  readonly stagingRootHint: string;
}

export interface SkillResolutionSuccess {
  readonly ok: true;
  readonly skills: readonly ResolvedSkill[];
  /** Non-fatal issues: an optional skill that failed, for instance. */
  readonly warnings: readonly string[];
}

export interface SkillResolutionFailure {
  readonly ok: false;
  readonly code: string;
  readonly reason: string;
  readonly detail: readonly string[];
}

export type SkillResolution = SkillResolutionSuccess | SkillResolutionFailure;

/**
 * Resolve every binding for one attempt.
 *
 * Optional skills that fail are reported and excluded. Required skills that fail abort the whole resolution with
 * an actionable reason — the caller must not launch.
 */
export function resolveSkills(
  bindings: readonly SkillBinding[],
  store: SkillStore,
): SkillResolution {
  const resolved: ResolvedSkill[] = [];
  const warnings: string[] = [];
  const blocking: string[] = [];

  const ordered = [...bindings].sort((a, b) => a.order - b.order);

  for (const binding of ordered) {
    try {
      if (binding.revision === undefined || binding.revision.trim().length === 0) {
        throw new SkillError(`skill ${binding.skillId} has no pinned revision`, 'unpinned');
      }
      const record = store.getSkill(binding.skillId);
      if (record === undefined) {
        throw new SkillError(`skill ${binding.skillId} is not in the library`, 'not_found');
      }
      const revision = store.getRevision(binding.revision);
      if (revision.skillId !== binding.skillId) {
        throw new SkillError(
          `revision ${binding.revision} belongs to ${revision.skillId}, not ${binding.skillId}`,
          'revision_mismatch',
        );
      }
      // readEntry verifies the digest; a corrupt object throws rather than delivering altered instructions.
      const instructions = store.readEntry(binding.skillId, binding.revision);

      const resources = revision.files.filter((f) => f.role === 'resource').map((f) => f.path);
      const scripts = revision.files.filter((f) => f.role === 'script').map((f) => f.path);

      resolved.push({
        skillId: binding.skillId,
        revision: binding.revision,
        displayName: record.displayName,
        activation: binding.activation,
        order: binding.order,
        instructions,
        resources,
        scripts,
        digest: revision.digest,
        stagingRootHint: `skills/${binding.skillId}/${binding.revision}`,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (binding.activation === 'required') {
        blocking.push(`${binding.skillId}@${binding.revision.slice(0, 16)}…: ${message}`);
      } else {
        warnings.push(`optional skill ${binding.skillId} skipped: ${message}`);
      }
    }
  }

  if (blocking.length > 0) {
    return {
      ok: false,
      code: 'required_skill_unresolved',
      reason: `a required skill could not be resolved, so this node must not start`,
      detail: blocking,
    };
  }

  return { ok: true, skills: resolved, warnings };
}

export interface MaterializedSkillPackage {
  readonly root: string;
  readonly directories: Readonly<Record<string, string>>;
}

/**
 * Verify the complete pinned manifest and materialize the entry point plus non-executable supporting resources for
 * one attempt. Bundled scripts are integrity-checked but deliberately not copied into the execution-visible package.
 * The caller owns cleanup of the fresh per-attempt staging root.
 */
export function materializeSkillPackage(
  skills: readonly ResolvedSkill[],
  store: SkillStore,
): MaterializedSkillPackage {
  const root = mkdtempSync(join(tmpdir(), 'eamilos-skill-attempt-'));
  const directories: Record<string, string> = {};
  try {
    for (const skill of skills) {
      const revision = store.getRevision(skill.revision);
      if (revision.skillId !== skill.skillId || deriveSkillRevisionId(revision.files) !== revision.id) {
        throw new SkillError(`skill manifest identity mismatch for ${skill.skillId}@${skill.revision}`, 'revision_mismatch');
      }
      const expectedDigest = sha256Hex(revision.files.map((file) => `${file.path}:${file.digest}`).sort().join('\n'));
      if (expectedDigest !== revision.digest) throw new SkillError(`skill package manifest digest mismatch for ${skill.skillId}`, 'corrupt_content');
      if (revision.validation.ok !== true || new Set(revision.files.map((file) => file.path)).size !== revision.files.length) {
        throw new SkillError(`skill package manifest is invalid for ${skill.skillId}`, 'corrupt_content');
      }
      const entryFiles = revision.files.filter((file) => file.path === revision.entryPath && file.role === 'entry');
      if (entryFiles.length !== 1) throw new SkillError(`skill entry manifest is ambiguous for ${skill.skillId}`, 'corrupt_content');
      const skillRoot = join(root, skill.skillId, skill.revision);
      directories[`${skill.skillId}@${skill.revision}`] = skillRoot;
      for (const file of revision.files) {
        // Read every manifest entry to validate all object digests, including scripts that are intentionally omitted.
        const bytes = store.readFile(skill.skillId, skill.revision, file.path);
        if (bytes.byteLength !== file.bytes) throw new SkillError(`byte count mismatch for ${file.path}`, 'corrupt_content');
        if (sha256Hex(bytes) !== file.digest) throw new SkillError(`digest mismatch for ${file.path}`, 'corrupt_content');
        if (file.role === 'script') continue;
        if (isAbsolute(file.path) || file.path.split(/[\\/]/).includes('..')) {
          throw new SkillError(`unsafe package path '${file.path}'`, 'unsafe_path');
        }
        const destination = resolve(skillRoot, file.path);
        const rel = relative(skillRoot, destination);
        if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
          throw new SkillError(`package path escapes attempt root: '${file.path}'`, 'unsafe_path');
        }
        mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
        writeFileSync(destination, bytes, { mode: 0o600, flag: 'wx' });
      }
      if (store.readEntry(skill.skillId, skill.revision) !== skill.instructions) {
        throw new SkillError(`resolved instructions differ from the pinned entry for ${skill.skillId}`, 'corrupt_content');
      }
    }
    return { root, directories };
  } catch (error) {
    // Caller never receives a partial package; best-effort remove only the directory this function created.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Render resolved skills into the prompt section a harness receives.
 *
 * Deliberately textual and explicit about what is instruction versus reference. Resources are *named* rather than
 * inlined: a 4 MB asset must not be pasted into a prompt, and a node that needs it should read it from the staged
 * path the section names.
 */
export function renderSkillSection(skills: readonly ResolvedSkill[]): string {
  if (skills.length === 0) return '';
  const parts: string[] = [];
  parts.push('ASSIGNED SKILLS');
  parts.push('');
  parts.push('The following methodology was explicitly assigned to this task by the workflow author.');
  parts.push('Follow it. If it conflicts with repository rules or authorization, those constraints prevail.');
  for (const skill of skills) {
    parts.push('');
    parts.push(`--- skill: ${skill.displayName} (${skill.skillId} @ ${skill.revision.slice(0, 19)}…) ---`);
    parts.push(skill.instructions.trim());
    if (skill.resources.length > 0) {
      parts.push('');
      parts.push('Supporting resources in this skill package:');
      for (const path of skill.resources) parts.push(`  - ${path}`);
    }
    if (skill.scripts.length > 0) {
      parts.push('');
      parts.push('Scripts bundled with this skill (not materialized into the attempt and not authorized to run):');
      for (const path of skill.scripts) parts.push(`  - ${path}`);
    }
  }
  return parts.join('\n');
}

/** One-line-per-skill summary for status displays. Delivery is not adherence, and this makes the difference visible. */
export function describeDelivery(skills: readonly ResolvedSkill[]): string[] {
  return skills.map(
    (s) => `${s.displayName} @ ${s.revision.slice(0, 19)}… (${s.activation}, ${s.resources.length} resource(s), ${s.instructions.length} chars)`,
  );
}
