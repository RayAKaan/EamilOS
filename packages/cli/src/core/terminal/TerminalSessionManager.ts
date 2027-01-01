import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'events';
import { spawn, ChildProcess } from 'child_process';
import { inspectArguments, quoteForCmdExe } from '../security/CommandSafety.js';
import { buildAgentEnv } from '../security/AgentEnv.js';
import { resolveExecutable } from '../agents/universal/DiscoveryResolver.js';
import type { AgentMode } from '../agents/types.js';

export interface TerminalSession {
  id: string;
  agentId: string;
  command: string;
  args: string[];
  cwd: string;
  mode: AgentMode;
  status: 'starting' | 'running' | 'exited' | 'failed';
  stdout: string;
  stderr: string;
  stdoutTruncated?: boolean;
  stderrTruncated?: boolean;
  exitCode?: number;
  pid?: number;
}

/**
 * EAM-P02-DEF-204 — the observed outcome of a stop request.
 *
 * `stopSession()` used to return void, so a caller could not distinguish "the
 * process is gone" from "the process is still alive and we asked it to stop".
 * A cancellation that cannot tell those apart is cosmetic.
 */
export interface StopResult {
  sessionId: string;
  /** True only when the managed process and its group are observed to be gone. */
  terminated: boolean;
  /** Signal that produced the exit, when known. */
  escalatedTo: NodeJS.Signals | 'none';
  /** True when the process was already not running when the stop was requested. */
  alreadyExited: boolean;
  /** Set when termination could not be confirmed; states what is unknown. */
  uncertainty?: string;
}

export interface TerminalEventMap {
  'session:started': { sessionId: string; agentId: string };
  'session:output': { sessionId: string; agentId: string; data: string };
  'session:stderr': { sessionId: string; agentId: string; data: string };
  'session:exited': { sessionId: string; agentId: string; exitCode: number };
  'session:failed': { sessionId: string; agentId: string; error: string };
}

export class TerminalSessionManager extends EventEmitter {
  /**
   * EAM-P07 MD-012 Workstream H (P07-AC-293) — the launch refusal decision, extracted so it is TESTABLE.
   *
   * The guard inside `createSession` is unreachable on Linux (shellInvolved is false there), so a test
   * driving only `createSession` cannot distinguish the guard from its absence: the counterfactual
   * `if (false)` left the suite green. This pure function IS the decision, and `createSession` is required
   * to consult it — so a counterfactual that removes the guard is caught.
   */
  static launchRefusal(safety: ReturnType<typeof inspectArguments>): string | null {
    if (safety.safe) return null;
    return safety.hazards.map((hazard) => `argument ${hazard.index}: ${hazard.reason}`).join('; ');
  }

  private sessions: Map<string, TerminalSession> = new Map();
  private processes: Map<string, ChildProcess> = new Map();

  on<K extends keyof TerminalEventMap>(event: K, listener: (data: TerminalEventMap[K]) => void): this { return super.on(event, listener); }
  emit<K extends keyof TerminalEventMap>(event: K, data: TerminalEventMap[K]): boolean { return super.emit(event, data); }

