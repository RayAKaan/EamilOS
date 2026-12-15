import { describe, expect, it } from 'vitest';
import {
  classifyProviderSignal,
  nextMonthBoundaryUtc,
  toRouterInputs,
} from './ProviderSignals.js';

/**
 * EAM-P04 CP-09 — provider exhaustion signals.
 *
 * Every case below is a documented behaviour, cited to the page it came from in
 * `docs/programme/phase-04/PROVIDER-RESOURCE-EVIDENCE.md`. The point of the suite is that the four
 * ways a provider says "you cannot spend" produce four different recoveries.
 */

const NOV_15 = Date.parse('2026-11-15T12:00:00.000Z');

describe('Anthropic spend cap vs rate limit vs founder spend limit', () => {
  it('separates the monthly spend cap from a plain rate limit by its documented code', () => {
    const capped = classifyProviderSignal(
      { providerId: 'anthropic', httpStatus: 429, documentedCode: 'enforced_spend_limit_reached' },
      NOV_15,
    );
    expect(capped.kind).toBe('spend_cap_reached');
    expect(capped.waitingHelps).toBe(true);
    // The documentation explicitly says this response has NO retry-after header.
    expect(capped.explanation).toMatch(/first day of the next month/);
  });

  it('does not treat a 429 without retry-after as a timed wait', () => {
    const generic = classifyProviderSignal({ providerId: 'anthropic', httpStatus: 429 }, NOV_15);
    expect(generic.kind).toBe('provider_capacity');
    expect(generic.resetStated).toBe(false);
    // V.14 — no retry-after means no time to wait for.
    expect(generic.retryAfterMs).toBeNull();
    expect(generic.explanation).toMatch(/no time was given/);
  });

  it('treats a 429 with retry-after as a plain transient rate limit', () => {
    const limited = classifyProviderSignal({ providerId: 'anthropic', httpStatus: 429, retryAfterSeconds: 56 }, NOV_15);
    expect(limited.kind).toBe('rate_limit');
    expect(limited.retryClass).toBe('transient');
    expect(limited.retryAfterMs).toBe(56_000);
  });

  it('does not retry a 400 founder-set spend limit', () => {
    // The trap: this is a spend condition but returns 400, not 429. Waiting never fixes it.
    const limited = classifyProviderSignal({ providerId: 'anthropic', httpStatus: 400 }, NOV_15);
    expect(limited.kind).toBe('spend_limit_founder_set');
    expect(limited.retryClass).toBe('policy');
    expect(limited.waitingHelps).toBe(false);
    expect(limited.explanation).toMatch(/must be raised or removed/);
  });

  it('marks a credential rejection as not fixable by waiting, and never works around it', () => {
    const unauthorised = classifyProviderSignal({ providerId: 'anthropic', httpStatus: 401 }, NOV_15);
    expect(unauthorised.kind).toBe('auth_invalid');
    expect(unauthorised.retryClass).toBe('authentication');
    expect(unauthorised.waitingHelps).toBe(false);
    expect(unauthorised.explanation).toMatch(/will not attempt to work around/);
  });
});

describe('derived reset boundaries (V.14)', () => {
  it('computes the documented month boundary from the clock, not from wall time', () => {
    expect(new Date(nextMonthBoundaryUtc(NOV_15)!).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(new Date(nextMonthBoundaryUtc(Date.parse('2026-12-31T23:59:00.000Z'))!).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('returns null rather than a plausible date when no clock was supplied', () => {
    expect(nextMonthBoundaryUtc(0)).toBeNull();
    expect(nextMonthBoundaryUtc(Number.NaN)).toBeNull();

    const capped = classifyProviderSignal(
      { providerId: 'anthropic', httpStatus: 429, documentedCode: 'enforced_spend_limit_reached' },
      0,
    );
    expect(capped.retryAfterMs).toBeNull();
  });

  it('labels the derived reset as derived, and only produces resetAt for the spend cap', () => {
    const capped = classifyProviderSignal(
      { providerId: 'anthropic', httpStatus: 429, documentedCode: 'enforced_spend_limit_reached' },
      NOV_15,
    );
    const inputs = toRouterInputs(capped, NOV_15);
    expect(inputs.resetAt).toBe('2026-12-01T00:00:00.000Z');
    expect(capped.explanation).toMatch(/derived from the documented boundary, not from a response header/);

    const limited = classifyProviderSignal({ providerId: 'anthropic', httpStatus: 429, retryAfterSeconds: 5 }, NOV_15);
    expect(toRouterInputs(limited, NOV_15).resetAt).toBeNull();
  });
});

describe('unmatched signals are not invented into categories', () => {
  it('reports not_classified rather than guessing', () => {
    const unknown = classifyProviderSignal({ providerId: 'opencode-zen', httpStatus: 503 }, NOV_15);
    expect(unknown.kind).toBe('not_classified');
    expect(unknown.retryClass).toBe('unknown');
    expect(unknown.waitingHelps).toBe(false);
    expect(unknown.explanation).toMatch(/no automatic recovery/);
  });

  it('does not classify a provider whose codes were never consulted as if it were Anthropic', () => {
    // A 429 from an unconsulted provider is a rate limit we know nothing further about.
    const zen = classifyProviderSignal({ providerId: 'opencode-zen', httpStatus: 429 }, NOV_15);
    expect(zen.kind).toBe('provider_capacity');
    expect(zen.resetStated).toBe(false);
  });
});
