import { z } from 'zod';

/**
 * EAM-P03 CP-03 — Universal adapter contract.
 *
 * This module does NOT replace `HarnessAdapter` (see HarnessAdapter.ts). That interface is
 * already the authoritative execution boundary and the scheduler, dispatcher and mission
 * runtime all depend on it. What it lacks is the ability to say "I cannot do that" and the
 * ability to describe *how* a harness is invoked. Those two gaps are what this file adds.
 *
 * Design rules, from MD-003:
 *  - §H.4  every canonical operation must either work or explicitly report `unsupported`
 *  - §H.8  never return success without performing the operation
 *  - §H.9  version the contract, not every private helper
 *  - §A.5  the adapter layer must never become a second execution authority
 */

/** Bumped only on a breaking change to the shapes below. */
export const ADAPTER_CONTRACT_VERSION = '1.0.0';

// ---------------------------------------------------------------------------
// Capability honesty (§T.7)
// ---------------------------------------------------------------------------

/**
 * Three-valued capability. `unknown` is a first-class answer and must survive to the
 * runtime: treating "we did not establish this" as "no" silently disables working
 * harnesses, and treating it as "yes" is the dishonest direction MD-003 forbids.
 */
export const CapabilitySupportSchema = z.enum(['supported', 'unsupported', 'unknown']);
export type CapabilitySupport = z.infer<typeof CapabilitySupportSchema>;

/**
 * What the evidence behind a capability claim actually is (§K.5). A capability asserted
 * from documentation is weaker than one observed on a real harness, and the difference
 * must be visible to anything that consumes it.
 */
export const CapabilityEvidenceSchema = z.enum([
  'documentation',
  'fixture',
  'controlled_process',
  'real_harness',
  'unknown',
]);
export type CapabilityEvidence = z.infer<typeof CapabilityEvidenceSchema>;

export const CapabilityClaimSchema = z.object({
  support: CapabilitySupportSchema,
  evidence: CapabilityEvidenceSchema,
  /** Version range the claim was established against, when known. */
  verifiedAgainst: z.string().optional(),
  note: z.string().optional(),
});
export type CapabilityClaim = z.infer<typeof CapabilityClaimSchema>;

/**
 * The canonical capability names (§K.4). These are adapter-facing questions, deliberately
 * finer-grained than `HarnessCapabilities` (which is the scheduler's coarse view).
 */
export const CAPABILITY_KEYS = [
  'nonInteractiveExecution',
  'interactiveExecution',
  'oneShotPrompt',
  'persistentConversation',
  'structuredOutput',
  'streamingOutput',
  'toolExecution',
  'workspaceModification',
  'userInput',
  'approvalInteraction',
  'sessionAttachment',
  'nativeSessionResume',
  'cancellation',
  'pause',
  'modelSelection',
  'providerSelection',
  'workspaceSelection',
  'permissionControls',
  'outputFormatSelection',
  'versionInspection',
  'authenticationInspection',
  'nativeSessionIdentifiers',
  'usageReporting',
  'errorClassification',
  'resourceConditionReporting',
] as const;
export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];

export const AdapterCapabilitiesSchema = z.object(
  Object.fromEntries(
    CAPABILITY_KEYS.map((key) => [key, CapabilityClaimSchema]),
  ) as Record<CapabilityKey, typeof CapabilityClaimSchema>,
);
export type AdapterCapabilities = z.infer<typeof AdapterCapabilitiesSchema>;

/** Build a capability set where everything is explicitly unknown. */
export function unknownCapabilities(): AdapterCapabilities {
  return Object.fromEntries(
    CAPABILITY_KEYS.map((key) => [
      key,
      { support: 'unknown', evidence: 'unknown' } satisfies CapabilityClaim,
    ]),
  ) as AdapterCapabilities;
}

// ---------------------------------------------------------------------------
// Unsupported operations (§H.8)
// ---------------------------------------------------------------------------

/**
 * The result of attempting an operation a harness may not support.
 *
 * There is deliberately no `ok: true` variant that means "did nothing". An adapter that
 * cannot resume a session returns `supported: false`, and the caller must decide what to
 * do. This is the structural expression of §H.8.
 */
export type UnsupportedReason =
  | 'not_documented'
  | 'not_implemented'
  | 'harness_does_not_support'
  | 'version_does_not_support'
  | 'configuration_required';

export const OperationOutcomeSchema = z.discriminatedUnion('supported', [
  z.object({ supported: z.literal(true) }),
  z.object({
    supported: z.literal(false),
    reason: z.enum([
      'not_documented',
      'not_implemented',
      'harness_does_not_support',
      'version_does_not_support',
      'configuration_required',
    ]),
    detail: z.string().min(1),
  }),
]);
export type OperationOutcome = z.infer<typeof OperationOutcomeSchema>;

