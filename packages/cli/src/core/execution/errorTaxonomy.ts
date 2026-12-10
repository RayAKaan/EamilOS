import { z } from 'zod';

/**
 * EAM-P03 CP-10 — canonical error taxonomy and resource observations.
 *
 * MD-003 §O.2 requires the runtime to understand *why* an execution failed. §O.4 is the
 * hard part: do not classify every 429 as exhausted quota. A rate limit is usually
 * temporary and retrying shortly is correct; an exhausted allowance is not fixed by
 * waiting. Conflating them either burns budget or refuses available work.
 *
 * Everything here PRESERVES the original evidence (§O.3) and admits uncertainty (§O.4).
 */

export const ErrorCategorySchema = z.enum([
  'HARNESS_NOT_INSTALLED',
  'EXECUTABLE_NOT_FOUND',
  'VERSION_INCOMPATIBLE',
  'INVALID_CONFIGURATION',
  'UNSUPPORTED_CAPABILITY',
  'AUTHENTICATION_REQUIRED',
  'AUTHENTICATION_FAILED',
  'AUTHENTICATION_EXPIRED',
  'PERMISSION_DENIED',
  'POLICY_REJECTED',
  'INVALID_MODEL',
  'MODEL_UNAVAILABLE',
  'RATE_LIMITED',
  'RESOURCE_EXHAUSTED',
  'QUOTA_EXHAUSTED',
  'PROVIDER_UNAVAILABLE',
  'NETWORK_FAILURE',
  'PROCESS_START_FAILED',
  'PROCESS_FAILED',
  'PROCESS_TIMEOUT',
  'CANCELLED',
  'OUTPUT_INVALID',
  'SESSION_UNAVAILABLE',
  'VALIDATION_FAILED',
  'UNKNOWN_FAILURE',
]);
export type ErrorCategory = z.infer<typeof ErrorCategorySchema>;

/** §O.7 — retry classes. `transient` is the only one retried automatically. */
export const RetryClassSchema = z.enum([
  'transient',
  'authentication',
  'permanent',
  'policy',
  'cancelled_by_user',
  'validation',
  'resource_exhausted',
  'unknown',
]);
export type RetryClass = z.infer<typeof RetryClassSchema>;

/**
 * How much we trust the classification. §O.4 says preserve uncertainty, so a guess is
 * labelled a guess and never upgraded to fact by the time it reaches the user.
 */
export const ClassificationConfidenceSchema = z.enum(['high', 'medium', 'low']);
export type ClassificationConfidence = z.infer<typeof ClassificationConfidenceSchema>;

export const ClassificationSourceSchema = z.enum([
  'documented_exit_code',
  'documented_error_code',
  'structured_output',
  'stderr_pattern',
  'process_state',
  'unknown',
]);
export type ClassificationSource = z.infer<typeof ClassificationSourceSchema>;

export const ResourceConditionSchema = z.enum([
  'none_observed',
  'short_term_throttle',
  'token_per_minute_limit',
  'concurrent_request_limit',
  'daily_allowance_exhausted',
  'subscription_allowance_exhausted',
  'provider_capacity',
  'unknown_restriction',
]);
export type ResourceCondition = z.infer<typeof ResourceConditionSchema>;

/**
 * §O.5 — the resource observation contract for Phase 04.
 *
 * Every field that is not known is absent or `null`, never defaulted. `unknown` is a
 * legitimate value; a fabricated reset time would cause Phase 04 to schedule work against
 * a quota that does not exist.
 */
export const ResourceObservationSchema = z.object({
  harnessId: z.string().min(1),
  provider: z.string().optional(),
  model: z.string().optional(),
  condition: ResourceConditionSchema,
  observedUsage: z.record(z.string(), z.unknown()).optional(),
  remainingAllowance: z.number().nullable().optional(),
  retryAfterMs: z.number().int().nonnegative().nullable().optional(),
  resetAt: z.string().datetime().nullable().optional(),
  observedAt: z.string().datetime(),
  source: ClassificationSourceSchema,
  scope: z.enum(['request', 'session', 'harness', 'provider', 'account', 'unknown']),
  reliability: z.enum(['documented', 'observed', 'inferred', 'unknown']),
});
export type ResourceObservation = z.infer<typeof ResourceObservationSchema>;

export const NormalizedFailureSchema = z.object({
  category: ErrorCategorySchema,
  retryClass: RetryClassSchema,
  confidence: ClassificationConfidenceSchema,
  source: ClassificationSourceSchema,
  harnessId: z.string().optional(),
  attemptId: z.string().optional(),
  executionId: z.string().optional(),
  /** §O.3 — the original evidence is kept, not replaced by the category. */
  origin: z.object({
    exitCode: z.number().int().nullable().optional(),
    signal: z.string().nullable().optional(),
    stderrExcerpt: z.string().optional(),
    documentedCode: z.string().optional(),
  }),
  remediation: z.string().optional(),
  resource: ResourceObservationSchema.optional(),
});
export type NormalizedFailure = z.infer<typeof NormalizedFailureSchema>;

