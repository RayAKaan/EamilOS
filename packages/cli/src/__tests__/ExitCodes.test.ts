import { describe, expect, it } from 'vitest';
import {
  ExitCode,
  classifyMissionOutcome,
  describeExitCode,
  exitCodeFor,
  type MissionOutcome,
} from '../core/cli/ExitCodes.js';

/**
 * EAM-P02-CP-08 / DEF-205 — exit status must mean something.
 *
 * The defect: `run --mission` exited 0 when it did nothing, so a caller could not
 * distinguish verified success from a blocked mission, an idle mission, or a run
 * whose acceptance verification had just failed.
 */
describe('EAM-P02-DEF-205: exit codes are truthful', () => {
  it('verified completion is the only route to exit 0', () => {
    const successful = classifyMissionOutcome({ completed: true, status: 'completed' });
    expect(successful).toBe('VERIFIED_SUCCESS');
    expect(exitCodeFor(successful)).toBe(ExitCode.Ok);

    // Every other outcome must be non-zero.
    const others: Array<[Parameters<typeof classifyMissionOutcome>[0], MissionOutcome]> = [
      [{ completed: false, blocked: true }, 'BLOCKED'],
      [{ completed: false, idle: true }, 'IDLE'],
      [{ completed: false, verificationFailed: true }, 'VALIDATION_FAILED'],
      [{ completed: false, status: 'failed' }, 'EXECUTION_FAILED'],
      [{ completed: false, status: 'cancelled' }, 'CANCELLED'],
      [{ completed: false }, 'INCOMPLETE'],
      [{ completed: false, lifecycleOutcomes: ['EXECUTED_TIMED_OUT'] }, 'TIMED_OUT'],
      [{ completed: false, lifecycleOutcomes: ['EXECUTED_FAILED'] }, 'EXECUTION_FAILED'],
      [{ completed: false, lifecycleOutcomes: ['EXECUTED_COMPLETED'] }, 'INCOMPLETE'],
    ];
    for (const [input, expected] of others) {
      const outcome = classifyMissionOutcome(input);
      expect(outcome).toBe(expected);
      expect(exitCodeFor(outcome)).not.toBe(ExitCode.Ok);
    }
  });

  it('does not let a cancelled mission report success even if completed is set', () => {
    // Cancellation wins: a mission cancelled mid-flight must never exit 0.
    const outcome = classifyMissionOutcome({ completed: true, status: 'cancelled' });
    expect(outcome).toBe('CANCELLED');
    expect(exitCodeFor(outcome)).not.toBe(ExitCode.Ok);
  });

  it('failed verification outranks a plain incomplete result', () => {
    const outcome = classifyMissionOutcome({
      completed: false, verificationFailed: true, idle: false, blocked: false,
      lifecycleOutcomes: ['EXECUTED_COMPLETED', 'VALIDATION_FAILED'],
    });
    expect(outcome).toBe('VALIDATION_FAILED');
    expect(exitCodeFor(outcome)).toBe(ExitCode.ValidationFailed);
  });

  it('an empty result is incomplete, never success', () => {
    expect(classifyMissionOutcome({})).toBe('INCOMPLETE');
    expect(exitCodeFor('INCOMPLETE')).toBe(ExitCode.Incomplete);
  });

  it('distinct outcome classes get distinct codes', () => {
    const outcomes: MissionOutcome[] = [
      'VERIFIED_SUCCESS', 'BLOCKED', 'IDLE', 'INCOMPLETE', 'EXECUTION_FAILED',
      'VALIDATION_FAILED', 'CANCELLED', 'TIMED_OUT', 'INVALID', 'RUNTIME_FAILURE', 'ACCEPTED_ASYNC',
    ];
    const codes = outcomes.map((outcome) => exitCodeFor(outcome));
    // Every class must be distinguishable from every other.
    expect(new Set(codes).size).toBe(outcomes.length);
    // And only VERIFIED_SUCCESS may be zero.
    codes.forEach((code, index) => {
      if (outcomes[index] === 'VERIFIED_SUCCESS') expect(code).toBe(0);
      else expect(code).not.toBe(0);
    });
  });

  it('every code has a human-readable meaning', () => {
    for (const code of Object.values(ExitCode).filter((v): v is ExitCode => typeof v === 'number')) {
      expect(describeExitCode(code).length).toBeGreaterThan(0);
    }
  });

  it('blocked and idle are distinguishable, not collapsed into one failure code', () => {
    const blocked = exitCodeFor(classifyMissionOutcome({ blocked: true }));
    const idle = exitCodeFor(classifyMissionOutcome({ idle: true }));
    expect(blocked).not.toBe(idle);
  });
});
