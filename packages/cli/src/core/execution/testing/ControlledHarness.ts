/**
 * EAM-P07 — a CONTROLLED EXECUTABLE HARNESS.
 *
 * FD-008 §6 requires controlled local executable harnesses instead of mocks, so verification can
 * exercise the real production composition while F-02 forbids installing or authenticating a real AI
 * agent. This adapter implements the **real** `HarnessAdapter` contract — `descriptor`, `detect`,
 * `start`, `cancel`, `checkpoint`, `resume`, `health` — and does real work: it launches a real child
 * process, writes real files into the working directory it is given, and reports what happened.
 *
 * It is not a mock in the sense that matters: it is indistinguishable from any other harness adapter
 * to the scheduler, the supervisor, the registry, the resource gate, or the acceptance verifier. What
 * it does not do is call a language model.
 *
 * ## What makes it useful for verification
 *
 * - It records the exact `workingDir` it received, which is how CP-08 isolation is proved end to end.
 * - It can be told to fail, to be slow, or to write a specific file, so failure and recovery paths
 *   are exercised through the same composition production uses.
 * - It is observable: `executions` and `workingDirs` are the evidence, not a log line.
 */

import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { HarnessAdapter } from '../HarnessAdapter.js';
import type {
  ExecutionCheckpoint,
  HarnessAvailability,
  HarnessDescriptor,
  HarnessExecutionRequest,
  HarnessExecutionResult,
  HarnessHealth,
} from '../types.js';

const run = promisify(execFile);

export interface ControlledHarnessBehaviour {
  /** Harness id, so several controlled harnesses can coexist. */
  readonly id: string;
  /** Files to write into the working directory, relative path → content. */
  readonly write?: Readonly<Record<string, string>>;
  /** Append instead of overwrite, which makes concurrent writers observable. */
  readonly append?: Readonly<Record<string, string>>;
  /** Fail with this message instead of succeeding. */
  readonly failWith?: string;
  /** Sleep this long before returning, so overlap is real rather than nominal. */
  readonly delayMs?: number;
  /** Exit code for the real child process that is spawned. */
  readonly exitCode?: number;
  /**
   * Choose files per INVOCATION, from the working directory the run was given.
   *
   * Added for competitive execution (EAM-P07 CP-10), where several candidates run the same task
   * through the same harness: the difference between candidates has to come from something other
   * than the harness id, because the scheduler picks the harness and would route every candidate to
   * whichever one it preferred. Keying on the working directory — which is the candidate's isolated
   * worktree — makes each candidate's behaviour depend on its identity rather than its turn.
   *
   * Invocation-specific writes are applied after the static ones and take precedence per path.
   */
  readonly writeFor?: (context: { readonly workingDir: string; readonly taskId: string }) => Readonly<
    Record<string, string>
  >;
}

export interface ControlledHarnessRecord {
  readonly executionId: string;
  readonly taskId: string;
  readonly workingDir: string;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly status: string;
  /** Stdout of the real child process that ran. */
  readonly stdout: string;
  readonly filesWritten: readonly string[];
}

/**
 * A real, local, executable harness.
 *
 * Each `start()` spawns a real `sh -c` process in the requested working directory, then writes the
 * configured files there. The process is what makes this executable rather than simulated: if the
 * directory does not exist, or is not writable, the execution genuinely fails.
 */
export class ControlledHarness implements HarnessAdapter {
  readonly descriptor: HarnessDescriptor;
  private readonly records: ControlledHarnessRecord[] = [];
  private readonly cancelled = new Set<string>();

  constructor(private readonly behaviour: ControlledHarnessBehaviour) {
    this.descriptor = {
      id: behaviour.id,
      name: `Controlled harness ${behaviour.id}`,
      kind: 'local',
      provider: 'eamilos-controlled',
      command: process.execPath,
      args: [],
      capabilities: {
        codeGeneration: true,
        fileEditing: true,
        commandExecution: true,
        webResearch: false,
        communication: false,
        execution: true,
        local: true,
        remote: false,
        streaming: false,
        cancellation: true,
        checkpointResume: true,
        // Declares honestly whether it isolates; the ISOLATION itself is the scheduler's job.
        workspaceIsolation: true,
        multimodal: false,
        longContext: false,
      },
      supportedModes: ['execution'],
      status: 'AVAILABLE',
      version: '1.0.0-controlled',
      availability: {
        installed: true,
        authenticated: true,
        executable: true,
        checkedAt: new Date().toISOString(),
      },
    };
  }

  /** Every execution this harness performed, in order. The evidence for wiring tests. */
  get executions(): readonly ControlledHarnessRecord[] {
    return this.records;
  }

  /** The working directories this harness was actually given. */
  get workingDirs(): readonly string[] {
    return this.records.map((record) => record.workingDir);
  }

  async detect(): Promise<HarnessAvailability> {
    return {
      installed: true,
      authenticated: true,
      executable: true,
      checkedAt: new Date().toISOString(),
    };
  }