export const SUPPORTED: OperationOutcome = { supported: true };
export function unsupported(reason: UnsupportedReason, detail: string): OperationOutcome {
  return { supported: false, reason, detail };
}

// ---------------------------------------------------------------------------
// Invocation (§H.6, §T.11)
// ---------------------------------------------------------------------------

/**
 * A structured invocation.
 *
 * `argv` is an ARRAY and is never joined into a shell string anywhere in EamilOS. The
 * prompt is delivered through one of the declared channels — never by interpolating it
 * into an argument that a shell will re-parse (§Q.3).
 */
export const InvocationSchema = z.object({
  executable: z.string().min(1),
  argv: z.array(z.string()),
  cwd: z.string().min(1),
  /** Environment additions only. Inheritance is the supervisor's decision. */
  env: z.record(z.string(), z.string()).optional(),
  promptDelivery: z.enum(['argv', 'stdin', 'env', 'none']),
  /** Set only when promptDelivery is 'env'. */
  promptEnvVar: z.string().optional(),
  /** True when the adapater requires a TTY; the supervisor must reject otherwise. */
  requiresTty: z.boolean().default(false),
});
export type Invocation = z.infer<typeof InvocationSchema>;

// ---------------------------------------------------------------------------
// Observations (§H.7)
// ---------------------------------------------------------------------------

/**
 * What an adapter is allowed to report. These are OBSERVATIONS, not verdicts — §H.7 and
 * §T.15. Nothing here can mark work complete.
 */
export const ObservationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('startup_observed'), pid: z.number().int().optional() }),
  z.object({ kind: z.literal('output'), stream: z.enum(['stdout', 'stderr']), text: z.string() }),
  z.object({ kind: z.literal('native_session_identified'), sessionId: z.string().min(1) }),
  z.object({ kind: z.literal('input_required'), prompt: z.string().optional() }),
  z.object({ kind: z.literal('authentication_required'), detail: z.string().optional() }),
  z.object({ kind: z.literal('permission_denied'), detail: z.string().optional() }),
  z.object({ kind: z.literal('rate_limit_observed'), retryAfterMs: z.number().int().optional() }),
  z.object({ kind: z.literal('resource_exhausted'), detail: z.string().optional() }),
  z.object({ kind: z.literal('provider_unavailable'), detail: z.string().optional() }),
  z.object({ kind: z.literal('exit_observed'), exitCode: z.number().int().nullable(), signal: z.string().nullable() }),
  z.object({ kind: z.literal('cancellation_requested') }),
  z.object({ kind: z.literal('termination_observed'), terminated: z.boolean() }),
  z.object({ kind: z.literal('usage_observed'), usage: z.record(z.string(), z.unknown()) }),
  z.object({ kind: z.literal('agent_completion_claim'), summary: z.string().optional() }),
  z.object({ kind: z.literal('unknown_external_state'), detail: z.string() }),
]);
export type Observation = z.infer<typeof ObservationSchema>;

// ---------------------------------------------------------------------------
// Readiness (§J.5) — separate dimensions, never one boolean
// ---------------------------------------------------------------------------

export const ReadinessDimensionSchema = z.object({
  catalogPresent: z.boolean(),
  installation: z.enum(['installed', 'not_installed', 'unknown']),
  versionCompatibility: z.enum(['compatible', 'incompatible', 'unknown']),
  adapterAvailability: z.enum(['available', 'unavailable', 'unknown']),
  userEnablement: z.enum(['enabled', 'disabled', 'unknown']),
  authentication: z.enum([
    'not_required',
    'configured',
    'reported_valid',
    'expired',
    'rejected',
    'required',
    'unknown',
    'inspection_unsupported',
  ]),
  requiredCapabilities: z.enum(['satisfied', 'unsatisfied', 'unknown']),
  runtimeDependencies: z.enum(['satisfied', 'unsatisfied', 'unknown']),
  temporaryAvailability: z.enum(['available', 'unavailable', 'unknown']),
  resourceEligibility: z.enum(['eligible', 'ineligible', 'unknown']),
  verificationEvidence: z.enum([
    'real_harness',
    'controlled_process',
    'fixture',
    'documentation',
    'none',
  ]),
});
export type ReadinessDimensions = z.infer<typeof ReadinessDimensionSchema>;

