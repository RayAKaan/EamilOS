import { describe, expect, it } from 'vitest';
import { ResourceRouter, keyOf } from './ResourceRouter.js';
import { ManualClock, ResourceObservationStore } from './ResourceObservation.js';
import {
  ResourceRegistry,
  asAccountId,
  asHarnessId,
  asModelId,
  asProviderId,
  resourceKeyString,
  type ResourceKey,
  type ResourceRegistryData,
} from './ResourceIdentity.js';
import type { AvailabilityAxes } from './AvailabilityState.js';
import type { UserResourceControls } from './ResourceRouter.js';

/**
 * EAM-P04 CP-11 — the routing authority (V.1), revalidation (V.13), reservations, and the
 * interaction between policy, availability and user controls.
 */

const evidence = { strength: 'founder_declared' as const, source: 'founder decision 2026-12-10' };
const docEvidence = { strength: 'provider_documented' as const, source: 'https://example.com/pricing' };

const freeKey: ResourceKey = { harnessId: asHarnessId('gemini-cli'), providerId: asProviderId('google'), accountId: asAccountId('acct-free'), modelId: asModelId('flash') };
const subKey: ResourceKey = { harnessId: asHarnessId('claude-code'), providerId: asProviderId('anthropic'), accountId: asAccountId('acct-sub'), modelId: asModelId('sonnet') };
const meteredKey: ResourceKey = { harnessId: asHarnessId('opencode'), providerId: asProviderId('zen'), accountId: asAccountId('acct-metered'), modelId: asModelId('zen-model') };

const registryData = (): ResourceRegistryData => ({
  providers: [
    { id: 'google', displayName: 'Google', billingClass: 'free', billingEvidence: docEvidence, documentationUrls: ['https://example.com/pricing'], quotaObservability: 'error_only', exhaustionSignals: [] },
    { id: 'anthropic', displayName: 'Anthropic', billingClass: 'subscription_included', billingEvidence: docEvidence, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] },
    { id: 'zen', displayName: 'OpenCode Zen', billingClass: 'metered', billingEvidence: docEvidence, documentationUrls: [], quotaObservability: 'usage_endpoint', exhaustionSignals: [] },
  ],
  accounts: [
    { id: 'acct-free', providerId: 'google', label: 'free tier', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [
      { unit: 'requests', window: 'per_day', limit: 1000, onExhaustion: 'blocks', evidence: docEvidence },
    ] },
    { id: 'acct-sub', providerId: 'anthropic', label: 'pro subscription', authorised: true, billingClass: 'subscription_included', spendingLimitUsd: null, quotas: [] },
    { id: 'acct-metered', providerId: 'zen', label: 'pay as you go', authorised: true, billingClass: 'metered', spendingLimitUsd: 25, quotas: [] },
  ],
  models: [
    { id: 'flash', providerId: 'google', displayName: 'Flash', quotas: [], subscriptionIncluded: null },
    { id: 'sonnet', providerId: 'anthropic', displayName: 'Sonnet', quotas: [], subscriptionIncluded: true },
    { id: 'zen-model', providerId: 'zen', displayName: 'Zen model', quotas: [], subscriptionIncluded: false },
  ],
  bindings: [
    { harnessId: 'gemini-cli', providerId: 'google', accountId: 'acct-free', modelId: 'flash', evidence, authorised: true, automaticSwitchPermitted: false },
    { harnessId: 'claude-code', providerId: 'anthropic', accountId: 'acct-sub', modelId: 'sonnet', evidence, authorised: true, automaticSwitchPermitted: true },
    { harnessId: 'opencode', providerId: 'zen', accountId: 'acct-metered', modelId: 'zen-model', evidence, authorised: true, automaticSwitchPermitted: false },
  ],
  pools: [],
  evidence,
});

const axes = (over: Partial<AvailabilityAxes> = {}): AvailabilityAxes => ({
  installation: 'installed',
  authentication: 'authenticated',
  billing: 'eligible',
  allowance: 'ample',
  health: 'healthy',
  permission: 'permitted',
  ...over,
});

