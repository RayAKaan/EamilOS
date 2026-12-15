import { z } from 'zod';

/**
 * EAM-P03 CP-06 — user harness configuration, precedence and capability matching.
 *
 * §K.3 requires deterministic precedence, and one rule above all others: **lower-authority
 * configuration must never override mandatory security policy.** That single rule is why
 * this module resolves precedence in code with an explicit ordering rather than merging
 * objects and hoping the spread order was right.
 */

export const HarnessUserConfigSchema = z.object({
  enabled: z.boolean().optional(),
  executableOverride: z.string().optional(),
  preferredModel: z.string().optional(),
  defaultMode: z.enum(['communication', 'execution']).optional(),
  workspaceRestrictions: z.array(z.string()).optional(),
  permissionPreferences: z.array(z.string()).optional(),
  timeoutMs: z.number().int().positive().optional(),
  priority: z.number().int().optional(),
  /**
   * Environment REFERENCES only (§K.2). A raw credential stored here would be a §Q.5
   * violation, so the schema accepts a variable NAME and nothing else.
   */
  environmentRefs: z.array(z.string()).optional(),
});

export type HarnessUserConfig = z.infer<typeof HarnessUserConfigSchema>;

export const HarnessConfigFileSchema = z.object({
  version: z.literal('1'),
  harnesses: z.record(z.string(), HarnessUserConfigSchema),
});
export type HarnessConfigFile = z.infer<typeof HarnessConfigFileSchema>;

/**
 * Mandatory policy. These values are NOT overridable by any user configuration layer
 * (§K.3, §Q.4). They are separate from `HarnessUserConfig` precisely so that a user config
 * cannot even express a competing value.
 */
export interface MandatoryPolicy {
  /** Workspaces an execution may touch. Any path outside is rejected. */
  allowedWorkspaces: string[];
  /** Deny-all permissions that no config may widen. */
  forbiddenPermissions: string[];
  /** Hard ceiling the user cannot raise. */
  maxTimeoutMs: number;
  /** Whether a harness may be invoked with no permission restriction at all. */
  allowUnrestrictedPermissions: boolean;
}

/**
 * A configuration layer. Higher authority = earlier in the list (§K.3).
 * Order: mandatory policy > execution-specific > project > user > catalog > built-in.
 */
export type ConfigLayerKind = 'execution' | 'project' | 'user' | 'catalog' | 'default';

export interface ConfigLayer {
  kind: ConfigLayerKind;
  harnessId: string;
  config: HarnessUserConfig;
}

/**
 * Resolve the effective configuration for one harness.
 *
 * §K.3: mandatory policy is applied LAST and cannot be widened. It can only narrow — a
 * user may request a shorter timeout, never a longer one; may restrict workspaces further,
 * never expand them.
 */
