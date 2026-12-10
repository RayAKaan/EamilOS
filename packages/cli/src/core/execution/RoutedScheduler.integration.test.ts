import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CoordinationEngine, CoordinationStore } from '../coordination/index.js';
import { MissionEngine, MissionStore } from '../mission/index.js';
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
import { ResourceRouter } from '../resources/ResourceRouter.js';
import { ResourceGate } from './ResourceGate.js';
import type { HarnessAdapter } from './HarnessAdapter.js';
import { ExecutionStore } from './ExecutionStore.js';
import { HarnessRegistry } from './HarnessRegistry.js';
import { HarnessScheduler } from './HarnessScheduler.js';
import type {
  ExecutionCheckpoint,
  HarnessAvailability,
  HarnessDescriptor,
  HarnessExecutionRequest,
  HarnessExecutionResult,
  HarnessHealth,
} from './types.js';

/**
 * EAM-P04 CP-11 — the whole chain through the real scheduler (P04-AC-180, -185).
 *
 * This is the test that distinguishes "the router can decide" from "the decision is what runs".
 * A `HarnessScheduler` is constructed exactly as production constructs it, a real mission and task
 * are created, and the harness that actually receives `start()` is observed. If routing were
 * decorative, the metered harness would be invoked and this file would pass anyway — so the
 * assertions are on which adapter was called, not on the returned reason string.
 */

const DOC = { strength: 'provider_documented' as const, source: 'https://example.invalid/pricing' };
const FOUNDER = { strength: 'founder_declared' as const, source: 'controlled fixture' };

const T0 = Date.parse('2026-12-10T09:00:00.000Z');
const iso = (offset = 0) => new Date(T0 + offset).toISOString();

const keyOf = (harness: string, provider: string, account: string, model: string) => ({
  harnessId: asHarnessId(harness),
  providerId: asProviderId(provider),
  accountId: asAccountId(account),
  modelId: asModelId(model),
});

const FREE = keyOf('free-cli', 'vendor-free', 'acct-free', 'model-free');
const METERED = keyOf('metered-cli', 'vendor-paid', 'acct-paid', 'model-paid');

const capabilities = {
  codeGeneration: true,
  fileEditing: true,
  commandExecution: true,
  webResearch: false,
  communication: true,
  execution: true,
  local: true,
  remote: false,
  streaming: true,
  cancellation: true,
  checkpointResume: false,
  workspaceIsolation: true,
  multimodal: false,
  longContext: false,
};

function adapter(id: string, invoked: string[]): HarnessAdapter {
  const descriptor: HarnessDescriptor = {
    id,
    name: id,
    kind: 'plugin',
    provider: 'test',
    args: [],
    capabilities,
    supportedModes: ['execution'],
    status: 'DISCOVERED',
    availability: { installed: false, authenticated: false, executable: false, checkedAt: iso() },
  };
  const availability: HarnessAvailability = {
    installed: true, authenticated: true, executable: true, checkedAt: iso(),
  };
  const complete = (request: HarnessExecutionRequest): HarnessExecutionResult => ({
    executionId: request.executionId,
    missionId: request.missionId,
    taskId: request.taskId,
    harnessId: request.harnessId,
    nodeId: request.nodeId,
    status: 'COMPLETED',
    output: `ran ${id}`,
    artifacts: [{ path: 'out.txt', type: 'text' }],
    fileChanges: [],
    evidence: [],
    metrics: { startedAt: iso(), completedAt: iso(), durationMs: 1 },
  });

  return {
    descriptor,
    detect: async () => availability,
    start: async (request) => {
      // Recorded here, not in the router: this is what actually executed.
      invoked.push(id);
      return complete(request);
    },
    cancel: async () => undefined,
    checkpoint: async (executionId): Promise<ExecutionCheckpoint> => ({
      id: `checkpoint_${executionId}`,
      missionId: 'mission_it',
      taskId: 'task_it',
      executionId,
      harnessId: id,
      nodeId: 'local',
      createdAt: iso(),
      progress: { completedSteps: [], remainingSteps: [] },
      output: '',
      artifacts: [],
      metadata: {},
    }),
    resume: async (_checkpoint, request) => complete(request),
    health: async (): Promise<HarnessHealth> => ({
      harnessId: id, status: 'AVAILABLE', lastCheckedAt: iso(), successCount: 0, failureCount: 0, consecutiveFailures: 0,
    }),
  };
}

const axesFor = (over: Partial<AvailabilityAxes> = {}): AvailabilityAxes => ({
  installation: 'installed',
  authentication: 'authenticated',
  billing: 'eligible',
  allowance: 'ample',
  health: 'healthy',
  permission: 'permitted',
  ...over,
});