/** A derived readiness answer always carries a machine-readable reason (§J.6, §U.59). */
export const ReadinessVerdictSchema = z.object({
  ready: z.boolean(),
  /** Stable codes so callers can branch without string matching on prose. */
  reasons: z.array(
    z.enum([
      'not_installed',
      'executable_not_found',
      'version_incompatible',
      'authentication_required',
      'authentication_expired',
      'authentication_unknown',
      'capability_unsupported',
      'capability_unknown',
      'disabled_by_user',
      'temporarily_unavailable',
      'resource_ineligible',
      'adapter_unavailable',
      'dependency_missing',
    ]),
  ),
  dimensions: ReadinessDimensionSchema,
  /** Human guidance, only where the remediation is evidenced. */
  remediation: z.string().optional(),
});
export type ReadinessVerdict = z.infer<typeof ReadinessVerdictSchema>;

/**
 * Derive readiness from dimensions using explicit rules (§J.6).
 *
 * The ordering matters: a disabled harness is not "ready" no matter how healthy it is,
 * and `unknown` authentication is not ready — it is a reason to ask the user, not to
 * guess (§T.6).
 */
export function deriveReadiness(dimensions: ReadinessDimensions): ReadinessVerdict {
  const reasons: ReadinessVerdict['reasons'] = [];

  if (!dimensions.catalogPresent) reasons.push('adapter_unavailable');
  if (dimensions.userEnablement === 'disabled') reasons.push('disabled_by_user');
  if (dimensions.installation === 'not_installed') reasons.push('not_installed');
  if (dimensions.installation === 'unknown') reasons.push('not_installed');
  if (dimensions.versionCompatibility === 'incompatible') reasons.push('version_incompatible');
  if (dimensions.adapterAvailability === 'unavailable') reasons.push('adapter_unavailable');
  if (dimensions.runtimeDependencies === 'unsatisfied') reasons.push('dependency_missing');
  if (dimensions.requiredCapabilities === 'unsatisfied') reasons.push('capability_unsupported');
  if (dimensions.requiredCapabilities === 'unknown') reasons.push('capability_unknown');
  if (dimensions.temporaryAvailability === 'unavailable') reasons.push('temporarily_unavailable');
  if (dimensions.resourceEligibility === 'ineligible') reasons.push('resource_ineligible');

  switch (dimensions.authentication) {
    case 'required':
      reasons.push('authentication_required');
      break;
    case 'expired':
    case 'rejected':
      reasons.push('authentication_expired');
      break;
    case 'unknown':
    case 'inspection_unsupported':
      reasons.push('authentication_unknown');
      break;
    default:
      break;
  }

  return {
    ready: reasons.length === 0,
    reasons,
    dimensions,
  };
}

// ---------------------------------------------------------------------------
// The contract itself (§H.4)
// ---------------------------------------------------------------------------

export const AdapterIdentitySchema = z.object({
  contractVersion: z.literal(ADAPTER_CONTRACT_VERSION),
  harnessId: z.string().min(1),
  /** Which integration strategy produced this adapter (§M.2). */
  strategy: z.enum(['dedicated', 'declarative', 'generic_interactive', 'catalog_only']),
  executableCandidates: z.array(z.string().min(1)),
});
export type AdapterIdentity = z.infer<typeof AdapterIdentitySchema>;

/**
 * The canonical adapter operations.
 *
 * Each returns either a value or an `OperationOutcome` where the operation may be
 * unavailable. Note what is ABSENT: there is no `complete()`, no `markSucceeded()`, and
 * no way to influence a verdict. Adapters observe; the runtime decides (§H.3, §T.15).
 */
export interface UniversalAdapterContract {
  readonly identity: AdapterIdentity;

  /** Discover the executable. Never installs anything (§T.5). */
  detect(): Promise<{ found: boolean; executable?: string; reason?: string }>;

  inspectVersion(): Promise<OperationOutcome & { version?: string; raw?: string }>;

  inspectReadiness(): Promise<ReadinessVerdict>;

  describeCapabilities(): AdapterCapabilities;

  /** Validate the request and construct the invocation. Does NOT execute (§H.6). */
  prepareInvocation(
    request: PreparableRequest,
  ): Promise<{ ok: true; invocation: Invocation } | { ok: false; outcome: OperationOutcome }>;

  inspectNativeSession(): Promise<
    OperationOutcome & { sessionId?: string; harnessId?: string }
  >;

  resumeNativeSession(): Promise<OperationOutcome & { resumed?: boolean }>;

  /** Report only. Process control belongs to the supervisor. */
  classifyFailure(input: { exitCode: number | null; stderr?: string }): {
    category: string;
    confidence: 'high' | 'low';
  };

  release(): Promise<void>;
}

/** The subset of an execution request needed to build an invocation. */
export interface PreparableRequest {
  executionId: string;
  attemptId?: string;
  harnessId: string;
  objective: string;
  workingDir: string;
  mode: 'communication' | 'execution';
  model?: string;
  permissions?: string[];
  timeoutMs?: number;
  nativeSessionId?: string;
  inputRequired?: boolean;
}
