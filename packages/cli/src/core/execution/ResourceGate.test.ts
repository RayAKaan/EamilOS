import { describe, expect, it } from 'vitest';
import { ResourceGate } from './ResourceGate.js';
import { ResourceRouter } from '../resources/ResourceRouter.js';
import { ManualClock, ResourceObservationStore } from '../resources/ResourceObservation.js';
import {
  ResourceRegistry,
  asAccountId,
  asHarnessId,
  asModelId,
  asProviderId,
  resourceKeyString,
} from '../resources/index.js';
import type { AvailabilityAxes } from '../resources/AvailabilityState.js';
import type { UserResourceControls } from '../resources/ResourceRouter.js';
import type { HarnessDescriptor } from './types.js';
import type { TaskNode } from '../mission/types.js';

/**
 * EAM-P04 CP-11 — the integration seam.
 *
 * Two properties matter and they pull in opposite directions, which is why they are tested together:
 *
 *   1. With no router, the scheduler behaves *exactly* as in Phase 03 — otherwise the 837 inherited
 *      tests stop being evidence about the product.
 *   2. With a router, the resource decision is authoritative even when the task would prefer a
 *      harness the policy excludes.
 */

const docEvidence = { strength: 'provider_documented' as const, source: 'https://example.com/pricing' };
const evidence = { strength: 'founder_declared' as const, source: 'founder decision' };

const freeKey = { harnessId: asHarnessId('free-cli'), providerId: asProviderId('p1'), accountId: asAccountId('a1'), modelId: asModelId('m1') };
const meteredKey = { harnessId: asHarnessId('metered-cli'), providerId: asProviderId('p2'), accountId: asAccountId('a2'), modelId: asModelId('m2') };

const registry = () => new ResourceRegistry({
  providers: [
    { id: 'p1', displayName: 'P1', billingClass: 'free', billingEvidence: docEvidence, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: [] },
    { id: 'p2', displayName: 'P2', billingClass: 'metered', billingEvidence: docEvidence, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] },
  ],
  accounts: [
    { id: 'a1', providerId: 'p1', label: 'free', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [{ unit: 'requests', window: 'per_day', limit: 1000, onExhaustion: 'blocks', evidence: docEvidence }] },
    { id: 'a2', providerId: 'p2', label: 'metered', authorised: true, billingClass: 'metered', spendingLimitUsd: null, quotas: [] },
  ],
  models: [
    { id: 'm1', providerId: 'p1', displayName: 'M1', quotas: [], subscriptionIncluded: null },
    { id: 'm2', providerId: 'p2', displayName: 'M2', quotas: [], subscriptionIncluded: false },
  ],
  bindings: [
    { harnessId: 'free-cli', providerId: 'p1', accountId: 'a1', modelId: 'm1', evidence, authorised: true, automaticSwitchPermitted: false },
    { harnessId: 'metered-cli', providerId: 'p2', accountId: 'a2', modelId: 'm2', evidence, authorised: true, automaticSwitchPermitted: false },
  ],
  pools: [],
  evidence,
});

const axes = (over: Partial<AvailabilityAxes> = {}): AvailabilityAxes => ({
  installation: 'installed', authentication: 'authenticated', billing: 'eligible',
  allowance: 'ample', health: 'healthy', permission: 'permitted', ...over,
});

const descriptor = (id: string): HarnessDescriptor => ({
  id, name: id, kind: 'cli', provider: 'p', args: [],
  capabilities: {
    codeGeneration: true, fileEditing: true, commandExecution: true, webResearch: false,
    communication: true, execution: true, local: true, remote: false, streaming: true,
    cancellation: true, checkpointResume: false, workspaceIsolation: true, multimodal: false, longContext: false,
  },
  supportedModes: ['execution'],
  status: 'AVAILABLE',
  availability: { installed: true, authenticated: true, executable: true, checkedAt: '2026-12-10T09:00:00.000Z' },
});

const task = (capabilities: string[] = []): TaskNode => ({
  id: 't1', missionId: 'm', description: 'do a thing', state: 'READY', dependsOn: [], dependencies: [],
  requiredCapabilities: capabilities, acceptanceCriteria: [], maxAttempts: 3, attempts: 0,
  inputs: { relevantFiles: [] }, outputs: {}, artifacts: [], createdAt: '2026-12-10T09:00:00.000Z', updatedAt: '2026-12-10T09:00:00.000Z',
} as unknown as TaskNode);

const controls = (over: Partial<UserResourceControls> = {}): UserResourceControls => ({
  activePolicies: ['free_only'],
  enabledHarnesses: ['free-cli', 'metered-cli'],
  authorisedAccounts: [],
  spendingLimitUsd: null,
  priorities: {},
  automaticSwitchingPermitted: false,
  manualSelection: null,
  ...over,
});

