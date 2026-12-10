import { z } from 'zod';

/**
 * EAM-P04 CP-03 (P04-AC §W.1, V.2) — resource identity.
 *
 * ## Why this file exists before any policy does
 *
 * The five things a resource decision depends on are genuinely different objects, and Phase 03
 * collapsed some of them:
 *
 *   harness   — the program on disk (`claude-code`, `codex-cli`)
 *   provider  — the company that bills for the underlying inference (Anthropic, OpenAI, Google)
 *   account   — the credential a human authorised
 *   model     — a specific model served by a provider
 *   pool      — an allowance two or more of the above draw down together
 *
 * Every pairing of those is possible and each pairing has bitten somebody:
 *
 *   - One harness ↔ two providers. Gemini CLI can be pointed at Vertex AI or at the public API.
 *     The *harness* is the same program; the *billing* is not. A router that keys on harness alone
 *     will let Free Only through to a metered Vertex account.
 *   - Two harnesses ↔ one provider ↔ one account. Claude Code and an Anthropic API key from the
 *     same account share one quota. Observed usage must not be counted twice (V.10) or the router
 *     will believe it has twice the headroom it has.
 *   - One account ↔ several models, each with its own per-model allowance.
 *   - A pool that spans accounts is a *founder* construct, not a provider one. It must be declared,
 *     never inferred from "looks like the same vendor".
 *
 * So identity is **branded**, not stringly typed. `HarnessId` and `ProviderId` are both strings at
 * runtime, and the compiler refuses to let one be passed where the other is expected. That is the
 * only enforcement of V.2 that survives a refactor.
 *
 * ## What this file deliberately does not do
 *
 * It does not know any real provider numbers. Anything a provider has not stated in documentation
 * we could read is recorded as `unknown` — not as a plausible-looking default. A registry full of
 * invented allowances would make the router confident and wrong, which is worse than it being
 * visibly ignorant (§C.2, V.3, V.4, V.14).
 */

// ---------------------------------------------------------------------------
// Branded identifiers (V.2 — identity is distinct at every level)
// ---------------------------------------------------------------------------

declare const brand: unique symbol;
type Branded<T, B> = T & { readonly [brand]: B };

export type HarnessId = Branded<string, 'HarnessId'>;
export type ProviderId = Branded<string, 'ProviderId'>;
export type AccountId = Branded<string, 'AccountId'>;
export type ModelId = Branded<string, 'ModelId'>;
export type PoolId = Branded<string, 'PoolId'>;

export const asHarnessId = (value: string): HarnessId => value as HarnessId;
export const asProviderId = (value: string): ProviderId => value as ProviderId;
export const asAccountId = (value: string): AccountId => value as AccountId;
export const asModelId = (value: string): ModelId => value as ModelId;
export const asPoolId = (value: string): PoolId => value as PoolId;

/**
 * A resource is the *combination* that an allowance actually attaches to.
 *
 * Two executions with the same `ResourceKey` draw on the same allowance, and must therefore
 * reserve against the same ledger. Two executions with different keys may still share a pool —
 * that relationship is declared in `ResourcePool`, never inferred.
 */
export interface ResourceKey {
  harnessId: HarnessId;
  providerId: ProviderId;
  accountId: AccountId;
  modelId: ModelId;
}

/** Stable, collision-resistant form of a resource key (used for ledger keys and persistence). */
export const resourceKeyString = (key: ResourceKey): string =>
  [key.harnessId, key.providerId, key.accountId, key.modelId]
    // Percent-encode the separator so a component containing '|' cannot forge a different key.
    .map((part) => part.replace(/%/g, '%25').replace(/\|/g, '%7C'))
    .join('|');

// ---------------------------------------------------------------------------
// Billing and evidence
// ---------------------------------------------------------------------------

/**
 * Billing class of a *resource*, not of a harness.
 *
 * `free` means: the founder's usage of this resource, in the way this product uses it, does not
 * settle a per-token or per-request charge. A free tier that silently converts to metered when the
 * allowance is gone is **not** `free` — it is `metered`, because routing to it can spend money.
 */
export const BillingClassSchema = z.enum(['free', 'subscription_included', 'metered', 'local', 'unknown']);
export type BillingClass = z.infer<typeof BillingClassSchema>;

/**
 * Where a claim came from. Ordered by strength; `asserted` is the weakest and is never enough on
 * its own to authorise spend-relevant routing (P04-AC-072).
 */