interface Harness {
  router: ResourceRouter;
  clock: ManualClock;
  store: ResourceObservationStore;
  setAxes(key: ResourceKey, next: AvailabilityAxes): void;
  setControls(over: Partial<UserResourceControls>): void;
}

function harness(over: Partial<UserResourceControls> = {}): Harness {
  const clock = new ManualClock(Date.parse('2026-12-10T09:00:00.000Z'));
  const store = new ResourceObservationStore(clock);
  const factMap = new Map<string, AvailabilityAxes>();
  let controls: UserResourceControls = {
    activePolicies: ['free_only'],
    enabledHarnesses: ['gemini-cli', 'claude-code', 'opencode'],
    authorisedAccounts: [],
    spendingLimitUsd: null,
    priorities: {},
    automaticSwitchingPermitted: true,
    manualSelection: null,
    ...over,
  };

  const capabilities = { codeGeneration: true, execution: true, fileEditing: true, webResearch: true };

  const router = new ResourceRouter({
    registry: new ResourceRegistry(registryData()),
    observations: store,
    clock,
    facts: {
      axesFor: (key) => factMap.get(resourceKeyString(key)),
      ...({ capabilitiesFor: () => capabilities } as object),
    },
    controls: () => controls,
  });

  return {
    router,
    clock,
    store,
    setAxes(key, next) {
      factMap.set(resourceKeyString(key), next);
    },
    setControls(over) {
      controls = { ...controls, ...over };
    },
  };
}

describe('routing authority (V.1)', () => {
  it('selects the free resource under Free Only even when a subscription resource is present', () => {
    const h = harness();
    h.setAxes(freeKey, axes());
    h.setAxes(subKey, axes());
    h.store.ingest({ observationId: 'o1', key: resourceKeyString(freeKey), unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });

    const decision = h.router.route({ requiredCapabilities: [] });
    expect(decision.outcome).toBe('selected');
    expect(decision.selected?.key.harnessId).toBe('gemini-cli');
    expect(decision.policy.effective).toBe('free_only');
  });

  it('routes nothing and explains why when no policy is configured', () => {
    const h = harness({ activePolicies: [] });
    h.setAxes(freeKey, axes());
    const decision = h.router.route({ requiredCapabilities: [] });
    expect(decision.outcome).toBe('no_policy_configured');
    expect(decision.selected).toBeNull();
    expect(decision.explanation).toMatch(/Select a policy/);
  });

  it('refuses to route to a harness the user has not enabled (§C.4)', () => {
    const h = harness({ enabledHarnesses: ['claude-code'] });
    h.setAxes(freeKey, axes());
    h.store.ingest({ observationId: 'o1', key: resourceKeyString(freeKey), unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });
    const decision = h.router.route({ requiredCapabilities: [] });
    expect(decision.selected).toBeNull();
    expect(decision.rejections.join('\n')).toMatch(/gemini-cli/);
  });

  it('routes nothing at all when the control surface is empty — default-deny', () => {
    const h = harness({ enabledHarnesses: [] });
    h.setAxes(freeKey, axes());
    h.store.ingest({ observationId: 'o1', key: resourceKeyString(freeKey), unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });
    expect(h.router.route({ requiredCapabilities: [] }).selected).toBeNull();
  });

  it('cannot be routed to a resource that has no binding, because it has no key', () => {
    const h = harness({ activePolicies: ['best_available'] });
    const candidates = h.router.candidates();
    expect(candidates.map((c) => c.key.harnessId).sort()).toEqual(['claude-code', 'gemini-cli', 'opencode']);
  });

  it('produces a complete decision record (V.23)', () => {
    const h = harness({ activePolicies: ['best_available'] });
    // Discovery must have probed the resource: a resource whose installation was never probed is
    // not available, whatever policy is in force. Best Available permits *billing* uncertainty, not
    // the pretence that nothing has been checked.
    h.setAxes(subKey, axes());
    h.setAxes(freeKey, axes({ installation: 'not_probed' }));
    h.setAxes(meteredKey, axes({ installation: 'not_probed' }));
    const decision = h.router.route({ requiredCapabilities: [] });
    expect(decision.selected?.key.providerId).toBe('anthropic');
    expect(decision.selected).not.toBeNull();
    expect(decision.explanation).toMatch(/Selected/);
    expect(decision.explanation).toMatch(/rank 1/);
    expect(decision.ranked.length).toBeGreaterThan(0);
  });
});

