import { spawn, SpawnOptions, ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import { buildAgentEnv, buildSafeEnv } from '../../core/security/AgentEnv.js';
import { getStagingWorkspace } from '../../core/workspace/StagingWorkspace.js';
import { classifyAgentError } from '../../core/agents/AgentErrorClassifier.js';
import { takeWorkspaceSnapshot, diffWorkspace } from '../../core/changes/ChangeCollector.js';
import type { AgentMode } from '../../core/agents/types.js';
import type { AgentErrorType } from '../../core/agents/types.js';
import type { FileChange } from '../../core/changes/ChangeCollector.js';

export function crossSpawn(cmd: string, args: string[], opts: SpawnOptions = {}) {
  if (process.platform === 'win32') {
    return spawn('cmd.exe', ['/d', '/c', cmd, ...args], opts);
  }
  return spawn(cmd, args, opts);
}

export interface AgentCapability {
  strengths: string[];
  weaknesses: string[];
  supportedLanguages: string[];
  maxContextTokens: number;
  tools: string[];
}

export interface AgentConfig {
  workingDir?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  model?: string;
  mode?: AgentMode;
  stagingEnabled?: boolean;
  /**
   * EAM-P06 CP-08 — the authoritative execution runtime, when one was composed for this session.
   *
   * When present, a one-shot harness run is created by this runtime (on a Herdr terminal) instead of
   * a private `crossSpawn`. That makes the attempt addressable, observable, attachable and
   * cancellable, and removes the second process-launch path CP-02 F-06-02 recorded.
   *
   * Absent means the inherited spawn path, preserved deliberately: headless, CI and Herdr-less
   * environments must keep working, and the inherited suite must keep proving something true.
   */
  executionRuntime?: import('../../core/execution/authoritative/AuthoritativeExecutionRuntime.js').AuthoritativeExecutionRuntime;
}

export interface TerminalMessage {
  id: string;
  timestamp: number;
  content: string;
  raw?: string;
  tools?: ToolCall[];
  metadata?: Record<string, unknown>;
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
  result?: string;
  success?: boolean;
}

export interface HealthStatus {
  available: boolean;
  version?: string;
  error?: string;
}

export abstract class BaseAgent extends EventEmitter {
  protected process: ChildProcess | null = null;
  protected activeProcesses = new Set<ChildProcess>();
  protected sessionId: string;
  protected config: AgentConfig;
  protected pendingMessages = new Map<string, (msg: TerminalMessage) => void>();
  protected startTime = 0;
  protected messageCount = 0;
  protected mode: AgentMode = 'execution';
  protected detectedChanges: FileChange[] = [];

  abstract readonly name: string;
  abstract readonly command: string;
  abstract readonly installCheck: string[];
  abstract readonly capabilities: AgentCapability;

  constructor(config: AgentConfig = {}) {
    super();
    this.config = {
      timeoutMs: 60000,
      workingDir: process.cwd(),
      mode: 'execution',
      stagingEnabled: false,
      ...config,
    };
    this.mode = this.config.mode ?? 'execution';
    this.sessionId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async checkInstalled(): Promise<HealthStatus> {
    const { execFileSync } = await import('child_process');
    try {
      const [cmd, ...args] = this.installCheck;
      const result = execFileSync(cmd, args, {
        timeout: 10000,
        encoding: 'utf-8',
        windowsHide: true,
      });
      return {
        available: true,
        version: result.trim(),
      };
    } catch (err) {
      return {
        available: false,
        error: (err as Error).message,
      };
    }
  }

  protected trackProcess(proc: ChildProcess): ChildProcess {
    this.activeProcesses.add(proc);
    const cleanup = () => {
      this.activeProcesses.delete(proc);
      if (this.process === proc) this.process = null;
    };
    proc.once('close', cleanup);
    proc.once('error', cleanup);
    return proc;
  }

  protected async spawnProcess(command: string, args: string[], agentId?: string): Promise<void> {
    return new Promise((resolve) => {
      const fullEnv = buildAgentEnv(agentId || this.name, this.config.env);

      this.process = this.trackProcess(crossSpawn(command, args, {
        cwd: this.config.workingDir,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: fullEnv,
      }));

      this.process.stdout?.on('data', (data: Buffer) => {
        this.handleStdout(data.toString());
      });

      this.process.stderr?.on('data', (data: Buffer) => {
        this.handleStderr(data.toString());
      });

      this.process.on('error', (err) => {
        this.emit('error', err);
      });

      this.process.on('exit', (code, signal) => {
        this.emit('exit', { code, signal });
        this.process = null;
      });

      setTimeout(resolve, 2000);
    });
  }

  protected abstract handleStdout(data: string): void;
  protected abstract handleStderr(data: string): void;

  abstract send(message: string): Promise<TerminalMessage>;

  protected emitChunk(agentName: string, chunk: string): void {
    this.emit('chunk', agentName, chunk);
  }

  protected createMessage(
    id: string,
    content: string,
    raw?: string,
    tools?: ToolCall[],
    metadata?: Record<string, unknown>
  ): TerminalMessage {
    return {
      id,
      timestamp: Date.now(),
      content,
      raw,
      tools,
      metadata,
    };
  }

  setMode(mode: AgentMode): void {
    this.mode = mode;
    this.config.mode = mode;
  }

  getMode(): AgentMode {
    return this.mode;
  }

  buildSafeEnv(): Record<string, string> {
    return buildSafeEnv(this.config.env);
  }

  protected getStagingDir(): string | undefined {
    if (!this.config.stagingEnabled) return undefined;
    const ws = getStagingWorkspace();
    const session = ws.createSession(this.name, this.config.workingDir ?? process.cwd());
    return session.workspaceDir;
  }

  protected detectChanges(beforeDir: string, afterDir: string): FileChange[] {
    const before = takeWorkspaceSnapshot(beforeDir);
    const after = takeWorkspaceSnapshot(afterDir);
    this.detectedChanges = diffWorkspace(before, after, afterDir, this.name);
    return this.detectedChanges;
  }

  protected classifyError(stderr: string, stdout?: string): AgentErrorType {
    return classifyAgentError(stderr, stdout);
  }

  async terminate(): Promise<void> {
    const processes = new Set<ChildProcess>(this.activeProcesses);
    if (this.process) processes.add(this.process);
    if (processes.size === 0) return;

    for (const proc of processes) {
      try { proc.stdin?.write('\x03'); } catch {}
      try {
        if (process.platform === 'win32' && proc.pid) {
          const killer = spawn('taskkill.exe', ['/pid', String(proc.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          });
          killer.unref();
        } else {
          proc.kill('SIGTERM');
        }
      } catch {}
    }

    this.process = null;
    this.activeProcesses.clear();
  }

  getSessionInfo() {
    return {
      id: this.sessionId,
      name: this.name,
      mode: this.mode,
      uptime: this.startTime ? Date.now() - this.startTime : 0,
      messageCount: this.messageCount,
    };
  }

  /**
   * Run one turn through the authoritative execution runtime, when one is composed.
   *
   * Returns `null` when no runtime was supplied, so the caller falls through to its inherited path.
   * A refusal is returned as a message rather than thrown: a refused launch is an outcome the
   * session must record, not an exception that erases the attempt record.
   */
  protected async runViaAuthoritativeRuntime(
    argvFor: (prompt: string) => readonly string[],
    prompt: string,
  ): Promise<TerminalMessage | null> {
    const runtime = this.config.executionRuntime;
    if (!runtime) return null;

    const id = this.generateId();
    const result = await runtime.execute({
      attemptId: `${this.name}:${id}`,
      argv: argvFor(prompt),
      cwd: this.config.workingDir ?? process.cwd(),
      // The core supplies the terminal's environment, not ours, so the composed environment
      // (including PATH) must be passed explicitly or the attempt runs in the wrong one.
      env: { ...(process.env as Record<string, string>), ...(this.config.env ?? {}) },
      label: `${this.name}-${id.slice(0, 8)}`,
      timeoutMs: this.config.timeoutMs ?? 180_000,
    });

    if (result.refusal) {
      return this.createMessage(
        id,
        `${this.name} could not start: ${result.refusal.why}`,
        result.refusal.why,
        [],
        { backend: result.backend, refusal: result.refusal.kind },
      );
    }

    if (result.output) this.emitChunk(this.name, result.output);

    // A finished process with a non-zero exit is not a success, and an unknown termination is not
    // a success either. The message states which happened rather than assuming.
    const succeeded = result.termination.kind === 'ended' && result.termination.exitCode === 0;
    return this.createMessage(
      id,
      succeeded ? result.output : `${this.name} failed: ${result.output || 'no output'}`,
      result.output,
      [],
      {
        backend: result.backend,
        ...(result.address ? { terminalAddress: result.address } : {}),
        duration: result.durationMs,
        termination: result.termination,
        exitCode: result.exitCode,
      },
    );
  }

  protected generateId(): string {
    return `${this.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  }
}
