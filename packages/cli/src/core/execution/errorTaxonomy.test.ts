import { describe, expect, it } from 'vitest';
import {
  classifyFailure,
  humanizeFailure,
  isAutoRetryable,
  geminiExitCodeTable,
  NormalizedFailureSchema,
  ResourceObservationSchema,
} from './errorTaxonomy.js';

/**
 * EAM-P03 CP-10 — error normalization.
 *
 * The load-bearing property is §O.4: a rate limit must NOT be reported as an exhausted
 * allowance. Getting that wrong either burns a user's budget or refuses work they could
 * have done.
 */
describe('EAM-P03 CP-10: error taxonomy', () => {
  it('a 429 is a temporary rate limit, not exhausted quota', () => {
    const failure = classifyFailure({ stderr: 'Error: 429 Too Many Requests' });
    expect(failure.category).toBe('RATE_LIMITED');
    expect(failure.retryClass).toBe('transient');
    expect(failure.resource?.condition).toBe('short_term_throttle');
    expect(failure.resource?.condition).not.toBe('daily_allowance_exhausted');
  });

  it('an explicit quota message is classified as exhausted, and marked inferred', () => {
    const failure = classifyFailure({ stderr: 'insufficient_quota: billing hard limit reached' });
    expect(failure.category).toBe('QUOTA_EXHAUSTED');
    expect(failure.retryClass).toBe('resource_exhausted');
    // §O.4 — inferred from text, so it is NOT asserted as fact downstream.
    expect(failure.resource?.reliability).toBe('inferred');
    expect(failure.confidence).toBe('low');
  });

  it('rate limits are never auto-retried by the generic policy', () => {
    const failure = classifyFailure({ stderr: '429 Too Many Requests' });
    expect(isAutoRetryable(failure)).toBe(false);
  });

  it('a transient provider outage IS auto-retryable', () => {
    const failure = classifyFailure({ stderr: '503 Service Unavailable' });
    expect(failure.category).toBe('PROVIDER_UNAVAILABLE');
    expect(isAutoRetryable(failure)).toBe(true);
  });

  it('cancellation is decided from supervisor state, not from output text', () => {
    // The harness prints "cancelled" but the supervisor did not cancel it.
    const notCancelled = classifyFailure({ stderr: 'cancelled by user', wasCancelled: false });
    expect(notCancelled.category).not.toBe('CANCELLED');
    // Supervisor state wins.
    const cancelled = classifyFailure({ stderr: 'all good', wasCancelled: true, exitCode: 130 });
    expect(cancelled.category).toBe('CANCELLED');
    expect(cancelled.source).toBe('process_state');
    expect(cancelled.confidence).toBe('high');
  });

  it('a timeout is classified from supervisor state with high confidence', () => {
    const failure = classifyFailure({ timedOut: true });
    expect(failure.category).toBe('PROCESS_TIMEOUT');
    expect(failure.source).toBe('process_state');
  });

  it("Gemini's documented exit codes are used as evidence, not guessed from stderr", () => {
    const auth = classifyFailure({
      exitCode: 41,
      stderr: 'anything at all',
      exitCodeTable: geminiExitCodeTable,
    });
    expect(auth.category).toBe('AUTHENTICATION_FAILED');
    expect(auth.source).toBe('documented_exit_code');
    expect(auth.confidence).toBe('high');

    const maxTurns = classifyFailure({ exitCode: 53, exitCodeTable: geminiExitCodeTable });
    expect(maxTurns.category).toBe('PROCESS_FAILED');
    expect(maxTurns.retryClass).toBe('permanent');

    const inputErr = classifyFailure({ exitCode: 42, exitCodeTable: geminiExitCodeTable });
    expect(inputErr.category).toBe('INVALID_CONFIGURATION');
  });

  it('original evidence is preserved alongside the category', () => {
    const failure = classifyFailure({ exitCode: 1, signal: null, stderr: 'fatal: bad thing' });
    expect(failure.origin.exitCode).toBe(1);
    expect(failure.origin.stderrExcerpt).toContain('bad thing');
  });

  it('an unclassifiable failure stays UNKNOWN_FAILURE rather than being guessed', () => {
    const failure = classifyFailure({ exitCode: 7, stderr: 'xyzzy plugh' });
    expect(failure.category).toBe('UNKNOWN_FAILURE');
    expect(failure.retryClass).toBe('unknown');
  });

  it('absent resource information is absent, not invented', () => {
    const failure = classifyFailure({ exitCode: 1, stderr: 'something odd' });
    expect(failure.resource).toBeUndefined();
    // A resource observation with unknown fields must validate without inventing values.
    const observation = ResourceObservationSchema.parse({
      harnessId: 'claude-code',
      condition: 'unknown_restriction',
      observedAt: new Date().toISOString(),
      source: 'unknown',
      scope: 'unknown',
      reliability: 'unknown',
    });
    expect(observation.resetAt).toBeUndefined();
    expect(observation.remainingAllowance).toBeUndefined();
  });

  it('every failure parses against the schema', () => {
    for (const input of [
      { stderr: '429' },
      { stderr: 'insufficient_quota' },
      { exitCode: 1 },
      { timedOut: true },
      { wasCancelled: true },
    ]) {
      expect(NormalizedFailureSchema.safeParse(classifyFailure(input)).success).toBe(true);
    }
  });
});

describe('EAM-P03 CP-10 §O.8: actionable diagnostics', () => {
  it('does not say "Something went wrong"', () => {
    const message = humanizeFailure(classifyFailure({ exitCode: 1, stderr: 'xyzzy' }));
    expect(message).not.toMatch(/something went wrong/i);
    // It names the category code so the user can search for it.
    expect(message).toContain('UNKNOWN_FAILURE');
  });

  it('states a rate limit is not exhausted quota', () => {
    const message = humanizeFailure(classifyFailure({ stderr: '429 too many requests' }));
    expect(message).toMatch(/short-term rate limit/i);
    expect(message).toMatch(/not exhausted quota/i);
  });

  it('qualifies an inferred quota exhaustion instead of asserting it', () => {
    const message = humanizeFailure(classifyFailure({ stderr: 'insufficient_quota' }));
    expect(message).toMatch(/inferred/i);
  });

  it('does not leak stderr unless debug is requested', () => {
    const failure = classifyFailure({ stderr: 'SECRET_TOKEN=abc123 xyzzy' });
    expect(humanizeFailure(failure)).not.toContain('abc123');
    expect(humanizeFailure(failure, { debug: true })).toContain('abc123');
  });
});