async function setup(options: { policies: UserResourceControls['activePolicies']; observedRemaining?: number; includeMetered?: boolean }) {
  const base = mkdtempSync(join(tmpdir(), 'eamilos-p04-int-'));
  const missions = new MissionEngine(new MissionStore(join(base, 'missions')));
  const coordination = new CoordinationEngine(missions, new CoordinationStore(join(base, 'coordination')));
  const registry = new HarnessRegistry(false);
  const executions = new ExecutionStore(join(base, 'executions'));

  const invoked: string[] = [];
  registry.register(adapter('free-cli', invoked));
  if (options.includeMetered !== false) registry.register(adapter('metered-cli', invoked));

  const mission = missions.createMission({ id: 'mission_it', goal: 'route a task', workingDir: base });
  missions.start(mission.id);
  const task = missions.addTask(mission.id, {
    id: 'task_it',
    title: 'do the thing',
    description: 'perform a routed task',
    acceptanceCriteria: ['process_exit_success:true'],
    maxAttempts: 1,
  });

  const clock = new ManualClock(T0);
  const store = new ResourceObservationStore(clock);
  const registry2 = new ResourceRegistry({
    providers: [
      { id: 'vendor-free', displayName: 'Vendor Free', billingClass: 'free', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: [] },
      { id: 'vendor-paid', displayName: 'Vendor Paid', billingClass: 'metered', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'usage_endpoint', exhaustionSignals: [] },
    ],
    accounts: [
      { id: 'acct-free', providerId: 'vendor-free', label: 'free', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [{ unit: 'requests', window: 'per_day', limit: 1000, onExhaustion: 'blocks', evidence: DOC }] },
      { id: 'acct-paid', providerId: 'vendor-paid', label: 'paid', authorised: true, billingClass: 'metered', spendingLimitUsd: null, quotas: [] },
    ],
    models: [
      { id: 'model-free', providerId: 'vendor-free', displayName: 'Free', quotas: [], subscriptionIncluded: null },
      { id: 'model-paid', providerId: 'vendor-paid', displayName: 'Paid', quotas: [], subscriptionIncluded: false },
    ],
    bindings: [
      { harnessId: 'free-cli', providerId: 'vendor-free', accountId: 'acct-free', modelId: 'model-free', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: true },
      { harnessId: 'metered-cli', providerId: 'vendor-paid', accountId: 'acct-paid', modelId: 'model-paid', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: true },
    ],
    pools: [],
    evidence: FOUNDER,
  });

  const facts = new Map<string, AvailabilityAxes>();
  facts.set(resourceKeyString(FREE), axesFor());
  facts.set(resourceKeyString(METERED), axesFor());

  if (options.observedRemaining !== undefined) {
    store.ingest({
      observationId: 'obs-free', key: resourceKeyString(FREE), unit: 'requests',
      remaining: options.observedRemaining, limit: 1000, observedAt: iso(), source: 'synthetic_fixture',
    });
  }
  store.ingest({
    observationId: 'obs-paid', key: resourceKeyString(METERED), unit: 'requests',
    remaining: 900, limit: 1000, observedAt: iso(), source: 'synthetic_fixture',
  });

  const controls: UserResourceControls = {
    activePolicies: options.policies,
    enabledHarnesses: ['free-cli', 'metered-cli'],
    authorisedAccounts: [],
    spendingLimitUsd: null,
    priorities: {},
    automaticSwitchingPermitted: true,
    manualSelection: null,
  };

  const router = new ResourceRouter({
    registry: registry2,
    observations: store,
    clock,
    facts: { axesFor: (key) => facts.get(resourceKeyString(key)), capabilitiesFor: () => ({ ...capabilities }) },
    controls: () => controls,
  });

  const scheduler = new HarnessScheduler(missions, coordination, registry, executions);
  return { missions, scheduler, mission, task, invoked, router, clock };
}

describe('the scheduler executes only what the router permitted (P04-AC-180)', () => {
  it('runs the free harness under Free Only, and the metered one is never invoked', async () => {
    const ctx = await setup({ policies: ['free_only'], observedRemaining: 900 });
    const gate = new ResourceGate(ctx.router, () => ({
      activePolicies: ['free_only'],
      enabledHarnesses: ['free-cli', 'metered-cli'],
      authorisedAccounts: [],
      spendingLimitUsd: null,
      priorities: {},
      automaticSwitchingPermitted: true,
      manualSelection: null,
    }));

    await ctx.scheduler.execute(ctx.mission.id, ctx.task.id, { prompt: 'go', resourceGate: gate });

    // The assertion is on what executed, not on what was reported.
    expect(ctx.invoked).toEqual(['free-cli']);
  });

  it('refuses to dispatch at all when the only permitted resource is exhausted', async () => {
    const ctx = await setup({ policies: ['free_only'], observedRemaining: 0 });
    const gate = new ResourceGate(ctx.router, () => ({
      activePolicies: ['free_only'],
      enabledHarnesses: ['free-cli', 'metered-cli'],
      authorisedAccounts: [],
      spendingLimitUsd: null,
      priorities: {},
      automaticSwitchingPermitted: true,
      manualSelection: null,
    }));

    // Free Only pins the billing class, so a metered harness may not stand in for an exhausted free one.
    await expect(
      ctx.scheduler.execute(ctx.mission.id, ctx.task.id, { prompt: 'go', resourceGate: gate }),
    ).rejects.toThrow(/Resource policy refused to dispatch/);

    expect(ctx.invoked).toEqual([]);
  });

  it('runs the metered harness only when a policy that permits it is in force', async () => {
    // The counterfactual for the test above: same exhausted free resource, different policy.
    const ctx = await setup({ policies: ['best_available'], observedRemaining: 0 });
    const gate = new ResourceGate(ctx.router, () => ({
      activePolicies: ['best_available'],
      enabledHarnesses: ['free-cli', 'metered-cli'],
      authorisedAccounts: [],
      spendingLimitUsd: null,
      priorities: {},
      automaticSwitchingPermitted: true,
      manualSelection: null,
    }));

    await ctx.scheduler.execute(ctx.mission.id, ctx.task.id, { prompt: 'go', resourceGate: gate });
    expect(ctx.invoked).toEqual(['metered-cli']);
  });

  it('preserves Phase 03 behaviour exactly when no router is supplied', async () => {
    const ctx = await setup({ policies: ['free_only'], observedRemaining: 0 });
    // No gate: the legacy selector runs, finds a compatible harness, and dispatches it.
    await ctx.scheduler.execute(ctx.mission.id, ctx.task.id, { prompt: 'go' });
    expect(ctx.invoked.length).toBe(1);
  });
});
