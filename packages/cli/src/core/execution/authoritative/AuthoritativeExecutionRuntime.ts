/**
 * EAM-P06 CP-08 — the authoritative execution runtime.
 *
 * ## The problem this closes
 *
 * CP-02 F-06-02 established that EamilOS had **two parallel process-launch paths**, and that the
 * production `run` command took the older one:
 *
 *     run.ts → SessionOrchestrator → AgentFactory → <ConcreteAgent>.sendOneShot()
 *                                             └─ private crossSpawn()   ← one per agent class
 *
 * while a better-typed path (`UniversalHarnessAdapter` → `UniversalAgentRuntime` →
 * `TerminalSessionManager`) existed but was unreachable from `run`. `InvocationAuthority` (EAM-P04
 * I-02) had already recorded the consequence: the argv that was *evaluated* was not the argv that
 * *ran*.
 *
 * Adding a seventh spawn site for Herdr would have made the duplication worse, not better. So this
 * module is **one** place where an authorised attempt becomes a real operating-system process, and
 * the choice of backend — Herdr terminal or inherited local spawn — is made here and nowhere else.
 *
 * ## Ownership, stated per §6 of the continuation directive
 *
 * | Concern | Owner |
 * |---|---|
 * | Process creation | **this runtime** (delegating to the backend) |
 * | PTY creation | the backend (`hc` allocates the terminal) |
 * | Process observation | the backend, surfaced as facts by this runtime |
 * | Termination | this runtime, asserting on **records**, never on call success (§G-31) |
 * | Session persistence | the backend where supported (`--keep`), otherwise EamilOS durable state |
 * | Exit reconciliation | this runtime |
 * | Process descendant handling | the backend (`hc` owns the process group) |
 *
 * ## The invariant that is easiest to break
 *
 * **No attempt gets two processes.** `execute()` launches once. A retry is a *new attempt* with a
 * new id, decided by orchestration above — not a second spawn inside this call. That is what makes
 * "do not retain two independent process-launch paths for the same attempt" checkable rather than
 * aspirational.
 */

import { randomUUID } from 'node:crypto';

import type {
  TerminalBackend,
  TerminalHandle,
  TerminationObservation,
} from '../../terminal/backend/TerminalBackendContract.js';

export type ExecutionBackendKind = 'herdr' | 'local';

export interface AuthoritativeExecutionRequest {
  /** Stable attempt identity. Two executes with the same id are a caller error, not a retry. */
  readonly attemptId: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly label?: string;
  readonly correlation?: {
    readonly missionId?: string;
    readonly taskId?: string;
    readonly executionId?: string;
  };
  /** Opt into backend-side recovery across restart, where the backend supports it. */
  readonly keep?: boolean;
  /** Bound on how long we wait for the attempt to settle. */
  readonly timeoutMs?: number;
}

/** What actually happened, as opposed to what was requested. */
export interface AuthoritativeExecutionResult {
  readonly attemptId: string;
  /** Which backend produced the process. Reported, never inferred (§G-41/42). */
  readonly backend: ExecutionBackendKind;
  /** Backend-native address where one exists (Herdr `address`). Opaque; never format-validated. */
  readonly address?: string;
  readonly pid?: number;
  readonly output: string;
  readonly exitCode: number | null;
  readonly termination: TerminationObservation;
  readonly durationMs: number;
  /**
   * Present when the attempt could not be run at all. Distinct from a failed run: a nil result
   * means no process was created, and no completion may be claimed from it.
   */
  readonly refusal?: { readonly why: string; readonly kind: 'backend_unavailable' | 'launch_rejected' };
}

/** The signal numbers we can state without guessing. Anything absent maps to null, not to a guess. */
const SIGNAL_NUMBERS: Readonly<Record<string, number>> = {
  SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGILL: 4, SIGTRAP: 5, SIGABRT: 6, SIGBUS: 7, SIGFPE: 8,
  SIGKILL: 9, SIGUSR1: 10, SIGSEGV: 11, SIGUSR2: 12, SIGPIPE: 13, SIGALRM: 14, SIGTERM: 15,
};

const executions = new Map<string, AuthoritativeExecutionResult>();
const reserved = new Set<string>();
/**
 * Attempt ids that have an OPEN interactive session.
 *
 * Found by CP-13's duplicate-launch test failing honestly: `openSession()` reserved an id but did
 * not record it anywhere `execute()` consulted, so `execute()` on the same id launched a **second
 * process**. Reservation alone is not a guard — the guard must cover both entry points.
 */
const openSessions = new Map<string, string>();

/**
 * The single composition point for an authorised attempt.
 *
 * When a `TerminalBackend` is supplied, the process is created by it (a real Herdr terminal).
 * Otherwise the inherited local path is used, which is what keeps headless and Herdr-less
 * environments working (§15: fallback must preserve policy, ownership and continuity, and must
 * never start another process merely because a backend is unreachable).
 */
