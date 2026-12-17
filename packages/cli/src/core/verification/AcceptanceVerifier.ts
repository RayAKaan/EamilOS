import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve, relative, sep } from 'node:path';
import { spawn } from 'node:child_process';

/**
 * EAM-P02 CP-03 / CP-09 — deterministic acceptance verification.
 *
 * Purpose: decide, independently of anything a harness says about itself, whether
 * a task's acceptance criteria are satisfied in the real workspace.
 *
 * Three-valued by design. A criterion that cannot be evaluated is `inconclusive`,
 * and inconclusive is never promoted to `passed`. That is the whole point: the
 * expensive failure mode in an agent system is a task marked complete because
 * nothing disproved it.
 *
 * Criteria grammar (explicit, small, and checked — not free-text guessing):
 *
 *   file_exists:<relative path>
 *   file_absent:<relative path>
 *   file_contains:<relative path>::<substring>
 *   file_not_contains:<relative path>::<substring>
 *   file_matches:<relative path>::<regex>
 *   dir_exists:<relative path>
 *   command_succeeds:<shell command>
 *
 * Anything else is inconclusive, with a reason saying the grammar was not
 * recognised. A bare sentence like "hello.txt exists" is therefore *not* silently
 * treated as satisfied — it fails loudly as inconclusive, which forces criteria to
 * be written in a form that can actually be verified.
 *
 * Path containment: every path argument is resolved against the workspace root and
 * rejected if it escapes. Verification must not become an arbitrary-read primitive.
 */

export type CriterionOutcome = 'passed' | 'failed' | 'inconclusive';

export interface CriterionResult {
  criterion: string;
  outcome: CriterionOutcome;
  detail: string;
  /** Milliseconds spent evaluating this criterion. */
  durationMs: number;
}

export interface VerificationSummary {
  /** True only when every criterion passed and at least one was evaluated. */
  passed: boolean;
  /** True when no criterion could be decided either way. */
  inconclusive: boolean;
  results: CriterionResult[];
  /** Populated when no criteria existed at all. */
  reason?: string;
}

export interface VerifyOptions {
  /** Wall-clock budget for a single `command_succeeds` criterion. */
  commandTimeoutMs?: number;
  /** Current process environment for command criteria. */
  env?: NodeJS.ProcessEnv;
}

const DEFAULT_COMMAND_TIMEOUT_MS = 15_000;

export class AcceptanceVerifier {
  /**
   * Verify every criterion. Order is preserved so reports read the way the task
   * was written.
   */
  async verify(
    criteria: readonly string[],
    workspaceRoot: string,
    options: VerifyOptions = {},
  ): Promise<VerificationSummary> {
    // An empty criteria list is not success. A task with no stated acceptance
    // requirements has nothing to verify, and saying "passed" would manufacture
    // confidence out of an absence.
    if (criteria.length === 0) {
      return {
        passed: false,
        inconclusive: true,
        results: [],
        reason:
          'No acceptance criteria were declared for this task, so completion cannot be verified.',
      };
    }

    const results: CriterionResult[] = [];
    for (const criterion of criteria) {
      results.push(await this.verifyOne(criterion, workspaceRoot, options));
    }

    const anyFailed = results.some((result) => result.outcome === 'failed');
    const anyInconclusive = results.some((result) => result.outcome === 'inconclusive');
    const allPassed = results.every((result) => result.outcome === 'passed');

    return {
      passed: allPassed && !anyFailed && !anyInconclusive,
      inconclusive: !anyFailed && anyInconclusive,
      results,
    };
  }