// ---------------------------------------------------------------------------
// Documented exit-code tables (§G.3 — from official documentation only)
// ---------------------------------------------------------------------------

/**
 * Gemini CLI documents its headless exit codes. Using the table is evidence;
 * pattern-matching stderr would be a guess.
 * Source: gemini-cli docs/cli/headless.md (accessed 2026-12-10).
 */
const GEMINI_EXIT_CODES: Record<number, { category: ErrorCategory; retry: RetryClass }> = {
  0: { category: 'UNKNOWN_FAILURE', retry: 'unknown' }, // success handled before this table
  1: { category: 'PROCESS_FAILED', retry: 'transient' },
  41: { category: 'AUTHENTICATION_FAILED', retry: 'authentication' },
  42: { category: 'INVALID_CONFIGURATION', retry: 'permanent' },
  52: { category: 'CANCELLED', retry: 'cancelled_by_user' },
  53: { category: 'PROCESS_FAILED', retry: 'permanent' }, // max turns exceeded
  54: { category: 'PROCESS_FAILED', retry: 'transient' }, // tool execution error
};

/**
 * Text patterns. These are a COARSE fallback and are recorded with low confidence so the
 * UI can say "probably a rate limit" rather than asserting it (§O.4).
 *
 * Order matters: the first match wins, and specific resource patterns precede generic ones.
 */
const PATTERNS: Array<{
  test: RegExp;
  category: ErrorCategory;
  retry: RetryClass;
  resource?: ResourceCondition;
}> = [
  { test: /quota (?:exceeded|exhausted)|insufficient_quota|billing hard limit/i, category: 'QUOTA_EXHAUSTED', retry: 'resource_exhausted', resource: 'daily_allowance_exhausted' },
  { test: /rate.?limit|too many requests|\b429\b/i, category: 'RATE_LIMITED', retry: 'transient', resource: 'short_term_throttle' },
  { test: /context length|maximum context|token limit exceeded|too long/i, category: 'PROCESS_FAILED', retry: 'permanent' },
  { test: /invalid api key|authentication failed|unauthorized|\b401\b/i, category: 'AUTHENTICATION_FAILED', retry: 'authentication' },
  { test: /token expired|session expired|please (?:log|sign) in again/i, category: 'AUTHENTICATION_EXPIRED', retry: 'authentication' },
  { test: /login required|not (?:logged|signed) in|authentication required/i, category: 'AUTHENTICATION_REQUIRED', retry: 'authentication' },
  { test: /permission denied|not permitted|forbidden|\b403\b/i, category: 'PERMISSION_DENIED', retry: 'permanent' },
  { test: /model .* (?:not found|unavailable|not supported)|unknown model/i, category: 'MODEL_UNAVAILABLE', retry: 'permanent' },
  { test: /command not found|no such file or directory|ENOENT/i, category: 'EXECUTABLE_NOT_FOUND', retry: 'permanent' },
  { test: /econnrefused|econnreset|enotfound|network|dns/i, category: 'NETWORK_FAILURE', retry: 'transient' },
  { test: /service unavailable|overloaded|try again later|\b5\d\d\b/i, category: 'PROVIDER_UNAVAILABLE', retry: 'transient' },
];

export interface ClassifyInput {
  harnessId?: string;
  executionId?: string;
  attemptId?: string;
  exitCode?: number | null;
  signal?: string | null;
  stderr?: string;
  /** Set by the supervisor when the process was stopped on purpose. */
  wasCancelled?: boolean;
  /** Set by the supervisor when its own deadline fired. */
  timedOut?: boolean;
  /** Documented per-harness exit-code table, when the harness publishes one. */
  exitCodeTable?: Record<number, { category: ErrorCategory; retry: RetryClass }>;
}

/**
 * Classify a failure. Cancellation and timeout are decided from supervisor state, never
 * from output — a harness that prints "cancelled" is still just printing (§T.15).
 */
