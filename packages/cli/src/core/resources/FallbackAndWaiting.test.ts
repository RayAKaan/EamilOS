import { describe, expect, it } from 'vitest';
import { decideFallback, MAX_ATTEMPTS_PER_RESOURCE, type FailureContext, type FallbackCandidate } from './Fallback.js';
import { ManualClock } from './ResourceObservation.js';
import { deriveResetKnowledge, planWait, executeWait, DEFAULT_WAIT_POLICY } from './Waiting.js';
import { asAccountId, asHarnessId, asModelId, asProviderId } from './ResourceIdentity.js';

/**
 * EAM-P04 CP-09 / CP-10 — failure classification, safe fallback, reset-aware waiting.
 *
 * §D.3 and V.17 are the load-bearing tests here: a partially completed task must be parked, not
 * rerun — including when the failure looks transient.
 */

const key = (h: string) => ({
  harnessId: asHarnessId(h), providerId: asProviderId('p'),
  accountId: asAccountId('a'), modelId: asModelId('m'),
});

const candidate = (h: string, over: Partial<FallbackCandidate> = {}): FallbackCandidate => ({
  key: key(h),
  displayName: h,
  billingClass: 'free',
  automaticSwitchPermitted: true,
  eligible: true,
  ...over,
});

const failure = (over: Partial<FailureContext> = {}): FailureContext => ({
  policy: 'free_only',
  failedKey: key('primary'),
  failedBillingClass: 'free',
  retryClass: 'resource_exhausted',
  retryAfterMs: null,
  resetAt: null,
  attemptsOnFailedResource: 1,
  partialWork: { present: false },
  candidates: [candidate('primary'), candidate('backup')],
  ...over,
});

