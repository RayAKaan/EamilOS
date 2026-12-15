import { describe, expect, it } from 'vitest';
import { applyEvent, deriveStatus, mayAttempt, unknownAxes, type AvailabilityAxes } from './AvailabilityState.js';

/**
 * EAM-P04 CP-05 — availability state machine.
 *
 * The theme is that independent facts must not be collapsed. Almost every test asserts that one
 * axis being bad does not erase what is known about the others.
 */

const healthy = (over: Partial<AvailabilityAxes> = {}): AvailabilityAxes => ({
  installation: 'installed',
  authentication: 'authenticated',
  billing: 'eligible',
  allowance: 'ample',
  health: 'healthy',
  permission: 'permitted',
  ...over,
});

describe('orthogonal axes do not collapse', () => {
  it('reports exhaustion without forgetting the harness is installed and authenticated (V.7, V.8)', () => {
    const axes = healthy({ allowance: 'exhausted' });
    const status = deriveStatus(axes);
    expect(status.status).toBe('QUOTA_EXHAUSTED');
    // The axes survive: nothing about "installed" was destroyed by "out of allowance".
    expect(axes.installation).toBe('installed');
    expect(axes.authentication).toBe('authenticated');
    expect(status.remedy).toBe('wait for the documented reset');
  });

  it('separates billing ineligibility from unavailability (V.9)', () => {
    const axes = healthy({ billing: 'ineligible_unknown_class' });
    expect(deriveStatus(axes).status).toBe('INELIGIBLE_BILLING');
    expect(deriveStatus(axes).blockers[0].axis).toBe('billing');
  });

  it('does not call a resource AVAILABLE on an unobserved allowance, but leaves the decision to policy', () => {
    const status = deriveStatus(healthy({ allowance: 'unknown' }));
    // Honest reporting: the status is UNKNOWN, never AVAILABLE.
    expect(status.status).toBe('UNKNOWN');
    // Mechanical gate: an unobserved allowance does not block, because Free Only, Subscription
    // Included and Best Available genuinely disagree about it — that disagreement is the policy.
    const attempt = mayAttempt(healthy({ allowance: 'unknown' }));
    expect(attempt.allowed).toBe(true);
    expect(attempt.reason).toMatch(/policy/);
  });

  it('orders blockers by what the user can act on', () => {
    // Nothing installed AND not authenticated: installation is the first thing to fix.
    expect(deriveStatus(healthy({ installation: 'not_installed', authentication: 'not_authenticated' })).status).toBe('NOT_INSTALLED');
    // Permission outranks everything, because it is a user decision that subsumes the rest.
    expect(deriveStatus(healthy({ permission: 'disabled_by_user', installation: 'not_installed' })).status).toBe('PERMISSION_DENIED');
  });

  it('lets a degraded resource be attempted but not an open circuit', () => {
    expect(mayAttempt(healthy({ health: 'degraded' })).allowed).toBe(true);
    expect(mayAttempt(healthy({ health: 'circuit_open' })).allowed).toBe(false);
    expect(mayAttempt(healthy({ health: 'failing' })).allowed).toBe(false);
  });
});

describe('reset_pending is not available (V.15)', () => {
  it('moves an exhausted resource to reset_pending when the reset time passes', () => {
    const result = applyEvent(healthy({ allowance: 'exhausted' }), { type: 'reset_time_passed' });
    expect(result.axes.allowance).toBe('reset_pending');
    expect(result.rejected).toHaveLength(0);
  });

  it('refuses to route while a reset is pending, even though the timer has passed', () => {
    const axes = healthy({ allowance: 'reset_pending' });
    expect(deriveStatus(axes).status).toBe('RESET_PENDING');
    expect(mayAttempt(axes).allowed).toBe(false);
  });

  it('clears reset_pending only on an observation, and records a failed reset', () => {
    const pending = healthy({ allowance: 'reset_pending' });

    const stillEmpty = applyEvent(pending, { type: 'allowance_observed', state: 'exhausted', observedAt: '2026-12-10T10:00:00.000Z' });
    expect(stillEmpty.axes.allowance).toBe('exhausted');
    expect(stillEmpty.rejected.join(' ')).toMatch(/did not restore/);

    const restored = applyEvent(pending, { type: 'allowance_observed', state: 'ample', observedAt: '2026-12-10T10:00:00.000Z' });
    expect(restored.axes.allowance).toBe('ample');
    expect(mayAttempt(restored.axes).allowed).toBe(true);
  });

  it('ignores a reset event for a resource that was never exhausted', () => {
    const result = applyEvent(healthy(), { type: 'reset_time_passed' });
    expect(result.axes.allowance).toBe('ample');
    expect(result.rejected.join(' ')).toMatch(/meaningless/);
  });

  it('treats a successful execution as evidence the allowance was not exhausted', () => {
    const result = applyEvent(healthy({ allowance: 'reset_pending' }), { type: 'execution_succeeded' });
    expect(result.axes.allowance).toBe('ample');
    expect(result.axes.health).toBe('healthy');
  });
});

describe('health degrades with repeated failures', () => {
  it('degrades then opens a circuit', () => {
    expect(applyEvent(healthy(), { type: 'execution_failed', repeatCount: 1 }).axes.health).toBe('healthy');
    expect(applyEvent(healthy(), { type: 'execution_failed', repeatCount: 3 }).axes.health).toBe('degraded');
    expect(applyEvent(healthy(), { type: 'execution_failed', repeatCount: 6 }).axes.health).toBe('circuit_open');
  });

  it('starts every axis unknown rather than optimistically available', () => {
    const axes = unknownAxes();
    expect(axes.installation).toBe('not_probed');
    expect(axes.billing).toBe('ineligible_unknown_class');
    expect(axes.allowance).toBe('unknown');
    expect(mayAttempt(axes).allowed).toBe(false);
  });
});
