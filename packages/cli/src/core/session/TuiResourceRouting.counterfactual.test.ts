/**
 * EAM-P05 CP-01 — counterfactual verification of P04-D-02 (§V.9, FD-004 item 5).
 *
 * ## What this file is for
 *
 * `TuiResourceRouting.test.ts` passes now. A test that passes is not evidence that it would have
 * failed. §V.9 requires restoring the defect and showing the detection actually detects it — an
 * assertion that survives the bug it was written for protects nothing.
 *
 * So the protection is reconstructed here in its *unfixed* form: the naive resolver below is what
 * `SessionOrchestrator` did before CP-01 — take the routing decision, ignore the resource authority
 * entirely. Both are driven with the same inputs through the same real `ResourceGate`, and the
 * results must disagree. If they ever agree, the fixed path has stopped being fixed.
 *
 * The naive path is a parallel implementation, never a mutation of the real module: a test that
 * patches the module under test proves only that it can patch it.
 */
import { describe, it, expect } from 'vitest';
import { ResourceGate } from '../execution/ResourceGate.js';
import { ResourceRouter } from '../resources/ResourceRouter.js';
import { ResourceRegistry } from '../resources/ResourceIdentity.js';
import { ResourceObservationStore, ManualClock } from '../resources/ResourceObservation.js';
import { asAccountId, asHarnessId, asModelId, asProviderId, resourceKeyString } from '../resources/ResourceIdentity.js';
import type { HarnessDescriptor } from '../execution/types.js';

// Evidence strength is a controlled term, not a free-form note. `provider_documented` and
// `founder_declared` are the two strengths the policy accepts; anything weaker makes a `free`
// declaration non-authoritative and Free Only correctly refuses it. Getting this wrong in a test
// fixture produces a refusal that looks like a routing bug.
const DOC = { strength: 'provider_documented', source: 'https://example.invalid/pricing (fixture)' };

function registry() {
  return new ResourceRegistry({
    providers: [
      { id: 'vendor-free', displayName: 'Free', billingClass: 'free', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: ['429'] },
      { id: 'vendor-paid', displayName: 'Paid', billingClass: 'metered', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] },
    ],
    accounts: [
      // The unit the router looks in is the account's first declared quota; an account with no
      // quota has no bucket to observe, so an observation of it could never be found.
      { id: 'acct-free', providerId: 'vendor-free', label: 'free', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [
        { unit: 'requests', window: 'per_day', limit: 1000, onExhaustion: 'blocks', evidence: DOC },
      ] },
      { id: 'acct-paid', providerId: 'vendor-paid', label: 'paid', authorised: true, billingClass: 'metered', spendingLimitUsd: null, quotas: [] },
    ],
    models: [
      { id: 'model-free', providerId: 'vendor-free', displayName: 'Free', quotas: [], subscriptionIncluded: null },
      { id: 'model-paid', providerId: 'vendor-paid', displayName: 'Paid', quotas: [], subscriptionIncluded: false },
    ],
    bindings: [
      { harnessId: 'harness-free', providerId: 'vendor-free', accountId: 'acct-free', modelId: 'model-free', evidence: DOC, authorised: true, automaticSwitchPermitted: true },
      { harnessId: 'harness-paid', providerId: 'vendor-paid', accountId: 'acct-paid', modelId: 'model-paid', evidence: DOC, authorised: true, automaticSwitchPermitted: false },
    ],
    pools: [],
    evidence: DOC,
  } as never);
}

function descriptor(id: string, provider: string): HarnessDescriptor {
  return {
    id, name: id, kind: 'cli', provider, args: [],
    capabilities: { supportsStreaming: false, supportsFiles: false, supportsImages: false, supportsTools: false, supportsCancellation: false },
    supportedModes: ['execution'], status: 'available', availability: { available: true },
  } as unknown as HarnessDescriptor;
}

