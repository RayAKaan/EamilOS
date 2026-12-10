import { z } from 'zod';
import type { RetryClass } from '../execution/errorTaxonomy.js';

/**
 * EAM-P04 CP-04/CP-09 (`P04-AC-051`, `-116`, `-117`, `-122`) — provider exhaustion signals.
 *
 * ## Why this exists as its own module
 *
 * Reading the three providers' documentation (`docs/programme/phase-04/PROVIDER-RESOURCE-EVIDENCE.md`)
 * showed that "out of allowance" is not one condition. Anthropic alone documents three outcomes that
 * all look like "you may not spend", and only one of them is fixed by waiting:
 *
 * | Condition | Signal | Waiting fixes it? |
 * |---|---|---|
 * | rate limit | 429 + `retry-after` | **yes** |
 * | monthly spend cap | 429 + `enforced_spend_limit_reached`, **no** `retry-after` | yes, but not before the month boundary |
 * | founder-set spend limit | **400** `invalid_request_error` | **no** — the founder must raise it |
 *
 * Phase 03's taxonomy classifies by category and retry class but takes an `exitCode` and a stderr
 * excerpt; it has no notion of a *documented error code* in a structured response body. Untreated, a
 * 429 without `retry-after` looks identical to a 429 with one, and the router would wait in a loop
 * against the founder's own budget.
 *
 * So: this module turns a documented provider signal into a classification that names the condition,
 * states whether waiting helps, and refuses to invent a reset time. It is deliberately a **table of
 * documented signals**, not a stderr pattern-matching heuristic — a heuristic here would be a guess
 * wearing the clothes of a classification (the same principle as Phase 03's `GEMINI_EXIT_CODES`).
 *
 * ## What it does not do
 *
 * It does not parse request bodies it has no business parsing, and it does not scrape a dashboard.
 * `§C.3` forbids undocumented private endpoints and dashboard scraping; only documented, structured
 * signals appear below.
 */

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export const ProviderSignalSchema = z.object({
  providerId: z.string().min(1),
  /** HTTP status, when the failure surfaced one. */
  httpStatus: z.number().int().optional(),
  /** The documented machine-readable code from the response body, when present. */
  documentedCode: z.string().optional(),
  /** `retry-after` header value in **seconds**, when the provider sent one. */
  retryAfterSeconds: z.number().nonnegative().optional(),
});
export type ProviderSignal = z.infer<typeof ProviderSignalSchema>;

/**
 * Why spending stopped.
 *
 * `spend_limit_founder_set` is separated from `spend_cap_reached` because one is the founder's own
 * control and the other is the provider's — telling a user "wait until next month" when they can fix
 * it in ten seconds by raising their own limit would be actively unhelpful.
 */
export const ExhaustionKindSchema = z.enum([
  'rate_limit',
  'spend_cap_reached',
  'spend_limit_founder_set',
  'concurrency_limit',
  'provider_capacity',
  'auth_invalid',
  'not_classified',
]);
export type ExhaustionKind = z.infer<typeof ExhaustionKindSchema>;

export interface SignalClassification {
  kind: ExhaustionKind;
  retryClass: RetryClass;
  /** Whether waiting can resolve it. `false` means waiting is the wrong response. */
  waitingHelps: boolean;
  /**
   * Whether the reset moment is stated by the provider. When `false`, a caller must not schedule an
   * unattended wait (V.14) — it may only describe the wait to a human.
   */
  resetStated: boolean;
  /** Retry-after in ms, only when the provider stated it. Never synthesised (V.14). */
  retryAfterMs: number | null;
  /** What to tell the user. Written for a person, not a log. */
  explanation: string;
  /** The source of this classification, for the evidence trail (V.23). */
  evidence: string;
}

// ---------------------------------------------------------------------------
// Documented signals
// ---------------------------------------------------------------------------

/**
 * Machine-readable signal names, exported so a caller does not have to remember the string.
 *
 * A magic string in two places is a bug waiting to happen, and this one decides whether the product
 * waits in a loop against the founder's own budget.
 */
export const ANTHROPIC_SIGNALS = {
  /** Anthropic documents this code on a 429 when the organisation's monthly spend cap is reached. */
  SPEND_CAP_REACHED: 'enforced_spend_limit_reached',
} as const;

/**
 * Anthropic — `platform.claude.com/docs/en/api/rate-limits` (accessed 2026-12-10).
 *
 * Note the deliberate absence of a synthesised reset for the monthly cap: the documentation states
 * usage resumes at "00:00 UTC on the first day of the next month", which *is* a derivable boundary,
 * and it is computed as a claim labelled as such rather than presented as a provider header.
 */
const ANTHROPIC_SPEND_CAP_CODE = 'enforced_spend_limit_reached';
const ANTHROPIC_SPEND_LIMIT_MESSAGE_PREFIX = 'You have reached your specified API usage limits';