describe('safe fallback', () => {
  it('falls back to an eligible resource under the same policy', () => {
    const decision = decideFallback(failure());
    expect(decision.action).toBe('fallback_to_other');
    expect(decision.target?.displayName).toBe('backup');
  });

  it('refuses to change billing class when the policy pins it (V.12)', () => {
    // The founder chose Free Only. A free resource failed. Falling onto a metered one would spend
    // money to satisfy a policy whose purpose was not to.
    const decision = decideFallback(failure({
      candidates: [candidate('primary'), candidate('metered-backup', { billingClass: 'metered' })],
    }));
    expect(decision.action).toBe('park_and_recommend');
    expect(decision.billingClassBlockedFallback).toBe(true);
    const refusedForBilling = decision.refused.find((entry) => entry.displayName === 'metered-backup');
    expect(refusedForBilling?.reason).toMatch(/V\.12/);
    expect(decision.recommendation).toMatch(/different billing class/);
  });

  it('permits a cross-class fallback only under a policy that does not pin (V.12 counterfactual)', () => {
    const decision = decideFallback(failure({
      policy: 'best_available',
      candidates: [candidate('primary'), candidate('metered-backup', { billingClass: 'metered' })],
    }));
    expect(decision.action).toBe('fallback_to_other');
    expect(decision.billingClassBlockedFallback).toBe(false);
  });

  it('will not switch onto a resource the founder has not authorised (§C.4)', () => {
    const decision = decideFallback(failure({
      candidates: [candidate('primary'), candidate('unapproved', { automaticSwitchPermitted: false })],
    }));
    expect(decision.action).toBe('park_and_recommend');
    const refusedForConsent = decision.refused.find((entry) => entry.displayName === 'unapproved');
    expect(refusedForConsent?.reason).toMatch(/not authorised automatic switching/);
  });

  it('parks partially completed work rather than rerunning it (§D.3, V.17)', () => {
    const decision = decideFallback(failure({
      retryClass: 'transient',
      partialWork: { present: true, checkpointRef: 'ckpt-7', workspaceModified: true, continuationSafe: false },
    }));
    expect(decision.action).toBe('park_and_recommend');
    expect(decision.recommendation).toMatch(/ckpt-7/);
    expect(decision.recommendation).toMatch(/partially completed/);
  });

  it('parks even when the failure is transient — partial work outranks retry convenience', () => {
    // A timeout after a workspace edit is not a transient failure to retry; retrying re-applies it.
    const decision = decideFallback(failure({
      retryClass: 'transient',
      attemptsOnFailedResource: 0,
      partialWork: { present: true },
    }));
    expect(decision.action).toBe('park_and_recommend');
  });

  it('does not retry past the retry bound (V.16)', () => {
    const decision = decideFallback(failure({
      retryClass: 'transient',
      attemptsOnFailedResource: MAX_ATTEMPTS_PER_RESOURCE,
      candidates: [candidate('primary'), candidate('backup')],
    }));
    expect(decision.action).toBe('fallback_to_other');
  });

  it('retries the same resource while under the bound', () => {
    const decision = decideFallback(failure({ retryClass: 'transient', attemptsOnFailedResource: 0 }));
    expect(decision.action).toBe('retry_same');
  });

  it('waits rather than switching when the provider stated retry-after', () => {
    const decision = decideFallback(failure({
      retryClass: 'transient',
      attemptsOnFailedResource: MAX_ATTEMPTS_PER_RESOURCE,
      retryAfterMs: 5_000,
    }));
    expect(decision.action).toBe('wait_then_retry');
    expect(decision.recommendation).toMatch(/retry-after/);
  });

  it('stops for a policy failure without trying elsewhere', () => {
    expect(decideFallback(failure({ retryClass: 'policy' })).action).toBe('stop_policy');
    expect(decideFallback(failure({ retryClass: 'cancelled_by_user' })).action).toBe('stop_user_cancelled');
  });

  it('stops for permanent and validation failures rather than repeating them', () => {
    expect(decideFallback(failure({ retryClass: 'permanent' })).action).toBe('stop_permanent');
    expect(decideFallback(failure({ retryClass: 'validation' })).action).toBe('stop_permanent');
  });

  it('does not retry an unclassified failure', () => {
    expect(decideFallback(failure({ retryClass: 'unknown' })).action).toBe('park_and_recommend');
  });

  it('notes that a stated reset is a claim, not a confirmation (V.15)', () => {
    const decision = decideFallback(failure({ resetAt: '2026-12-11T00:00:00.000Z' }));
    expect(decision.notes.join(' ')).toMatch(/not a confirmation/);
  });
});

