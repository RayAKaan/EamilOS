import { isAbsolute } from 'node:path';
import { z } from 'zod';
import type { UniversalAgentDefinition, UniversalCapabilities } from './types.js';
import type { UniversalAgentRegistry } from './UniversalAgentRegistry.js';

/**
 * EAM-P04 CP-01 (I-01 / P04-AC-017, -065, -072) — safe custom harness registration.
 *
 * ## Why this is security work and not a convenience feature
 *
 * A user-supplied harness definition carries two dangerous fields:
 *
 *  1. **argv** — it decides what process runs. If a custom definition may supply arbitrary argv
 *     then the "single invocation authority" of `InvocationAuthority.ts` is decorative: the
 *     authority would be faithfully reading a definition that was itself an attack.
 *  2. **billing** — it decides whether *Free Only* may route to it. `P04-AC-072` says a custom
 *     harness declaration cannot self-authorise billing. If registration accepted
 *     `billing: 'free'` at face value, registering a harness would be sufficient to make metered
 *     spend look free, and Free Only — the one policy that exists to guarantee no spend — would
 *     be the vector for spending money.
 *
 * So registration is deliberately **not** a general definition loader:
 *
 *  - `id` must be namespaced `custom:`, so a custom definition can never shadow or replace a
 *    catalog harness (`P04-AC-019` — existing execution authority preserved).
 *  - argv is restricted to a narrow, validated template: a known executable plus optional
 *    literal flags plus exactly one prompt slot. No shell, no interpolation, no `;`/`|`/`$()`.
 *  - **billing starts `unknown` and cannot be set by the definition.** `billingEvidence` is a
 *    separate, explicit record naming the source that established it; absent a source the class
 *    stays `unknown`. Unknown billing is rejected by Free Only (`P04-AC-068`), so a custom
 *    harness is never silently free.
 */

/**
 * Characters that must never appear in an executable or a literal flag.
 *
 * Whitespace is included for executables specifically: this field is ONE argv token. A value
 * like `sh -c` is not a command with an argument, it is an invalid executable name, and
 * accepting it would invite exactly the shell interpretation this validation exists to prevent.
 */
