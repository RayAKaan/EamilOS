/**
 * EAM-P07 MD-012 Workstream B — process liveness and recovery (P07-D-12).
 *
 * ## The defect this closes
 *
 * `commands/run.ts` and `commands/mission.ts` passed `livenessOf: () => 'unknown'` — a hardcoded
 * constant. The ownership layer is built to REFUSE to guess, so an always-unknown answer is not a
 * conservative default: it is a permanent block. A dead attempt's claim could never be released, because
 * nothing ever established that its process had ended.
 *
 * ## The distinction this module exists to preserve
 *
 * **Unknown is not terminated.** A missing terminal, an expired lease, an unreachable worker and a
 * deleted record are all evidence that we could not look — not evidence that the process stopped. A
 * replacement admitted on that basis can run concurrently with a live original, which is how two writers
 * end up in one workspace.
 *
 * ## PID is not identity
 *
 * A bare PID is reused by the kernel. `kill(pid, 0)` therefore answers "some process with this number
 * exists", which after reuse may be a completely unrelated process — and reporting that as `live` blocks
 * recovery forever, while reporting it as `ended` authorises a concurrent replacement. Identity here is
 * the kernel's own start time (`/proc/<pid>/stat` field 22, plus the boot id), which cannot be reused
 * while the original still exists.
 */

import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { isAbsolute } from 'node:path';

/** How an execution was identified when it was launched. Persisted with the attempt. */
export interface ProcessIdentity {
  readonly pid: number;
  /**
   * Kernel start time in clock ticks since boot (`/proc/<pid>/stat` field 22).
   *
   * Together with `pid` this is stable for the lifetime of one process and never repeats, so it survives
   * PID reuse. On platforms without `/proc` this is absent and identity falls back to pid alone — which
   * is weaker, and is reported as `identity_strength: 'pid_only'` rather than silently treated as equal.
   */
  readonly startTime?: string;
  /** Boot identifier, so a start time from a previous boot cannot be compared with one from this boot. */
  readonly bootId?: string;
  readonly host?: string;
}

/**
 * The answer to "is this execution still running".
 *
 * Every non-active outcome is distinct on purpose; collapsing them is how "we could not look" becomes
 * "it is dead".
 */
export type LivenessObservation =
  | { readonly kind: 'active'; readonly detail: string; readonly identityStrength: IdentityStrength }
  | { readonly kind: 'terminated'; readonly detail: string; readonly evidence: 'exit_observed' | 'signal_observed' | 'process_absent' | 'identity_replaced' }
  | { readonly kind: 'mismatch'; readonly detail: string }
  | { readonly kind: 'never_started'; readonly detail: string }
  | { readonly kind: 'backend_unavailable'; readonly detail: string }
  | { readonly kind: 'worker_unreachable'; readonly detail: string }
  | { readonly kind: 'stale'; readonly detail: string }
  | { readonly kind: 'unknown'; readonly detail: string };

export type IdentityStrength = 'pid_start_time_boot' | 'pid_start_time' | 'pid_only';

/** Identity captured at launch, so liveness can be compared against the RIGHT process. */
let ownIdentity: ProcessIdentity | undefined;

