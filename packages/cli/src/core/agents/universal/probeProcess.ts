import { spawn } from 'node:child_process';

/**
 * Shared bounded subprocess probe for harness discovery and health checks.
 *
 * EAM-P01-DEF-005 (P1): four independent copies of this logic existed
 * (`UniversalAgentRegistry.commandExists`, `AgentDoctor.probe`,
 * `AgentInstaller.run`, `InstallationVerifier.probe`, plus
 * `AgentRegistry.runCommand`). All of them spawned with
 * `stdio: ['ignore', 'pipe', 'pipe']` and, on timeout, called
 * `child.kill()`. `child.kill()` signals only the direct child. When a
 * harness is a shell/`npx` wrapper, the grandchild survives, inherits the
 * stdout/stderr pipe descriptors, and keeps the Node event loop alive — so
 * the command printed its output and then never exited. `agents list` and
 * `agents doctor` hung indefinitely (90s and 300s observed, both still
 * running when an external ceiling killed them).
 *
 * The probe must always return within its bound and must never leave a live
 * process behind (MD-001 CP-06 J.5, J.6).
 *
 * Design note: this consolidates the *probe* mechanism only. It does not
 * merge the registries or execution paths — that is Phase 02 work and is
 * explicitly out of scope (see RUNTIME-PATH-ASSESSMENT).
 */

export interface ProbeResult {
  /** Process exited with code 0. */
  ok: boolean;
  /** First non-empty line of combined output, when the process succeeded. */
  output: string;
  /** Raw exit code, or null when killed by a signal. */
  code: number | null;
  /** Set when the probe failed for a reason other than a non-zero exit. */
  error?: string;
  /** True when the probe hit its time bound. */
  timedOut: boolean;
}

export interface ProbeOptions {
  /** Optional working directory for the child. */
  cwd?: string;
  /** Extra environment on top of `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Use a shell to interpret the command line (needed for `.cmd`/npm on Windows). */
  shell?: boolean;
}

/**
 * Quote one argument for a `cmd.exe /c` command line. Batch shims are the one place
 * where an argument must traverse the shell, so it has to be escaped rather than passed
 * verbatim. Everything else is spawned directly.
 */
function cmdQuote(value: string): string {
  return /\s|"/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * Run a command with a hard time bound, terminate its whole process tree on
 * timeout, and guarantee the result settles exactly once.
 */
export function probeProcess(
  command: string,
  args: string[] = [],
  timeoutMs = 3000,
  options: ProbeOptions = {},
): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32';
    const useShell = options.shell ?? false;

    const child = isWindows && !useShell && !/\.(?:cmd|bat)$/i.test(command)
      ? spawn(command, args, {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          cwd: options.cwd,
          env: options.env ? { ...process.env, ...options.env } : process.env,
        })
      : isWindows && !useShell
        ? spawn('cmd.exe', ['/d', '/s', '/c', `""${command}"${args.length ? ` ${args.map(cmdQuote).join(' ')}` : ''}"`], {
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            windowsVerbatimArguments: true,
            cwd: options.cwd,
            env: options.env ? { ...process.env, ...options.env } : process.env,
          })
      : spawn(command, args, {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          // POSIX: lead a new process group so the whole tree can be signalled.
          detached: !isWindows,
          shell: useShell,
          cwd: options.cwd,
          env: options.env ? { ...process.env, ...options.env } : process.env,
        });

    let stdout = '';
    let stderr = '';
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const releasePipes = () => {
      try { child.stdout?.destroy(); } catch { /* already closed */ }
      try { child.stderr?.destroy(); } catch { /* already closed */ }
    };

    /** Terminate the child and everything it spawned. */
    const terminateTree = () => {
      if (!child.pid) return;
      if (isWindows) {
        // Best effort; taskkill ends the process tree.
        try {
          spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
        } catch { /* ignore */ }
        try { child.kill(); } catch { /* ignore */ }
        return;
      }
      /**
       * MD-014 WP-07 — a process-GROUP kill is POSIX-only.
       *
       * `process.kill(-pid)` addresses the whole group on POSIX and throws `ESRCH`/`EINVAL` on Windows, where
       * there are no process groups. The child is therefore killed directly there, so the call does something
       * defined instead of silently failing inside a `catch`.
       */
      const groupKill = (signal: NodeJS.Signals) => {
        if (process.platform === 'win32') {
          try { child.kill(signal); } catch { /* already gone */ }
          return;
        }
        try { process.kill(-child.pid!, signal); } catch { /* group already gone */ }
      };
      groupKill('SIGTERM');
      killTimer = setTimeout(() => {
        groupKill(process.platform === 'win32' ? 'SIGTERM' : 'SIGKILL');
      }, 250);
      killTimer.unref?.();
    };

    const finish = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      releasePipes();
      try { child.unref(); } catch { /* ignore */ }
      resolve(result);
    };

    const timer = setTimeout(() => {
      terminateTree();
      finish({
        ok: false,
        output: (stdout || stderr).trim(),
        code: null,
        error: `probe timeout after ${timeoutMs}ms`,
        timedOut: true,
      });
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr?.on('data', (d: Buffer) => { stderr += d.toString(); });
    // Exactly one of 'error' or 'close' is used to settle; whichever arrives
    // first wins, because both route through `finish`.
    child.once('error', (e) => finish({
      ok: false,
      output: (stdout || stderr).trim(),
      code: null,
      error: e.message,
      timedOut: false,
    }));
    child.once('close', (code) => finish({
      ok: code === 0,
      output: (stdout || stderr).trim(),
      code,
      error: code === 0 ? undefined : (stderr.trim() || `exit code ${code ?? 'unknown'}`),
      timedOut: false,
    }));
  });
}

/** First non-empty line of a probe's output — the conventional version line. */
export function firstLine(output: string): string {
  return output.split(/\r?\n/).map((line) => line.trim()).find((line) => line.length > 0) ?? '';
}