const FORBIDDEN_IN_TOKEN = /[;|&`$<>(){}\[\]\\\n\r\t]/;
const FORBIDDEN_IN_ARGV = FORBIDDEN_IN_TOKEN;

/**
 * An absolute executable path is ONE argv token even when it contains spaces or Windows
 * separators (`C:\Program Files\nodejs\node.exe`). Those characters are only dangerous when
 * they invite the shell to re-split the value, which an absolute path passed as a single argv
 * element cannot do. Relative tokens stay strict.
 */
function isAbsoluteExecutablePath(value: string): boolean {
  return isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value);
}

function containsForbiddenExecutableChars(value: string): boolean {
  return FORBIDDEN_IN_TOKEN.test(isAbsoluteExecutablePath(value) ? value.replace(/\\/g, '/') : value);
}
const ID_PATTERN = /^custom:[a-z0-9][a-z0-9._-]{0,62}$/;

/**
 * Billing classification.
 *
 * `unknown` is the only safe default and the only value a registration can reach on its own.
 */
export const BillingClassSchema = z.enum(['free', 'metered', 'unknown']);
export type BillingClass = z.infer<typeof BillingClassSchema>;

/**
 * Evidence that a billing classification is true.
 *
 * `assertedBy: 'definition'` is **rejected**. The point of the record is to name something
 * outside the definition that established the class — a documentation URL, a founder decision,
 * or an observed provider response.
 */
export const BillingEvidenceSchema = z.object({
  assertedBy: z.enum(['provider-documentation', 'founder-decision', 'observed-response']),
  source: z.string().min(1).max(512),
  observedAt: z.string().min(1).max(64),
  class: z.enum(['free', 'metered']),
});
export type BillingEvidence = z.infer<typeof BillingEvidenceSchema>;

export const CustomInvocationSchema = z.object({
  /** Executable name or absolute path. No shell, no metacharacters. */
  executable: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => isAbsoluteExecutablePath(value) || !/\s/.test(value), {
      message: 'executable must be a single token with no whitespace (it is one argv element)',
    })
    .refine((value) => !containsForbiddenExecutableChars(value), {
      message: 'executable must not contain shell metacharacters',
    }),
  /** Literal flags placed before the prompt. No prompt slot here. */
  flags: z
    .array(
      z
        .string()
        .max(128)
        .refine((value) => !containsForbiddenExecutableChars(value), {
          message: 'flag must not contain shell metacharacters',
        }),
    )
    .max(16)
    .default([]),
  /** Where the prompt goes: appended, or delivered on stdin for interactive harnesses. */
  promptPlacement: z.enum(['append', 'stdin']).default('append'),
});
export type CustomInvocation = z.infer<typeof CustomInvocationSchema>;

export const CustomHarnessDefinitionSchema = z.object({
  id: z.string().regex(ID_PATTERN, 'custom harness ids must be namespaced as custom:<slug>'),
  name: z.string().min(1).max(128),
  invocation: CustomInvocationSchema,
  /**
   * The definition may *request* a billing class. The request is recorded, and is used only to
   * compare against evidence — never as the class itself.
   */
  requestedBillingClass: BillingClassSchema.default('unknown'),
  billingEvidence: BillingEvidenceSchema.optional(),
  capabilities: z
    .object({
      codeGeneration: z.boolean().optional(),
      fileEditing: z.boolean().optional(),
      commandExecution: z.boolean().optional(),
      webResearch: z.boolean().optional(),
      local: z.boolean().optional(),
      cloud: z.boolean().optional(),
      headless: z.boolean().optional(),
    })
    .strict()
    .default({}),
});
export type CustomHarnessDefinition = z.infer<typeof CustomHarnessDefinitionSchema>;

export interface CustomHarnessRegistrationResult {
  registered: boolean;
  id: string;
  /** The billing class actually in force. Never taken from the definition. */
  billingClass: BillingClass;
  /** Reasons for refusal, when registration failed. */
  refusals: string[];
  /** Problems that did not prevent registration but are recorded in the audit trail. */
  warnings: string[];
}

const CAPABILITY_DEFAULTS: UniversalCapabilities = {
  codeGeneration: false, fileEditing: false, commandExecution: false, webResearch: false,
  browser: false, longContext: false, multimodal: false, planning: false, testing: false,
  debugging: false, refactoring: false, git: false, mcp: false, acp: false, a2a: false,
  subagents: false, interactive: true, nativeTui: false, headless: false, local: false,
  cloud: false, persistentSessions: false, resumeSessions: false, streaming: false,
  structuredOutput: false, sandboxing: false, remoteExecution: false,
};

/**
 * Derive the billing class in force.
 *
 * Rules, in order:
 *  1. No evidence → `unknown`, whatever the definition requested. (`P04-AC-072`)
 *  2. Evidence whose class contradicts the definition's request → evidence wins, and the
 *     contradiction is a warning. A definition cannot talk its way into `free`.
 *  3. Evidence present and agreeing → the evidenced class.
 *
 * `assertedBy` is not consulted here; the schema already refuses a self-asserting source.
 */
export function deriveBillingClass(
  definition: CustomHarnessDefinition,
): { billingClass: BillingClass; warnings: string[] } {
  const warnings: string[] = [];

  if (!definition.billingEvidence) {
    if (definition.requestedBillingClass !== 'unknown') {
      warnings.push(
        `Definition requested billing class '${definition.requestedBillingClass}' with no evidence; ` +
          'class remains unknown. A declaration cannot authorise its own billing.',
      );
    }
    return { billingClass: 'unknown', warnings };
  }

  const evidenced = definition.billingEvidence.class;
  if (definition.requestedBillingClass !== evidenced) {
    warnings.push(
      `Definition requested '${definition.requestedBillingClass}' but evidence establishes ` +
        `'${evidenced}'. Evidence takes precedence.`,
    );
  }

  return { billingClass: evidenced, warnings };
}

/** Project a validated custom definition onto the registry's definition shape. */
export function toUniversalDefinition(
  definition: CustomHarnessDefinition,
  billingClass: BillingClass,
): UniversalAgentDefinition {
  const invocation = definition.invocation;
  const runArgs =
    invocation.promptPlacement === 'append'
      ? (prompt: string) => [...invocation.flags, prompt]
      : undefined;

  return {
    id: definition.id,
    name: definition.name,
    // A custom harness names no upstream provider. Recording the id here would let it pose as
    // one for provider-qualified model identity (§W.3), so the field says exactly what it is.
    provider: 'custom',
    kind: 'harness',
    integrationStatus: 'experimental',
    protocols: invocation.promptPlacement === 'stdin' ? ['pty', 'stdio'] : ['stdio'],
    platforms: ['darwin', 'linux', 'win32'],
    capabilities: {
      ...CAPABILITY_DEFAULTS,
      ...definition.capabilities,
      headless: definition.capabilities.headless ?? invocation.promptPlacement === 'append',
    },
    installation: { strategy: 'existing' },
    authentication: { methods: ['none'] },
    executableCandidates: [invocation.executable],
    versionArgs: ['--version'],
    ...(runArgs ? { runArgs, promptDelivery: 'argv' as const } : { promptDelivery: 'interactive-stdin' as const }),
    notes:
      `Custom harness. Billing class in force: '${billingClass}'. ` +
      (billingClass === 'unknown'
        ? 'Unknown billing is rejected by Free Only (P04-AC-068).'
        : `Evidence: ${definition.billingEvidence?.source}.`),
    upstreamUrl: definition.billingEvidence?.source,
  };
}

/**
 * Validate and register a custom harness.
 *
 * Refuses rather than coerces. Every refusal names the requirement it protects, so the operator
 * learns why instead of watching a definition silently change shape.
 */
export function registerCustomHarness(
  registry: UniversalAgentRegistry,
  candidate: unknown,
): CustomHarnessRegistrationResult {
  const parsed = CustomHarnessDefinitionSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      registered: false,
      id: typeof (candidate as { id?: unknown })?.id === 'string' ? (candidate as { id: string }).id : '<unknown>',
      billingClass: 'unknown',
      refusals: parsed.error.issues.map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`),
      warnings: [],
    };
  }

  const definition = parsed.data;
  const refusals: string[] = [];

  if (registry.get(definition.id)) {
    refusals.push(
      `A harness with id '${definition.id}' already exists. Custom definitions may not override an ` +
        'existing registry entry (P04-AC-019 — existing execution authority preserved).',
    );
  }

  if (definition.billingEvidence && definition.billingEvidence.class === 'free') {
    // Free by evidence is allowed only when the evidence is external. Kept as an explicit branch
    // so that relaxing `assertedBy` later is a visible change rather than an accident.
    if (!definition.billingEvidence.source) {
      refusals.push('Billing evidence for a free classification must name a source.');
    }
  }

  if (refusals.length > 0) {
    return { registered: false, id: definition.id, billingClass: 'unknown', refusals, warnings: [] };
  }

  const { billingClass, warnings } = deriveBillingClass(definition);
  const universal = toUniversalDefinition(definition, billingClass);
  registry.register(universal);

  return { registered: true, id: definition.id, billingClass, refusals: [], warnings };
}
