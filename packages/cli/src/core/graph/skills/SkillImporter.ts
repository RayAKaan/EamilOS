/**
 * Skill importer — inspect, validate and stage an immutable snapshot.
 *
 * ## Threat model
 *
 * An imported skill is untrusted content (MD-008 §36). It arrives as a directory the user pointed at, a Markdown
 * file, or a fetched repository. Every one of those can contain:
 *
 * - a path that escapes the package (`../../.ssh/id_rsa`),
 * - an absolute path (`/etc/passwd`),
 * - a symlink pointing outside the package,
 * - a fifo, device node or socket,
 * - ten thousand tiny files, or one enormous one,
 * - executable content that the user did not intend to run.
 *
 * None of those are executed here. The importer reads bytes, records digests, and refuses anything it cannot
 * account for. Scripts inside a package are stored and made available; *running* one requires the existing
 * command-execution authorization and is a separate, explicit act (§39).
 *
 * ## Why import is staged
 *
 * The snapshot is fully built and validated in a temp directory before a single managed object is published. An
 * import that fails at file 900 leaves nothing half-written that a later run could mistake for a complete revision.
 */
import { readdirSync, readFileSync, statSync, lstatSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';
import {
  SkillError,
  assertSafeRelativePath,
  deriveSkillRevisionId,
  sha256Hex,
  type SkillFile,
  type SkillMetadata,
  type SkillSource,
} from './types.js';

export const IMPORT_LIMITS = {
  maxFiles: 500,
  maxTotalBytes: 25 * 1024 * 1024,
  maxSingleFileBytes: 5 * 1024 * 1024,
  maxDepth: 8,
} as const;

export interface ImportedSkill {
  readonly files: readonly SkillFile[];
  readonly entryPath: string;
  readonly metadata: SkillMetadata;
  readonly source: SkillSource;
  readonly digest: string;
  readonly revisionId: string;
  readonly checks: readonly string[];
}

const ENTRY = 'SKILL.md';

/**
 * Strip YAML front matter from SKILL.md.
 *
 * Deliberately a small parser rather than a YAML dependency: front matter here is a flat set of `key: value` lines
 * with at most a bracketed list. Pulling in a full YAML engine to read five fields would add a parser attack surface
 * to the one code path that handles untrusted packages.
 */
function parseFrontMatter(content: string): { meta: Record<string, string | string[]>; body: string } {
  if (!content.startsWith('---')) return { meta: {}, body: content };
  const end = content.indexOf('\n---', 3);
  if (end === -1) return { meta: {}, body: content };
  const block = content.slice(3, end);
  const body = content.slice(end + 4).replace(/^\n/, '');
  const meta: Record<string, string | string[]> = {};
  for (const rawLine of block.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    if (value.startsWith('[') && value.endsWith(']')) {
      meta[key] = value
        .slice(1, -1)
        .split(',')
        .map((v) => v.trim().replace(/^['"]|['"]$/g, ''))
        .filter((v) => v.length > 0);
    } else {
      value = value.replace(/^['"]|['"]$/g, '');
      meta[key] = value;
    }
  }
  return { meta, body };
}

function metadataFrom(meta: Record<string, string | string[]>, fallbackName: string, synthesized: boolean): SkillMetadata {
  const str = (key: string): string | undefined => {
    const value = meta[key];
    return typeof value === 'string' ? value : undefined;
  };
  const list = (key: string): string[] | undefined => {
    const value = meta[key];
    return Array.isArray(value) ? value : undefined;
  };
  return {
    name: str('name') ?? fallbackName,
    description: str('description') ?? '',
    ...(list('tools') === undefined ? {} : { declaredTools: list('tools') }),
    ...(list('capabilities') === undefined ? {} : { declaredCapabilities: list('capabilities') }),
    ...(str('license') === undefined ? {} : { license: str('license') }),
    ...(list('tags') === undefined ? {} : { tags: list('tags') }),
    synthesized,
  };
}

/** A file whose content is a script the package could ask to run later. Recorded, never run here. */
function isScript(path: string): boolean {
  return /\.(sh|bash|zsh|ps1|bat|cmd|py|js|mjs|cjs|rb|pl|go|rs)$/i.test(path) || path.startsWith('scripts/');
}

interface WalkResult {
  readonly files: Array<{ absPath: string; relPath: string; executable: boolean }>;
  readonly notes: string[];
}

/**
 * Walk a package directory with every bound applied.
 *
 * Symlinks are refused rather than followed. A symlink inside a package can point anywhere, and following one would
 * make "the package" mean "whatever the author decided on the reader's machine".
 */
function walk(root: string): WalkResult {
  const files: WalkResult['files'] = [];
  const notes: string[] = [];
  let totalBytes = 0;

  const visit = (dir: string, depth: number): void => {
    if (depth > IMPORT_LIMITS.maxDepth) {
      throw new SkillError(`package nesting exceeds ${IMPORT_LIMITS.maxDepth} levels`, 'too_deep');
    }
    for (const name of readdirSync(dir)) {
      const absPath = join(dir, name);
      const relPath = relative(root, absPath).split(sep).join('/');
      assertSafeRelativePath(relPath);
      const stat = lstatSync(absPath);
      if (stat.isSymbolicLink()) {
        throw new SkillError(`symbolic link in skill package: ${relPath}`, 'unsafe_symlink');
      }
      if (stat.isDirectory()) {
        // Hidden directories are skipped with a note rather than silently: a `.git` folder is normal,
        // and the user should know it was not included.
        if (name.startsWith('.')) {
          notes.push(`skipped hidden directory: ${relPath}`);
          continue;
        }
        visit(absPath, depth + 1);
        continue;
      }
      if (!stat.isFile()) {
        throw new SkillError(`unsupported special file in skill package: ${relPath}`, 'special_file');
      }
      if (stat.size > IMPORT_LIMITS.maxSingleFileBytes) {
        throw new SkillError(
          `file ${relPath} is ${stat.size} bytes, over the ${IMPORT_LIMITS.maxSingleFileBytes} byte limit`,
          'file_too_large',
        );
      }
      totalBytes += stat.size;
      if (totalBytes > IMPORT_LIMITS.maxTotalBytes) {
        throw new SkillError(`package exceeds ${IMPORT_LIMITS.maxTotalBytes} bytes`, 'package_too_large');
      }
      if (files.length >= IMPORT_LIMITS.maxFiles) {
        throw new SkillError(`package exceeds ${IMPORT_LIMITS.maxFiles} files`, 'too_many_files');
      }
      const executable = (stat.mode & 0o111) !== 0;
      files.push({ absPath, relPath, executable });
    }
  };

  visit(root, 0);
  return { files, notes };
}

export interface ImportFolderOptions {
  readonly locator: string;
  readonly sourceRevision?: string;
  readonly relativePath?: string;
  readonly importedAt: string;
  readonly displayName?: string;
  /** Overrides the content root when the skill sits in a subdirectory of a repository checkout. */
  readonly subPath?: string;
}

/**
 * Import a skill package from a local directory.
 *
 * The original directory is only ever read. Nothing is moved, modified or deleted, which is a requirement in
 * MD-008 §23 and also the difference between a tool a user trusts with their own files and one they do not.
 */
export function importFolder(options: ImportFolderOptions): ImportedSkill {
  const contentRoot = options.subPath === undefined ? options.locator : join(options.locator, options.subPath);
  let stat;
  try {
    stat = statSync(contentRoot);
  } catch {
    throw new SkillError(`skill folder not found: ${contentRoot}`, 'not_found');
  }
  if (!stat.isDirectory()) throw new SkillError(`not a directory: ${contentRoot}`, 'not_a_directory');

  const { files: walked, notes } = walk(contentRoot);
  const entry = walked.find((f) => f.relPath === ENTRY);
  if (entry === undefined) {
    throw new SkillError(
      `no ${ENTRY} at the root of ${contentRoot}; a standard skill package must contain one`,
      'missing_entry',
    );
  }

  const files: SkillFile[] = walked.map((f) => {
    const content = readFileSync(f.absPath);
    return {
      path: f.relPath,
      bytes: content.byteLength,
      digest: sha256Hex(content),
      role: f.relPath === ENTRY ? 'entry' : isScript(f.relPath) ? 'script' : 'resource',
      executable: f.executable,
    };
  });

  const entryContent = readFileSync(entry.absPath, 'utf8');
  const { meta } = parseFrontMatter(entryContent);
  const metadata = metadataFrom(meta, options.displayName ?? 'unnamed skill', Object.keys(meta).length === 0);

  // Case-insensitive collisions are a real hazard on macOS and Windows and produce two different files with one
  // visible name. Refuse rather than pick one.
  const seen = new Map<string, string>();
  for (const f of files) {
    const key = f.path.toLowerCase();
    const previous = seen.get(key);
    if (previous !== undefined && previous !== f.path) {
      throw new SkillError(`case-insensitive path collision: '${previous}' and '${f.path}'`, 'path_collision');
    }
    seen.set(key, f.path);
  }

  const source: SkillSource = {
    type: 'local_folder',
    locator: options.locator,
    ...(options.relativePath === undefined ? {} : { relativePath: options.relativePath }),
    ...(options.sourceRevision === undefined ? {} : { sourceRevision: options.sourceRevision }),
    importedAt: options.importedAt,
  };

  const checks = [
    'no_absolute_paths',
    'no_path_traversal',
    'no_symlinks',
    'no_special_files',
    'within_size_limits',
    'no_case_collisions',
    `entry:${ENTRY}`,
    ...notes,
  ];

  return {
    files,
    entryPath: ENTRY,
    metadata,
    source,
    digest: sha256Hex(files.map((f) => `${f.path}:${f.digest}`).sort().join('\n')),
    revisionId: deriveSkillRevisionId(files),
    checks,
  };
}

/**
 * Import a standalone Markdown instruction file.
 *
 * The user's bytes are preserved exactly — we never rewrite their file to add our metadata. Metadata is generated
 * in a sidecar and the skill is classified as instruction-only, because a bare Markdown file has no supporting
 * resources and pretending otherwise would create a skill that references files that do not exist.
 */
export function importMarkdownFile(options: {
  readonly path: string;
  readonly importedAt: string;
  readonly displayName?: string;
}): ImportedSkill {
  const content = readFileSync(options.path);
  if (content.byteLength > IMPORT_LIMITS.maxSingleFileBytes) {
    throw new SkillError(
      `markdown file is ${content.byteLength} bytes, over the ${IMPORT_LIMITS.maxSingleFileBytes} byte limit`,
      'file_too_large',
    );
  }
  const text = content.toString('utf8');
  const { meta, body } = parseFrontMatter(text);
  const fallback = options.displayName ?? basenameWithoutExtension(options.path);
  const synthesized = Object.keys(meta).length === 0;

  // If the file's front matter is absent we synthesize it in the snapshot. The *original* file is untouched.
  const entryContent = synthesized
    ? `---\nname: ${fallback.replace(/\n/g, ' ')}\ndescription: Imported Markdown instructions\n---\n\n${body}`
    : text;

  const digest = sha256Hex(entryContent);
  const files: SkillFile[] = [
    { path: ENTRY, bytes: Buffer.byteLength(entryContent), digest, role: 'entry', executable: false },
  ];

  return {
    files,
    entryPath: ENTRY,
    metadata: metadataFrom(meta, fallback, synthesized),
    source: { type: 'markdown_file', locator: options.path, importedAt: options.importedAt },
    digest: sha256Hex(`${ENTRY}:${digest}`),
    revisionId: deriveSkillRevisionId(files),
    checks: ['single_file', 'within_size_limits', synthesized ? 'metadata_synthesized' : 'metadata_present'],
  };
}

function basenameWithoutExtension(path: string): string {
  const base = path.split(/[/\\]/).pop() ?? path;
  return base.replace(/\.[^.]+$/, '');
}

/** Materialize an imported skill into a staging directory. Used by tests and by the store's publish step. */
export function stageImport(skill: ImportedSkill, contents: Readonly<Record<string, Buffer>>): string {
  const staging = mkdtempSync(join(tmpdir(), 'skill-stage-'));
  try {
    for (const file of skill.files) {
      const target = join(staging, file.path);
      // Defense in depth: the path was validated at import, and is validated again before any write.
      assertSafeRelativePath(file.path);
      mkdirSync(join(target, '..'), { recursive: true });
      const content = contents[file.path];
      if (content === undefined) throw new SkillError(`missing staged content for ${file.path}`, 'staging_gap');
      if (sha256Hex(content) !== file.digest) {
        throw new SkillError(`content digest mismatch staging ${file.path}`, 'digest_mismatch');
      }
      writeFileSync(target, content);
    }
    return staging;
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}
