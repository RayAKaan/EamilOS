import type { UniversalAgentDefinition } from './types.js';
import type { UniversalAgentRegistry } from './UniversalAgentRegistry.js';
import { CLI_AGENT_DEFINITIONS } from '../definitions.js';

/**
 * EAM-P04 CP-01 (I-02) — single invocation authority.
 *
 * ## The defect this module closes
 *
 * Phase 03 recorded that a harness could be launched from two different argv sources:
 *
 *  1. `UNIVERSAL_AGENT_CATALOG` → `createLaunchContract()` — documentation-verified argv
 *     (24 `verifiedAgainst` strings, per-harness option traps).
 *  2. `CLI_AGENT_DEFINITIONS` → `AgentFactoryHarnessAdapter` — a second, older table.
 *
 * The two had **drifted**. `definitions.ts` still carried
 * `codex-cli` launched as `['exec', '--prompt', prompt]`, but Phase 03's source audit
 * established that `codex exec` takes the prompt **positionally** and that `--prompt` does
 * not exist. A task routed to `codex-cli` through the legacy path would have been launched
 * with an argv the current upstream does not accept.
 *
 * That is a correctness bug on its own. In Phase 04 it becomes a **resource-authorisation
 * bypass**, because the router reasons about the registry entry — its billing evidence, its
 * policy compliance — while the legacy path launches with argv derived from a different
 * object. Two sources of truth means the thing that was evaluated is not the thing that
 * runs.
 *
 * ## What this module does
 *
 * It does not delete the legacy table (that would break the shipped `AgentFactory` adapters
 * and is a destructive change to working code). It makes the legacy table **non-authoritative**:
 *
 *  - Every launch argv is derived from the registry entry, and
 *  - `assertLegacyParity()` reports where the legacy table disagrees, so a caller that still
 *    goes through the legacy path learns about the divergence instead of silently inheriting it.
 *
 * `requireAuthority()` is the guard: any future code path that wants to launch a harness must
 * obtain its argv here, and this module only ever consults the registry.
 */

export interface InvocationAuthorityDecision {
  /** Whether a launch argv could be derived at all. */
  authorised: boolean;
  agentId: string;
  /** Resolved argv from the authoritative registry entry, empty when unauthorised. */
  args: string[];
  /** Why the launch was refused, when it was. */
  refusal?: string;
  /** Whether the legacy table disagreed with the registry entry. */
  legacyDivergence?: LegacyDivergence;
}

export interface LegacyDivergence {
  agentId: string;
  legacyArgs: string[];
  authoritativeArgs: string[];
  /** Human-readable explanation, preserved in the report so the drift is not re-forgotten. */
  detail: string;
}

/**
 * Resolve canonical launch args.
 *
 * `prompt` is passed to the definition's argv builder exactly as the single documented path
 * does. A definition without one is **not** silently given `[]` — that would be the
 * DEF-P03-01 failure mode (a generator producing something the consumer cannot use). It is
 * refused, because a harness that cannot receive an argv prompt cannot be invoked headlessly
 * from this fabric at all.
 */
export function resolveAuthoritativeArgs(
  definition: UniversalAgentDefinition,
  prompt: string,
): { args: string[]; refusal?: string } {
  if (!definition.runArgs) {
    return {
      args: [],
      refusal:
        `Harness '${definition.id}' has no documented argv invocation (promptDelivery=` +
        `${definition.promptDelivery ?? 'unset'}). It cannot be launched headlessly by this fabric; ` +
        'refusing rather than launching with an empty argv.',
    };
  }
  return { args: definition.runArgs(prompt) };
}

/**
 * Decide whether the legacy table could still collide with the catalog.
 *
 * Since CP-01 the legacy table carries install/probe metadata only, so there is no argv to
 * compare and the answer is always "no collision". The function is kept because it is the
 * explicit expression of the invariant: if argv ever returns to that table, the check below
 * starts reporting again instead of the drift going unnoticed for a whole phase.
 */
export function detectLegacyDivergence(
  definition: UniversalAgentDefinition,
  prompt: string,
): LegacyDivergence | undefined {
  const legacy: unknown = CLI_AGENT_DEFINITIONS.find((entry) => entry.id === definition.id);
  if (!legacy || !definition.runArgs) return undefined;

  const legacyArgs = (legacy as { runArgs?: (p: string) => string[] }).runArgs?.(prompt);
  if (!legacyArgs) return undefined;

  const authoritativeArgs = definition.runArgs(prompt);
  const agrees =
    legacyArgs.length === authoritativeArgs.length &&
    legacyArgs.every((arg: string, index: number) => arg === authoritativeArgs[index]);
  if (agrees) return undefined;

  return {
    agentId: definition.id,
    legacyArgs,
    authoritativeArgs,
    detail:
      `Legacy CLI_AGENT_DEFINITIONS argv ${JSON.stringify(legacyArgs)} disagrees with the ` +
      `documentation-verified catalog argv ${JSON.stringify(authoritativeArgs)}. ` +
      'The catalog is authoritative (Phase 03 source audit); the legacy table is stale.',
  };
}

/**
 * The guard: obtain launch args for a harness, from the registry and nothing else.
 *
 * Refuses when the harness is unknown, or when no documented invocation exists.
 */
export function requireAuthority(
  registry: UniversalAgentRegistry,
  agentId: string,
  prompt: string,
): InvocationAuthorityDecision {
  const definition = registry.get(agentId);

  if (!definition) {
    return {
      authorised: false,
      agentId,
      args: [],
      refusal: `Harness '${agentId}' is not present in the universal agent registry.`,
    };
  }

  const { args, refusal } = resolveAuthoritativeArgs(definition, prompt);
  if (refusal) {
    return { authorised: false, agentId, args: [], refusal };
  }

  return {
    authorised: true,
    agentId,
    args,
    legacyDivergence: detectLegacyDivergence(definition, prompt),
  };
}

/**
 * Audit every registry entry the legacy table also knows about, and return the divergences.
 *
 * Empty result = the two tables agree on argv for the harnesses they share. Non-empty = a
 * concrete set of harnesses where launching through the legacy path would produce an argv the
 * catalog does not sanction.
 */
export function auditLegacyParity(
  registry: UniversalAgentRegistry,
  prompt = '__parity_probe__',
): LegacyDivergence[] {
  const divergences: LegacyDivergence[] = [];
  for (const definition of registry.list()) {
    const divergence = detectLegacyDivergence(definition, prompt);
    if (divergence) divergences.push(divergence);
  }
  return divergences;
}
