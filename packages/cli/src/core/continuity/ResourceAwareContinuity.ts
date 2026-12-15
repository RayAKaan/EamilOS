import { z } from 'zod';

/**
 * EAM-P05 CP-13 — resource-aware continuity (MD-005 §Y.13, §X.30, §X.37).
 *
 * ## What this adds to CP-11
 *
 * CP-11 decides whether **a** handoff is legitimate. This decides **whether to switch at all**, and it
 * exists because the obvious answer — "the current harness ran out, so switch" — produces something
 * worse than an interruption: a mission that thrashes between providers, rewriting its own context
 * every time, each rewrite one summary further from the truth.
 *
 * Three controls follow from that:
 *
 * 1. **Switching requires a reason** that the resource layer can name (`-185`), and an eligible
 *    replacement (`-186`). "No eligible replacement" is a waiting condition, not a switch.
 * 2. **Switching is bounded** (`-194`). Repeated switching is supported (`-187`) but unnecessary
 *    switching is refused: a switch immediately after a switch, to the harness we just left, for a
 *    reason that did not change, buys nothing and costs one context reconstruction.
 * 3. **The mission is reconstructed, never re-summarised** (`-191`). Each replacement gets a package
 *    built from authoritative state, so summary depth never exceeds one. This is §X.30 in code: there
 *    is no field in this module that carries a previous summary forward.
 *
 * ## The waiting case is not a failure
 *
 * `-192`: when nothing is available, progress is preserved and the mission waits. A continuity layer
 * that treats an exhausted quota as a reason to fail converts a scheduling problem into data loss.
 */

// ---------------------------------------------------------------------------
// Interruption and eligibility (§Y.13, P05-AC-185, -186)
// ---------------------------------------------------------------------------

export const ResourceInterruptionSchema = z.object({
  kind: z.enum([
    'quota_exhausted',
    'rate_limited',
    'authentication_required',
    'harness_unavailable',
    'operator_requested',
  ]),
  /** Which harness was interrupted. */
  harnessId: z.string().min(1),
  detail: z.string().min(1),
  /** When the condition is expected to lift, if the source stated one. Never invented. */
  expectedRecoveryAt: z.string().min(1).nullable(),
});
export type ResourceInterruption = z.infer<typeof ResourceInterruptionSchema>;

export const CandidateSchema = z.object({
  harnessId: z.string().min(1),
  /** Whether `ResourceAuthority` names it as eligible right now. */
  eligible: z.boolean(),
  eligibilityReason: z.string().min(1),
  /** Rank from the resource authority, when it supplies one. */
  rank: z.number().nullable(),
  /** Whether the harness can receive a continuation package at all. */
  acceptsContinuation: z.boolean(),
});
export type Candidate = z.infer<typeof CandidateSchema>;

export interface SwitchHistoryEntry {
  fromHarnessId: string;
  toHarnessId: string;
  at: string;
  reason: ResourceInterruption['kind'];
}

export interface SwitchPolicy {
  /** `-194`: how many switches within the window are tolerated before switching is refused. */
  maxSwitchesPerWindow: number;
  windowMs: number;
  /**
   * `-194`: switching back to a harness that has not recovered is refused even when within the window.
   * The condition that caused the previous departure is the point.
   */
  requireRecoveryEvidence: boolean;
}

export const DEFAULT_SWITCH_POLICY: SwitchPolicy = {
  maxSwitchesPerWindow: 3,
  windowMs: 15 * 60 * 1000,
  requireRecoveryEvidence: true,
};

export interface SwitchDecision {
  decision: 'switch' | 'wait' | 'refuse_thrash' | 'no_continuation_capable_candidate';
  selected: Candidate | null;
  reason: string;
  /** Present for `wait`: what is being waited for and, if known, until when. */
  waiting: { for: string; until: string | null; progressPreserved: true } | null;
  /** Number of switches already inside the window, for the operator. */
  switchesInWindow: number;
}

function switchesInside(history: readonly SwitchHistoryEntry[], now: string, windowMs: number): SwitchHistoryEntry[] {
  const nowMs = Date.parse(now);
  return history.filter((entry) => {
    const at = Date.parse(entry.at);
    return Number.isFinite(at) && nowMs - at <= windowMs;
  });
}

/**
 * Decide whether to switch, wait, or refuse to thrash.
 *
 * Deterministic ranking (`-186`): eligible first, then continuation-capable, then rank, then id. Nothing
 * here consults a model or a clock beyond the injected `now`.
 */
