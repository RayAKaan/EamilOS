/**
 * CP-04/CP-05 — skill import, storage and the security refusals.
 *
 * The negative tests are the point. Every one of them constructs a package that a real user could plausibly hand
 * the tool, and asserts the import is refused rather than sanitised into something that looks fine.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importFolder, importMarkdownFile, IMPORT_LIMITS } from './SkillImporter.js';
import { SkillStore } from './SkillStore.js';
import { SkillError, assertSafeRelativePath, deriveSkillRevisionId, type SkillFile } from './types.js';

const NOW = '2026-12-10T00:00:00.000Z';

let dir: string;
let skillRoot: string;

function makeSkill(name = 'software-testing'): string {
  const root = join(dir, name);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, 'SKILL.md'),
    `---\nname: ${name}\ndescription: How to test software properly\ntags: [testing, quality]\n---\n\n# ${name}\n\nAlways run the tests before claiming done.\n`,
  );
  mkdirSync(join(root, 'references'), { recursive: true });
  writeFileSync(join(root, 'references', 'checklist.md'), '# Checklist\n- tests pass\n');
  mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(join(root, 'scripts', 'helper.sh'), '#!/bin/sh\necho hi\n', { mode: 0o755 });
  return root;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'skills-'));
  skillRoot = makeSkill();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function collectContents(skill: ReturnType<typeof importFolder>): Record<string, Buffer> {
  const contents: Record<string, Buffer> = {};
  for (const file of skill.files) {
    contents[file.path] = readFileSync(join(skill.source.locator, file.path));
  }
  return contents;
}

describe('S-01 — import a valid local skill folder', () => {
  it('imports a standard package and preserves its resources', () => {
    const skill = importFolder({ locator: skillRoot, importedAt: NOW });
    expect(skill.entryPath).toBe('SKILL.md');
    const paths = skill.files.map((f) => f.path).sort();
    expect(paths).toEqual(['SKILL.md', 'references/checklist.md', 'scripts/helper.sh']);
  });

  it('parses standard front matter metadata', () => {
    const skill = importFolder({ locator: skillRoot, importedAt: NOW });
    expect(skill.metadata.name).toBe('software-testing');
    expect(skill.metadata.description).toContain('test software');
    expect(skill.metadata.tags).toEqual(['testing', 'quality']);
    expect(skill.metadata.synthesized).toBe(false);
  });

  it('classifies scripts as scripts but does not execute them', () => {
    const skill = importFolder({ locator: skillRoot, importedAt: NOW });
    const script = skill.files.find((f) => f.path === 'scripts/helper.sh');
    expect(script?.role).toBe('script');
    // Windows has no POSIX executable bit; the role is still classified as a script.
    expect(script?.executable).toBe(process.platform === 'win32' ? false : true);
    // Import must not have run anything; the file is still just a file.
    expect(readFileSync(join(skillRoot, 'scripts', 'helper.sh'), 'utf8')).toContain('echo hi');
  });

  it('does not modify the original folder', () => {
    const before = readFileSync(join(skillRoot, 'SKILL.md'), 'utf8');
    importFolder({ locator: skillRoot, importedAt: NOW });
    expect(readFileSync(join(skillRoot, 'SKILL.md'), 'utf8')).toBe(before);
  });

  it('refuses a folder with no SKILL.md', () => {
    const empty = join(dir, 'empty');
    mkdirSync(empty);
    writeFileSync(join(empty, 'README.md'), '# nothing');
    expect(() => importFolder({ locator: empty, importedAt: NOW })).toThrow(/no SKILL.md/);
  });

  it('reports the source locator so provenance is preserved', () => {
    const skill = importFolder({ locator: skillRoot, importedAt: NOW });
    expect(skill.source.type).toBe('local_folder');
    expect(skill.source.locator).toBe(skillRoot);
    expect(skill.source.importedAt).toBe(NOW);
  });
});

describe('S-02 — import standalone Markdown instructions', () => {
  it('imports a bare Markdown file and synthesizes metadata without changing the original', () => {
    const path = join(dir, 'my-notes.md');
    writeFileSync(path, '# My notes\n\nDo the thing carefully.\n');
    const original = readFileSync(path, 'utf8');

    const skill = importMarkdownFile({ path, importedAt: NOW });
    expect(skill.metadata.synthesized).toBe(true);
    expect(skill.metadata.name).toBe('my-notes');
    expect(skill.files).toHaveLength(1);
    expect(readFileSync(path, 'utf8')).toBe(original);
  });

  it('preserves existing front matter when the Markdown already has it', () => {
    const path = join(dir, 'with-meta.md');
    writeFileSync(path, '---\nname: careful-review\ndescription: review well\n---\n\nbody\n');
    const skill = importMarkdownFile({ path, importedAt: NOW });
    expect(skill.metadata.synthesized).toBe(false);
    expect(skill.metadata.name).toBe('careful-review');
  });
});

describe('S-13 — reject unsafe imports and paths', () => {
  it('refuses a symbolic link inside the package', () => {
    const root = makeSkill('linked');
    if (process.platform === 'win32') {
      // File symlinks need Developer Mode or elevation on Windows; a directory junction is the
      // unprivileged equivalent and is still a reparse point that lstat reports as a symlink.
      const outside = join(root, 'outside');
      mkdirSync(outside);
      symlinkSync(outside, join(root, 'references', 'evil'), 'junction');
    } else {
      symlinkSync('/etc/passwd', join(root, 'references', 'evil.md'));
    }
    expect(() => importFolder({ locator: root, importedAt: NOW })).toThrow(/symbolic link/);
  });

  // Windows has no native FIFO: the `mkfifo` a Git-Bash/MSYS shell provides is an emulation that
  // Node's own lstat reports as an ordinary file, so the special-file guard is not observable
  // there. The POSIX jobs (Linux/macOS CI) exercise the guard with a real FIFO, and the symlink
  // test covers the "not a regular file" refusal on every platform.
  it.skipIf(process.platform === 'win32')('refuses a fifo or other special file', () => {
    const root = makeSkill('special');
    // A directory named like a file would be caught by traversal; a fifo is the realistic special file we can make.
    const { execSync } = require('node:child_process');
    try {
      execSync(`mkfifo ${JSON.stringify(join(root, 'pipe'))}`);
    } catch {
      return; // mkfifo unavailable in this environment; the guard is still exercised by the symlink test.
    }
    expect(() => importFolder({ locator: root, importedAt: NOW })).toThrow(/special file/);
  });

  it('refuses a path traversal segment', () => {
    expect(() => assertSafeRelativePath('../outside')).toThrow(SkillError);
    expect(() => assertSafeRelativePath('a/../../b')).toThrow(/traversal/);
  });

  it('refuses an absolute path', () => {
    expect(() => assertSafeRelativePath('/etc/passwd')).toThrow(/absolute/);
    expect(() => assertSafeRelativePath('C:\\Windows\\system32')).toThrow(/drive-qualified/);
  });

  it('refuses a case-insensitive path collision', (ctx) => {
    writeFileSync(join(dir, 'CaseProbe'), 'probe');
    if (existsSync(join(dir, 'caseprobe'))) {
      // The filesystem itself cannot hold both spellings, so the collision cannot be constructed here.
      ctx.skip();
      return;
    }
    const root = makeSkill('collision');
    writeFileSync(join(root, 'references', 'Checklist.md'), 'different file');
    expect(() => importFolder({ locator: root, importedAt: NOW })).toThrow(/case-insensitive/);
  });

  it('refuses a single file over the size limit before importing anything', () => {
    const root = makeSkill('huge');
    writeFileSync(join(root, 'references', 'big.bin'), Buffer.alloc(IMPORT_LIMITS.maxSingleFileBytes + 1024));
    expect(() => importFolder({ locator: root, importedAt: NOW })).toThrow(/over the/);
  });

  it('refuses too many files', () => {
    const root = makeSkill('many');
    for (let i = 0; i < IMPORT_LIMITS.maxFiles + 5; i += 1) {
      writeFileSync(join(root, 'references', `f${i}.md`), 'x');
    }
    expect(() => importFolder({ locator: root, importedAt: NOW })).toThrow(/exceeds/);
  });

  it('skips hidden directories with a note rather than silently including them', () => {
    const root = makeSkill('hidden');
    mkdirSync(join(root, '.git'), { recursive: true });
    writeFileSync(join(root, '.git', 'config'), 'x');
    const skill = importFolder({ locator: root, importedAt: NOW });
    expect(skill.files.some((f) => f.path.startsWith('.git'))).toBe(false);
    expect(skill.checks.some((c) => c.includes('skipped hidden directory'))).toBe(true);
  });
});

describe('S-05 — provenance and resource preservation', () => {
  it('revision id is derived from file content, so identical content yields an identical revision', () => {
    const a = importFolder({ locator: skillRoot, importedAt: NOW });
    const b = importFolder({ locator: skillRoot, importedAt: '2026-12-11T00:00:00.000Z' });
    expect(b.revisionId).toBe(a.revisionId);
  });

  it('changing one byte of content changes the revision id', () => {
    const before = importFolder({ locator: skillRoot, importedAt: NOW });
    writeFileSync(join(skillRoot, 'references', 'checklist.md'), '# Checklist\n- tests pass AND lint passes\n');
    const after = importFolder({ locator: skillRoot, importedAt: NOW });
    expect(after.revisionId).not.toBe(before.revisionId);
  });

  it('records a digest per file so integrity is checkable', () => {
    const skill = importFolder({ locator: skillRoot, importedAt: NOW });
    for (const file of skill.files) {
      expect(file.digest).toMatch(/^[0-9a-f]{64}$/);
      expect(file.bytes).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('CP-05 — skill store', () => {
  let store: SkillStore;
  let storeDir: string;
  const skillId = `skill_${'a1b2c3d4-e5f6-7890-abcd-ef1234567890'}`;

  beforeEach(() => {
    storeDir = mkdtempSync(join(tmpdir(), 'skillstore-'));
    store = new SkillStore({ root: storeDir });
  });
  afterEach(() => rmSync(storeDir, { recursive: true, force: true }));

  it('publishes an import and reads its entry point back intact', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    const result = store.publish(skillId, imported, collectContents(imported));
    expect(result.skill.id).toBe(skillId);
    expect(store.readEntry(skillId, result.revision.id)).toContain('Always run the tests');
  });

  it('exports and imports a complete portable revision with digest-preserved resources', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    const source = store.publish(skillId, imported, collectContents(imported));
    const target = new SkillStore({ root: join(storeDir, 'portable-target') });
    const exported = store.exportPortable(skillId, source.revision.id);
    expect(exported).not.toContain(skillRoot);
    const transferred = target.importPortable(exported);
    expect(transferred.revision.id).toBe(source.revision.id);
    expect(target.readEntry(skillId, source.revision.id)).toBe(store.readEntry(skillId, source.revision.id));
    expect(target.readFile(skillId, source.revision.id, 'references/checklist.md').toString()).toContain('tests pass');
    expect(target.readFile(skillId, source.revision.id, 'scripts/helper.sh').toString()).toContain('echo hi');
  });

  it('refuses tampered portable file bytes and traversal paths', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    const source = store.publish(skillId, imported, collectContents(imported));
    const bundle = JSON.parse(store.exportPortable(skillId, source.revision.id)) as { files: Array<Record<string, unknown>> };
    bundle.files[0] = { ...bundle.files[0], contentBase64: Buffer.from('tampered').toString('base64') };
    const target = new SkillStore({ root: join(storeDir, 'tamper-target') });
    expect(() => target.importPortable(JSON.stringify(bundle))).toThrow(/does not match its manifest/);
    const traversal = JSON.parse(store.exportPortable(skillId, source.revision.id)) as { files: Array<Record<string, unknown>> };
    traversal.files[0] = { ...traversal.files[0], path: '../escape' };
    expect(() => target.importPortable(JSON.stringify(traversal))).toThrow(/traversal/);
  });

  it('S-08 pins an immutable revision: re-publishing identical content reuses the object', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    const first = store.publish(skillId, imported, collectContents(imported));
    const second = store.publish(skillId, imported, collectContents(imported));
    expect(second.revision.id).toBe(first.revision.id);
    expect(second.deduplicated).toBe(true);
    expect(second.skill.revisions).toHaveLength(1);
  });

  it('a second revision is added without altering the first', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    const first = store.publish(skillId, imported, collectContents(imported));

    writeFileSync(join(skillRoot, 'SKILL.md'), '---\nname: software-testing\ndescription: v2\n---\n\nv2 instructions\n');
    const v2 = importFolder({ locator: skillRoot, importedAt: NOW });
    const second = store.publish(skillId, v2, collectContents(v2));

    expect(second.revision.id).not.toBe(first.revision.id);
    expect(second.skill.revisions).toHaveLength(2);
    // The first revision still reads exactly as it did.
    expect(store.readEntry(skillId, first.revision.id)).toContain('Always run the tests');
    expect(store.readEntry(skillId, second.revision.id)).toContain('v2 instructions');
  });

  it('adopts only revisions owned by the selected skill', () => {
    const importedA = importFolder({ locator: skillRoot, importedAt: NOW });
    const first = store.publish(skillId, importedA, collectContents(importedA));
    writeFileSync(join(skillRoot, 'SKILL.md'), '---\\nname: software-testing\\ndescription: v2\\n---\\n\\nupdated instructions\\n');
    const importedB = importFolder({ locator: skillRoot, importedAt: NOW });
    const second = store.publish(skillId, importedB, collectContents(importedB));
    expect(store.adoptRevision(skillId, first.revision.id).currentRevision).toBe(first.revision.id);
    const otherId = `skill_${'b1b2c3d4-e5f6-7890-abcd-ef1234567890'}`;
    writeFileSync(join(skillRoot, 'SKILL.md'), '---\\nname: other\\ndescription: independent\\n---\\n\\nindependent content\\n');
    const importedOther = importFolder({ locator: skillRoot, importedAt: NOW });
    store.publish(otherId, importedOther, collectContents(importedOther));
    expect(() => store.adoptRevision(skillId, store.requireSkill(otherId).currentRevision)).toThrow(/belongs to/);
    expect(() => store.readEntry(skillId, store.requireSkill(otherId).currentRevision)).toThrow(/belongs to/);
    expect(store.requireSkill(skillId).currentRevision).toBe(first.revision.id);
    expect(second.revision.id).not.toBe(first.revision.id);
  });

  it('refuses to publish content whose digest does not match the manifest', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    const contents = collectContents(imported);
    contents['SKILL.md'] = Buffer.from('tampered');
    expect(() => store.publish(skillId, imported, contents)).toThrow(/does not match its digest/);
  });

  it('refuses to read a revision whose stored object was corrupted', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    const result = store.publish(skillId, imported, collectContents(imported));
    const entryDigest = result.revision.files.find((f) => f.path === 'SKILL.md')!.digest;
    writeFileSync(join(storeDir, 'objects', entryDigest), 'corrupted content');
    expect(() => store.readEntry(skillId, result.revision.id)).toThrow(/integrity check/);
  });

  it('searches by name, description and tags without any inference', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    store.publish(skillId, imported, collectContents(imported));
    expect(store.search('software')).toHaveLength(1);
    expect(store.search('quality')).toHaveLength(1); // tag
    expect(store.search('testing')).toHaveLength(1);
    expect(store.search('nonexistent')).toHaveLength(0);
    expect(store.search('')).toHaveLength(1); // empty query lists all
  });

  it('refuses to delete a skill that a graph revision references, and names the referrer', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    store.publish(skillId, imported, collectContents(imported));
    expect(() => store.deleteSkill(skillId, ['grev_abc123'])).toThrow(/referenced by 1 graph revision/);
    expect(store.getSkill(skillId)).toBeDefined();
  });

  it('allows deletion when nothing references it', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    store.publish(skillId, imported, collectContents(imported));
    store.deleteSkill(skillId);
    expect(store.getSkill(skillId)).toBeUndefined();
  });

  it('sweeps only unreferenced content objects', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    store.publish(skillId, imported, collectContents(imported));
    // A stray object that no revision mentions.
    writeFileSync(join(storeDir, 'objects', 'deadbeef'), 'orphan');
    const removed = store.sweepObjects();
    expect(removed).toBe(1);
    // The referenced entry still reads.
    expect(store.readEntry(skillId, store.requireSkill(skillId).currentRevision)).toContain('Always run');
  });

  it('refuses an unsafe skill id rather than escaping managed storage', () => {
    const imported = importFolder({ locator: skillRoot, importedAt: NOW });
    expect(() => store.publish('../../evil', imported, collectContents(imported))).toThrow(/unsafe skill id/);
  });
});
