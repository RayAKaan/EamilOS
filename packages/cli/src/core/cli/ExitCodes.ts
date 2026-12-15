/**
 * EAM-P02 CP-08 / DEF-205 — one authority for command exit status.
 *
 * Before this, every command decided its own exit code ad hoc. `run --mission`
 * exited 0 after doing nothing, `mission run` exited 0 on a blocked mission, and a
 * failed verification was indistinguishable from success. A caller (CI, a script, an
 * operator) could not tell "verified success" from "nothing happened".
 *
 * The codes below follow sysexits conventions where they exist, and reserve 0 for a
 * genuine, verified engineering outcome.
 */
export enum ExitCode {
  /** Verified success: the requested work executed and was accepted. */
  Ok = 0,
  /** Generic failure with no more specific code. */
  Failure = 1,
  /** Blocked: the work could not run because a resource (e.g. harness) is missing. */
  Blocked = 2,
  /** Idle: the mission had no executable work at all. */
  Idle = 3,
  /** Incomplete: work exists but did not all complete. */
  Incomplete = 8,
  /** Execution failed: the work ran and failed. */
  ExecutionFailed = 4,
  /** Validation failed or was inconclusive: the work ran but was not accepted. */
  ValidationFailed = 5,
  /** Cancelled by the operator or the system. */
  Cancelled = 6,
  /** Timed out. */
  TimedOut = 7,
  /** Invalid invocation: bad arguments, unusable mission definition. */
  InvalidUsage = 64,
  /** Runtime failure: the runtime itself could not proceed. */
  RuntimeFailure = 70,
  /** Accepted asynchronously: the request was queued, not completed. */
  Accepted = 75,
}

/**
 * Every outcome a mission run can end in, classified into one exit code.
 * Exhaustive by construction: adding an outcome without extending this map is a
 * compile error.
 */
export type MissionOutcome =
  | 'VERIFIED_SUCCESS'
  | 'BLOCKED'
  | 'IDLE'
  | 'INCOMPLETE'
  | 'EXECUTION_FAILED'
  | 'VALIDATION_FAILED'
  | 'CANCELLED'
  | 'TIMED_OUT'
  | 'INVALID'
  | 'RUNTIME_FAILURE'
  | 'ACCEPTED_ASYNC'
  | 'AWAITING_APPROVAL';

const OUTCOME_TO_CODE: Record<MissionOutcome, ExitCode> = {
  VERIFIED_SUCCESS: ExitCode.Ok,
  BLOCKED: ExitCode.Blocked,
  IDLE: ExitCode.Idle,
  INCOMPLETE: ExitCode.Incomplete,
  EXECUTION_FAILED: ExitCode.ExecutionFailed,
  VALIDATION_FAILED: ExitCode.ValidationFailed,
  CANCELLED: ExitCode.Cancelled,
  TIMED_OUT: ExitCode.TimedOut,
  INVALID: ExitCode.InvalidUsage,
  RUNTIME_FAILURE: ExitCode.RuntimeFailure,
  ACCEPTED_ASYNC: ExitCode.Accepted,
  AWAITING_APPROVAL: ExitCode.Incomplete,
};

export function exitCodeFor(outcome: MissionOutcome): ExitCode {
  return OUTCOME_TO_CODE[outcome];
}

/** Human-facing meaning, used in command output so the code is not a mystery. */
export function describeExitCode(code: ExitCode): string {
  switch (code) {
    case ExitCode.Ok: return 'verified success';
    case ExitCode.Failure: return 'failure';
    case ExitCode.Blocked: return 'blocked by a missing resource';
    case ExitCode.Idle: return 'idle: the mission has no executable work';
    case ExitCode.Incomplete: return 'incomplete: work remains or did not complete';
    case ExitCode.ExecutionFailed: return 'execution failed';
    case ExitCode.ValidationFailed: return 'acceptance verification failed';
    case ExitCode.Cancelled: return 'cancelled';
    case ExitCode.TimedOut: return 'timed out';
    case ExitCode.InvalidUsage: return 'invalid invocation';
    case ExitCode.RuntimeFailure: return 'runtime failure';
    case ExitCode.Accepted: return 'accepted but not completed';
  }
}

/**
 * Classify a mission run result.
 *
 * `completed` is only true when the authoritative CompletionEngine reached a
 * verdict, so it is the sole route to exit 0. Everything else is a non-success.
 */
export interface MissionOutcomeInput {
  /** Authoritative verified completion. */
  completed?: boolean;
  /** Verification failed or was inconclusive. */
  verificationFailed?: boolean;
  /** Could not run for a resource reason. */
  blocked?: boolean;
  /** No executable work. */
  idle?: boolean;
  /** Mission status as recorded by the engine. */
  status?: string;
  /** Lifecycle outcomes recorded during the run, when available. */
  lifecycleOutcomes?: readonly string[];
}

export function classifyMissionOutcome(input: MissionOutcomeInput): MissionOutcome {
  if (input.status === 'cancelled') return 'CANCELLED';
  if (input.completed === true) return 'VERIFIED_SUCCESS';
  if (input.verificationFailed === true) return 'VALIDATION_FAILED';
  if (input.blocked === true) return 'BLOCKED';
  if (input.idle === true) return 'IDLE';

  const outcomes = input.lifecycleOutcomes ?? [];
  if (outcomes.some((outcome) => outcome === 'EXECUTED_TIMED_OUT')) return 'TIMED_OUT';
  if (outcomes.some((outcome) => outcome === 'EXECUTED_FAILED')) return 'EXECUTION_FAILED';
  if (outcomes.some((outcome) => outcome.startsWith('EXECUTED_'))) return 'INCOMPLETE';

  if (input.status === 'failed') return 'EXECUTION_FAILED';
  if (input.status === 'blocked') return 'BLOCKED';

  // Nothing ran and nothing failed: the mission did not produce a result.
  return 'INCOMPLETE';
}

/**
 * Shared helper: given a MissionStartResult-shaped value, set the process exit code
 * from the classified outcome and return the outcome. Used by every command that
 * runs a mission, so they cannot drift apart (CP-08).
 */
export function applyMissionExitCode(result: {
  completed?: boolean;
  verificationFailed?: boolean;
  blocked?: boolean;
  idle?: boolean;
  status?: string;
  lifecycle?: Array<{ outcome: string }>;
} | undefined): MissionOutcome {
  const outcome = classifyMissionOutcome({
    completed: result?.completed,
    verificationFailed: result?.verificationFailed,
    blocked: result?.blocked,
    idle: result?.idle,
    status: result?.status,
    lifecycleOutcomes: result?.lifecycle?.map((entry) => entry.outcome),
  });
  process.exitCode = exitCodeFor(outcome);
  return outcome;
}