export function decideSwitch(input: {
  interruption: ResourceInterruption;
  candidates: readonly Candidate[];
  history: readonly SwitchHistoryEntry[];
  now: string;
  policy?: SwitchPolicy;
}): SwitchDecision {
  const policy = input.policy ?? DEFAULT_SWITCH_POLICY;
  const recent = switchesInside(input.history, input.now, policy.windowMs);

  // `-194` — thrash control, checked before anything else. A mission being passed around faster than
  // it can be reconstructed is not making progress.
  if (recent.length >= policy.maxSwitchesPerWindow) {
    return {
      decision: 'refuse_thrash',
      selected: null,
      reason: `${recent.length} switches in the last ${policy.windowMs}ms reaches the limit of ${policy.maxSwitchesPerWindow}; `
        + 'further switching would rewrite the context faster than the mission can progress',
      waiting: { for: 'switch budget to reset', until: null, progressPreserved: true },
      switchesInWindow: recent.length,
    };
  }

  // The harness we came from is not a candidate for the same reason without evidence it recovered.
  const lastDeparture = [...recent].reverse().find((e) => e.toHarnessId === input.interruption.harnessId);

  const ranked = [...input.candidates]
    .filter((candidate) => candidate.harnessId !== input.interruption.harnessId)
    .sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      if (a.acceptsContinuation !== b.acceptsContinuation) return a.acceptsContinuation ? -1 : 1;
      const rankDelta = (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER);
      if (rankDelta !== 0) return rankDelta;
      return a.harnessId.localeCompare(b.harnessId);
    });

  const eligible = ranked.filter((c) => c.eligible);

  if (eligible.length === 0) {
    // `-192` — waiting preserves progress. This is not a failure and must not be reported as one.
    const blockingReasons = ranked.map((c) => `${c.harnessId}: ${c.eligibilityReason}`).join('; ');
    return {
      decision: 'wait',
      selected: null,
      reason: `no eligible replacement is available (${blockingReasons || 'no candidates supplied'}); `
        + 'the mission waits with its progress preserved rather than failing',
      waiting: {
        for: `an eligible replacement for ${input.interruption.harnessId}`,
        until: input.interruption.expectedRecoveryAt,
        progressPreserved: true,
      },
      switchesInWindow: recent.length,
    };
  }

  const continuationCapable = eligible.filter((c) => c.acceptsContinuation);
  if (continuationCapable.length === 0) {
    // A harness that cannot receive a package can still take over — but only from authoritative state,
    // and the caller must know that is what will happen.
    return {
      decision: 'no_continuation_capable_candidate',
      selected: eligible[0] ?? null,
      reason: 'eligible replacements exist but none accepts a continuation package; '
        + 'the selected harness must be given context reconstructed from authoritative state',
      waiting: null,
      switchesInWindow: recent.length,
    };
  }

  const selected = continuationCapable[0]!;

  if (policy.requireRecoveryEvidence && lastDeparture !== undefined) {
    const previouslyLeftFor = lastDeparture.reason;
    // Returning to a harness because it is merely the highest-ranked one, without evidence the original
    // condition lifted, produces a loop with extra steps.
    const recovered = selected.eligibilityReason.toLowerCase().includes('recovered')
      || selected.eligibilityReason.toLowerCase().includes('available');
    if (!recovered) {
      return {
        decision: 'wait',
        selected: null,
        reason: `the only ranked replacement was previously left because of '${previouslyLeftFor}' and has not evidenced recovery`,
        waiting: { for: `recovery evidence from ${selected.harnessId}`, until: input.interruption.expectedRecoveryAt, progressPreserved: true },
        switchesInWindow: recent.length,
      };
    }
  }

  return {
    decision: 'switch',
    selected,
    reason: `switching from ${input.interruption.harnessId} (${input.interruption.kind}: ${input.interruption.detail}) to ${selected.harnessId}`,
    waiting: null,
    switchesInWindow: recent.length,
  };
}

// ---------------------------------------------------------------------------
// Preservation across switching (§Y.13, P05-AC-188, -189, -190, -191)
// ---------------------------------------------------------------------------

export interface ContinuityInvariants {
  /** The mission id from the first attempt. Must never change across switches. */
  missionId: string;
  /** Mandatory constraint texts, verbatim and in stable order. */
  mandatoryConstraints: string[];
}

export interface SwitchContinuityCheck {
  preserved: boolean;
  violations: string[];
}

/**
 * Assert that a switch did not lose the mission or loosen a constraint.
 *
 * `-188`/`-189` are the requirements most likely to be violated by a *good* implementation: each
 * rebuild reads current state, and current state is exactly where a silently dropped constraint lives.
 * So preservation is asserted by comparing the invariant set across the switch, not assumed because the
 * rebuild succeeded.
 */
