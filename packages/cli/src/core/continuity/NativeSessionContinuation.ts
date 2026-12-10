import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { AdapterCapabilities, CapabilityClaim } from '../execution/UniversalAdapterContract.js';

/**
 * EAM-P05 CP-09 — native session continuation (MD-005 §Y.9).
 *
 * ## The tempting shortcut, and why it is refused
 *
 * Every harness with a resume flag invites the same shortcut: "call `--resume` and if it works, it
 * worked." That produces continuations that appear to succeed and silently lose the session — the
 * harness starts a new conversation and answers anyway. The user gets a plausible reply that has
 * forgotten the mission.
 *
 * So this module never treats a resume attempt as evidence of continuation. It:
 *
 * 1. decides whether native continuation is **admissible** from documented capability evidence;
 * 2. hands the caller the exact adapter call to make;
 * 3. requires **positive confirmation** that the resumed session is the one that was asked for;
 * 4. falls back to the portable package otherwise — always available, never silent.
 *
 * ## Controlled, not real
 *
 * `P05-AC-136` asks for a *controlled* demonstration. Under §C.1 / F-02 no harness is installed or
 * authenticated in this programme, so the demonstration drives a controlled process that behaves the
 * way the documented CLI does. That is a fixture, and it is labelled `controlled_process` everywhere
 * its evidence appears — never `real_harness`.
 */

// ---------------------------------------------------------------------------
// Capability evaluation (§Y.9, P05-AC-126, -131)
// ---------------------------------------------------------------------------

export type Admissibility =
  | 'admissible'
  | 'refused_unsupported'
  | 'refused_undocumented'
  | 'refused_unknown';

export interface CapabilityEvaluation {
  admissible: boolean;
  verdict: Admissibility;
  /** The capability claims this verdict rests on, quoted rather than summarised. */
  basis: Array<{ capability: 'nativeSessionResume' | 'nativeSessionIdentifiers'; claim: CapabilityClaim }>;
  reason: string;
}

/**
 * Decide from evidence, not from optimism.
 *
 * The three refusals are deliberately distinct:
 *
 * - **unsupported / documented** — the harness is documented as unable to do this. Final.
 * - **undocumented** (`unknown` support) — nobody has established it. Refused, because
 *   `P05-AC-126` requires evidence and `unknown` is not evidence.
 * - **unsupported / the evidence field itself is `unknown`** — a claim of "unsupported" with no
 *   evidence is not a claim. Refused.
 *
 * `P05-AC-131` requires rejection of unsupported continuation; treating `unknown` as supported is the
 * quiet way that requirement gets violated.
 */
export function evaluateNativeResume(capabilities: AdapterCapabilities): CapabilityEvaluation {
  const resume = capabilities.nativeSessionResume;
  const identifiers = capabilities.nativeSessionIdentifiers;
  const basis = [
    { capability: 'nativeSessionResume' as const, claim: resume },
    { capability: 'nativeSessionIdentifiers' as const, claim: identifiers },
  ];

  if (resume.support === 'unsupported') {
    return {
      admissible: false,
      verdict: resume.evidence === 'documentation' || resume.evidence === 'real_harness'
        ? 'refused_unsupported'
        : 'refused_unknown',
      basis,
      reason: resume.evidence === 'documentation' || resume.evidence === 'real_harness'
        ? `harness does not support native session resume (${resume.note ?? 'documented'})`
        : 'resume is reported unsupported but the evidence for that claim is itself unknown',
    };
  }

  if (resume.support === 'unknown' || resume.evidence === 'unknown') {
    return {
      admissible: false,
      verdict: 'refused_unknown',
      basis,
      reason: 'native session resume is not evidenced; unknown is not support',
    };
  }

  // Resume is documented as supported — but a resumed session is only useful if it can be *identified*.
  // Without an identifier there is no way to confirm that the session we resumed is the one we asked
  // for, so the confirmation step in `confirmContinuation` could never pass.
  if (identifiers.support !== 'supported' || identifiers.evidence === 'unknown') {
    return {
      admissible: false,
      verdict: 'refused_undocumented',
      basis,
      reason: 'resume is supported but session identifiers are not, so continuation cannot be confirmed',
    };
  }

  return {
    admissible: true,
    verdict: 'admissible',
    basis,
    reason: `resume documented against ${resume.verifiedAgainst ?? 'an unspecified version'}`,
  };
}

// ---------------------------------------------------------------------------
// Session reference (§Y.9, P05-AC-125, -127, -135)
// ---------------------------------------------------------------------------