export class AuthoritativeExecutionRuntime {
  constructor(private readonly backend: TerminalBackend | null = null) {}

  /** Which backend will be used, without starting anything. */
  describe(): { kind: ExecutionBackendKind; reason?: string } {
    if (this.backend) return { kind: 'herdr' };
    return {
      kind: 'local',
      reason: 'No terminal backend was supplied, so execution uses the inherited local spawn path.',
    };
  }

  /**
   * Reserve an attempt id. Re-reserving an id that is live or already executed is refused.
   *
   * This is the duplicate-launch guard. It is deliberately a separate, explicit step rather than
   * something `execute()` infers, because the caller must be able to fail *before* anything is
   * created — which is the whole point of refusing a duplicate.
   */
  reserve(attemptId: string): { readonly ok: true } | { readonly ok: false; readonly why: string } {
    if (reserved.has(attemptId)) {
      return {
        ok: false,
        why: `Attempt '${attemptId}' is already reserved or executed. A duplicate launch is refused rather than started twice.`,
      };
    }
    reserved.add(attemptId);
    return { ok: true };
  }

  /**
   * Run one attempt, once.
   *
   * Refuses if the attempt id was already executed — even if `reserve()` was skipped — because the
   * guard must not depend on a caller remembering to reserve.
   */
  async execute(request: AuthoritativeExecutionRequest): Promise<AuthoritativeExecutionResult> {
    const open = openSessions.get(request.attemptId);
    if (open) {
      throw new Error(
        `Attempt '${request.attemptId}' already has an open interactive session on terminal '${open}'. ` +
          'Starting a second process for the same attempt is the duplicate launch this runtime prevents.',
      );
    }

    const already = executions.get(request.attemptId);
    if (already) {
      throw new Error(
        `Attempt '${request.attemptId}' has already executed on the '${already.backend}' backend. ` +
          'A retry is a new attempt with a new id; silently starting a second process for the same ' +
          'attempt is the duplicate launch this runtime exists to prevent.',
      );
    }
    reserved.add(request.attemptId);

    const started = Date.now();
    const result = this.backend
      ? await this.executeOnHerdr(request, started)
      : await this.executeLocally(request, started);

    executions.set(request.attemptId, result);
    return result;
  }

  /**
   * Reconcile an attempt against reality — the primitive startup recovery and reattachment need.
   *
   * Deliberately takes a lookup function rather than inventing one: this runtime knows which
   * attempts it executed in this process, and nothing more. Durable attempt state lives in the
   * continuity layer (§D.4 — EamilOS has one checkpoint/memory authority and this is not it).
   */
  reconcile(
    attemptId: string,
    resolveAddress: (attemptId: string) => string | undefined,
  ): { readonly attemptId: string; readonly address?: string; readonly known: boolean } {
    const known = executions.get(attemptId);
    const address = known?.address ?? resolveAddress(attemptId);
    return { attemptId, known: known !== undefined, ...(address ? { address } : {}) };
  }

  /**
   * Open a session **without waiting for it to end**.
   *
   * `execute()` settles before returning, which is right for a one-shot attempt and wrong for an
   * interactive one: CP-13 needs two sessions alive at once, and CP-09 needs to steer a session that
   * is still running. Found when a multi-session test blocked for the process's whole lifetime.
   *
   * The returned handle uses the same `address` identity, so cancellation, observation and
   * reattachment share one key. The attempt id is reserved here too, so concurrency cannot smuggle a
   * duplicate launch past the guard.
   */
  async openSession(
    request: AuthoritativeExecutionRequest,
  ): Promise<{ readonly attemptId: string; readonly address: string; readonly pid?: number }> {
    if (executions.has(request.attemptId)) {
      throw new Error(
        `Attempt '${request.attemptId}' has already executed. Starting a second process for it is the duplicate launch this runtime prevents.`,
      );
    }
    const existing = openSessions.get(request.attemptId);
    if (existing) {
      throw new Error(
        `Attempt '${request.attemptId}' already has an open session on terminal '${existing}'.`,
      );
    }
    const reservation = this.reserve(request.attemptId);
    if (!reservation.ok) throw new Error(reservation.why);

    const backend = this.backend;
    if (!backend) {
      throw new Error(
        'No terminal backend is composed, so an interactive session cannot be opened. ' +
          'The inherited local path only supports settled one-shot execution.',
      );
    }

    const capabilities = await backend.capabilities();
    if (!capabilities.available) {
      throw new Error(`Herdr terminals are unavailable: ${capabilities.reason ?? 'no reason given'}`);
    }

    const handle = await backend.start({
      argv: request.argv,
      cwd: request.cwd,
      ...(request.env ? { env: request.env } : {}),
      ...(request.label ? { name: request.label } : {}),
      ...(request.keep ? { keep: true } : {}),
      ...(request.correlation ? { correlation: request.correlation } : {}),
    });

    const facts = await handle.facts();
    openSessions.set(request.attemptId, handle.address);
    return {
      attemptId: request.attemptId,
      address: handle.address,
      ...(facts.pid !== null ? { pid: facts.pid } : {}),
    };
  }

