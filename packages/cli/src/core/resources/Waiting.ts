import type { Clock } from './ResourceObservation.js';

/**
 * EAM-P04 CP-10 (P04-AC §W.9, V.14, V.15) — reset-aware waiting.
 *
 * ## The two halves of "wait for the reset"
 *
 *  1. **Knowing when.** A reset time comes from the provider — a `Retry-After` header, a quota
 *     endpoint, a documented window boundary. This module refuses to compute one from a window
 *     length and the current time and call it provider-stated. If a provider documents "resets
 *     daily" without stating the boundary, the honest answer is `estimated`, and an estimate may
 *     not be used to *start waiting unattended* (V.14).
 *  2. **Knowing whether waiting worked.** A timer reaching zero proves a clock advanced. It does
 *     not prove an allowance came back. So waiting ends in a **probe**, and the probe's result is
 *     what changes state (V.15).
 *
 * The distinction matters because the alternative — trust the timer — produces a loop: wait until
 * 09:00, attempt, fail, wait until "next 09:00", attempt, fail. Each attempt is a real request
 * against a real allowance. This module will not schedule a second wait on an unconfirmed reset;
 * it reports that the reset did not restore the resource and escalates.
 */

// ---------------------------------------------------------------------------
// Reset knowledge
// ---------------------------------------------------------------------------

/**
 * What we know about the next reset.
 *
 * `confidence` is the whole point: `provider_stated` may drive unattended waiting;
 * `window_derived` is an inference and may drive only an interactive suggestion.
 */
export interface ResetKnowledge {
  kind: 'provider_stated' | 'window_derived' | 'unknown';
  /** Epoch ms of the expected reset. `null` when unknown. */
  atMs: number | null;
  /** The source, for the report. Never blank for a stated reset. */
  source: string;
  /**
   * For `window_derived`: the window length used and the anchor it was derived from, so a reader
   * can see the inference rather than inherit it silently.
   */
  derivation?: { windowMs: number; anchoredAt: string };
}

/**
 * Derive reset knowledge from what the provider actually gave us.
 *
 * `retryAfterMs` is the strongest signal (it is a direct instruction). A stated `resetAt` is next.
 * Only when neither exists does a documented window get used — and the result is labelled
 * `window_derived`, never `provider_stated`.
 */
export function deriveResetKnowledge(input: {
  retryAfterMs: number | null;
  resetAt: string | null;
  windowMs?: number | null;
  nowMs: number;
  /** Where `retryAfterMs` or `resetAt` came from, for evidence. */
  source?: string;
}): ResetKnowledge {
  if (input.retryAfterMs !== null && input.retryAfterMs > 0) {
    return {
      kind: 'provider_stated',
      atMs: input.nowMs + input.retryAfterMs,
      source: input.source ?? 'provider retry-after',
    };
  }

  if (input.resetAt !== null) {
    const parsed = Date.parse(input.resetAt);
    if (Number.isFinite(parsed)) {
      return { kind: 'provider_stated', atMs: parsed, source: input.source ?? `provider-stated reset ${input.resetAt}` };
    }
  }

  if (input.windowMs !== undefined && input.windowMs !== null && input.windowMs > 0) {
    return {
      kind: 'window_derived',
      atMs: input.nowMs + input.windowMs,
      source: 'derived from a documented window length — NOT a provider-stated timestamp',
      derivation: { windowMs: input.windowMs, anchoredAt: new Date(input.nowMs).toISOString() },
    };
  }

  return {
    kind: 'unknown',
    atMs: null,
    source: 'the provider has stated neither a retry-after nor a reset time',
  };
}

// ---------------------------------------------------------------------------
// Wait plan
// ---------------------------------------------------------------------------

export const WaitRefusalSchema = [
  'no_reset_known',
  'estimate_not_sufficient',
  'wait_too_long',
  'unattended_not_permitted',
  'already_waited_once',
  'policy_forbids_waiting',
] as const;
export type WaitRefusalReason = (typeof WaitRefusalSchema)[number];

export interface WaitPolicy {
  /** Longest wait the product will schedule at all. */
  maxWaitMs: number;
  /** Longest wait permitted without a human present. Beyond this the user must opt in. */
  maxUnattendedWaitMs: number;
  /** Whether unattended waiting is permitted at all (user control, §C.4). */
  unattendedPermitted: boolean;
  /** Whether a derived (non-provider-stated) reset may be waited on at all. */
  allowDerivedResetWait: boolean;
}

export const DEFAULT_WAIT_POLICY: WaitPolicy = {
  maxWaitMs: 6 * 60 * 60 * 1000,
  maxUnattendedWaitMs: 15 * 60 * 1000,
  unattendedPermitted: true,
  allowDerivedResetWait: false,
};

export type WaitPlan =
  | { kind: 'wait'; wakeAtMs: number; durationMs: number; confidence: 'provider_stated'; reason: string }
  | { kind: 'suggest'; durationMs: number; reason: string; requiresUserAction: true }
  | { kind: 'refuse'; reason: WaitRefusalReason; detail: string }
  | { kind: 'no_wait_needed'; reason: string };

/**
 * Decide whether to wait.
 *
 * The interesting refusals:
 *
 *  - `already_waited_once` — the previous wait ended in a probe that did **not** confirm
 *    restoration. Waiting again would be an unbounded retry loop against a real allowance. One
 *    unconfirmed wait is evidence; a second is a policy bug.
 *  - `estimate_not_sufficient` — the reset came from a window length, so it may be wrong by up to a
 *    whole window. Waking at the wrong minute and spending a request is worse than telling the user
 *    "probably available after 09:00".
 */
