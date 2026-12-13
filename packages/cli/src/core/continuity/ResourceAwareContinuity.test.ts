import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SWITCH_POLICY,
  assertNoRecursiveSummary,
  checkSwitchContinuity,
  decideSwitch,
  measurementOf,
  savingsBetween,
  type Candidate,
  type ResourceInterruption,
} from './ResourceAwareContinuity.js';

/** CP-13 — resource-aware continuity (§Y.13). Pure decisions, exhaustively asserted. */

const NOW = '2026-12-10T15:00:00.000Z';

const candidate = (harnessId: string, overrides: Partial<Candidate> = {}): Candidate => ({
  harnessId,
  eligible: true,
  eligibilityReason: 'available',
  rank: 1,
  acceptsContinuation: true,
  ...overrides,
});

const interruption: ResourceInterruption = {
  kind: 'quota_exhausted',
  harnessId: 'claude-code',
  detail: 'monthly allowance exhausted',
  expectedRecoveryAt: '2027-01-01T00:00:00.000Z',
};

describe('CP-13 — resource-aware continuity', () => {
  it('P05-AC-185/P05-AC-186: a resource interruption invokes continuity handling, and ranking respects eligibility over preference', () => {
    const decision = decideSwitch({
      interruption,
      candidates: [
        candidate('codex-cli', { eligible: false, eligibilityReason: 'not installed' }),
        candidate('gemini-cli', { rank: 5 }),
        candidate('goose', { rank: 2 }),
      ],
      history: [],
      now: NOW,
    });

    expect(decision.decision).toBe('switch');
    // Rank wins among eligible candidates (2 before 5) — but the ineligible rank-1 candidate is never chosen.
    expect(decision.selected?.harnessId).toBe('goose');
    expect(decision.reason).toContain('quota_exhausted');
  });

  it('P05-AC-187: repeated switching is supported — a second switch after a first is allowed within the window', () => {
    const decision = decideSwitch({
      interruption: { ...interruption, harnessId: 'goose' },
      candidates: [candidate('gemini-cli')],
      history: [{ fromHarnessId: 'claude-code', toHarnessId: 'goose', at: NOW, reason: 'quota_exhausted' }],
      now: NOW,
    });
    expect(decision.decision).toBe('switch');
    expect(decision.switchesInWindow).toBe(1);
  });

  it('P05-AC-194: unnecessary switching is controlled — the window limit refuses thrash rather than rewriting context again', () => {
    const history = Array.from({ length: DEFAULT_SWITCH_POLICY.maxSwitchesPerWindow }, (_, i) => ({
      fromHarnessId: i % 2 === 0 ? 'claude-code' : 'codex-cli',
      toHarnessId: i % 2 === 0 ? 'codex-cli' : 'claude-code',
      at: NOW,
      reason: 'quota_exhausted' as const,
    }));

    const decision = decideSwitch({ interruption, candidates: [candidate('gemini-cli')], history, now: NOW });
    expect(decision.decision).toBe('refuse_thrash');
    expect(decision.selected).toBeNull();
    expect(decision.waiting?.progressPreserved).toBe(true);
    expect(decision.reason).toContain('faster than the mission can progress');
  });

  it('P05-AC-194: switching back to a harness we left, without recovery evidence, waits instead of looping', () => {
    const decision = decideSwitch({
      interruption,
      candidates: [candidate('codex-cli', { eligibilityReason: 'listed in the registry' })],
      history: [{ fromHarnessId: 'codex-cli', toHarnessId: 'claude-code', at: NOW, reason: 'quota_exhausted' }],
      now: NOW,
      policy: { ...DEFAULT_SWITCH_POLICY, maxSwitchesPerWindow: 10 },
    });
    // Not refused outright, but not chosen on rank alone either.
    expect(decision.decision).toBe('wait');
    expect(decision.reason).toContain('has not evidenced recovery');
  });

  it('P05-AC-192: with nothing available, the mission waits with progress preserved rather than failing', () => {
    const decision = decideSwitch({
      interruption,
      candidates: [candidate('codex-cli', { eligible: false, eligibilityReason: 'rate limited until 16:00' })],
      history: [],
      now: NOW,
    });

    expect(decision.decision).toBe('wait');
    expect(decision.selected).toBeNull();
    expect(decision.waiting?.progressPreserved).toBe(true);
    expect(decision.waiting?.until).toBe(interruption.expectedRecoveryAt);
    expect(decision.reason).toContain('waits with its progress preserved');
    // The reason names the actual blocker, so an operator can act.
    expect(decision.reason).toContain('rate limited until 16:00');
  });

  it('P05-AC-186: an eligible harness that cannot accept a package is selected but flagged, not silently treated as continuation-capable', () => {
    const decision = decideSwitch({
      interruption,
      candidates: [candidate('aider', { acceptsContinuation: false })],
      history: [],
      now: NOW,
    });
    expect(decision.decision).toBe('no_continuation_capable_candidate');
    expect(decision.selected?.harnessId).toBe('aider');
    expect(decision.reason).toContain('reconstructed from authoritative state');
  });

  it('P05-AC-188/P05-AC-189: mission identity and mandatory constraints are verified preserved across a switch', () => {
    const before = { missionId: 'mission-13', mandatoryConstraints: ['Never force-push.', 'No paid providers without approval.'] };

    const same = checkSwitchContinuity(before, { ...before, mandatoryConstraints: [...before.mandatoryConstraints] });
    expect(same.preserved).toBe(true);

    const constraintLost = checkSwitchContinuity(before, {
      missionId: 'mission-13',
      mandatoryConstraints: ['Never force-push.'],
    });
    expect(constraintLost.preserved).toBe(false);
    expect(constraintLost.violations[0]).toContain('mandatory constraint lost');

    const missionChanged = checkSwitchContinuity(before, {
      missionId: 'mission-OTHER',
      mandatoryConstraints: before.mandatoryConstraints,
    });
    expect(missionChanged.preserved).toBe(false);
    expect(missionChanged.violations[0]).toContain('mission identity changed');
  });

  it('P05-AC-189: a constraint added during the switch is surfaced but does not count as a preservation failure', () => {
    const result = checkSwitchContinuity(
      { missionId: 'm', mandatoryConstraints: ['a'] },
      { missionId: 'm', mandatoryConstraints: ['a', 'b'] },
    );
    expect(result.preserved).toBe(true);
    expect(result.violations.some((v) => v.startsWith('note:'))).toBe(true);
  });

  it('P05-AC-191: a context derived from another context is refused, so summary depth never exceeds one', () => {
    expect(() => assertNoRecursiveSummary({ derivationDepth: 1, derivedFrom: 'authoritative_state' })).not.toThrow();

    expect(() => assertNoRecursiveSummary({ derivationDepth: 2, derivedFrom: 'prior_context' }))
      .toThrow(/summary depth never exceeds one/);
    // Even depth 1 is refused if it came from another context rather than the authority.
    expect(() => assertNoRecursiveSummary({ derivationDepth: 1, derivedFrom: 'prior_context' })).toThrow();
    expect(() => assertNoRecursiveSummary({ derivationDepth: 3, derivedFrom: 'authoritative_state' })).toThrow(/exactly 1/);
  });

  it('P05-AC-195: usage measurements keep actual and estimated figures apart, and refuse to compare across bases', () => {
    const actual = measurementOf({ reportedByHarness: { tokens: 1000, costUsd: 0.02 } });
    expect(actual.basis).toBe('actual');
    expect(actual.actual?.tokens).toBe(1000);
    expect(actual.estimated).toBeNull();

    const estimated = measurementOf({ estimate: { tokens: 800, costUsd: 0.01 } });
    expect(estimated.basis).toBe('estimated');
    expect(estimated.actual).toBeNull();

    expect(measurementOf({}).basis).toBe('unavailable');

    const comparable = savingsBetween(actual, measurementOf({ fromLedger: { tokens: 600, costUsd: 0.01 } }));
    expect(comparable).toEqual({ value: 0.4, basis: 'actual' });

    const incomparable = savingsBetween(actual, estimated);
    expect(incomparable).toHaveProperty('value', null);
    expect((incomparable as { reason: string }).reason).toContain('cannot compare an actual figure with an estimated figure');

    expect(savingsBetween(measurementOf({}), actual)).toHaveProperty('value', null);
  });

  it('P05-AC-193: a reset-aware decision rechecks state rather than trusting the pre-reset judgement', () => {
    // The mechanism the requirement needs is that switching is re-decided from current candidates; this
    // asserts that a candidate which has become eligible is chosen now even though it was not before.
    const beforeReset = decideSwitch({
      interruption,
      candidates: [candidate('codex-cli', { eligible: false, eligibilityReason: 'quota exhausted until reset' })],
      history: [],
      now: NOW,
    });
    expect(beforeReset.decision).toBe('wait');

    const afterReset = decideSwitch({
      interruption,
      candidates: [candidate('codex-cli', { eligible: true, eligibilityReason: 'available after reset' })],
      history: [],
      now: NOW,
    });
    expect(afterReset.decision).toBe('switch');
    expect(afterReset.selected?.harnessId).toBe('codex-cli');
  });
});