export function readProcessIdentity(pid: number): ProcessIdentity | undefined {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  // The start time of our own process cannot change, and probing it is expensive on Windows and
  // macOS. Cache the COMPLETE identity (including boot id) so a repeat call cannot lose strength.
  if (pid === process.pid && ownIdentity !== undefined) return ownIdentity;
  const identity: { pid: number; startTime?: string; bootId?: string } = { pid };
  try {
    // Field 22 of /proc/<pid>/stat is starttime. Fields 1 and 2 may contain spaces and parentheses,
    // so the split starts after the LAST ')' rather than counting commas from the beginning.
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const startTime = after[19];
    if (startTime !== undefined) identity.startTime = startTime;
  } catch {
    if (process.platform === 'win32') {
      // Windows has no /proc. PowerShell exposes the kernel creation time through
      // Get-Process.StartTime, so identity is not silently downgraded to pid-only there.
      try {
        const probe = spawnSync('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-Command',
          `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`,
          // PowerShell startup is ~3–4s even when idle, so a 5s bound turns process-creation
          // contention (a loaded test machine) into a missing identity and a false 'pid_only'.
          // The timeout is only a bound on a hung probe; it does not change what is observed.
        ], { encoding: 'utf8', windowsHide: true, timeout: 20_000 });
        const ticks = probe.stdout?.trim();
        if (ticks !== undefined && /^\d+$/.test(ticks)) identity.startTime = ticks;
      } catch {
        // Access denied or a vanished process: identity strength stays pid-only and says so.
      }
    } else {
      // POSIX without /proc (macOS, and other BSDs): ps exposes the same absolute start time.
      // `lstart` is a fixed-format absolute timestamp, so it is stable for one process and usable
      // as identity; `etime` would not be.
      try {
        const probe = spawnSync('ps', ['-p', String(pid), '-o', 'lstart='], {
          encoding: 'utf8', windowsHide: true, timeout: 10_000,
        });
        const started = probe.stdout?.trim();
        if (started) identity.startTime = started;
      } catch {
        /* access denied or vanished: pid-only, reported as such */
      }
    }
  }
  try {
    identity.bootId = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  } catch {
    /* optional */
  }
  if (pid === process.pid && identity.startTime !== undefined) {
    ownIdentity = {
      pid,
      startTime: identity.startTime,
      ...(identity.bootId === undefined ? {} : { bootId: identity.bootId }),
      ...(process.platform === 'win32' ? { host: process.env.COMPUTERNAME } : {}),
    };
  }
  return identity;
}

function identityStrengthOf(identity: ProcessIdentity): IdentityStrength {
  if (identity.startTime !== undefined && identity.bootId !== undefined) return 'pid_start_time_boot';
  if (identity.startTime !== undefined) return 'pid_start_time';
  return 'pid_only';
}

/** Does a process with this pid exist at all? Deliberately NOT used as proof of the same process. */
function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // EPERM means it exists but belongs to another user — still an existence answer, not a death.
    return code === 'EPERM';
  }
}

/**
 * Observe one execution.
 *
 * The order of checks is the whole argument: existence first, then identity, then equivalence. A pid that
 * exists with a DIFFERENT start time is `mismatch`, not `active` and not `terminated` — the original ended
 * and something else took its number, and neither answer can be inferred without more evidence.
 */
export function observeProcess(input: {
  readonly identity: ProcessIdentity | undefined;
  /** Set when the launcher already saw the process exit; the strongest evidence available. */
  readonly observedExit?: { readonly exitCode: number | null; readonly signal: number | null };
  /** Set when the backend cannot be reached at all (e.g. no terminal core answering). */
  readonly backendError?: string;
  /** True when the attempt record exists but no process was ever launched for it. */
  readonly neverStarted?: boolean;
  /** Timestamp of the last observation, so a caller can tell a stale reading from a fresh one. */
  readonly now?: () => number;
}): LivenessObservation {
  if (input.neverStarted === true) {
    return { kind: 'never_started', detail: 'the attempt record exists but no process was launched for it' };
  }
  if (input.observedExit !== undefined) {
    const { exitCode, signal } = input.observedExit;
    return signal !== null && signal !== 0
      ? { kind: 'terminated', evidence: 'signal_observed', detail: `the process was signalled (${signal})` }
      : { kind: 'terminated', evidence: 'exit_observed', detail: `the process exited with status ${exitCode}` };
  }
  if (input.identity === undefined) {
    // No identity and no exit: we cannot look. Not a termination.
    return {
      kind: 'unknown',
      detail:
        'no process identity was recorded for this attempt, so its liveness cannot be established; ' +
        'this is not evidence that it ended',
    };
  }
  if (!isAbsolute('/')) {
    return { kind: 'backend_unavailable', detail: 'no process observation backend on this platform' };
  }
  if (input.backendError !== undefined) {
    return {
      kind: 'backend_unavailable',
      detail: `the process backend could not be reached: ${input.backendError}`,
    };
  }

  const strength = identityStrengthOf(input.identity);
  if (!pidExists(input.identity.pid)) {
    // The pid is gone, so the process that held it is gone. This is real evidence, though weaker than an
    // observed exit, because it cannot distinguish "ended" from "never existed" on its own — the record
    // said it was launched, so it existed.
    return { kind: 'terminated', evidence: 'process_absent', detail: `no process with pid ${input.identity.pid} exists` };
  }

  const current = readProcessIdentity(input.identity.pid);
  if (
    input.identity.startTime !== undefined &&
    current?.startTime !== undefined &&
    current.startTime !== input.identity.startTime
  ) {
    return {
      kind: 'mismatch',
      detail:
        `pid ${input.identity.pid} now belongs to a different process (start time ${current.startTime}, ` +
        `expected ${input.identity.startTime}); the original ended and its pid was reused`,
    };
  }
  if (
    input.identity.bootId !== undefined &&
    current?.bootId !== undefined &&
    current.bootId !== input.identity.bootId
  ) {
    return {
      kind: 'mismatch',
      detail: 'the host rebooted since the identity was recorded, so no process from that boot survives',
    };
  }

  return {
    kind: 'active',
    identityStrength: strength,
    detail:
      `pid ${input.identity.pid} is running and its start time matches the recorded identity ` +
      `(strength: ${strength})`,
  };
}