  async start(
    request: HarnessExecutionRequest,
    onOutput?: (chunk: string) => void,
  ): Promise<HarnessExecutionResult> {
    const startedAt = new Date().toISOString();

    if (this.behaviour.delayMs !== undefined && this.behaviour.delayMs > 0) {
      await new Promise((resolveSleep) => setTimeout(resolveSleep, this.behaviour.delayMs));
    }

    // A REAL child process in the REAL working directory. `pwd` is the observable proof that the
    // scheduler routed this attempt where it claimed.
    let stdout = '';
    let exitCode = this.behaviour.exitCode ?? 0;
    try {
      const result = await run(
        process.execPath,
        ['-e', "console.log(process.cwd()); console.log('controlled-harness-ran')"],
        { cwd: request.workingDir },
      );
      stdout = result.stdout.trim();
      onOutput?.(result.stdout);
    } catch (error) {
      const failure = error as { stdout?: string; code?: number; message?: string };
      stdout = (failure.stdout ?? '').trim();
      exitCode = typeof failure.code === 'number' ? failure.code : 1;
      if (this.behaviour.failWith === undefined) {
        // A directory that does not exist is a real failure and must be reported as one.
        return this.result(request, startedAt, 'FAILED', stdout, [], {
          type: 'WORKER_UNAVAILABLE',
          message: `controlled harness could not run in '${request.workingDir}': ${failure.message ?? 'unknown error'}`,
        });
      }
    }

    if (this.cancelled.has(request.executionId)) {
      return this.result(request, startedAt, 'CANCELLED', stdout, [], {
        type: 'UNKNOWN',
        message: 'cancelled before completion',
      });
    }

    if (this.behaviour.failWith !== undefined) {
      return this.result(request, startedAt, 'FAILED', stdout, [], {
        type: 'VALIDATION_FAILED',
        message: this.behaviour.failWith,
      });
    }

    if (exitCode !== 0) {
      return this.result(request, startedAt, 'FAILED', stdout, [], {
        type: 'CRASH',
        message: `controlled harness exited ${exitCode}`,
      });
    }

    const filesWritten: string[] = [];
    const dynamic = this.behaviour.writeFor?.({ workingDir: request.workingDir, taskId: request.taskId }) ?? {};
    const effectiveWrite: Record<string, string> = { ...(this.behaviour.write ?? {}), ...dynamic };
    for (const [relative, content] of Object.entries(effectiveWrite)) {
      const target = join(request.workingDir, relative);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, 'utf8');
      filesWritten.push(relative);
    }
    for (const [relative, content] of Object.entries(this.behaviour.append ?? {})) {
      const target = join(request.workingDir, relative);
      mkdirSync(dirname(target), { recursive: true });
      appendFileSync(target, content, 'utf8');
      filesWritten.push(relative);
    }

    return this.result(request, startedAt, 'COMPLETED', stdout, filesWritten);
  }

  async cancel(executionId: string): Promise<void> {
    this.cancelled.add(executionId);
  }

  async checkpoint(executionId: string): Promise<ExecutionCheckpoint> {
    const record = this.records.find((candidate) => candidate.executionId === executionId);
    return {
      id: `controlled-ckpt-${executionId}`,
      missionId: record ? 'recorded' : 'unknown',
      taskId: record?.taskId ?? 'unknown',
      executionId,
      harnessId: this.behaviour.id,
      nodeId: 'local',
      createdAt: new Date().toISOString(),
      progress: { completedSteps: [], remainingSteps: [] },
      output: '',
      artifacts: [],
      metadata: {},
    };
  }

  async resume(
    _checkpoint: ExecutionCheckpoint,
    request: HarnessExecutionRequest,
    onOutput?: (chunk: string) => void,
  ): Promise<HarnessExecutionResult> {
    return this.start(request, onOutput);
  }

  async health(): Promise<HarnessHealth> {
    return {
      harnessId: this.behaviour.id,
      status: 'AVAILABLE',
      lastCheckedAt: new Date().toISOString(),
      successCount: this.records.filter((record) => record.status === 'COMPLETED').length,
      failureCount: this.records.filter((record) => record.status !== 'COMPLETED').length,
      consecutiveFailures: 0,
    };
  }

  private result(
    request: HarnessExecutionRequest,
    startedAt: string,
    status: 'COMPLETED' | 'FAILED' | 'CANCELLED',
    stdout: string,
    filesWritten: readonly string[],
    error?: { type: 'WORKER_UNAVAILABLE' | 'VALIDATION_FAILED' | 'CRASH' | 'UNKNOWN'; message: string },
  ): HarnessExecutionResult {
    const completedAt = new Date().toISOString();
    this.records.push({
      executionId: request.executionId,
      taskId: request.taskId,
      workingDir: request.workingDir,
      startedAt,
      completedAt,
      status,
      stdout,
      filesWritten,
    });

    return {
      executionId: request.executionId,
      missionId: request.missionId,
      taskId: request.taskId,
      harnessId: request.harnessId,
      nodeId: request.nodeId,
      status,
      output: stdout,
      artifacts: [],
      fileChanges: [],
      evidence: [`controlled harness ran in ${request.workingDir}`],
      ...(error === undefined
        ? {}
        : { error: { ...error, retryable: false, fallbackEligible: false } }),
      metrics: {
        startedAt,
        completedAt,
        durationMs: Date.parse(completedAt) - Date.parse(startedAt),
      },
    };
  }
}