function makeGate() {
  const clock = new ManualClock(1_000_000);
  const observations = new ResourceObservationStore(clock);
  // Free Only refuses an unobserved allowance (D-04-02: only Subscription Included proceeds without
  // one). A free resource with no reading is therefore unroutable, and a fixture that omits the
  // observation would be testing the wrong refusal.
  observations.ingest({
    observationId: 'obs-free-1',
    key: resourceKeyString({ harnessId: asHarnessId('harness-free'), providerId: asProviderId('vendor-free'), accountId: asAccountId('acct-free'), modelId: asModelId('model-free') }),
    unit: 'requests',
    remaining: 900,
    limit: 1000,
    observedAt: new Date(clock.now()).toISOString(),
    source: 'synthetic_fixture',
  } as never);
  const controls = {
    activePolicies: ['free_only' as const],
    enabledHarnesses: ['harness-free', 'harness-paid'],
    authorisedAccounts: [],
    spendingLimitUsd: null,
    priorities: {} as Record<string, number>,
    automaticSwitchingPermitted: false,
    manualSelection: null,
  };
  const router = new ResourceRouter({
    registry: registry(),
    observations,
    clock,
    facts: {
      axesFor: (key) => ({
        installation: 'installed' as const,
        authentication: 'authenticated' as const,
        billing: key.harnessId === 'harness-free' ? ('eligible' as const) : ('ineligible_by_policy' as const),
        allowance: 'ample' as const,
        health: 'healthy' as const,
        permission: 'permitted' as const,
      }),
    },
    controls: () => controls,
  });
  return new ResourceGate(router, () => controls, clock);
}

/** The pre-repair behaviour, kept deliberately naive. */
function naiveResolve(discovered: string[], phase03Preference: string): string {
  // Phase 03 routing preferred by priority; the resource authority was never consulted.
  return discovered.includes(phase03Preference) ? phase03Preference : discovered[0];
}

describe('CP-01 counterfactual — the TUI routing bypass is detectable', () => {
  it('CF-1: the repaired path and the bypass disagree under Free Only', () => {
    const gate = makeGate();
    const harnesses = [descriptor('harness-paid', 'vendor-paid'), descriptor('harness-free', 'vendor-free')];

    const repaired = gate.decide({ task: { id: 't', requiredCapabilities: [] } as never, harnesses, retrySameHarness: false });
    const bypassed = naiveResolve(harnesses.map((h) => h.id), 'harness-paid');

    expect(repaired.harnessId).toBe('harness-free');
    expect(bypassed).toBe('harness-paid');
    // The defect: the bypass dispatches a metered resource the policy refused.
    expect(repaired.harnessId).not.toBe(bypassed);
  });

  it('CF-2: with no policy configured, the repaired path refuses and the bypass still runs', () => {
    const clock = new ManualClock(1_000_000);
    const controls = {
      activePolicies: [] as const as never[],
      enabledHarnesses: [],
      authorisedAccounts: [],
      spendingLimitUsd: null,
      priorities: {},
      automaticSwitchingPermitted: true,
      manualSelection: null,
    };
    const router = new ResourceRouter({
      registry: registry(), observations: new ResourceObservationStore(clock), clock,
      facts: { axesFor: () => undefined },
      controls: () => controls as never,
    });
    const gate = new ResourceGate(router, () => controls as never, clock);
    const harnesses = [descriptor('harness-free', 'vendor-free')];

    const repaired = gate.decide({ task: { id: 't', requiredCapabilities: [] } as never, harnesses, retrySameHarness: false });
    const bypassed = naiveResolve(['harness-free'], 'harness-free');

    expect(repaired.harnessId).toBeNull();
    expect(bypassed).toBe('harness-free');
  });

  it('CF-3: an unresolvable resource key is refused, not silently executed', () => {
    const gate = makeGate();
    // A harness discovery reported but the registry has no binding for: unbound = unknown billing.
    const harnesses = [descriptor('harness-unbound', 'some-vendor')];
    const decision = gate.decide({ task: { id: 't', requiredCapabilities: [] } as never, harnesses, retrySameHarness: false });
    expect(decision.harnessId).toBeNull();
    expect(naiveResolve(['harness-unbound'], 'harness-unbound')).toBe('harness-unbound');
  });
});