export function checkSwitchContinuity(
  before: ContinuityInvariants,
  after: ContinuityInvariants,
): SwitchContinuityCheck {
  const violations: string[] = [];

  if (before.missionId !== after.missionId) {
    violations.push(`mission identity changed across the switch: ${before.missionId} → ${after.missionId}`);
  }

  const beforeSet = new Set(before.mandatoryConstraints);
  const afterSet = new Set(after.mandatoryConstraints);

  for (const constraint of beforeSet) {
    if (!afterSet.has(constraint)) {
      violations.push(`mandatory constraint lost across the switch: ${constraint}`);
    }
  }

  // A constraint *added* is not a violation of preservation, but it is worth surfacing: it means the
  // authoritative state changed, which a reader should know about.
  for (const constraint of afterSet) {
    if (!beforeSet.has(constraint)) {
      violations.push(`note: constraint present after the switch but not before: ${constraint}`);
    }
  }

  const realViolations = violations.filter((v) => !v.startsWith('note:'));
  return { preserved: realViolations.length === 0, violations };
}

// ---------------------------------------------------------------------------
// Summary depth (§Y.13, P05-AC-191)
// ---------------------------------------------------------------------------

export interface ContextProvenance {
  /** How many reconstructions this context is from authoritative state. Always 1 for a fresh rebuild. */
  derivationDepth: number;
  /** Where it came from: authoritative state, or another context. */
  derivedFrom: 'authoritative_state' | 'prior_context';
}

/**
 * `-191` — recursive summary degradation is avoided, structurally.
 *
 * The failure this prevents: attempt A summarises its context for B, B summarises A's summary for C, and
 * by D the mission description is a paraphrase of a paraphrase. The rule is that **a continuation is
 * always derived from authoritative state**, so its depth is 1 by construction. This function exists to
 * *reject* the alternative: a context derived from a prior context is refused outright rather than
 * being quietly accepted with a depth of 2.
 */
export function assertNoRecursiveSummary(provenance: ContextProvenance): void {
  if (provenance.derivedFrom === 'prior_context') {
    throw new Error(
      'refusing a context derived from a prior context (P05-AC-191): '
      + 'every continuation must be rebuilt from authoritative state so summary depth never exceeds one',
    );
  }
  if (provenance.derivationDepth !== 1) {
    throw new Error(`derivation depth must be exactly 1 for an authoritative rebuild; got ${provenance.derivationDepth}`);
  }
}

// ---------------------------------------------------------------------------
// Measurement (§Y.13, P05-AC-195)
// ---------------------------------------------------------------------------

export interface UsageMeasurement {
  /** Real figures reported by the harness or ledger. */
  actual: { tokens: number; costUsd: number } | null;
  /** Modelled or heuristic figures. */
  estimated: { tokens: number; costUsd: number } | null;
  basis: 'actual' | 'estimated' | 'unavailable';
}

/**
 * `-195` — efficiency measurements distinguish estimates from actual usage.
 *
 * Same discipline as CP-08's context usage: two fields, never one. A savings percentage computed from
 * an estimate and reported beside a percentage computed from a ledger figure is a number that cannot be
 * compared to anything, including itself.
 */
export function measurementOf(input: {
  reportedByHarness?: { tokens: number; costUsd: number } | null;
  fromLedger?: { tokens: number; costUsd: number } | null;
  estimate?: { tokens: number; costUsd: number } | null;
}): UsageMeasurement {
  const actual = input.reportedByHarness ?? input.fromLedger ?? null;
  if (actual !== null) {
    return { actual, estimated: null, basis: 'actual' };
  }
  if (input.estimate !== undefined && input.estimate !== null) {
    return { actual: null, estimated: input.estimate, basis: 'estimated' };
  }
  return { actual: null, estimated: null, basis: 'unavailable' };
}

/** Compute savings only when both sides share a basis; otherwise refuse to produce a number. */
export function savingsBetween(
  baseline: UsageMeasurement,
  candidate: UsageMeasurement,
): { value: number; basis: 'actual' | 'estimated' } | { value: null; reason: string } {
  if (baseline.basis === 'unavailable' || candidate.basis === 'unavailable') {
    return { value: null, reason: 'one side has no measurement; no savings figure can be computed' };
  }
  if (baseline.basis !== candidate.basis) {
    return {
      value: null,
      reason: `cannot compare an ${baseline.basis} figure with an ${candidate.basis} figure`,
    };
  }
  const before = baseline.basis === 'actual' ? baseline.actual!.tokens : baseline.estimated!.tokens;
  const after = candidate.basis === 'actual' ? candidate.actual!.tokens : candidate.estimated!.tokens;
  if (before === 0) return { value: null, reason: 'baseline is zero; a ratio is undefined' };
  return { value: (before - after) / before, basis: baseline.basis };
}