export const NativeSessionRefSchema = z.object({
  schemaVersion: z.literal(1),
  harnessId: z.string().min(1),
  /** The harness's own identifier. Never a hash of it, never a rewritten form. */
  nativeSessionId: z.string().min(1),
  /** Which attempt produced the session, for provenance. */
  attemptId: z.string().min(1),
  missionId: z.string().min(1),
  workspaceId: z.string().min(1),
  createdAt: z.string().min(1),
  /**
   * Account the session belongs to, when observable (`P05-AC-129`). Absent means "not observable",
   * which is different from "no account" — a distinction that matters for compatibility checks.
   */
  accountRef: z.string().min(1).optional(),
  /** Capability snapshot at capture, so admissibility can be re-evaluated later without re-probing. */
  capabilitiesAtCapture: z
    .object({ resume: z.string().min(1), identifiers: z.string().min(1) })
    .optional(),
});
export type NativeSessionRef = z.infer<typeof NativeSessionRefSchema>;

/**
 * `P05-AC-135` — session secrets are protected.
 *
 * A native session id is a bearer credential in several harnesses: whoever holds it can drive the
 * session. It must never be written into a log line, a checkpoint manifest, a prompt or an error
 * message in the clear. Two mechanisms, not one:
 *
 * 1. the ref is stored in the continuity directory with `0600` permissions;
 * 2. anything that renders it goes through `redactSessionId`, which keeps a short prefix for
 *    correlation and discards the rest.
 *
 * The prefix is deliberate: an operator needs to tell two sessions apart in a log, and that is all
 * they need. Being able to reconstruct the id from logs would defeat the point.
 */
export function redactSessionId(nativeSessionId: string): string {
  const visible = nativeSessionId.slice(0, 4);
  const digest = createHash('sha256').update(nativeSessionId).digest('hex').slice(0, 6);
  return `${visible}…(${digest})`;
}

export function redactRef(ref: NativeSessionRef): Record<string, unknown> {
  const { nativeSessionId, ...rest } = ref;
  return { ...rest, nativeSessionId: redactSessionId(nativeSessionId) };
}

// ---------------------------------------------------------------------------
// Compatibility (§Y.9, P05-AC-128, -129, -130)
// ---------------------------------------------------------------------------

export interface CompatibilityContext {
  harnessId: string;
  workspaceId: string;
  /** Account on the target side, when observable. */
  accountRef?: string;
  capabilities: AdapterCapabilities;
}

export interface CompatibilityVerdict {
  compatible: boolean;
  checks: Array<{ check: 'harness' | 'workspace' | 'account' | 'capability'; ok: boolean; detail: string }>;
}

/**
 * Evaluate whether a stored session reference can be resumed now.
 *
 * The account check is the one that is easy to get wrong. `P05-AC-129` says "**where observable**",
 * and the honest reading is: if either side's account is unobservable, we do not know, and we must
 * not claim compatibility we have not established — nor refuse on a guess. So an unobservable account
 * fails the check with a reason that says it was not observable. The caller then falls back to the
 * portable package, which needs no account.
 */
export function evaluateCompatibility(ref: NativeSessionRef, context: CompatibilityContext): CompatibilityVerdict {
  const checks: CompatibilityVerdict['checks'] = [];

  checks.push({
    check: 'harness',
    ok: ref.harnessId === context.harnessId,
    detail: ref.harnessId === context.harnessId
      ? `same harness: ${ref.harnessId}`
      : `session belongs to ${ref.harnessId}, target is ${context.harnessId}`,
  });

  checks.push({
    check: 'workspace',
    ok: ref.workspaceId === context.workspaceId,
    detail: ref.workspaceId === context.workspaceId
      ? 'same workspace'
      : `session workspace ${ref.workspaceId} is not the target ${context.workspaceId}`,
  });

  if (ref.accountRef === undefined || context.accountRef === undefined) {
    checks.push({
      check: 'account',
      ok: false,
      detail: 'account not observable on one side; compatibility cannot be established',
    });
  } else {
    checks.push({
      check: 'account',
      ok: ref.accountRef === context.accountRef,
      detail: ref.accountRef === context.accountRef ? 'same account' : 'session belongs to a different account',
    });
  }

  const evaluation = evaluateNativeResume(context.capabilities);
  checks.push({ check: 'capability', ok: evaluation.admissible, detail: evaluation.reason });

  return { compatible: checks.every((c) => c.ok), checks };
}

// ---------------------------------------------------------------------------
// Execution (§Y.9, P05-AC-132, -133, -134, -136)
// ---------------------------------------------------------------------------