export function classifyFailure(input: ClassifyInput, now = new Date()): NormalizedFailure {
  const origin = {
    exitCode: input.exitCode ?? null,
    signal: input.signal ?? null,
    stderrExcerpt: input.stderr ? input.stderr.slice(0, 500) : undefined,
  };
  const base = {
    harnessId: input.harnessId,
    executionId: input.executionId,
    attemptId: input.attemptId,
    origin,
  };

  if (input.wasCancelled) {
    return NormalizedFailureSchema.parse({
      ...base,
      category: 'CANCELLED',
      retryClass: 'cancelled_by_user',
      confidence: 'high',
      source: 'process_state',
    });
  }

  if (input.timedOut) {
    return NormalizedFailureSchema.parse({
      ...base,
      category: 'PROCESS_TIMEOUT',
      retryClass: 'transient',
      confidence: 'high',
      source: 'process_state',
    });
  }

  const table = input.exitCodeTable ?? undefined;
  if (table && typeof input.exitCode === 'number' && table[input.exitCode]) {
    const entry = table[input.exitCode];
    return NormalizedFailureSchema.parse({
      ...base,
      category: entry.category,
      retryClass: entry.retry,
      confidence: 'high',
      source: 'documented_exit_code',
      origin: { ...origin, documentedCode: String(input.exitCode) },
    });
  }

  if (input.stderr) {
    for (const pattern of PATTERNS) {
      if (pattern.test.test(input.stderr)) {
        const failure: NormalizedFailure = {
          ...base,
          category: pattern.category,
          retryClass: pattern.retry,
          confidence: 'low',
          source: 'stderr_pattern',
        };
        if (pattern.resource) {
          failure.resource = {
            harnessId: input.harnessId ?? 'unknown',
            condition: pattern.resource,
            observedAt: now.toISOString(),
            source: 'stderr_pattern',
            scope: 'unknown',
            reliability: 'inferred',
          };
        }
        return NormalizedFailureSchema.parse(failure);
      }
    }
  }

  return NormalizedFailureSchema.parse({
    ...base,
    category: 'UNKNOWN_FAILURE',
    retryClass: 'unknown',
    confidence: 'low',
    source: input.stderr ? 'stderr_pattern' : 'unknown',
  });
}

/** Gemini's documented table, exported for adapters that target it. */
export const geminiExitCodeTable = GEMINI_EXIT_CODES;

/** §O.7 — only transient failures are retried automatically. */
export function isAutoRetryable(failure: NormalizedFailure): boolean {
  return failure.retryClass === 'transient' && failure.category !== 'RATE_LIMITED';
}

/**
 * §O.8 — replace "Something went wrong" with something a user can act on, without
 * exposing secrets or stack traces by default.
 */
export function humanizeFailure(failure: NormalizedFailure, opts: { debug?: boolean } = {}): string {
  const remediation: Record<ErrorCategory, string> = {
    HARNESS_NOT_INSTALLED: 'Install the harness, or choose an installed one.',
    EXECUTABLE_NOT_FOUND: 'The executable was not found on PATH. Check the harness is installed or set an explicit path.',
    VERSION_INCOMPATIBLE: 'This harness version is outside the supported range. Upgrade or select another harness.',
    INVALID_CONFIGURATION: 'The harness rejected its arguments or configuration. Run `eamilos doctor` for detail.',
    UNSUPPORTED_CAPABILITY: 'The selected harness does not support this operation. Choose a harness that does.',
    AUTHENTICATION_REQUIRED: 'Authenticate the harness before running work.',
    AUTHENTICATION_FAILED: 'Authentication was rejected. Re-authenticate the harness.',
    AUTHENTICATION_EXPIRED: 'The stored credential has expired. Re-authenticate the harness.',
    PERMISSION_DENIED: 'The harness was denied permission. Review the permission policy for this workspace.',
    POLICY_REJECTED: 'EamilOS policy blocked this execution. Review the policy for this workspace.',
    INVALID_MODEL: 'The requested model is not recognised by this harness.',
    MODEL_UNAVAILABLE: 'The requested model is unavailable for this account or region.',
    RATE_LIMITED: 'The provider is rate limiting. Retrying shortly is usually enough.',
    RESOURCE_EXHAUSTED: 'A provider resource limit was reached.',
    QUOTA_EXHAUSTED: 'The provider allowance appears exhausted. Waiting will not help until it resets.',
    PROVIDER_UNAVAILABLE: 'The provider is unavailable. This is usually temporary.',
    NETWORK_FAILURE: 'A network request failed. Check connectivity and retry.',
    PROCESS_START_FAILED: 'The process could not be started.',
    PROCESS_FAILED: 'The harness process exited with a failure.',
    PROCESS_TIMEOUT: 'The execution exceeded its timeout and was stopped.',
    CANCELLED: 'The execution was cancelled.',
    OUTPUT_INVALID: 'The harness produced output that could not be interpreted.',
    SESSION_UNAVAILABLE: 'The requested native session is no longer available.',
    VALIDATION_FAILED: 'Independent validation rejected the result.',
    UNKNOWN_FAILURE: 'The harness failed for a reason EamilOS could not classify.',
  };

  const parts = [`${failure.category}: ${remediation[failure.category]}`];

  // §O.4: never state an uncertain resource condition as fact.
  if (failure.resource?.condition === 'short_term_throttle') {
    parts.push('Detected as a short-term rate limit, not exhausted quota.');
  }
  if (
    failure.resource?.condition === 'daily_allowance_exhausted' &&
    failure.resource.reliability === 'inferred'
  ) {
    parts.push('This looked like exhausted allowance, but that is inferred from output text, not confirmed.');
  }

  if (failure.origin.exitCode !== null && failure.origin.exitCode !== undefined) {
    parts.push(`exit code ${failure.origin.exitCode}`);
  }
  if (failure.confidence === 'low') {
    parts.push('(classification is a low-confidence inference)');
  }
  if (opts.debug && failure.origin.stderrExcerpt) {
    parts.push(`stderr: ${failure.origin.stderrExcerpt}`);
  }

  return parts.join(' · ');
}