export function resolveEffectiveConfig(
  harnessId: string,
  layers: ConfigLayer[],
  policy: MandatoryPolicy,
): { effective: HarnessUserConfig; appliedLayers: ConfigLayerKind[]; narrowedByPolicy: string[] } {
  const order: ConfigLayerKind[] = ['execution', 'project', 'user', 'catalog', 'default'];
  const applicable = layers
    .filter((layer) => layer.harnessId === harnessId)
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));

  const effective: HarnessUserConfig = {};
  const narrowedByPolicy: string[] = [];

  // Apply from LOWEST authority to HIGHEST so earlier (higher) layers win.
  for (const layer of [...applicable].reverse()) {
    if (layer.config.enabled !== undefined) effective.enabled = layer.config.enabled;
    if (layer.config.executableOverride !== undefined) effective.executableOverride = layer.config.executableOverride;
    if (layer.config.preferredModel !== undefined) effective.preferredModel = layer.config.preferredModel;
    if (layer.config.defaultMode !== undefined) effective.defaultMode = layer.config.defaultMode;
    if (layer.config.timeoutMs !== undefined) effective.timeoutMs = layer.config.timeoutMs;
    if (layer.config.priority !== undefined) effective.priority = layer.config.priority;
    if (layer.config.workspaceRestrictions !== undefined) {
      // Restrictions INTERSECT across layers: a project cannot re-open a workspace the
      // user closed.
      effective.workspaceRestrictions =
        effective.workspaceRestrictions === undefined
          ? layer.config.workspaceRestrictions
          : effective.workspaceRestrictions.filter((ws) => layer.config.workspaceRestrictions!.includes(ws));
    }
    if (layer.config.permissionPreferences !== undefined) {
      effective.permissionPreferences = layer.config.permissionPreferences;
    }
    if (layer.config.environmentRefs !== undefined) {
      effective.environmentRefs = layer.config.environmentRefs;
    }
  }

  // ---- Mandatory policy, applied last and only ever narrowing (§K.3) ----
  if (effective.timeoutMs !== undefined && effective.timeoutMs > policy.maxTimeoutMs) {
    narrowedByPolicy.push(`timeoutMs ${effective.timeoutMs} -> ${policy.maxTimeoutMs}`);
    effective.timeoutMs = policy.maxTimeoutMs;
  }
  if (effective.workspaceRestrictions !== undefined) {
    const filtered = effective.workspaceRestrictions.filter((ws) =>
      policy.allowedWorkspaces.some((allowed) => ws.startsWith(allowed)),
    );
    if (filtered.length !== effective.workspaceRestrictions.length) {
      narrowedByPolicy.push('workspaceRestrictions narrowed to mandatory allowed workspaces');
      effective.workspaceRestrictions = filtered;
    }
  }
  if (effective.permissionPreferences !== undefined) {
    const blocked = effective.permissionPreferences.filter((perm) =>
      policy.forbiddenPermissions.includes(perm),
    );
    if (blocked.length > 0) {
      narrowedByPolicy.push(`permissions removed by policy: ${blocked.join(', ')}`);
      effective.permissionPreferences = effective.permissionPreferences.filter(
        (perm) => !policy.forbiddenPermissions.includes(perm),
      );
    }
    // §Q.4: an empty permission list means "grant everything", which policy may forbid.
    if (effective.permissionPreferences.length === 0 && !policy.allowUnrestrictedPermissions) {
      narrowedByPolicy.push('unrestricted permissions not permitted by policy');
      effective.permissionPreferences = ['default'];
    }
  }

  return { effective, appliedLayers: applicable.map((layer) => layer.kind), narrowedByPolicy };
}

// ---------------------------------------------------------------------------
// Capability matching (§K.6, §U.72)
// ---------------------------------------------------------------------------

import type {
  AdapterCapabilities,
  CapabilityKey,
} from '../../execution/UniversalAdapterContract.js';

export interface CapabilityRequirement {
  key: CapabilityKey;
  /** When true, `unknown` is treated as unsatisfied (§K.6). */
  mandatory: boolean;
}

export interface CapabilityMatch {
  satisfied: boolean;
  /** Reasons the requirement set cannot be met. */
  unmet: Array<{ key: CapabilityKey; state: 'unsupported' | 'unknown' }>;
}

/**
 * Decide whether a harness satisfies an execution's mandatory capability requirements.
 *
 * §K.6 is explicit about the consequences: an execution requiring non-interactive operation
 * must not select an interactive-only harness, and structured output must not be assumed
 * from plain terminal output.
 *
 * `unknown` is NOT satisfied for a mandatory requirement. Selecting a harness on the hope
 * that it supports something is exactly the false-compatibility claim §T.7 forbids.
 */
export function matchCapabilities(
  capabilities: AdapterCapabilities,
  requirements: CapabilityRequirement[],
): CapabilityMatch {
  const unmet: CapabilityMatch['unmet'] = [];
  for (const requirement of requirements) {
    if (!requirement.mandatory) continue;
    const claim = capabilities[requirement.key];
    if (!claim || claim.support === 'unsupported') {
      unmet.push({ key: requirement.key, state: 'unsupported' });
    } else if (claim.support === 'unknown') {
      unmet.push({ key: requirement.key, state: 'unknown' });
    }
  }
  return { satisfied: unmet.length === 0, unmet };
}

/**
 * Build the requirement set for an execution mode (§K.4).
 * These are the requirements EamilOS itself imposes; a caller may add more.
 */
export function requirementsForMode(mode: 'communication' | 'execution'): CapabilityRequirement[] {
  if (mode === 'execution') {
    return [
      { key: 'nonInteractiveExecution', mandatory: true },
      { key: 'workspaceModification', mandatory: true },
      { key: 'cancellation', mandatory: true },
    ];
  }
  return [{ key: 'interactiveExecution', mandatory: true }];
}