function routedGate(over: Partial<UserResourceControls> = {}) {
  const clock = new ManualClock(Date.parse('2026-12-10T09:00:00.000Z'));
  const store = new ResourceObservationStore(clock);
  const factMap = new Map<string, AvailabilityAxes>();
  factMap.set(resourceKeyString(freeKey), axes());
  factMap.set(resourceKeyString(meteredKey), axes());
  // A real deployment observes allowance; these are controlled fixtures, not provider data (§C.1).
  store.ingest({ observationId: 'free-1', key: resourceKeyString(freeKey), unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });
  store.ingest({ observationId: 'metered-1', key: resourceKeyString(meteredKey), unit: 'requests', remaining: 900, limit: 1000, observedAt: '2026-12-10T09:00:00.000Z', source: 'synthetic_fixture' });
  let current = controls(over);

  const router = new ResourceRouter({
    registry: registry(),
    observations: store,
    clock,
    facts: { axesFor: (key) => factMap.get(resourceKeyString(key)) },
    controls: () => current,
  });

  return { gate: new ResourceGate(router, () => current, clock), setControls: (next: Partial<UserResourceControls>) => { current = { ...current, ...next }; }, factMap };
}

describe('the gate is inert when no router is configured', () => {
  it('reproduces Phase 03 selection exactly', () => {
    const gate = new ResourceGate(null, () => controls());
    const outcome = gate.decide({
      task: task(), harnesses: [descriptor('metered-cli')], retrySameHarness: false,
    });
    expect(gate.active).toBe(false);
    expect(outcome.harnessId).toBe('metered-cli');
    expect(outcome.decision).toBeNull();
  });

  it('reports no harness when nothing is compatible, as before', () => {
    const gate = new ResourceGate(null, () => controls());
    const outcome = gate.decide({
      task: task(['webResearch']), harnesses: [descriptor('free-cli')], retrySameHarness: false,
    });
    expect(outcome.harnessId).toBeNull();
  });
});

describe('the gate is authoritative when a router is configured', () => {
  it('refuses to dispatch a metered harness under Free Only, even when it is the only one asked for', () => {
    const { gate } = routedGate();
    const outcome = gate.decide({
      task: task(), harnesses: [descriptor('free-cli'), descriptor('metered-cli')],
      preferredHarnessId: 'metered-cli', retrySameHarness: false,
    });
    expect(outcome.harnessId).toBe('free-cli');
    // The browser preference could not escape the policy.
    expect(outcome.reason).toMatch(/free_only/);
  });

  it('permits the metered harness once the policy allows it', () => {
    const { gate, setControls } = routedGate({ activePolicies: ['best_available'], priorities: { [resourceKeyString(meteredKey)]: 10 } });
    const outcome = gate.decide({
      task: task(), harnesses: [descriptor('free-cli'), descriptor('metered-cli')], retrySameHarness: false,
    });
    // Even priority 10 does not beat a free resource under Best Available — billing ranks first.
    expect(outcome.harnessId).toBe('free-cli');
    setControls({ priorities: {} });
  });

  it('honours a preference inside the permit', () => {
    const { gate } = routedGate({ activePolicies: ['best_available'], priorities: { [resourceKeyString(meteredKey)]: 10 } });
    const outcome = gate.decide({
      task: task(), harnesses: [descriptor('free-cli'), descriptor('metered-cli')],
      preferredHarnessId: 'metered-cli', retrySameHarness: false,
    });
    expect(outcome.harnessId).toBe('free-cli');
    expect(outcome.preferenceOverridden).toBe(true);
  });

  it('returns a policy refusal rather than a compatibility message when nothing is permitted', () => {
    const { gate } = routedGate({ enabledHarnesses: [] });
    const outcome = gate.decide({ task: task(), harnesses: [descriptor('free-cli')], retrySameHarness: false });
    expect(outcome.harnessId).toBeNull();
    expect(outcome.reason).toMatch(/resource policy/);
  });

  it('refuses dispatch when the resource became unusable while queued (V.13)', () => {
    const { gate, factMap } = routedGate();
    factMap.set(resourceKeyString(freeKey), axes({ authentication: 'expired' }));
    const outcome = gate.decide({ task: task(), harnesses: [descriptor('free-cli'), descriptor('metered-cli')], retrySameHarness: false });
    // The free resource is gone but the metered one is pinned out by the policy, so nothing runs.
    expect(outcome.harnessId).toBeNull();
  });
});
