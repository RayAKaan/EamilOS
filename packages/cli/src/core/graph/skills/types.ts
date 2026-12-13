/**
 * Skill subsystem — identity, revisions and the Agent Skills interchange format.
 *
 * ## Standard first, EamilOS second
 *
 * An imported skill is a directory containing `SKILL.md` plus optional resources, per the Agent Skills
 * specification. We preserve the user's content byte-for-byte and keep our own metadata *beside* it, so a skill
 * written for another harness can be imported without being rewritten. MD-008 §21 forbids forcing users into an
 * EamilOS-specific format, and the practical reason is that a format tax is a reason not to use the product.
 *
 * ## Identity is content, twice over
 *
 * - Skill identity (`skill_<uuid>`) is stable across revisions: it names *which skill this is*.
 * - Revision identity (`srev_<sha256 of the content manifest>`) is the exact bytes: it names *which version*.
 *
 * A graph pins a revision, never a skill id alone. That is what makes an update unable to change a running
 * execution, and what makes "did this execution really use revision A?" answerable rather than asserted.
 */
import { createHash } from 'node:crypto';

export type SkillId = string;
export type SkillRevisionId = string;

export type SkillSourceType = 'local_folder' | 'markdown_file' | 'github' | 'discovered' | 'custom';

export interface SkillSource {
  readonly type: SkillSourceType;
  /** Where it came from, for provenance. A path, a URL, or `custom`. */
  readonly locator: string;
  /** Repository-relative path within a GitHub source, when applicable. */
  readonly relativePath?: string;
  /** Commit or tag the content was read at, when the source has one. */
  readonly sourceRevision?: string;
  readonly importedAt: string;
}

/** One file inside a skill package, identified by content digest. */
export interface SkillFile {
  /** Package-relative POSIX path. Never absolute; never contains `..`. */
  readonly path: string;
  readonly bytes: number;
  readonly digest: string;
  /** `entry` is SKILL.md; everything else is support. */
  readonly role: 'entry' | 'resource' | 'script';
  readonly executable: boolean;
}

export interface SkillMetadata {
  /** Parsed from SKILL.md YAML front matter, or synthesized for a plain Markdown file. */
  readonly name: string;
  readonly description: string;
  /** Declared by the skill. Advisory: a claim, not a verified capability. */
  readonly declaredTools?: readonly string[];
  readonly declaredCapabilities?: readonly string[];
  readonly license?: string;
  readonly tags?: readonly string[];
  /** True when EamilOS generated the metadata because the file had none. */
  readonly synthesized: boolean;
}

export interface SkillRevision {
  readonly id: SkillRevisionId;
  readonly skillId: SkillId;
  readonly digest: string;
  readonly files: readonly SkillFile[];
  readonly entryPath: string;
  readonly metadata: SkillMetadata;
  readonly source: SkillSource;
  readonly importedAt: string;
  /** Result of the safety checks run at import. A revision that failed is never stored. */
  readonly validation: { readonly ok: boolean; readonly checks: readonly string[] };
}

export interface SkillRecord {
  readonly id: SkillId;
  readonly displayName: string;
  readonly description: string;
  readonly sourceType: SkillSourceType;
  readonly createdAt: string;
  readonly revisions: readonly SkillRevisionId[];
  /** The revision attached by default when a user picks this skill. */
  readonly currentRevision: SkillRevisionId;
  readonly tags: readonly string[];
}

export class SkillError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'SkillError';
  }
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Revision id derives from the sorted file manifest (path + content digest), not from import time or source.
 * Two identical imports from two places are the same revision — which is what lets content objects be reused and
 * makes "same content, same revision" true rather than aspirational.
 */
export function deriveSkillRevisionId(files: readonly SkillFile[]): SkillRevisionId {
  const manifest = [...files]
    .map((f) => `${f.path}\u0000${f.digest}`)
    .sort()
    .join('\n');
  return `srev_${sha256Hex(manifest)}`;
}

/**
 * Reject a package-relative path that could escape the package.
 *
 * This runs on every path from every adapter — local folder, Markdown, GitHub, discovered. Adapters are where
 * untrusted input enters, so the check lives at the boundary rather than in each adapter, where one omission would
 * be enough.
 */
export function assertSafeRelativePath(path: string): void {
  if (path.length === 0) throw new SkillError('empty path in skill package', 'unsafe_path');
  if (path.startsWith('/') || path.startsWith('\\')) {
    throw new SkillError(`absolute path in skill package: ${path}`, 'unsafe_path');
  }
  if (/^[A-Za-z]:/.test(path)) throw new SkillError(`drive-qualified path in skill package: ${path}`, 'unsafe_path');
  const segments = path.split(/[/\\]/);
  for (const segment of segments) {
    if (segment === '..') throw new SkillError(`path traversal in skill package: ${path}`, 'unsafe_path');
    if (segment === '' && segments.length > 1) {
      throw new SkillError(`empty path segment in skill package: ${path}`, 'unsafe_path');
    }
  }
}