describe('reset-aware waiting (V.14, V.15)', () => {
  const T0 = Date.parse('2026-12-10T09:00:00.000Z');

  it('prefers provider retry-after over everything else', () => {
    const knowledge = deriveResetKnowledge({ retryAfterMs: 60_000, resetAt: '2026-12-11T00:00:00.000Z', nowMs: T0, windowMs: 86_400_000 });
    expect(knowledge.kind).toBe('provider_stated');
    expect(knowledge.atMs).toBe(T0 + 60_000);
  });

  it('labels a window-derived reset as an inference, not a provider statement (V.14)', () => {
    const knowledge = deriveResetKnowledge({ retryAfterMs: null, resetAt: null, nowMs: T0, windowMs: 86_400_000 });
    expect(knowledge.kind).toBe('window_derived');
    expect(knowledge.source).toMatch(/NOT a provider-stated timestamp/);
    expect(knowledge.derivation?.windowMs).toBe(86_400_000);
  });

  it('refuses to wait when no reset is known', () => {
    const plan = planWait(deriveResetKnowledge({ retryAfterMs: null, resetAt: null, nowMs: T0 }), {
      nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: false,
    });
    expect(plan.kind).toBe('refuse');
    if (plan.kind === 'refuse') expect(plan.reason).toBe('no_reset_known');
  });

  it('suggests rather than schedules on a derived reset', () => {
    const plan = planWait(deriveResetKnowledge({ retryAfterMs: null, resetAt: null, nowMs: T0, windowMs: 3_600_000 }), {
      nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: false,
    });
    expect(plan.kind).toBe('suggest');
    if (plan.kind === 'suggest') expect(plan.reason).toMatch(/suggestion rather than a schedule/);
  });

  it('schedules a wait on a provider-stated reset', () => {
    const plan = planWait(deriveResetKnowledge({ retryAfterMs: 600_000, resetAt: null, nowMs: T0 }), {
      nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: false,
    });
    expect(plan.kind).toBe('wait');
    if (plan.kind === 'wait') expect(plan.durationMs).toBe(600_000);
  });

  it('refuses a second wait after an unconfirmed reset (V.15)', () => {
    const plan = planWait(deriveResetKnowledge({ retryAfterMs: 600_000, resetAt: null, nowMs: T0 }), {
      nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: true,
    });
    expect(plan.kind).toBe('refuse');
    if (plan.kind === 'refuse') expect(plan.reason).toBe('already_waited_once');
  });

  it('refuses a wait beyond the ceiling, and beyond the unattended limit', () => {
    const long = planWait(deriveResetKnowledge({ retryAfterMs: 7 * 3_600_000, resetAt: null, nowMs: T0 }), {
      nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: false,
    });
    expect(long.kind).toBe('refuse');

    const unattended = planWait(deriveResetKnowledge({ retryAfterMs: 3_600_000, resetAt: null, nowMs: T0 }), {
      nowMs: T0, attended: false, previouslyWaitedWithoutConfirmation: false,
    });
    expect(unattended.kind).toBe('refuse');
    if (unattended.kind === 'refuse') expect(unattended.reason).toBe('unattended_not_permitted');
  });

  it('honours a user decision to disable unattended waiting (§C.4)', () => {
    const plan = planWait(deriveResetKnowledge({ retryAfterMs: 1_000, resetAt: null, nowMs: T0 }), {
      nowMs: T0,
      attended: false,
      previouslyWaitedWithoutConfirmation: false,
      policy: { ...DEFAULT_WAIT_POLICY, unattendedPermitted: false },
    });
    expect(plan.kind).toBe('refuse');
  });

  it('does not wait for a reset that has already passed — it observes instead', () => {
    const plan = planWait({ kind: 'provider_stated', atMs: T0 - 1_000, source: 'retry-after' }, {
      nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: false,
    });
    expect(plan.kind).toBe('no_wait_needed');
  });

  it('ends a wait in a probe, and reports failure when the probe fails (V.15)', async () => {
    const clock = new ManualClock(T0);
    const plan = planWait(deriveResetKnowledge({ retryAfterMs: 600_000, resetAt: null, nowMs: T0 }), {
      nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: false,
    });

    const outcome = await executeWait(plan, {
      clock,
      // The injected sleep advances the clock instead of blocking — a six-hour wait in microseconds.
      sleep: async (ms) => { clock.advance(ms); },
      probe: async () => ({ usable: false, evidence: 'still 429 after the stated reset' }),
    });

    expect(outcome.waitedMs).toBe(600_000);
    expect(outcome.probeAttempted).toBe(true);
    expect(outcome.restored).toBe(false);
    expect(outcome.escalate).toBe(true);
  });

  it('never reports restoration without a probe', async () => {
    const clock = new ManualClock(T0);
    const outcome = await executeWait(
      { kind: 'refuse', reason: 'already_waited_once', detail: 'nope' },
      { clock, sleep: async () => {}, probe: async () => ({ usable: true, evidence: 'should not run' }) },
    );
    expect(outcome.probeAttempted).toBe(false);
    expect(outcome.restored).toBeNull();
  });

  it('confirms restoration only when the probe accepts a request', async () => {
    const clock = new ManualClock(T0);
    const plan = planWait(deriveResetKnowledge({ retryAfterMs: 1_000, resetAt: null, nowMs: T0 }), {
      nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: false,
    });
    const outcome = await executeWait(plan, {
      clock,
      sleep: async (ms) => { clock.advance(ms); },
      probe: async () => ({ usable: true, evidence: 'probe request accepted' }),
    });
    expect(outcome.restored).toBe(true);
    expect(outcome.escalate).toBe(false);
  });
});