export const EvidenceStrengthSchema = z.enum([
  'provider_documented', // a page a human read, with the URL
  'observed_response', // a real response we actually saw
  'founder_declared', // the founder told us
  'asserted', // the product or a definition says so; not evidence
]);
export type EvidenceStrength = z.infer<typeof EvidenceStrengthSchema>;

export const ResourceEvidenceSchema = z.object({
  strength: EvidenceStrengthSchema,
  /** URL, document reference, or observation id. Required unless strength is `asserted`. */
  source: z.string().min(1).max(1024).optional(),
  observedAt: z.string().datetime().optional(),
  /** Free-form note kept verbatim in reports so nuance is not lost. */
  note: z.string().max(2048).optional(),
});
export type ResourceEvidence = z.infer<typeof ResourceEvidenceSchema>;

/**
 * True when the evidence is strong enough to be relied on for a *spend-relevant* decision.
 *
 * This is the function Free Only calls. A founder declaration counts (the founder is the party
 * whose money is at risk); an assertion does not.
 */
export const isAuthoritative = (evidence: ResourceEvidence | undefined): boolean =>
  evidence !== undefined &&
  (evidence.strength === 'provider_documented' ||
    evidence.strength === 'observed_response' ||
    evidence.strength === 'founder_declared');

// ---------------------------------------------------------------------------
// Quota shape as the provider describes it
// ---------------------------------------------------------------------------

/**
 * The unit an allowance is counted in.
 *
 * `unknown` exists because providers genuinely differ and some document only "requests". Treating
 * an unstated unit as "requests" would let a router convert a token allowance into a request
 * allowance at an invented ratio.
 */
export const QuotaUnitSchema = z.enum(['requests', 'tokens', 'usd', 'messages', 'unknown']);
export type QuotaUnit = z.infer<typeof QuotaUnitSchema>;

/** How often an allowance refills, as documented. */
export const QuotaWindowSchema = z.enum(['per_minute', 'per_hour', 'per_day', 'per_month', 'rolling', 'none', 'unknown']);
export type QuotaWindow = z.infer<typeof QuotaWindowSchema>;

/**
 * A declared quota. `limit: null` means **the provider did not state a number**, which is a
 * different fact from `limit: 0` (stated as none) and from a large number (stated as 1,000,000).
 *
 * V.4 in one field: `null` never behaves like infinity. It behaves like "cannot plan against this".
 */
export const QuotaDeclarationSchema = z.object({
  unit: QuotaUnitSchema,
  window: QuotaWindowSchema,
  limit: z.number().nonnegative().nullable(),
  /** Whether the provider states that exceeding it blocks, throttles, or bills. */
  onExhaustion: z.enum(['blocks', 'throttles', 'bills', 'unknown']),
  evidence: ResourceEvidenceSchema,
});
export type QuotaDeclaration = z.infer<typeof QuotaDeclarationSchema>;

/** How the provider lets a client *learn* about remaining allowance. */
export const QuotaObservabilitySchema = z.enum([
  'response_headers',
  'usage_endpoint',
  'error_only',
  'none_documented',
  'unknown',
]);
export type QuotaObservability = z.infer<typeof QuotaObservabilitySchema>;

// ---------------------------------------------------------------------------
// The registry entries
// ---------------------------------------------------------------------------

export const ProviderRecordSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  /** Billing behaviour applies at the provider/account level before anything else. */
  billingClass: BillingClassSchema,
  billingEvidence: ResourceEvidenceSchema.optional(),
  /** Links to the documentation consulted. Empty array means "we looked and found none". */
  documentationUrls: z.array(z.string()).default([]),
  /** Whether the provider exposes anything a client can read for remaining allowance. */
  quotaObservability: QuotaObservabilitySchema,
  /** Documented failure signalling for exhausted allowance, when the provider states it. */
  exhaustionSignals: z.array(z.string()).default([]),
  notes: z.string().max(2048).optional(),
});
export type ProviderRecord = z.infer<typeof ProviderRecordSchema>;

export const AccountRecordSchema = z.object({
  id: z.string().min(1),
  providerId: z.string().min(1),
  /** User-assigned label. **Never** a credential, token, or anything derived from one (V.29). */
  label: z.string().min(1).max(128),
  /** Whether the founder authorised this account for use at all (§C.4). */
  authorised: z.boolean(),
  billingClass: BillingClassSchema,
  quotas: z.array(QuotaDeclarationSchema).default([]),
  /** Account-level spending ceiling in USD, when the founder set one. `null` = not set. */
  spendingLimitUsd: z.number().nonnegative().nullable().default(null),
  notes: z.string().max(2048).optional(),
});
export type AccountRecord = z.infer<typeof AccountRecordSchema>;