describe('revalidation before launch (V.13)', () => {
  it('confirms a fresh decision', () => {
    const h = harness();
    h.setAxes(freeKey, axes());
    h.store.ingest({ observationId: 'o1', key: resourceKeyString(freeKey), unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });
    const decision = h.router.route({ requiredCapabilities: [] });
    expect(h.router.confirmBeforeLaunch(decision)).toEqual({ valid: true, reason: 'revalidation passed' });
  });

  it('refuses to launch when the decision has aged past its validity window', () => {
    const h = harness();
    h.setAxes(freeKey, axes());
    h.store.ingest({ observationId: 'o1', key: resourceKeyString(freeKey), unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });
    const decision = h.router.route({ requiredCapabilities: [] });
    h.clock.advance(31_000);
    const confirmation = h.router.confirmBeforeLaunch(decision);
    expect(confirmation.valid).toBe(false);
  });

  it('refuses to launch when the user changes the policy while queued', () => {
    const h = harness();
    h.setAxes(freeKey, axes());
    h.store.ingest({ observationId: 'o1', key: resourceKeyString(freeKey), unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });
    const decision = h.router.route({ requiredCapabilities: [] });
    h.setControls({ activePolicies: ['local_only'] });
    const confirmation = h.router.confirmBeforeLaunch(decision);
    expect(confirmation.valid).toBe(false);
    expect(confirmation.reason).toMatch(/policy changed/);
  });

  it('refuses to launch when the resource became unusable while queued', () => {
    const h = harness();
    h.setAxes(freeKey, axes());
    h.store.ingest({ observationId: 'o1', key: resourceKeyString(freeKey), unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });
    const decision = h.router.route({ requiredCapabilities: [] });

    h.setAxes(freeKey, axes({ authentication: 'expired' }));
    const confirmation = h.router.confirmBeforeLaunch(decision);
    expect(confirmation.valid).toBe(false);
    expect(confirmation.reason).toMatch(/became unusable/);
  });
});

describe('reservations routed through the authority', () => {
  it('reserves against the pool a resource belongs to, not the resource (V.10)', () => {
    const h = harness();
    h.setAxes(freeKey, axes());
    h.store.ingest({ observationId: 'o1', key: resourceKeyString(freeKey), unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });

    const decision = h.router.route({ requiredCapabilities: [] });
    const reserved = h.router.reserve(decision, { amount: 10, holder: 'exec-1', ttlMs: 60_000 });
    expect(reserved.ok).toBe(true);
    expect(reserved.reservation?.ledgerKey).toBe(resourceKeyString(freeKey));

    // The limit is 1000, so a single 10-unit reservation is fine, and an oversized one is not.
    const tooBig = h.router.reserve(decision, { amount: 5_000, holder: 'exec-2', ttlMs: 60_000 });
    expect(tooBig.ok).toBe(false);
  });

  it('refuses to reserve when nothing was selected', () => {
    const h = harness();
    const decision = h.router.route({ requiredCapabilities: [] });
    expect(h.router.reserve(decision, { amount: 1, holder: 'x', ttlMs: 1_000 }).ok).toBe(false);
  });
});

describe('recovery decisions come from the authority too', () => {
  it('falls back only onto a resource that preserves the pinned billing class', () => {
    const h = harness();
    h.setAxes(freeKey, axes({ allowance: 'exhausted' }));
    h.setAxes(subKey, axes());
    h.store.ingest({ observationId: 'o1', key: resourceKeyString(freeKey), unit: 'requests', remaining: 0, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });

    const decision = h.router.decideRecovery({
      failedKey: freeKey,
      retryClass: 'resource_exhausted',
      retryAfterMs: null,
      resetAt: null,
      attemptsOnFailedResource: 1,
      partialWork: { present: false },
    });

    // No other free resource exists, and Free Only pins the class — so nothing may be switched to.
    expect(decision.billingClassBlockedFallback).toBe(true);
    expect(decision.recommendation).toMatch(/different billing class/);
  });

  it('parks partial work regardless of retry class (§D.3)', () => {
    const h = harness();
    h.setAxes(freeKey, axes());
    const decision = h.router.decideRecovery({
      failedKey: freeKey,
      retryClass: 'transient',
      retryAfterMs: null,
      resetAt: null,
      attemptsOnFailedResource: 0,
      partialWork: { present: true, checkpointRef: 'ckpt-3' },
    });
    expect(decision.action).toBe('park_and_recommend');
    expect(decision.recommendation).toMatch(/ckpt-3/);
  });
});

