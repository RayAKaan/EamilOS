/**
 * Ownership and liveness safety: may this task be reissued to a replacement worker? — MD-013 §9.
 *
 * ## The rule this encodes
 *
 * §9.2 is the one that matters and it is a *negative* rule: **unknown termination must block incompatible
 * replacement.** A cancellation request, a lease expiry, a dropped connection, or a missing terminal
 * association each tell you something about the *relationship* to the worker. None of them tells you the
 * worker's process has ended. Two live processes running one task is the worst outcome available — worse
 * than a stalled task, because it is silently corrupting rather than visibly stuck.
 *
 * `FencedOwnership.deathFromUnreachability()` already states this. Nothing applied it. A coordinator could
 * therefore reissue work purely because a lease expired, which is exactly the inference §9.2 forbids. The
 * gap was not the principle, it was that no code path consulted it before acting.
 *
 * ## The three verdicts
 *
 * Replacement is permitted only on **positive evidence that the previous attempt ended**: an OS-level exit
 * was observed and recorded (`ReplicationLedger`, §8). Everything else falls into two buckets:
 *
 *   - `SAFE_TO_REISSUE` — the previous attempt is established complete or established ended. A new worker
 *     can take the task because nobody is running it.
 *   - `UNKNOWN_BLOCKED` — something indicates the worker may be gone, but nothing establishes the process
 *     ended. The task may not be reissued. This is the §9.2 case and it is the default.
 *   - `NOT_A_TERMINATION` — the reported signal does not bear on the process's existence at all (a
 *     cancellation *request* is a message, not a kill; a lease expiry is a clock event). Included so that a
 *     caller asking "did this cancel it?" gets a truthful answer rather than a generic refusal.
 *
 * ## Why a verdict object rather than a boolean
 *
 * A boolean invites `if (canReplace) ...` at every call site, and the interesting information — *why* it is
 * blocked — is lost exactly when an operator needs it. The verdict carries a code, a detail and the evidence
 * that would resolve it.
 */

import type { ReplicatedTerminalRecord } from './ReplicationLedger.js';

/** What the caller observed that made it consider replacement. */
export type LivenessSignal =
  /** The transport connection to the worker dropped. */
  | 'connection_lost'
  /** No heartbeat within the liveness window. */
  | 'heartbeat_missed'
  /** The lease on the attempt's ownership lapsed. */
  | 'lease_expired'
  /** A cancellation was requested by the mission. */
  | 'cancellation_requested'
  /** The worker answered a cancellation as unsupported, without killing anything. */
  | 'cancellation_not_supported'
  /** Terminal association was never received. */
  | 'terminal_missing'
  /** A new incarnation of the same worker identity authenticated: the old one is superseded. */
  | 'incarnation_superseded'
  /** The worker itself reported the OS exit of the harness process. */
  | 'observed_os_exit';

export type ReplacementVerdict =
  | {
      readonly decision: 'SAFE_TO_REISSUE';
      readonly code: 'attempt_ended';
      readonly detail: string;
      readonly recorded: ReplicatedTerminalRecord;
    }
  | {
      readonly decision: 'UNKNOWN_BLOCKED' | 'NOT_A_TERMINATION';
      readonly code:
        | 'termination_unknown'
        | 'cancellation_is_not_termination'
        | 'lease_expiry_is_not_termination'
        | 'disconnect_is_not_termination'
        | 'missing_terminal_is_not_termination'
        | 'superseded_incarnation_is_not_termination';
      readonly detail: string;
      /** What would resolve this. Stated so the block is actionable rather than merely a refusal. */
      readonly resolvesWith: string;
    };

export interface ReplacementRequest {
  readonly attemptId: string;
  readonly signal: LivenessSignal;
  /**
   * What this worker durably recorded for this attempt, if anything.
   *
   * Read from the replication ledger rather than passed as a claim: a caller asserting "it finished" is
   * exactly the assertion that must not be trusted.
   */
  readonly recorded?: ReplicatedTerminalRecord;
  /** Whether the recorded attempt belongs to the same attempt id being considered for replacement. */
  readonly now: string;
}

/**
 * Decide whether an attempt may be reissued.
 *
 * The order of checks matters. Positive evidence of termination is examined FIRST, because a worker that
 * exited and *then* lost its connection must be replaceable — refusing there would strand a task forever for
 * a reason that has already been satisfied.
 */
