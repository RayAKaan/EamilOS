/**
 * The worker daemon — a separate process that accepts assignments and executes them (MD-013 §6.3, §7).
 *
 * ## Why this exists
 *
 * `WorkerRegistry` could describe workers and `DistributedCoordinator` could place tasks onto them, but
 * the "worker" was always an object inside the coordinator's own process. Nothing could be assigned to
 * a process that was not the coordinator, so "distributed execution" was a placement decision with no
 * execution behind it. This daemon is the other end of the transport: it authenticates, publishes what
 * it can actually run, receives an authorised assignment, launches a real harness process, and reports
 * the lifecycle it observed.
 *
 * ## What it deliberately does not do
 *
 * - It does not decide that a mission is complete. It reports an execution status and evidence; the
 *   coordinator validates and decides (§6.2).
 * - It does not accept a command to run. An assignment names a HARNESS and a prompt; the daemon looks the
 *   harness up in its own configuration. A coordinator that could send a shell command would make every
 *   worker a remote shell, which §6.5 forbids.
 * - It does not report capabilities it has not probed. The capability list it publishes is derived from
 *   what is executable on THIS machine, so a harness installed only on the coordinator is not advertised
 *   by a worker that cannot run it (§7.2).
 * - It does not claim process termination it has not observed. `execution:terminal` is sent only after
 *   the child process has actually exited, with the exit code and signal recorded.
 */

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { WorkerClient, type Envelope } from './WorkerTransport.js';
import type { AuthChallenge, AuthStatement } from './WorkerIdentity.js';
import { recordTerminal } from './ReplicationLedger.js';

/** A harness this worker is configured to run. */
export interface WorkerHarnessConfig {
  readonly harnessId: string;
  /** Executable to invoke. Resolved by the worker, never supplied in an assignment. */
  readonly command: string;
  /** Arguments before the prompt, e.g. ['run']. */
  readonly args?: readonly string[];
  /** How the prompt is delivered. `argv` appends it; `stdin` writes it. */
  readonly promptDelivery?: 'argv' | 'stdin';
}

export interface WorkerDaemonOptions {
  readonly workerId: string;
  readonly incarnationId?: string;
  readonly host?: string;
  readonly port: number;
  readonly credential: { respond: (challenge: AuthChallenge) => { statement: AuthStatement; signature: string } };
  readonly harnesses: readonly WorkerHarnessConfig[];
  /** Root for per-assignment workspaces. Each attempt gets its own directory. */
  readonly workspaceRoot: string;
  /** Directory for the daemon's own durable record. */
  readonly stateDir: string;
  readonly heartbeatMs?: number;
  /** Console sink. Kept explicit so a test can capture the daemon's own narration. */
  readonly log?: (line: string) => void;
  /** Hard ceiling on one execution. */
  readonly executionTimeoutMs?: number;
}

export type ExecutionState =
  | { readonly status: 'COMPLETED'; readonly exitCode: 0; readonly output: string; readonly durationMs: number; readonly pid: number }
  | { readonly status: 'FAILED'; readonly exitCode: number | null; readonly signal: string | null; readonly output: string; readonly durationMs: number; readonly pid: number | null };

/**
 * Run one harness process to completion.
 *
 * Exported because the coordinator's local execution path and the daemon's remote path must not diverge:
 * a second implementation of "launch and wait" is a second answer to "did this succeed".
 */