  async createSession(agentId: string, command: string, args: string[], cwd: string, mode: AgentMode, extraEnv: Record<string, string> = {}, outputLimitBytes = 1024 * 1024): Promise<TerminalSession> {
    const id = 'term_' + agentId + '_' + randomUUID();
    if (this.sessions.has(id) || this.processes.has(id)) throw new Error('Terminal identity already registered');
    const session: TerminalSession = { id, agentId, command, args, cwd, mode, status: 'starting', stdout: '', stderr: '' };
    this.sessions.set(id, session);
    this.emit('session:started', { sessionId: id, agentId });
    try {
      const env = buildAgentEnv(agentId, { EAMILOS_TERMINAL_SESSION: id, ...extraEnv });

      /**
       * EAM-P07 MD-012 Workstream H (P07-AC-293) — the Windows re-interpretation detector, WIRED.
       *
       * Windows needs cmd.exe for `.cmd`/`.bat` shims (many harness CLIs are batch wrappers), but
       * it does not need a shell for a real `.exe`. Using one for every command made ordinary
       * arguments such as `node -e "..."` pass through cmd.exe and be refused as if they were
       * hostile. Resolve the launcher first and only involve the shell when the resolved file is a
       * batch shim. The refusal still applies to that shell-involved case.
       */
      const resolved = process.platform === 'win32'
        ? resolveExecutable({ executableCandidates: [command] } as never)
        : undefined;
      const launchedCommand = resolved?.found && resolved.path ? resolved.path : command;
      const shellInvolved = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(launchedCommand);
      const safety = inspectArguments(args, { shellInvolved, platform: process.platform });
      const refusal = TerminalSessionManager.launchRefusal(safety);
      if (refusal !== null) {
        const hazards = refusal;
        session.status = 'failed';
        session.stderr = `Refused: the command would be re-interpreted by the platform shell. ${hazards}`;
        this.emit('session:failed', { sessionId: id, agentId, error: session.stderr });
        throw new Error(
          `Refused to launch '${command}': ${hazards}. ` +
            'Arguments are re-interpreted by the shell on this platform, so an untrusted string could ' +
            'become an additional command. Use the explicit shell-execution path if that is intended.',
        );
      }
      // POSIX: lead a new process group so stopSession can signal the whole
      // tree. Without this, terminating a session leaves its grandchildren
      // running (EAM-P01-DEF-013).
      // A batch shim must go through cmd.exe, which re-parses the command line.
      // Build that line with quoted vectors instead of `shell: true`: on Windows a
      // bare absolute path containing spaces is split at the first space and the
      // session silently never starts. Arguments are refused above when they contain
      // metacharacters, so quoting here only needs to preserve spaces.
      const commandLine = shellInvolved
        ? `"${[launchedCommand, ...args].map((value) => quoteForCmdExe(value).quoted).join(' ')}"`
        : '';
      const proc = spawn(
        shellInvolved ? (process.env.ComSpec ?? 'cmd.exe') : launchedCommand,
        shellInvolved ? ['/d', '/s', '/c', commandLine] : args,
        {
          cwd,
          stdio: ['pipe', 'pipe', 'pipe'],
          env,
          shell: false,
          windowsVerbatimArguments: shellInvolved,
          detached: process.platform !== 'win32',
        },
      );
      session.status = 'running';
      session.pid = proc.pid;
      this.processes.set(id, proc);
      // A child that exits between spawn and the first write can raise EPIPE on any
      // of its pipes. Unhandled, that terminates the host process.
      proc.stdin?.on('error', () => { /* peer gone; stopSession handles liveness */ });
      proc.stdout?.on('error', () => { /* pipe closed */ });
      proc.stderr?.on('error', () => { /* pipe closed */ });
      const appendBounded = (stream: 'stdout' | 'stderr', data: Buffer) => {
        const current = session[stream];
        const remaining = Math.max(0, outputLimitBytes - Buffer.byteLength(current, 'utf8'));
        const chunk = data.toString('utf8');
        const bytes = Buffer.from(chunk, 'utf8');
        const kept = remaining >= bytes.byteLength ? chunk : bytes.subarray(0, remaining).toString('utf8');
        session[stream] = current + kept;
        if (kept.length !== chunk.length) session[stream === 'stdout' ? 'stdoutTruncated' : 'stderrTruncated'] = true;
        this.emit(stream === 'stdout' ? 'session:output' : 'session:stderr', { sessionId: id, agentId, data: kept });
      };
      proc.stdout?.on('data', (data: Buffer) => appendBounded('stdout', data));
      proc.stderr?.on('data', (data: Buffer) => appendBounded('stderr', data));
      proc.on('error', (err) => { session.status = 'failed'; this.emit('session:failed', { sessionId: id, agentId, error: err.message }); });
      proc.on('exit', (code) => { session.status = 'exited'; session.exitCode = code ?? undefined; if (this.processes.get(id) === proc) this.processes.delete(id); this.emit('session:exited', { sessionId: id, agentId, exitCode: code ?? -1 }); });
    } catch (err) {
      session.status = 'failed';
      this.emit('session:failed', { sessionId: id, agentId, error: (err as Error).message });
    }
    return session;
  }