export function decideReplacement(request: ReplacementRequest): ReplacementVerdict {
  const { recorded } = request;

  if (recorded !== undefined && recorded.attemptId === request.attemptId) {
    // The worker observed its own child process exit. That is the only signal in this vocabulary that is
    // evidence about a process rather than about a connection or a clock.
    return {
      decision: 'SAFE_TO_REISSUE',
      code: 'attempt_ended',
      detail:
        `attempt '${request.attemptId}' ended at the OS level: ${recorded.status} exit=${String(recorded.exitCode)}` +
        `${recorded.signal === null ? '' : ` signal=${recorded.signal}`} pid=${String(recorded.harnessPid)} ` +
        `observed ${recorded.observedAt}; nothing is running it, so a replacement cannot duplicate work`,
      recorded,
    };
  }

  switch (request.signal) {
    case 'observed_os_exit':
      // Contradiction: the caller says the OS exit was observed but nothing was recorded. Treated as
      // unknown rather than believed — a claim of termination without a record is the forgery case.
      return {
        decision: 'UNKNOWN_BLOCKED',
        code: 'termination_unknown',
        detail:
          `an OS exit was claimed for attempt '${request.attemptId}' but no replication record corroborates it; ` +
          'a claim of termination without evidence is not evidence of termination',
        resolvesWith: 'a replication record for this attempt written by the worker that ran it',
      };

    case 'cancellation_requested':
      return {
        decision: 'NOT_A_TERMINATION',
        code: 'cancellation_is_not_termination',
        detail:
          'a cancellation REQUEST is a message asking a worker to stop; it says nothing about whether the ' +
          'harness process has stopped',
        resolvesWith: 'the worker reporting the harness process exit, or a cancellation outcome naming a signal',
      };

    case 'cancellation_not_supported':
      return {
        decision: 'NOT_A_TERMINATION',
        code: 'cancellation_is_not_termination',
        detail:
          'the worker answered that it cannot cancel this attempt; the harness may still be running, and ' +
          'reissuing now would put two processes on one task',
        resolvesWith: 'the harness exiting on its own and the worker reporting that exit',
      };

    case 'lease_expired':
      return {
        decision: 'NOT_A_TERMINATION',
        code: 'lease_expiry_is_not_termination',
        detail:
          'a lease is a right to act, not a process; expiry means this coordinator may no longer act on the ' +
          'attempt, and the worker holding it may be perfectly alive',
        resolvesWith: 'a fenced re-acquisition at a higher generation AFTER the previous attempt is recorded as ended',
      };

    case 'connection_lost':
    case 'heartbeat_missed':
      return {
        decision: 'UNKNOWN_BLOCKED',
        code: request.signal === 'connection_lost' ? 'disconnect_is_not_termination' : 'termination_unknown',
        detail:
          'unreachability establishes that the worker cannot be contacted, not that its process has ended; ' +
          'the attempt may still be executing on a live worker',
        resolvesWith: 'the worker reconnecting and reporting the attempt, or its replication record being read',
      };

    case 'terminal_missing':
      return {
        decision: 'UNKNOWN_BLOCKED',
        code: 'missing_terminal_is_not_termination',
        detail:
          'the absence of a terminal message is the absence of a message; a dropped message and a running ' +
          'harness are indistinguishable from here',
        resolvesWith: 'the attempt appearing in the worker replication ledger, or the worker reporting on reconnect',
      };

    case 'incarnation_superseded':
      return {
        decision: 'NOT_A_TERMINATION',
        code: 'superseded_incarnation_is_not_termination',
        detail:
          'a new incarnation means a newer process authenticated under the same identity; it does not ' +
          'establish that the older process exited, and without a recorded exit the older attempt may still run',
        resolvesWith: 'a replication record from the superseded incarnation, or an observed OS exit for its attempt',
      };

    default: {
      // Exhaustiveness: a new signal must decide its own semantics rather than inherit permissiveness.
      const unreachable: never = request.signal;
      return {
        decision: 'UNKNOWN_BLOCKED',
        code: 'termination_unknown',
        detail: `unhandled liveness signal ${String(unreachable)}; replacement is refused by default`,
        resolvesWith: 'implementing the semantics of this signal',
      };
    }
  }
}

/**
 * Whether the verdict permits reissue. Separate from the verdict so a caller cannot accidentally treat
 * `NOT_A_TERMINATION` as permission by testing truthiness of an object.
 */
export function permitsReissue(verdict: ReplacementVerdict): boolean {
  return verdict.decision === 'SAFE_TO_REISSUE';
}