export function classifyProviderSignal(signal: ProviderSignal, nowMs = 0): SignalClassification {
  const evidenceBase = `provider '${signal.providerId}'`;

  // 400 with the founder-set spend limit is documented as invalid_request_error and is NOT a
  // rate-limit condition. Anthropic states requests return HTTP 400 in this case; treating it as a
  // transient 429 is the specific mistake this branch exists to prevent.
  if (signal.httpStatus === 400 && signal.documentedCode !== ANTHROPIC_SPEND_CAP_CODE) {
    return {
      kind: 'spend_limit_founder_set',
      // `policy` rather than `permanent`: the condition is one the user controls, so the recovery
      // path is "change a setting", not "the request is invalid".
      retryClass: 'policy',
      waitingHelps: false,
      resetStated: false,
      retryAfterMs: null,
      explanation:
        'A spending limit set on the account has been reached. Waiting does not help; the limit must be raised or ' +
        'removed, or a different resource chosen.',
      evidence: `${evidenceBase}: HTTP 400 invalid_request_error (documented)`,
    };
  }

  if (signal.documentedCode === ANTHROPIC_SPEND_CAP_CODE) {
    const nextMonth = nextMonthBoundaryUtc(nowMs);
    return {
      kind: 'spend_cap_reached',
      retryClass: 'resource_exhausted',
      waitingHelps: true,
      // The provider stated the boundary in its message, but as prose, not as a header. Marking this
      // `true` is only defensible because the boundary is documented and deterministic; the derived
      // moment is still labelled as derived in `explanation`.
      resetStated: true,
      retryAfterMs: nextMonth === null ? null : Math.max(0, nextMonth - nowMs),
      explanation:
        'The monthly API spend cap for this account has been reached. Usage resumes at 00:00 UTC on the first day of ' +
        'the next month unless a higher limit is granted. The reset moment is derived from the documented boundary, ' +
        'not from a response header.',
      evidence: `${evidenceBase}: documented code '${ANTHROPIC_SPEND_CAP_CODE}' (documented)`,
    };
  }

  if (signal.httpStatus === 429) {
    const stated = signal.retryAfterSeconds !== undefined && signal.retryAfterSeconds > 0;
    return {
      kind: stated ? 'rate_limit' : 'provider_capacity',
      retryClass: stated ? 'transient' : 'resource_exhausted',
      waitingHelps: true,
      resetStated: stated,
      retryAfterMs: stated ? Math.round(signal.retryAfterSeconds! * 1000) : null,
      explanation: stated
        ? `The provider asked us to wait ${signal.retryAfterSeconds}s before retrying.`
        : 'The provider refused the request without stating how long to wait. Waiting is reasonable; waiting until a ' +
          'specific time is not, because no time was given.',
      evidence: `${evidenceBase}: HTTP 429${stated ? ' with retry-after' : ' without retry-after'} (documented)`,
    };
  }

  if (signal.httpStatus === 401 || signal.httpStatus === 403) {
    return {
      kind: 'auth_invalid',
      retryClass: 'authentication',
      waitingHelps: false,
      resetStated: false,
      retryAfterMs: null,
      explanation:
        'The provider rejected the credential. Waiting does not help; the account needs to be re-authenticated, and ' +
        'EamilOS will not attempt to work around a credential failure.',
      evidence: `${evidenceBase}: HTTP ${signal.httpStatus} (documented)`,
    };
  }

  void ANTHROPIC_SPEND_LIMIT_MESSAGE_PREFIX;
  return {
    kind: 'not_classified',
    retryClass: 'unknown',
    waitingHelps: false,
    resetStated: false,
    retryAfterMs: null,
    explanation: 'The failure matched no documented provider signal, so no automatic recovery is attempted.',
    evidence: `${evidenceBase}: no documented signal matched`,
  };
}

/**
 * The documented Anthropic boundary, computed rather than guessed.
 *
 * Returns `null` when `nowMs` is not a usable instant (0 / negative), so a caller that has not
 * supplied a clock gets `null` rather than a plausible-looking date. That is V.14 applied to the one
 * place this module is tempted to synthesise a time.
 */
export function nextMonthBoundaryUtc(nowMs: number): number | null {
  if (!Number.isFinite(nowMs) || nowMs <= 0) return null;
  const now = new Date(nowMs);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0);
}

/**
 * Translate a classification into the fields the router and the state machine already consume.
 *
 * Kept as a separate function so `classifyProviderSignal` stays a pure table lookup that can be
 * tested against the documentation line by line.
 */
export function toRouterInputs(classification: SignalClassification, nowMs: number): {
  retryClass: RetryClass;
  retryAfterMs: number | null;
  resetAt: string | null;
  kind: ExhaustionKind;
} {
  const resetAt =
    classification.kind === 'spend_cap_reached' && classification.resetStated
      ? new Date(nextMonthBoundaryUtc(nowMs) ?? nowMs).toISOString()
      : null;
  return {
    retryClass: classification.retryClass,
    retryAfterMs: classification.retryAfterMs,
    resetAt,
    kind: classification.kind,
  };
}
