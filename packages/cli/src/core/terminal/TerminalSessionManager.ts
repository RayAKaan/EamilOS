import { EventEmitter } from 'events';
import { spawn, ChildProcess } from 'child_process';
import { buildAgentEnv } from '../security/AgentEnv.js';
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
  exitCode?: number;
  pid?: number;
}

export interface TerminalEventMap {
  'session:started': { sessionId: string; agentId: string };
  'session:output': { sessionId: string; agentId: string; data: string };
  'session:stderr': { sessionId: string; agentId: string; data: string };
  'session:exited': { sessionId: string; agentId: string; exitCode: number };
  'session:failed': { sessionId: string; agentId: string; error: string };
}

export class TerminalSessionManager extends EventEmitter {
  private sessions: Map<string, TerminalSession> = new Map();
  private processes: Map<string, ChildProcess> = new Map();

  on<K extends keyof TerminalEventMap>(event: K, listener: (data: TerminalEventMap[K]) => void): this { return super.on(event, listener); }
  emit<K extends keyof TerminalEventMap>(event: K, data: TerminalEventMap[K]): boolean { return super.emit(event, data); }

  async createSession(agentId: string, command: string, args: string[], cwd: string, mode: AgentMode, extraEnv: Record<string, string> = {}): Promise<TerminalSession> {
    const id = 'term_' + agentId + '_' + Date.now();
    const session: TerminalSession = { id, agentId, command, args, cwd, mode, status: 'starting', stdout: '', stderr: '' };
    this.sessions.set(id, session);
    this.emit('session:started', { sessionId: id, agentId });
    try {
      const env = buildAgentEnv(agentId, { EAMILOS_TERMINAL_SESSION: id, ...extraEnv });
      // POSIX: lead a new process group so stopSession can signal the whole
      // tree. Without this, terminating a session leaves its grandchildren
      // running (EAM-P01-DEF-013).
      const proc = spawn(command, args, {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        env,
        shell: process.platform === 'win32',
        detached: process.platform !== 'win32',
      });
      session.status = 'running';
      session.pid = proc.pid;
      this.processes.set(id, proc);
      proc.stdout?.on('data', (data: Buffer) => { const chunk = data.toString(); session.stdout += chunk; this.emit('session:output', { sessionId: id, agentId, data: chunk }); });
      proc.stderr?.on('data', (data: Buffer) => { const chunk = data.toString(); session.stderr += chunk; this.emit('session:stderr', { sessionId: id, agentId, data: chunk }); });
      proc.on('error', (err) => { session.status = 'failed'; this.emit('session:failed', { sessionId: id, agentId, error: err.message }); });
      proc.on('exit', (code) => { session.status = 'exited'; session.exitCode = code ?? undefined; this.processes.delete(id); this.emit('session:exited', { sessionId: id, agentId, exitCode: code ?? -1 }); });
    } catch (err) {
      session.status = 'failed';
      this.emit('session:failed', { sessionId: id, agentId, error: (err as Error).message });
    }
    return session;
  }

  write(id: string, input: string): boolean {
    const proc = this.processes.get(id);
    if (!proc?.stdin?.writable) return false;
    proc.stdin.write(input);
    return true;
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
  async stopSession(id: string): Promise<void> {
    const proc = this.processes.get(id);
    if (!proc) return;

    const session = this.sessions.get(id);
    const exited = this.waitForExit(proc);

    // 1. Ask politely — Ctrl-C on stdin, then SIGINT to the group.
    try { proc.stdin?.write('\x03'); } catch { /* already closed */ }
    this.signalTree(proc, 'SIGINT');
    if (await this.raceWithTimeout(exited, 1500)) return this.finaliseStop(id, session, proc);

    // 2. Escalate to SIGTERM.
    this.signalTree(proc, 'SIGTERM');
    if (await this.raceWithTimeout(exited, 1500)) return this.finaliseStop(id, session, proc);

    // 3. Last resort.
    this.signalTree(proc, 'SIGKILL');
    await this.raceWithTimeout(exited, 1000);
    this.finaliseStop(id, session, proc);
  }

  /** Resolve when the process exits; never rejects. */
  private waitForExit(proc: ChildProcess): Promise<void> {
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
   * Signal the child's whole process group on POSIX so grandchildren die with
   * it; fall back to the direct child where that is not available.
   */
  private signalTree(proc: ChildProcess, signal: NodeJS.Signals): void {
    if (process.platform !== 'win32' && proc.pid) {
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

  private finaliseStop(id: string, session: TerminalSession | undefined, proc: ChildProcess): void {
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
    this.processes.delete(id);
    if (session && session.status === 'running') {
      // The exit handler normally sets this; make the stop observable even if
      // the process died without emitting.
      session.status = 'exited';
      this.emit('session:exited', { sessionId: id, agentId: session.agentId, exitCode: session.exitCode ?? -1 });
    }
  }

  async stopAll(): Promise<void> {
    await Promise.allSettled(Array.from(this.processes.keys()).map((id) => this.stopSession(id)));
  }
}

let globalManager: TerminalSessionManager | null = null;
export function getTerminalSessionManager(): TerminalSessionManager {
  if (!globalManager) globalManager = new TerminalSessionManager();
  return globalManager;
}