export function planWait(
  knowledge: ResetKnowledge,
  options: {
    nowMs: number;
    policy?: WaitPolicy;
    /** Whether a human is present to be woken. */
    attended: boolean;
    /** Whether a previous wait for this same exhaustion ended unconfirmed. */
    previouslyWaitedWithoutConfirmation: boolean;
  },
): WaitPlan {
  const policy = options.policy ?? DEFAULT_WAIT_POLICY;

  if (knowledge.atMs === null) {
    return { kind: 'refuse', reason: 'no_reset_known', detail: knowledge.source };
  }

  if (knowledge.kind === 'unknown') {
    return { kind: 'refuse', reason: 'no_reset_known', detail: knowledge.source };
  }

  if (options.previouslyWaitedWithoutConfirmation) {
    return {
      kind: 'refuse',
      reason: 'already_waited_once',
      detail:
        'a previous wait for this exhaustion ended without a confirming observation. Waiting again would be an ' +
        'unbounded loop against a real allowance; the resource needs investigation instead (V.15)',
    };
  }

  const durationMs = knowledge.atMs - options.nowMs;
  if (durationMs <= 0) {
    return { kind: 'no_wait_needed', reason: `the stated reset at ${new Date(knowledge.atMs).toISOString()} has already passed; observe the resource rather than waiting` };
  }

  if (knowledge.kind === 'window_derived') {
    const suggestion = {
      kind: 'suggest' as const,
      durationMs,
      requiresUserAction: true as const,
      reason:
        `${knowledge.source}. The exact reset moment is not stated, so this is a suggestion rather than a schedule; ` +
        'waking at a guessed minute would spend a real request to find out (V.14)',
    };
    if (!policy.allowDerivedResetWait) return suggestion;
    if (durationMs > policy.maxWaitMs) {
      return {
        kind: 'suggest',
        durationMs,
        requiresUserAction: true,
        reason: `derived reset is ${Math.round(durationMs / 60000)} minutes away, beyond the ${Math.round(policy.maxWaitMs / 60000)}-minute ceiling`,
      };
    }
    return {
      kind: 'suggest',
      durationMs,
      requiresUserAction: true,
      reason: suggestion.reason,
    };
  }

  if (durationMs > policy.maxWaitMs) {
    return {
      kind: 'refuse',
      reason: 'wait_too_long',
      detail:
        `stated reset is ${Math.round(durationMs / 60000)} minutes away, beyond the ${Math.round(policy.maxWaitMs / 60000)}-minute ceiling. ` +
        'Use another resource or resume the task later',
    };
  }

  if (!options.attended) {
    if (!policy.unattendedPermitted) {
      return {
        kind: 'refuse',
        reason: 'unattended_not_permitted',
        detail: 'the user has disabled unattended waiting; this execution has no one present to resume it',
      };
    }
    if (durationMs > policy.maxUnattendedWaitMs) {
      return {
        kind: 'refuse',
        reason: 'unattended_not_permitted',
        detail:
          `${Math.round(durationMs / 60000)} minutes exceeds the ${Math.round(policy.maxUnattendedWaitMs / 60000)}-minute ` +
          'unattended limit. A wait this long without a human present usually means the task should be rescheduled',
      };
    }
  }

  return {
    kind: 'wait',
    wakeAtMs: knowledge.atMs,
    durationMs,
    confidence: 'provider_stated',
    reason: `provider stated a reset ${Math.round(durationMs / 60000)} minutes from now (${knowledge.source})`,
  };
}

// ---------------------------------------------------------------------------
// The waiter
// ---------------------------------------------------------------------------

/**
 * Outcome of a wait.
 *
 * A wait never reports "restored". It reports what the probe said. `restored` exists as a field
 * only so the caller must obtain it from a probe, which is the requirement.
 */
export interface WaitOutcome {
  waitedMs: number;
  probeAttempted: boolean;
  /** `null` when no probe ran. True only if the probe observed usable allowance. */
  restored: boolean | null;
  /** What the probe saw, verbatim, for the report. */
  probeEvidence: string;
  /** Whether the state machine should move to exhausted-and-investigate rather than wait again. */
  escalate: boolean;
}

/** A probe: attempt one cheap operation and report whether the resource accepted it. */
export type ResourceProbe = () => Promise<{ usable: boolean; evidence: string }>;

/**
 * Wait for a plan, then probe.
 *
 * **Testability note (§T.4).** The sleep is injected. Tests pass a sleep that resolves immediately
 * and advances a `ManualClock`, so a six-hour wait is a few microseconds and the assertions are on
 * state transitions rather than elapsed time. There is no real `setTimeout` here; the caller supplies
 * one, and the production caller is the only place that does.
 */
export async function executeWait(
  plan: WaitPlan,
  deps: {
    clock: Clock;
    sleep: (ms: number) => Promise<void>;
    probe: ResourceProbe;
  },
): Promise<WaitOutcome> {
  if (plan.kind !== 'wait') {
    return {
      waitedMs: 0,
      probeAttempted: false,
      restored: null,
      probeEvidence: `no wait performed: ${plan.kind === 'refuse' ? plan.detail : plan.reason}`,
      escalate: plan.kind === 'refuse',
    };
  }

  await deps.sleep(plan.durationMs);

  const probe = await deps.probe();
  if (probe.usable) {
    return {
      waitedMs: plan.durationMs,
      probeAttempted: true,
      restored: true,
      probeEvidence: probe.evidence,
      escalate: false,
    };
  }

  return {
    waitedMs: plan.durationMs,
    probeAttempted: true,
    restored: false,
    probeEvidence: probe.evidence,
    escalate: true,
  };
}