export const ModelRecordSchema = z.object({
  id: z.string().min(1),
  providerId: z.string().min(1),
  displayName: z.string().min(1),
  /** Per-model quotas, when they differ from the account's. */
  quotas: z.array(QuotaDeclarationSchema).default([]),
  /** Whether the model is included in a subscription tier rather than metered per token. */
  subscriptionIncluded: z.boolean().nullable().default(null),
  notes: z.string().max(2048).optional(),
});
export type ModelRecord = z.infer<typeof ModelRecordSchema>;

/**
 * The binding between a harness and the provider/account/model it is configured to reach.
 *
 * A single harness can have several bindings — that is the point. `claude-code` against a
 * subscription account and `claude-code` against a metered API key are two resources with two
 * different billing classes and one program name.
 */
export const HarnessBindingSchema = z.object({
  harnessId: z.string().min(1),
  providerId: z.string().min(1),
  accountId: z.string().min(1),
  modelId: z.string().min(1),
  /** How this binding was established. `asserted` bindings cannot authorise spend routing. */
  evidence: ResourceEvidenceSchema,
  /** Whether the founder has explicitly permitted this binding. Default-deny (§C.4). */
  authorised: z.boolean().default(false),
  /** Whether automatic fallback onto this binding is permitted (§C.4). */
  automaticSwitchPermitted: z.boolean().default(false),
});
export type HarnessBinding = z.infer<typeof HarnessBindingSchema>;

/**
 * A pool: several resource keys drawing on one allowance (V.10).
 *
 * Pools are **declared**, and a key may belong to at most one pool — enforced by the registry
 * builder. Overlapping pools would mean one request is subtracted from two allowances, which is
 * precisely the double count V.10 forbids.
 */
export const ResourcePoolSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  /** Resource keys (see `resourceKeyString`) that share the allowance. */
  memberKeys: z.array(z.string().min(1)).min(2),
  quota: QuotaDeclarationSchema,
  /** Which component is authoritative for observing the pool's shared usage. */
  observationSource: z.enum(['aggregate_of_members', 'provider_endpoint', 'founder_declared']),
  notes: z.string().max(2048).optional(),
});
export type ResourcePool = z.infer<typeof ResourcePoolSchema>;

export const ResourceRegistrySchema = z.object({
  providers: z.array(ProviderRecordSchema),
  accounts: z.array(AccountRecordSchema),
  models: z.array(ModelRecordSchema),
  bindings: z.array(HarnessBindingSchema),
  pools: z.array(ResourcePoolSchema).default([]),
  /** Provenance of the whole registry — usually `founder_declared`. */
  evidence: ResourceEvidenceSchema,
});
export type ResourceRegistryData = z.infer<typeof ResourceRegistrySchema>;

// ---------------------------------------------------------------------------
// Validation — the parts that must fail loudly rather than degrade
// ---------------------------------------------------------------------------

export interface RegistryProblem {
  code:
    | 'DUPLICATE_PROVIDER'
    | 'DUPLICATE_ACCOUNT'
    | 'DUPLICATE_MODEL'
    | 'DUPLICATE_BINDING'
    | 'DUPLICATE_POOL'
    | 'DANGLING_REFERENCE'
    | 'ACCOUNT_PROVIDER_MISMATCH'
    | 'BINDING_PROVIDER_MISMATCH'
    | 'OVERLAPPING_POOLS'
    | 'POOL_TOO_SMALL'
    | 'DUPLICATE_POOL_MEMBER'
    | 'CREDENTIAL_MATERIAL_IN_LABEL';
  detail: string;
  subject: string;
}

/**
 * A credential-shaped string. This exists because `label` is free text a human types, and the most
 * likely way a secret enters persistent resource state is a user pasting one into a label field.
 * V.29 is enforcement, not a wish: the registry refuses to load.
 *
 * Deliberately conservative — it looks for the *prefixes* providers actually use and for long
 * high-entropy runs. It cannot recognise every secret and does not claim to; it closes the obvious
 * accidental path.
 */