export interface ResumeInvocation {
  /** Argument vector the adapter should run. Never a shell string. */
  args: string[];
  /** Human-readable command, with the session id redacted. */
  displayCommand: string;
}

export interface ResumePlan {
  strategy: 'native' | 'portable';
  invocation: ResumeInvocation | null;
  /** Always populated. A fallback that is only described is not available. */
  fallback: 'portable_package';
  reason: string;
  checks: CompatibilityVerdict['checks'];
}

export interface ResumePolicy {
  /** `P05-AC-132`: native continuation consumes provider resources and must pass the gate. */
  resourceAllowed: boolean;
  resourceReason?: string;
}

export interface ResumeResult {
  outcome: 'continued_native' | 'fell_back' | 'failed';
  /** Set only when `continued_native`. */
  sessionIdConfirmed?: string;
  fallbackReason?: string;
  /** Everything that happened, in order, for the record. */
  trace: string[];
}

/**
 * Build a resume plan. **Planning is not doing**: this returns the invocation the caller should make,
 * or an explicit decision to use the portable package. No process is started here.
 */
export function planResume(
  ref: NativeSessionRef,
  context: CompatibilityContext,
  policy: ResumePolicy,
): ResumePlan {
  const compatibility = evaluateCompatibility(ref, context);

  if (!policy.resourceAllowed) {
    return {
      strategy: 'portable',
      invocation: null,
      fallback: 'portable_package',
      // The caller's reason is kept verbatim *and* the requirement is cited. Replacing one with the
      // other loses either the cause or the rule, and an operator needs both.
      reason: `${policy.resourceReason ?? 'resource policy does not permit a native continuation attempt'} (P05-AC-132)`,
      checks: compatibility.checks,
    };
  }

  if (!compatibility.compatible) {
    return {
      strategy: 'portable',
      invocation: null,
      fallback: 'portable_package',
      reason: compatibility.checks.filter((c) => !c.ok).map((c) => c.detail).join('; '),
      checks: compatibility.checks,
    };
  }

  // Argument vector, not a string: a session id containing a space or a semicolon must not be able to
  // become two arguments or a command. The adapter receives an array and nothing re-parses it.
  const args = ['--resume', ref.nativeSessionId, '--output-format', 'json'];
  return {
    strategy: 'native',
    invocation: {
      args,
      displayCommand: `${ref.harnessId} --resume ${redactSessionId(ref.nativeSessionId)} --output-format json`,
    },
    fallback: 'portable_package',
    reason: 'native continuation admissible and compatible',
    checks: compatibility.checks,
  };
}

/**
 * Interpret what the harness actually reported (`P05-AC-133`, `P05-AC-136`).
 *
 * The rule this enforces: **a resume is only a continuation if the returned session id matches the one
 * requested.** A harness that answers fluently from a fresh session has not continued anything, and
 * counting its output as continuation is how silent context loss becomes invisible.
 */
export function confirmContinuation(
  ref: NativeSessionRef,
  reported: { exitCode: number; sessionId?: string; error?: string },
): ResumeResult {
  const trace: string[] = [`requested resume of ${redactSessionId(ref.nativeSessionId)}`];

  if (reported.exitCode !== 0) {
    trace.push(`adapter exited ${reported.exitCode}${reported.error !== undefined ? `: ${reported.error}` : ''}`);
    return {
      outcome: 'fell_back',
      // The harness's own error text is carried into the operator-facing reason, not buried in the
      // trace. A fallback that says only "it failed" is a derived symptom that hides its cause.
      fallbackReason: `native resume failed (exit ${reported.exitCode}${reported.error !== undefined ? `: ${reported.error}` : ''}); continuing via the portable package`,
      trace,
    };
  }

  if (reported.sessionId === undefined) {
    trace.push('adapter reported success but returned no session id');
    return {
      outcome: 'fell_back',
      fallbackReason: 'the harness could not confirm which session answered; unconfirmed continuation is not trusted',
      trace,
    };
  }

  if (reported.sessionId !== ref.nativeSessionId) {
    trace.push(`adapter returned session ${redactSessionId(reported.sessionId)}, which is not the requested one`);
    return {
      outcome: 'fell_back',
      fallbackReason: 'a different session answered; the requested session was not continued',
      trace,
    };
  }

  trace.push('confirmed: the responding session is the one requested');
  return { outcome: 'continued_native', sessionIdConfirmed: reported.sessionId, trace };
}

/** Whether the caller must prepare the portable package regardless of the plan (`P05-AC-134`). */
export function requirePortableFallback(plan: ResumePlan): boolean {
  return plan.strategy === 'portable' || plan.fallback === 'portable_package';
}