/**
 * Map an observation onto the three-way answer the ownership layer accepts.
 *
 * `active` → 'live'. Unambiguous termination → 'ended'. **Everything else → 'unknown'**, including a pid
 * mismatch and a backend failure. That is the conservative direction: refusing recovery is recoverable,
 * admitting a concurrent replacement is not.
 */
export function toAttemptLiveness(observation: LivenessObservation): 'live' | 'ended' | 'unknown' {
  switch (observation.kind) {
    case 'active':
      return 'live';
    case 'terminated':
      return 'ended';
    case 'never_started':
    case 'mismatch':
    case 'backend_unavailable':
    case 'worker_unreachable':
    case 'stale':
    case 'unknown':
      return 'unknown';
  }
}

/**
 * Whether this observation authorises admitting a replacement generation.
 *
 * Only established termination does. A `mismatch` is deliberately NOT authorisation even though it
 * strongly suggests the original ended: "strongly suggests" is the class of reasoning that produced the
 * defect this module exists to fix.
 */
export function authorisesReplacement(observation: LivenessObservation): boolean {
  return observation.kind === 'terminated';
}

/** One line for an operator, stating what is known and what is not. */
export function describeLiveness(observation: LivenessObservation): string {
  switch (observation.kind) {
    case 'active':
      return `ACTIVE — ${observation.detail}`;
    case 'terminated':
      return `TERMINATED (${observation.evidence}) — ${observation.detail}`;
    case 'mismatch':
      return `IDENTITY MISMATCH — ${observation.detail}; termination is NOT established`;
    case 'never_started':
      return `NEVER STARTED — ${observation.detail}`;
    case 'backend_unavailable':
      return `BACKEND UNAVAILABLE — ${observation.detail}; this is not evidence of termination`;
    case 'worker_unreachable':
      return `WORKER UNREACHABLE — ${observation.detail}; this is not evidence of termination`;
    case 'stale':
      return `STALE OBSERVATION — ${observation.detail}`;
    case 'unknown':
      return `UNKNOWN — ${observation.detail}`;
  }
}

/**
 * Observe a persisted attempt record and answer in the ownership layer's three-way vocabulary.
 *
 * This is the adapter the production callers use. It exists so the mapping from "what the record says"
 * to "what we could observe" is in one place rather than repeated at each call site — and so a call site
 * cannot quietly substitute a constant for an observation, which is exactly how P07-D-12 arose.
 */
export function observeAttemptLiveness(previous: {
  readonly attemptId: string;
  readonly processIdentity?: ProcessIdentity;
}): 'live' | 'ended' | 'unknown' {
  // A record with no identity cannot be observed. Reported as unknown, which blocks replacement rather
  // than authorising it — the conservative direction, because refusing recovery is recoverable.
  if (previous.processIdentity === undefined) {
    return 'unknown';
  }
  return toAttemptLiveness(observeProcess({ identity: previous.processIdentity }));
}