const CREDENTIAL_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/, // OpenAI / Anthropic style
  /\bsk-ant-[A-Za-z0-9_-]{8,}/,
  /\bAIza[A-Za-z0-9_-]{20,}/, // Google API key
  /\bghp_[A-Za-z0-9]{20,}/, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/i,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/, // Slack
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

export const containsCredentialMaterial = (value: string): boolean =>
  CREDENTIAL_PATTERNS.some((pattern) => pattern.test(value));

/**
 * Structural validation. Returns every problem rather than throwing on the first, so one report
 * shows the whole mess.
 */
export function validateRegistry(data: ResourceRegistryData): RegistryProblem[] {
  const problems: RegistryProblem[] = [];
  const seen = <T extends { id: string }>(items: T[], code: RegistryProblem['code'], kind: string) => {
    const ids = new Set<string>();
    for (const item of items) {
      if (ids.has(item.id)) problems.push({ code, detail: `duplicate ${kind} id`, subject: item.id });
      ids.add(item.id);
    }
    return ids;
  };

  const providerIds = seen(data.providers, 'DUPLICATE_PROVIDER', 'provider');
  const accountIds = seen(data.accounts, 'DUPLICATE_ACCOUNT', 'account');
  const modelIds = seen(data.models, 'DUPLICATE_MODEL', 'model');

  const bindingKeys = new Set<string>();
  for (const binding of data.bindings) {
    if (!providerIds.has(binding.providerId)) {
      problems.push({ code: 'DANGLING_REFERENCE', detail: 'binding names an unknown provider', subject: binding.harnessId });
    }
    if (!accountIds.has(binding.accountId)) {
      problems.push({ code: 'DANGLING_REFERENCE', detail: 'binding names an unknown account', subject: binding.harnessId });
    }
    if (!modelIds.has(binding.modelId)) {
      problems.push({ code: 'DANGLING_REFERENCE', detail: 'binding names an unknown model', subject: binding.harnessId });
    }
    const key = resourceKeyString({
      harnessId: asHarnessId(binding.harnessId),
      providerId: asProviderId(binding.providerId),
      accountId: asAccountId(binding.accountId),
      modelId: asModelId(binding.modelId),
    });
    if (bindingKeys.has(key)) {
      problems.push({ code: 'DUPLICATE_BINDING', detail: 'two bindings resolve to the same resource key', subject: key });
    }
    bindingKeys.add(key);
  }

  for (const account of data.accounts) {
    if (!providerIds.has(account.providerId)) {
      problems.push({ code: 'DANGLING_REFERENCE', detail: 'account names an unknown provider', subject: account.id });
    }
    if (containsCredentialMaterial(account.label)) {
      problems.push({
        code: 'CREDENTIAL_MATERIAL_IN_LABEL',
        detail: 'account label appears to contain a credential; labels must be user-chosen text only',
        subject: account.id,
      });
    }
  }

  for (const model of data.models) {
    if (!providerIds.has(model.providerId)) {
      problems.push({ code: 'DANGLING_REFERENCE', detail: 'model names an unknown provider', subject: model.id });
    }
  }

  seen(data.pools, 'DUPLICATE_POOL', 'pool');

  // V.10 — a resource key may belong to at most one pool.
  const keyToPool = new Map<string, string>();
  for (const pool of data.pools) {
    if (pool.memberKeys.length < 2) {
      problems.push({ code: 'POOL_TOO_SMALL', detail: 'a pool must have at least two members to mean anything', subject: pool.id });
    }
    const inside = new Set<string>();
    for (const member of pool.memberKeys) {
      if (inside.has(member)) {
        problems.push({ code: 'DUPLICATE_POOL_MEMBER', detail: 'member listed twice in the same pool', subject: pool.id });
      }
      inside.add(member);
      const existing = keyToPool.get(member);
      if (existing !== undefined) {
        problems.push({
          code: 'OVERLAPPING_POOLS',
          detail: `member also belongs to pool '${existing}' — one request would be counted twice (V.10)`,
          subject: member,
        });
      }
      keyToPool.set(member, pool.id);
      if (!bindingKeys.has(member)) {
        problems.push({ code: 'DANGLING_REFERENCE', detail: 'pool member is not a known resource key', subject: member });
      }
    }
  }

  return problems;
}

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

/**
 * Read-only view over validated registry data.
 *
 * Construction **throws** on any problem. A registry with overlapping pools or a credential in a
 * label is not "mostly fine" — every decision made from it would be unsound, so it must not exist.
 */