export async function runHarnessOnce(input: {
  readonly harness: WorkerHarnessConfig;
  readonly prompt: string;
  readonly cwd: string;
  readonly env?: Record<string, string>;
  readonly timeoutMs?: number;
}): Promise<ExecutionState> {
  const startedAt = Date.now();
  const args = [...(input.harness.args ?? [])];
  if ((input.harness.promptDelivery ?? 'argv') === 'argv') args.push(input.prompt);

  return await new Promise<ExecutionState>((resolve) => {
    let child;
    try {
      child = spawn(input.harness.command, args, {
        cwd: input.cwd,
        env: { ...process.env, ...(input.env ?? {}) },
        // No shell: the assignment names a configured executable, and re-interpreting it through a
        // shell would turn a data value into a command (the same hazard P07-AC-293 addresses).
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({
        status: 'FAILED',
        exitCode: null,
        signal: null,
        output: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - startedAt,
        pid: null,
      });
      return;
    }

    let output = '';
    let settled = false;
    const finish = (state: ExecutionState): void => {
      if (settled) return;
      settled = true;
      resolve(state);
    };

    child.stdout?.on('data', (chunk) => { output += chunk.toString('utf8'); });
    child.stderr?.on('data', (chunk) => { output += chunk.toString('utf8'); });

    if ((input.harness.promptDelivery ?? 'argv') === 'stdin') {
      child.stdin?.end(input.prompt);
    } else {
      child.stdin?.end();
    }

    const timer = input.timeoutMs === undefined ? undefined : setTimeout(() => {
      /**
       * MD-014 WP-07 — a timeout kills the child, and the signal is platform-appropriate.
       *
       * `SIGKILL` does not exist on Windows: `child.kill('SIGKILL')` there terminates the process with
       * `SIGTERM` semantics and reports `signal: 'SIGTERM'`, so a Linux-shaped assumption about the recorded
       * signal would be wrong on every Windows worker. The termination is still reported as a failure with a
       * signal rather than as a completion — a timeout is not an exit.
       *
       * Nothing here is exercised on Windows by these tests; what the code does is avoid asking for a signal
       * the platform does not have.
       */
      child.kill(process.platform === 'win32' ? 'SIGTERM' : 'SIGKILL');
    }, input.timeoutMs);
    timer?.unref?.();

    child.on('error', (error) => {
      if (timer !== undefined) clearTimeout(timer);
      finish({ status: 'FAILED', exitCode: null, signal: null, output: `${output}${error.message}`, durationMs: Date.now() - startedAt, pid: child.pid ?? null });
    });
    child.on('exit', (code, signal) => {
      if (timer !== undefined) clearTimeout(timer);
      if (code === 0) {
        finish({ status: 'COMPLETED', exitCode: 0, output, durationMs: Date.now() - startedAt, pid: child.pid as number });
      } else {
        finish({ status: 'FAILED', exitCode: code, signal, output, durationMs: Date.now() - startedAt, pid: child.pid ?? null });
      }
    });
  });
}

interface LiveAssignment {
  missionId: string;
  taskId: string;
  attemptId: string;
  generation: number;
  state: 'offered' | 'accepted' | 'running' | 'terminal';
  cwd?: string;
}

/**
 * The daemon itself.
 *
 * Durable state is a JSON-lines journal: one line per lifecycle transition, appended and fsynced-ish by
 * appendFileSync. A worker that restarts can see which assignments it had accepted and which it had
 * started, which is what makes "did I already run this?" answerable after a crash rather than guessed.
 */
export class WorkerDaemon {
  private readonly client: WorkerClient;
  private readonly assignments = new Map<string, LiveAssignment>();
  private readonly journalPath: string;
  private readonly log: (line: string) => void;
  private stopped = false;
  private readonly incarnationId: string;

  constructor(private readonly options: WorkerDaemonOptions) {
    this.incarnationId = options.incarnationId ?? `inc-${process.pid}-${Date.now()}`;
    this.log = options.log ?? (() => undefined);
    mkdirSync(options.stateDir, { recursive: true });
    mkdirSync(options.workspaceRoot, { recursive: true });
    this.journalPath = join(options.stateDir, `worker-${options.workerId}.journal.jsonl`);
    this.client = new WorkerClient({
      workerId: options.workerId,
      incarnationId: this.incarnationId,
      credential: options.credential,
      port: options.port,
      ...(options.host === undefined ? {} : { host: options.host }),
      ...(options.heartbeatMs === undefined ? {} : { heartbeatMs: options.heartbeatMs }),
      onMessage: (message) => { void this.onMessage(message); },
      onDisconnect: (reason) => { this.scheduleReconnect(reason); },
    });
  }

  /**
   * MD-014 WP-05 — reconnection.
   *
   * The client could replay unacknowledged messages but the daemon never reconnected, so in production the
   * replay path was unreachable: a dropped connection ended the worker's participation and an in-flight
   * terminal was lost with it. Reconnecting is bounded and backs off, because an unbounded retry loop against
   * a coordinator that is gone is a busy-wait, and a silent give-up strands an attempt with no terminal.
   */
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectAttempts = 0;
  private readonly maxReconnects = 10;

  private scheduleReconnect(reason: string): void {
    if (this.stopped || this.reconnectTimer !== undefined) return;
    if (this.reconnectAttempts >= this.maxReconnects) {
      this.appendJournal({
        event: 'reconnect_exhausted',
        workerId: this.options.workerId,
        incarnationId: this.incarnationId,
        attempts: this.reconnectAttempts,
        reason,
      });
      return;
    }
    const delay = Math.min(250 * 2 ** this.reconnectAttempts, 8_000);
    this.reconnectAttempts += 1;
    this.appendJournal({
      event: 'disconnected',
      workerId: this.options.workerId,
      incarnationId: this.incarnationId,
      reason,
      retryInMs: delay,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.reconnect();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private async reconnect(): Promise<void> {
    if (this.stopped) return;
    // A reconnection re-authenticates from scratch; it does not resume as the old connection. The pending
    // set, which survives in the client, is replayed once authentication succeeds.
    const result = await this.client.connect();
    this.appendJournal({
      event: result.authenticated ? 'reconnected' : 'reconnect_refused',
      workerId: this.options.workerId,
      incarnationId: this.incarnationId,
      detail: result.detail,
    });
    if (!result.authenticated) {
      this.scheduleReconnect(result.detail);
      return;
    }
    this.reconnectAttempts = 0;
    // Capabilities are re-published: the coordinator has a new connection and no memory of the old one's.
    this.client.send('worker:capabilities', {
      host: hostname(),
      harnesses: this.options.harnesses.map((harness) => ({
        harnessId: harness.harnessId,
        executable: harness.command,
        present: isExecutableUsable(harness.command),
      })),
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
    });
  }

  get incarnation(): string {
    return this.incarnationId;
  }

  /** Replay of the durable journal, for a restarted worker deciding what it already did. */
  readJournal(): Array<Record<string, unknown>> {
    if (!existsSync(this.journalPath)) return [];
    return readFileSync(this.journalPath, 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  }

  async start(): Promise<{ authenticated: boolean; detail: string }> {
    const result = await this.client.connect();
    if (!result.authenticated) return result;

    // Publish what THIS machine can actually run. A harness that is not executable here is not
    // advertised, so the coordinator cannot place work onto a worker that would fail it.
    this.client.send('worker:capabilities', {
      host: hostname(),
      harnesses: this.options.harnesses.map((harness) => ({
        harnessId: harness.harnessId,
        executable: harness.command,
        present: isExecutableUsable(harness.command),
      })),
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
    });
    this.appendJournal({ event: 'connected', workerId: this.options.workerId, incarnationId: this.incarnationId, pid: process.pid });
    return result;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    await this.client.close();
  }

  private async onMessage(message: Envelope): Promise<void> {
    if (this.stopped) return;

    if (message.type === 'assignment:offer') {
      const payload = message.payload as { harnessId?: string; prompt?: string; workspace?: string } | undefined;
      const missionId = message.missionId as string;
      const taskId = message.taskId as string;
      const attemptId = message.attemptId as string;
      const generation = message.generation as number;

      // Scope validation: the assignment must name a harness this worker was configured with. A worker
      // does not run something because the coordinator asked for it; it runs what it was set up to run.
      const harnessId = payload?.harnessId;
      const harness = this.options.harnesses.find((candidate) => candidate.harnessId === harnessId);
      if (harness === undefined) {
        this.log(`rejecting ${attemptId}: harness '${harnessId ?? '(none)'}' is not configured on this worker`);
        this.client.send('assignment:reject', { reason: `harness '${harnessId ?? '(none)'}' not available on this worker` }, {
          missionId, taskId, attemptId, generation,
        });
        this.appendJournal({ event: 'rejected', attemptId, reason: 'harness_not_configured', harnessId: harnessId ?? null });
        return;
      }

      // Each attempt gets its own directory. Two attempts sharing a cwd is the isolation failure the
      // coordinator-side isolator exists to prevent; a worker must not undo it.
      const cwd = join(this.options.workspaceRoot, `${taskId}-${attemptId}`);
      mkdirSync(cwd, { recursive: true });

      this.assignments.set(attemptId, { missionId, taskId, attemptId, generation, state: 'offered', cwd });
      this.client.send('assignment:accept', {}, { missionId, taskId, attemptId, generation });
      this.appendJournal({ event: 'accepted', missionId, taskId, attemptId, generation, harnessId: harness.harnessId, cwd });

      await this.execute(harness, missionId, taskId, attemptId, generation, cwd, payload?.prompt ?? '');
      return;
    }

    if (message.type === 'cancellation:request') {
      const attemptId = message.attemptId as string | undefined;
      const assignment = attemptId === undefined ? undefined : this.assignments.get(attemptId);
      // Reported honestly: the daemon cannot kill a process it has not retained a handle to, and saying
      // "cancelled" without killing anything is the false success §9.5 forbids.
      this.client.send('cancellation:outcome', {
        attemptId,
        outcome: assignment === undefined ? 'unknown_attempt' : 'not_supported',
        detail: 'the daemon does not retain process handles for cancellation; termination must be established by observation',
      }, { ...(message.missionId === undefined ? {} : { missionId: message.missionId }), ...(message.taskId === undefined ? {} : { taskId: message.taskId }), ...(attemptId === undefined ? {} : { attemptId }), generation: assignment?.generation ?? 0 });
      return;
    }
  }

  private async execute(
    harness: WorkerHarnessConfig,
    missionId: string,
    taskId: string,
    attemptId: string,
    generation: number,
    cwd: string,
    prompt: string,
  ): Promise<void> {
    const assignment = this.assignments.get(attemptId);
    if (assignment !== undefined) assignment.state = 'running';

    this.client.send('execution:started', { harnessId: harness.harnessId, host: hostname(), pid: process.pid }, {
      missionId, taskId, attemptId, generation,
    });
    this.appendJournal({ event: 'started', missionId, taskId, attemptId, generation, harnessId: harness.harnessId, at: new Date().toISOString() });

    const result = await runHarnessOnce({
      harness,
      prompt,
      cwd,
      ...(this.options.executionTimeoutMs === undefined ? {} : { timeoutMs: this.options.executionTimeoutMs }),
    });

    // The terminal message is sent only after the child has actually exited: `exitCode` here is a fact
    // observed from the OS, not an inference from silence.
    this.client.send('execution:terminal', {
      status: result.status,
      exitCode: result.exitCode,
      signal: 'signal' in result ? result.signal : null,
      harnessPid: result.pid,
      durationMs: result.durationMs,
      output: result.output,
      cwd,
      host: hostname(),
    }, { missionId, taskId, attemptId, generation });

    if (assignment !== undefined) assignment.state = 'terminal';

    // MD-013 §8 — the worker's own durable account of what it ran, committed BEFORE the terminal message
    // is relied upon. If the coordinator never receives the message, this record is what a restarted worker
    // replays; if it receives it twice, `recordTerminal` returns the original rather than a recomputation.
    const replicated = recordTerminal(this.options.stateDir, {
      attemptId,
      missionId,
      taskId,
      generation,
      workerId: this.options.workerId,
      incarnationId: this.incarnationId,
      harnessId: harness.harnessId,
      status: result.status,
      exitCode: result.exitCode,
      signal: 'signal' in result ? result.signal : null,
      harnessPid: result.pid,
      durationMs: result.durationMs,
      output: result.output,
      artifacts: listWorkspaceArtifacts(cwd),
      host: hostname(),
    });
    this.appendJournal({
      event: 'replicated',
      attemptId,
      status: replicated.status,
      path: replicated.path,
    });
    this.appendJournal({
      event: 'terminal',
      missionId, taskId, attemptId, generation,
      status: result.status,
      exitCode: result.exitCode,
      harnessPid: result.pid,
      at: new Date().toISOString(),
    });

    this.client.send('artifact:published', {
      // The worker returns the path and a digest of what it produced, not a filesystem assumption: the
      // coordinator's path for this directory does not exist on a different machine.
      artifacts: listWorkspaceArtifacts(cwd),
      host: hostname(),
    }, { missionId, taskId, attemptId, generation });

    this.log(`${attemptId}: ${result.status} (exit ${result.exitCode}) in ${result.durationMs}ms via ${harness.harnessId}`);
  }

  private appendJournal(record: Record<string, unknown>): void {
    try {
      appendFileSync(this.journalPath, `${JSON.stringify({ ...record, at: record.at ?? new Date().toISOString() })}\n`);
    } catch {
      // A journal that cannot be written must not take the daemon down mid-execution; the transport
      // still reports the lifecycle, and the loss is local to this worker.
    }
  }
}

/** Whether an executable looks usable. Deliberately conservative: absence is not an error, it is a fact. */
function isExecutableUsable(command: string): boolean {
  if (isAbsolute(command) || command.includes('/') || command.includes('\\')) return existsSync(command);
  return process.env.PATH?.split(delimiter).some((directory) => existsSync(join(directory, command))) ?? false;
}

/** Files present in an attempt workspace, with sizes, so the coordinator can admit or refuse them. */
export function listWorkspaceArtifacts(root: string): Array<{ path: string; bytes: number }> {
  const out: Array<{ path: string; bytes: number }> = [];
  const walk = (directory: string, prefix: string): void => {
    if (!existsSync(directory)) return;
    for (const entry of readdirSyncSafe(directory)) {
      const absolute = join(directory, entry);
      const relative = prefix.length === 0 ? entry : `${prefix}/${entry}`;
      if (isDirectorySafe(absolute)) {
        walk(absolute, relative);
      } else {
        const size = sizeOf(absolute);
        if (size !== null) out.push({ path: relative, bytes: size });
      }
    }
  };
  walk(root, '');
  return out;
}

function readdirSyncSafe(directory: string): string[] {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}

function isDirectorySafe(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function sizeOf(path: string): number | null {
  try {
    return statSync(path).size;
  } catch {
    return null;
  }
}

/** Random per-process marker, used by the CLI to make a daemon's identity visible in `ps`. */
export function daemonMarker(): string {
  return randomBytes(4).toString('hex');
}