  private async verifyOne(
    criterion: string,
    workspaceRoot: string,
    options: VerifyOptions,
  ): Promise<CriterionResult> {
    const startedAt = Date.now();
    const finish = (outcome: CriterionOutcome, detail: string): CriterionResult => ({
      criterion,
      outcome,
      detail,
      durationMs: Date.now() - startedAt,
    });

    const text = criterion.trim();
    const separator = text.indexOf(':');
    if (separator <= 0) {
      return finish(
        'inconclusive',
        'Criterion is not in a verifiable form. Expected <check>:<argument>, e.g. file_exists:out.txt.',
      );
    }

    const check = text.slice(0, separator).trim();
    const argument = text.slice(separator + 1).trim();

    try {
      switch (check) {
        case 'file_exists':
          return this.fileExists(argument, workspaceRoot, finish);
        case 'file_absent':
          return this.fileAbsent(argument, workspaceRoot, finish);
        case 'dir_exists':
          return this.dirExists(argument, workspaceRoot, finish);
        case 'file_contains':
          return this.fileContains(argument, workspaceRoot, finish, true);
        case 'file_not_contains':
          return this.fileContains(argument, workspaceRoot, finish, false);
        case 'file_matches':
          return this.fileMatches(argument, workspaceRoot, finish);
        case 'command_succeeds':
          return await this.commandSucceeds(argument, workspaceRoot, options, finish);
        default:
          return finish(
            'inconclusive',
            `Unknown acceptance check '${check}'. Known checks: file_exists, file_absent, dir_exists, file_contains, file_not_contains, file_matches, command_succeeds.`,
          );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return finish('inconclusive', `Verification could not be completed: ${message}`);
    }
  }

  /**
   * Resolve a workspace-relative path and refuse anything that escapes the root.
   * Returns undefined when the path is unsafe or absolute.
   */
  private resolveInWorkspace(
    path: string,
    workspaceRoot: string,
  ): { absolute: string } | { error: string } {
    if (!path) return { error: 'No path was given.' };
    if (isAbsolute(path)) {
      return { error: `Path '${path}' is absolute. Acceptance criteria must use workspace-relative paths.` };
    }
    const root = resolve(workspaceRoot);
    const absolute = resolve(root, path);
    const rel = relative(root, absolute);
    if (rel.startsWith('..') || rel.split(sep)[0] === '..') {
      return { error: `Path '${path}' escapes the workspace root.` };
    }
    return { absolute };
  }

  private fileExists(
    path: string,
    workspaceRoot: string,
    finish: (outcome: CriterionOutcome, detail: string) => CriterionResult,
  ): CriterionResult {
    const resolved = this.resolveInWorkspace(path, workspaceRoot);
    if ('error' in resolved) return finish('inconclusive', resolved.error);
    if (!existsSync(resolved.absolute)) return finish('failed', `File '${path}' does not exist.`);
    // A directory is not a file, even though existsSync says it exists.
    const stats = statSync(resolved.absolute);
    if (stats.isDirectory()) return finish('failed', `'${path}' is a directory, not a file.`);
    return finish('passed', `File '${path}' exists (${stats.size} bytes).`);
  }

  private fileAbsent(
    path: string,
    workspaceRoot: string,
    finish: (outcome: CriterionOutcome, detail: string) => CriterionResult,
  ): CriterionResult {
    const resolved = this.resolveInWorkspace(path, workspaceRoot);
    if ('error' in resolved) return finish('inconclusive', resolved.error);
    if (existsSync(resolved.absolute)) return finish('failed', `'${path}' exists but must not.`);
    return finish('passed', `'${path}' is absent as required.`);
  }

  private dirExists(
    path: string,
    workspaceRoot: string,
    finish: (outcome: CriterionOutcome, detail: string) => CriterionResult,
  ): CriterionResult {
    const resolved = this.resolveInWorkspace(path, workspaceRoot);
    if ('error' in resolved) return finish('inconclusive', resolved.error);
    if (!existsSync(resolved.absolute)) return finish('failed', `Directory '${path}' does not exist.`);
    if (!statSync(resolved.absolute).isDirectory()) {
      return finish('failed', `'${path}' is not a directory.`);
    }
    return finish('passed', `Directory '${path}' exists.`);
  }

  private fileContains(
    argument: string,
    workspaceRoot: string,
    finish: (outcome: CriterionOutcome, detail: string) => CriterionResult,
    shouldContain: boolean,
  ): CriterionResult {
    const split = argument.indexOf('::');
    if (split < 0) {
      return finish(
        'inconclusive',
        'Expected <path>::<substring>. The separator defines what to look for.',
      );
    }
    const path = argument.slice(0, split).trim();
    const needle = argument.slice(split + 2);
    if (!needle) return finish('inconclusive', 'No substring was given to look for.');

    const resolved = this.resolveInWorkspace(path, workspaceRoot);
    if ('error' in resolved) return finish('inconclusive', resolved.error);
    if (!existsSync(resolved.absolute)) {
      return finish('failed', `File '${path}' does not exist, so its contents cannot be checked.`);
    }
    const content = readFileSync(resolved.absolute, 'utf8');
    const found = content.includes(needle);
    if (shouldContain) {
      return found
        ? finish('passed', `'${path}' contains the required text.`)
        : finish('failed', `'${path}' does not contain '${needle}'.`);
    }
    return found
      ? finish('failed', `'${path}' contains forbidden text '${needle}'.`)
      : finish('passed', `'${path}' does not contain the forbidden text.`);
  }

  private fileMatches(
    argument: string,
    workspaceRoot: string,
    finish: (outcome: CriterionOutcome, detail: string) => CriterionResult,
  ): CriterionResult {
    const split = argument.indexOf('::');
    if (split < 0) return finish('inconclusive', 'Expected <path>::<regex>.');
    const path = argument.slice(0, split).trim();
    const pattern = argument.slice(split + 2);

    let matcher: RegExp;
    try {
      matcher = new RegExp(pattern);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return finish('inconclusive', `Regex '${pattern}' is invalid: ${message}`);
    }

    const resolved = this.resolveInWorkspace(path, workspaceRoot);
    if ('error' in resolved) return finish('inconclusive', resolved.error);
    if (!existsSync(resolved.absolute)) {
      return finish('failed', `File '${path}' does not exist.`);
    }
    const content = readFileSync(resolved.absolute, 'utf8');
    return matcher.test(content)
      ? finish('passed', `'${path}' matches /${pattern}/.`)
      : finish('failed', `'${path}' does not match /${pattern}/.`);
  }

  private commandSucceeds(
    command: string,
    workspaceRoot: string,
    options: VerifyOptions,
    finish: (outcome: CriterionOutcome, detail: string) => CriterionResult,
  ): Promise<CriterionResult> {
    if (!command) return Promise.resolve(finish('inconclusive', 'No command was given.'));
    const timeoutMs = options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;

    return new Promise<CriterionResult>((done) => {
      const shell = process.platform === 'win32'
        ? (process.env.ComSpec ?? 'cmd.exe')
        : '/bin/sh';
      const shellArgs = process.platform === 'win32'
        ? ['/d', '/s', '/c', command]
        : ['-c', command];
      const child = spawn(shell, shellArgs, {
        cwd: workspaceRoot,
        env: options.env ?? process.env,
        windowsHide: true,
        // Node's default argv quoting mangles a cmd.exe command containing quotes;
        // with /s /c that made a failing command look like a no-op that exited 0.
        windowsVerbatimArguments: process.platform === 'win32',
        // POSIX: lead a new group so a timed-out check can be stopped with its children.
        detached: process.platform !== 'win32',
      });
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timedOut = false;
      const append = (current: string, chunk: Buffer): string =>
        (current + chunk.toString('utf8')).slice(0, 1024 * 1024);
      const settle = (result: CriterionResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        done(result);
      };
      const killTree = (): Promise<void> => new Promise<void>((resolve) => {
        if (process.platform === 'win32' && child.pid) {
          const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
            stdio: 'ignore',
            windowsHide: true,
          });
          killer.once('exit', () => resolve());
          killer.once('error', () => resolve());
          return;
        }
        try {
          if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
        } catch { /* already gone */ }
        resolve();
      });
      const timer = setTimeout(() => {
        // A timeout is not a verdict about the work, and it must not leave a
        // grandchild holding the workspace directory open.
        timedOut = true;
        void killTree().then(() =>
          settle(finish('inconclusive', `Command exceeded the ${timeoutMs}ms verification budget.`)),
        );
      }, timeoutMs);
      child.stdout?.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk); });
      child.stderr?.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk); });
      child.on('error', (error) => {
        settle(finish('failed', `Command could not be started: ${error.message}`));
      });
      child.on('close', (code) => {
        if (timedOut) return;
        if (code === 0) {
          settle(finish('passed', `Command exited 0.${stdout ? ` Output: ${stdout.trim().slice(0, 200)}` : ''}`));
          return;
        }
        const detail = `Command failed (exit ${String(code)}).${stderr ? ` stderr: ${stderr.trim().slice(0, 200)}` : ''}`;
        settle(finish('failed', detail));
      });
    });
  }
}
