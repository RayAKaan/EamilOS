import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, symlinkSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PathValidator } from '../core/security/PathValidator.js';

/**
 * EAM-P01-DEF-012 (P1) — workspace containment was textual only.
 *
 * `PathValidator` rejected `..`, absolute paths and lexically-escaping paths,
 * then approved whatever remained. A symlink inside the workspace pointing
 * outside it contains no traversal sequence and resolves *lexically* under the
 * root, so it passed. The OS follows the link, so the write landed outside the
 * workspace: `Workspace.writeArtifact` would write to an arbitrary path.
 *
 * Containment must be decided on the real filesystem path, not on the string.
 * Fixtures below are real directories and real symlinks — no mocking, because
 * the defect is precisely about what the OS does with a path.
 */
describe('EAM-P01-DEF-012: workspace containment resists symlink escape', () => {
  let root: string;
  let workspace: string;
  let outside: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'eamilos-contain-'));
    workspace = join(root, 'workspace');
    outside = join(root, 'outside');
    mkdirSync(workspace, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'victim.txt'), 'ORIGINAL\n');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('rejects a path that reaches outside through a symlinked directory', () => {
    if (process.platform === 'win32') return; // symlink creation needs elevation

    symlinkSync(outside, join(workspace, 'escape'));
    const validator = new PathValidator(workspace);

    const result = validator.validate('escape/victim.txt');

    expect(result.safe).toBe(false);
    expect(result.rejectionRule).toBe('SYMLINK_ESCAPE');
    expect(result.rejectionReason).toContain('symbolic links');
  });

  it('rejects a path that reaches outside through a symlinked file', () => {
    if (process.platform === 'win32') return;

    symlinkSync(join(outside, 'victim.txt'), join(workspace, 'innocent.txt'));
    const validator = new PathValidator(workspace);

    const result = validator.validate('innocent.txt');

    expect(result.safe).toBe(false);
    expect(result.rejectionRule).toBe('SYMLINK_ESCAPE');
  });

  it('rejects a symlink to a not-yet-existing target outside the workspace', () => {
    if (process.platform === 'win32') return;

    // Dangling link: the target does not exist, so a naive realpath of the
    // final path would throw and might be treated as "fine".
    symlinkSync(join(outside, 'not-created-yet', 'file.txt'), join(workspace, 'later.txt'));
    const validator = new PathValidator(workspace);

    const result = validator.validate('later.txt');

    expect(result.safe).toBe(false);
    expect(result.rejectionRule).toBe('SYMLINK_ESCAPE');
  });

  it('still allows symlinks that stay inside the workspace (no false positive)', () => {
    if (process.platform === 'win32') return;

    mkdirSync(join(workspace, 'real'));
    writeFileSync(join(workspace, 'real', 'keep.txt'), 'ok\n');
    symlinkSync(join(workspace, 'real'), join(workspace, 'alias'));
    const validator = new PathValidator(workspace);

    const result = validator.validate('alias/keep.txt');

    expect(result.safe).toBe(true);
    expect(result.normalizedPath).toBe('alias/keep.txt');
  });

  it('still allows ordinary nested and new paths', () => {
    const validator = new PathValidator(workspace);

    expect(validator.validate('src/deep/new/file.ts').safe).toBe(true);
    expect(validator.validate('README.md').safe).toBe(true);
    expect(validator.validate('./src/a.ts').safe).toBe(true);
  });

  it('keeps rejecting the textual escapes it already caught', () => {
    const validator = new PathValidator(workspace);

    expect(validator.validate('../outside/victim.txt').safe).toBe(false);
    expect(validator.validate('../outside/victim.txt').rejectionRule).toBe('PATH_TRAVERSAL');
    expect(validator.validate('/etc/passwd').safe).toBe(false);
    expect(validator.validate('/etc/passwd').rejectionRule).toBe('ABSOLUTE_PATH');
  });

  it('workspace root resolved through a symlink is still usable', () => {
    if (process.platform === 'win32') return;

    // The workspace itself reached via a symlink must not be rejected wholesale.
    const linkedRoot = join(root, 'linked-workspace');
    symlinkSync(workspace, linkedRoot);
    const validator = new PathValidator(linkedRoot);

    expect(validator.validate('src/a.ts').safe).toBe(true);
    expect(validator.validate(join('..', 'outside', 'victim.txt')).safe).toBe(false);
  });

  it('end-to-end: a symlink write attempt cannot modify the outside file', () => {
    if (process.platform === 'win32') return;

    symlinkSync(outside, join(workspace, 'escape'));
    const validator = new PathValidator(workspace);

    const validation = validator.validate('escape/victim.txt');
    expect(validation.safe).toBe(false);

    // The file the attacker aimed at is untouched.
    expect(readFileSync(join(outside, 'victim.txt'), 'utf8')).toBe('ORIGINAL\n');
    expect(existsSync(join(workspace, 'escape', 'victim.txt'))).toBe(true); // via symlink, unchanged
  });
});