  /** End one-shot input without terminating the worker or its output streams. */
  endInput(id: string): void {
    const input = this.processes.get(id)?.stdin;
    if (input?.writable && !input.destroyed) input.end();
  }

  write(id: string, input: string): boolean {
    const proc = this.processes.get(id);
    if (!proc?.stdin?.writable) return false;
    proc.stdin.write(input);
    return true;
  }

  /** Wait for the authoritative retained process state, subscribing before reconciling to avoid a fast-exit race. */
  waitForExit(id: string, timeoutMs = 30_000): Promise<TerminalSession> {
    const session = this.sessions.get(id);
    if (session === undefined) return Promise.reject(new Error(`terminal session not found: ${id}`));
    if (session.status === 'exited') return Promise.resolve(session);
    if (session.status === 'failed') return Promise.reject(new Error(session.stderr || `terminal session ${id} failed`));
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        this.off('session:exited', onExited);
        this.off('session:failed', onFailed);
      };
      const finish = () => {
        if (settled) return;
        const current = this.sessions.get(id);
        if (current === undefined || !['exited', 'failed'].includes(current.status)) return;
        settled = true;
        cleanup();
        if (current.status === 'exited') resolve(current);
        else reject(new Error(current.stderr || `terminal session ${id} failed`));
      };
      const onExited = (event: TerminalEventMap['session:exited']) => { if (event.sessionId === id) finish(); };
      const onFailed = (event: TerminalEventMap['session:failed']) => { if (event.sessionId === id) finish(); };
      const timer = setTimeout(async () => {
        if (settled) return;
        settled = true;
        cleanup();
        const stopped = await this.stopSession(id);
        if (!stopped.terminated) {
          reject(new Error(`terminal session ${id} exceeded ${timeoutMs}ms; stop could not be confirmed: ${stopped.uncertainty ?? 'unknown process state'}`));
          return;
        }
        reject(new Error(`terminal session ${id} exceeded ${timeoutMs}ms and was stopped`));
      }, Math.max(1, timeoutMs));
      this.on('session:exited', onExited);
      this.on('session:failed', onFailed);
      finish(); // retained state closes the spawn/listener race for fast processes
    });
  }

  getSession(id: string): TerminalSession | undefined { return this.sessions.get(id); }
  getSessionByAgent(agentId: string): TerminalSession | undefined {
    for (const session of this.sessions.values()) if (session.agentId === agentId) return session;
    return undefined;
  }
  getAllSessions(): TerminalSession[] { return Array.from(this.sessions.values()); }

  /**
   * Stop a session and everything it spawned, promptly and with escalation.
   *
   * EAM-P01-DEF-013 (P1). The previous implementation wrote Ctrl-C and then
   * *always* waited a flat 3000 ms before calling `proc.kill()`. Three
   * problems, all observed:
   *
   *  1. It never returned early. A session that exited immediately on SIGINT
   *     still blocked shutdown for the full 3 s — measured 3001 ms.
   *  2. There was no escalation. `proc.kill()` sends SIGTERM to the direct
   *     child only; a process that ignores SIGINT and outlives SIGTERM was
   *     never SIGKILLed.
   *  3. It killed the direct child only, so grandchildren survived. A fixture
   *     that spawned `sleep 300` left that child running and, because it
   *     inherited the stdio pipes, kept the host process alive indefinitely —
   *     the same event-loop pin as EAM-P01-DEF-005.
   *
   * Safe shutdown is a Phase 01 requirement: a stop that leaks processes is
   * not a shutdown.
   */
  async stopSession(id: string): Promise<StopResult> {
    const proc = this.processes.get(id);
    if (!proc) {
      const session = this.sessions.get(id);

      // Unknown session: nothing was ever managed here, so nothing is confirmed
      // terminated. Reporting `terminated: true` here would be the same false success
      // this defect is about.
      if (!session) {
        return {
          sessionId: id,
          terminated: false,
          escalatedTo: 'none',
          alreadyExited: false,
          uncertainty: 'No session with this id is known; no process was confirmed terminated.',
        };
      }

      // Known session with no live handle. It is only "already exited" if we ever
      // observed an exit. A session that is still marked running but has lost its
      // handle is UNKNOWN, not dead — the classic "can't tell" case, which must be
      // represented explicitly rather than guessed.
      if (session.status === 'exited' || session.status === 'failed') {
        return { sessionId: id, terminated: true, escalatedTo: 'none', alreadyExited: true };
      }

      return {
        sessionId: id,
        terminated: false,
        escalatedTo: 'none',
        alreadyExited: false,
        uncertainty: `Session '${id}' is recorded as '${session.status}' but no process handle is available; liveness cannot be determined.`,
      };
    }

    const session = this.sessions.get(id);
    const pid = proc.pid;
    const exited = this.waitForProcessExit(proc);

    // Windows has no POSIX signals or process groups. `taskkill /T /F` is the only reliable way to
    // terminate a console process and its descendants, and it is forced, so report SIGKILL rather
    // than pretending a polite signal was delivered.
    if (process.platform === 'win32') {
      // `taskkill` is asynchronous. Awaiting the tree kill is what makes the
      // reported outcome describe the whole tree: returning when cmd.exe exits
      // leaves the actual Node/harness child alive and the caller's directory
      // locked (the 0ms check in the test exposed exactly that race).
      await this.terminateWindowsTree(proc);
      await this.raceWithTimeout(exited, 3000);
      return this.finaliseStop(id, session, proc, 'SIGKILL', pid);
    }

    // 1. Ask politely — Ctrl-C on stdin, then SIGINT to the group.
    // EPIPE is emitted asynchronously as an 'error' event on the socket, so a
    // synchronous try/catch cannot catch it — an unguarded write to a client that has
    // already exited crashes the whole runtime. Ignore that specific error only.
    try {
      const stdin = proc.stdin;
      if (stdin && !stdin.destroyed && stdin.writable) {
        stdin.once('error', () => { /* peer already gone */ });
        stdin.write('\x03');
      }
    } catch { /* already closed */ }
    this.signalTree(proc, 'SIGINT');
    if (await this.raceWithTimeout(exited, 1500)) {
      return this.finaliseStop(id, session, proc, 'SIGINT', pid);
    }

    // 2. Escalate to SIGTERM.
    this.signalTree(proc, 'SIGTERM');
    if (await this.raceWithTimeout(exited, 1500)) {
      return this.finaliseStop(id, session, proc, 'SIGTERM', pid);
    }

    // 3. Last resort.
    this.signalTree(proc, 'SIGKILL');
    await this.raceWithTimeout(exited, 1000);
    return this.finaliseStop(id, session, proc, 'SIGKILL', pid);
  }

  /**
   * True when a pid belongs to a live process.
   *
   * Signal 0 performs the permission and existence checks without delivering a
   * signal, so it answers "does this process still exist" without side effects.
   * EPERM means the process exists but belongs to someone else — still alive.
   */
  private isAlive(pid: number | undefined): boolean {
    if (!pid) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  }

  /** Resolve when the process exits; never rejects. */
  private waitForProcessExit(proc: ChildProcess): Promise<void> {
    return new Promise<void>((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null) return resolve();
      proc.once('exit', () => resolve());
      proc.once('close', () => resolve());
      proc.once('error', () => resolve());
    });
  }

  /** True if `promise` settled within `ms`. */
  private raceWithTimeout(promise: Promise<void>, ms: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      promise.then(() => { clearTimeout(timer); resolve(true); });
    });
  }

  /**
   * Terminate a Windows console process tree and wait for taskkill to finish.
   *
   * The wait is the point: taskkill runs out-of-process, so a caller that only
   * waits for the direct child's `exit` event can observe it before the
   * descendants are gone and report a termination that has not happened yet.
   */
  private terminateWindowsTree(proc: ChildProcess): Promise<void> {
    const pid = proc.pid;
    if (!pid) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let killer: ChildProcess;
      try {
        killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {
        try { proc.kill('SIGKILL'); } catch { /* already gone */ }
        resolve();
        return;
      }
      killer.once('exit', () => resolve());
      killer.once('error', () => {
        try { proc.kill('SIGKILL'); } catch { /* already gone */ }
        resolve();
      });
    });
  }

  /**
   * Signal the child's whole process group on POSIX so grandchildren die with
   * it; fall back to the direct child where that is not available.
   */
  private signalTree(proc: ChildProcess, signal: NodeJS.Signals): void {
    if (process.platform === 'win32') {
      if (proc.pid) {
        try {
          spawn('taskkill', ['/pid', String(proc.pid), '/t', '/f'], {
            stdio: 'ignore',
            windowsHide: true,
          });
        } catch { /* taskkill unavailable; fall back to the direct kill below */ }
      }
      try { proc.kill('SIGKILL'); } catch { /* already gone */ }
      return;
    }
    if (proc.pid) {
      try {
        process.kill(-proc.pid, signal);
        return;
      } catch (error) {
        // ESRCH: group already gone. Anything else: fall through to the
        // direct-child kill so we never silently do nothing.
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') return;
      }
    }
    try { proc.kill(signal); } catch { /* already gone */ }
  }

  private finaliseStop(
    id: string,
    session: TerminalSession | undefined,
    proc: ChildProcess,
    escalatedTo: NodeJS.Signals,
    pid: number | undefined,
  ): StopResult {
    // A leader that exits on the first signal can still leave group members
    // alive (a harness that daemonises a helper, a backgrounded pipeline). The
    // group id remains valid while any member lives, so sweep it once more and
    // release the inherited pipes — otherwise a survivor pins the event loop.
    // The handle is passed in because the 'exit' handler has already removed
    // this process from the map by the time we get here.
    if (proc) {
      if (process.platform !== 'win32' && proc.pid) {
        try { process.kill(-proc.pid, 'SIGKILL'); } catch { /* group empty */ }
      }
      try { proc.stdout?.destroy(); } catch { /* closed */ }
      try { proc.stderr?.destroy(); } catch { /* closed */ }
      try { proc.stdin?.destroy(); } catch { /* closed */ }
      try { proc.unref(); } catch { /* ignore */ }
    }
    if (this.processes.get(id) === proc) this.processes.delete(id);
    if (session && session.status === 'running') {
      // The exit handler normally sets this; make the stop observable even if
      // the process died without emitting.
      session.status = 'exited';
      this.emit('session:exited', { sessionId: id, agentId: session.agentId, exitCode: session.exitCode ?? -1 });
    }

    // DEF-204: report what was OBSERVED, not what was requested. A process that
    // survived SIGKILL (uninterruptible sleep, or a pid we no longer own) must not
    // be reported as terminated.
    const stillAlive = this.isAlive(pid);
    if (stillAlive) {
      return {
        sessionId: id,
        terminated: false,
        escalatedTo,
        alreadyExited: false,
        uncertainty: `Process ${pid} is still alive after ${escalatedTo}; termination could not be confirmed.`,
      };
    }
    return { sessionId: id, terminated: true, escalatedTo, alreadyExited: false };
  }

  async stopAll(): Promise<StopResult[]> {
    const ids = Array.from(this.processes.keys());
    const results = await Promise.allSettled(
      ids.map((id) => this.stopSession(id)),
    );
    return results.map((result, index) =>
      result.status === 'fulfilled'
        ? result.value
        : {
            sessionId: ids[index] ?? 'unknown',
            terminated: false,
            escalatedTo: 'none' as const,
            alreadyExited: false,
            uncertainty: `Stop failed: ${String(result.reason)}`,
          },
    );
  }
}

let globalManager: TerminalSessionManager | null = null;
export function getTerminalSessionManager(): TerminalSessionManager {
  if (!globalManager) globalManager = new TerminalSessionManager();
  return globalManager;
}