  /** Close out an interactive session record once its terminal has ended. */
  closeSession(attemptId: string): boolean {
    return openSessions.delete(attemptId);
  }

  /** Test/diagnostic view of what this runtime has executed. */
  history(): readonly AuthoritativeExecutionResult[] {
    return [...executions.values()];
  }

  // ── backends ─────────────────────────────────────────────────────────────────────────────────

  private async executeOnHerdr(
    request: AuthoritativeExecutionRequest,
    started: number,
  ): Promise<AuthoritativeExecutionResult> {
    const backend = this.backend!;

    const capabilities = await backend.capabilities();
    if (!capabilities.available) {
      return {
        attemptId: request.attemptId,
        backend: 'herdr',
        output: '',
        exitCode: null,
        termination: { kind: 'unknown', why: capabilities.reason ?? 'backend unavailable' },
        durationMs: Date.now() - started,
        refusal: { why: capabilities.reason ?? 'Terminal backend unavailable.', kind: 'backend_unavailable' },
      };
    }

    let handle: TerminalHandle;
    try {
      handle = await backend.start({
        argv: request.argv,
        cwd: request.cwd,
        ...(request.env ? { env: request.env } : {}),
        ...(request.label ? { name: request.label } : {}),
        ...(request.keep ? { keep: true } : {}),
        ...(request.correlation ? { correlation: request.correlation } : {}),
      });
    } catch (error) {
      return {
        attemptId: request.attemptId,
        backend: 'herdr',
        output: '',
        exitCode: null,
        termination: { kind: 'unknown', why: 'the terminal could not be created' },
        durationMs: Date.now() - started,
        refusal: {
          why: error instanceof Error ? error.message : String(error),
          kind: 'launch_rejected',
        },
      };
    }

    const settled = await this.awaitSettlement(handle, request.timeoutMs ?? 120_000);
    const facts = settled.facts;

    return {
      attemptId: request.attemptId,
      backend: 'herdr',
      address: handle.address,
      ...(facts.pid !== null ? { pid: facts.pid } : {}),
      output: settled.output,
      exitCode: settled.facts.termination.kind === 'ended' ? settled.facts.termination.exitCode : null,
      termination: facts.termination,
      durationMs: Date.now() - started,
    };
  }

  private async executeLocally(
    request: AuthoritativeExecutionRequest,
    started: number,
  ): Promise<AuthoritativeExecutionResult> {
    const { spawn } = await import('node:child_process');

    return new Promise<AuthoritativeExecutionResult>((resolve) => {
      const child = spawn(request.argv[0]!, [...request.argv.slice(1)], {
        cwd: request.cwd,
        env: { ...process.env, ...(request.env ?? {}) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let output = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        output += chunk.toString();
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        output += chunk.toString();
      });

      let finished = false;
      const finish = (exitCode: number | null, signal: number | null) => {
        if (finished) return;
        finished = true;
        const finishedMs = Date.now();
        resolve({
          attemptId: request.attemptId,
          backend: 'local',
          ...(child.pid !== undefined ? { pid: child.pid } : {}),
          output,
          exitCode,
          termination: {
            kind: 'ended',
            reason: signal ? 'killed' : 'exited',
            exitCode,
            signal,
            finishedMs,
          },
          durationMs: finishedMs - started,
        });
      };

      child.on('error', () => finish(null, null));
      child.on('close', (code, signal) => {
        // Node reports a signal *name*; the contract carries the OS number where known. We do not
        // invent a number from a name — an unknown mapping yields null rather than a guess.
        finish(code, signal === null ? null : SIGNAL_NUMBERS[signal] ?? null);
      });

      if (request.timeoutMs) {
        setTimeout(() => {
          if (finished) return;
          child.kill('SIGKILL');
        }, request.timeoutMs).unref?.();
      }
    });
  }

  private async awaitSettlement(
    handle: TerminalHandle,
    timeoutMs: number,
  ): Promise<{ facts: Awaited<ReturnType<TerminalHandle['facts']>>; output: string }> {
    const deadline = Date.now() + timeoutMs;
    let facts = await handle.facts();

    while (facts.termination.kind === 'running' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      facts = await handle.facts();
    }

    let output = '';
    try {
      output = (await (this.backend as unknown as { readScreen?: (a: string) => Promise<{ text: string }> })
        .readScreen?.(handle.address))?.text ?? '';
    } catch {
      output = '';
    }
    return { facts, output };
  }
}