describe('observability is read-only (V.30)', () => {
  it('inspects every resource without mutating anything', () => {
    const h = harness();
    h.setAxes(freeKey, axes());
    const before = JSON.stringify(h.router.inspect());
    const second = JSON.stringify(h.router.inspect());
    expect(before).toBe(second);
    expect(JSON.parse(before)).toHaveLength(3);
  });

  it('reports a blocker for each unavailable resource', () => {
    const h = harness();
    h.setAxes(freeKey, axes({ installation: 'not_installed' }));
    const report = h.router.inspect().find((entry) => entry.resource === resourceKeyString(freeKey));
    expect(report?.status).toBe('NOT_INSTALLED');
    expect(report?.blockers.length).toBeGreaterThan(0);
  });
});

describe('observation feeds the availability axes (V.15)', () => {
  it('does not make an exhausted resource routable because a reset time arrived', () => {
    const h = harness();
    h.setAxes(freeKey, axes({ allowance: 'exhausted' }));

    h.router.observeAndApply(freeKey, {
      observationId: 'r1', key: resourceKeyString(freeKey), unit: 'requests',
      remaining: 0, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z',
      source: 'synthetic_fixture', resetAt: '2026-12-10T10:00:00.000Z',
    });

    h.clock.advance(2 * 60 * 60 * 1000); // well past the stated reset
    const decision = h.router.route({ requiredCapabilities: [] });
    expect(decision.selected).toBeNull();
  });
});

describe('identity isolation in the router', () => {
  it('treats one harness on two providers as two routable resources', () => {
    const data = registryData();
    data.providers.push({ id: 'vertex', displayName: 'Vertex', billingClass: 'metered', billingEvidence: docEvidence, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] });
    data.accounts.push({ id: 'acct-vertex', providerId: 'vertex', label: 'vertex', authorised: true, billingClass: 'metered', spendingLimitUsd: null, quotas: [] });
    data.models.push({ id: 'flash-vertex', providerId: 'vertex', displayName: 'Flash on Vertex', quotas: [], subscriptionIncluded: false });
    data.bindings.push({ harnessId: 'gemini-cli', providerId: 'vertex', accountId: 'acct-vertex', modelId: 'flash-vertex', evidence, authorised: true, automaticSwitchPermitted: false });

    const clock = new ManualClock(0);
    const store = new ResourceObservationStore(clock);
    const router = new ResourceRouter({
      registry: new ResourceRegistry(data),
      observations: store,
      clock,
      facts: { axesFor: () => axes() },
      controls: () => ({
        activePolicies: ['free_only'],
        enabledHarnesses: ['gemini-cli'],
        authorisedAccounts: [],
        spendingLimitUsd: null,
        priorities: {},
        automaticSwitchingPermitted: false,
        manualSelection: null,
      }),
    });

    const keys = router.candidates().map((c) => c.key);
    const gemini = keys.filter((k) => k.harnessId === 'gemini-cli');
    expect(gemini).toHaveLength(2);
    // One is free, one is metered. Free Only must reject the metered binding.
    const classes = router.candidates().filter((c) => c.key.harnessId === 'gemini-cli').map((c) => c.billingClass);
    expect(classes.sort()).toEqual(['free', 'metered']);
  });

  it('keeps a manual selection subject to the availability gate (V.19)', () => {
    const h = harness({ activePolicies: ['manual'], manualSelection: resourceKeyString(freeKey) });
    h.setAxes(freeKey, axes({ installation: 'not_installed' }));
    const decision = h.router.route({ requiredCapabilities: [] });
    expect(decision.selected).toBeNull();
  });
});