export class ResourceRegistry {
  private readonly providersById: Map<string, ProviderRecord>;
  private readonly accountsById: Map<string, AccountRecord>;
  private readonly modelsById: Map<string, ModelRecord>;
  private readonly bindingByKey: Map<string, HarnessBinding>;
  private readonly poolByKey: Map<string, ResourcePool>;
  private readonly poolsById: Map<string, ResourcePool>;

  constructor(readonly data: ResourceRegistryData) {
    const problems = validateRegistry(data);
    if (problems.length > 0) {
      const summary = problems.map((p) => `${p.code}(${p.subject}): ${p.detail}`).join('; ');
      throw new Error(`ResourceRegistry rejected: ${summary}`);
    }

    this.providersById = new Map(data.providers.map((p) => [p.id, p]));
    this.accountsById = new Map(data.accounts.map((a) => [a.id, a]));
    this.modelsById = new Map(data.models.map((m) => [m.id, m]));
    this.bindingByKey = new Map(
      data.bindings.map((b) => [
        resourceKeyString({
          harnessId: asHarnessId(b.harnessId),
          providerId: asProviderId(b.providerId),
          accountId: asAccountId(b.accountId),
          modelId: asModelId(b.modelId),
        }),
        b,
      ]),
    );
    this.poolsById = new Map(data.pools.map((p) => [p.id, p]));
    this.poolByKey = new Map();
    for (const pool of data.pools) for (const member of pool.memberKeys) this.poolByKey.set(member, pool);
  }

  getProvider(id: string): ProviderRecord | undefined {
    return this.providersById.get(id);
  }

  getAccount(id: string): AccountRecord | undefined {
    return this.accountsById.get(id);
  }

  getModel(id: string): ModelRecord | undefined {
    return this.modelsById.get(id);
  }

  getBinding(key: ResourceKey): HarnessBinding | undefined {
    return this.bindingByKey.get(resourceKeyString(key));
  }

  /** All declared bindings for a harness — one per (provider, account, model) it may reach. */
  bindingsForHarness(harnessId: string): HarnessBinding[] {
    return this.data.bindings.filter((binding) => binding.harnessId === harnessId);
  }

  /** The pool a key belongs to, if any. Declared only; never inferred from vendor names. */
  poolForKey(key: ResourceKey): ResourcePool | undefined {
    return this.poolByKey.get(resourceKeyString(key));
  }

  getPool(id: string): ResourcePool | undefined {
    return this.poolsById.get(id);
  }

  /** Every resource key in the registry, in declaration order (deterministic — V.21). */
  allKeys(): ResourceKey[] {
    return this.data.bindings.map((binding) => ({
      harnessId: asHarnessId(binding.harnessId),
      providerId: asProviderId(binding.providerId),
      accountId: asAccountId(binding.accountId),
      modelId: asModelId(binding.modelId),
    }));
  }

  /**
   * The billing class of a resource, resolved through account → provider.
   *
   * The account wins when it differs from the provider, because that is what actually gets billed:
   * one provider can serve a free-tier account and a paid account simultaneously.
   *
   * `unknown` propagates. An account saying `unknown` over a provider saying `free` is **unknown**,
   * not free — the more specific record is the one that governs, and it does not know (V.3).
   */
  billingClassOf(key: ResourceKey): BillingClass {
    const account = this.accountsById.get(key.accountId);
    if (account !== undefined) return account.billingClass;
    const provider = this.providersById.get(key.providerId);
    if (provider !== undefined) return provider.billingClass;
    return 'unknown';
  }

  /** Evidence backing the billing class, for reports and for `isAuthoritative`. */
  billingEvidenceOf(key: ResourceKey): ResourceEvidence | undefined {
    const account = this.accountsById.get(key.accountId);
    if (account !== undefined) {
      return account.quotas[0]?.evidence ?? this.providersById.get(key.providerId)?.billingEvidence;
    }
    return this.providersById.get(key.providerId)?.billingEvidence;
  }

  /** Quotas that attach to this resource: account-level plus model-specific (deterministic order). */
  quotasFor(key: ResourceKey): QuotaDeclaration[] {
    const account = this.accountsById.get(key.accountId);
    const model = this.modelsById.get(key.modelId);
    return [...(account?.quotas ?? []), ...(model?.quotas ?? [])];
  }
}
