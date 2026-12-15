import { describe, it, expect } from 'vitest';
import { AgentRegistry } from './AgentRegistry.js';
import type { AgentDetectionConfig } from './AgentRegistry.js';
import type { RegisteredAgent } from './types.js';

/**
 * EAM-P04 CP-02 (P04-AC-013/-014, defect P04-D-05) — the A1 selection authority.
 *
 * `AgentRegistry.getBestAgent()` decides which harness runs on every path that goes through
 * `SessionOrchestrator` (paths P6–P9 in `RESOURCE-ARCHITECTURE-AUDIT.md`) and had no direct
 * test. These tests pin the behaviour that exists **today**, so that when Phase 04 inserts
 * resource eligibility in front of it, a change in selection order is a test failure rather
 * than a silent re-routing.
 *
 * None of this exercises a real harness: detectors are controlled fixtures (§C.1).
 */

function detector(overrides: Partial<AgentDetectionConfig> & { id: string }): AgentDetectionConfig {
  return {
    name: overrides.id,
    kind: 'cli',
    provider: overrides.id,
    capabilities: {
      codeGeneration: true, fileEditing: true, commandExecution: true, webResearch: false,
      longContext: false, local: true, cloud: false, multimodal: false,
    },
    supportedModes: ['communication', 'execution'],
    priority: 50,
    detect: async () => ({ available: true }),
    ...overrides,
  } as AgentDetectionConfig;
}

const unavailable: AgentDetectionConfig['detect'] = async () => ({ available: false, error: 'not installed' });

async function registryWith(configs: AgentDetectionConfig[]): Promise<AgentRegistry> {
  const registry = new AgentRegistry();
  for (const config of configs) registry.registerDetector(config);
  await registry.detect({ timeoutMs: 200 });
  return registry;
}

describe('CP-02 — AgentRegistry selection authority (A1)', () => {
  it('treats installation alone as availability', async () => {
    const registry = await registryWith([detector({ id: 'a' })]);
    expect(registry.getAvailableAgents()).toHaveLength(1);
    expect(registry.getBestAgent()?.id).toBe('a');
  });

  it('excludes an unavailable harness entirely', async () => {
    const registry = await registryWith([detector({ id: 'a', detect: unavailable }), detector({ id: 'b' })]);
    expect(registry.getAvailableAgents().map((a) => a.id)).toEqual(['b']);
    expect(registry.getBestAgent()?.id).toBe('b');
  });

  it('ranks by static priority ascending, not by any observation', async () => {
    const registry = await registryWith([
      detector({ id: 'expensive', priority: 20 }),
      detector({ id: 'cheap', priority: 90 }),
    ]);

    // "cheap" wins only because its static priority number is larger; the registry has no idea
    // what either one costs. This is the gap Phase 04 closes — pinned here so the replacement
    // is a deliberate change.
    expect(registry.getBestAgent()?.id).toBe('expensive');
  });

  it('breaks priority ties deterministically by registration order', async () => {
    const first = await registryWith([detector({ id: 'z' }), detector({ id: 'a' })]);
    const second = await registryWith([detector({ id: 'z' }), detector({ id: 'a' })]);

    expect(first.getBestAgent()?.id).toBe(second.getBestAgent()?.id);
    expect(first.getBestAgent()?.id).toBe('z');
  });

  it('honours preferId only when that harness is actually available', async () => {
    const registry = await registryWith([detector({ id: 'a', priority: 10 }), detector({ id: 'b', priority: 99 })]);

    expect(registry.getBestAgent(undefined, 'b')?.id).toBe('b');
    // A preference for an unavailable harness is ignored rather than forced — it must not be
    // able to resurrect something the detector rejected.
    expect(registry.getBestAgent(undefined, 'missing')?.id).toBe('a');
  });

  it('filters by mode before ranking', async () => {
    const registry = await registryWith([
      detector({ id: 'exec-only', priority: 1, supportedModes: ['execution'] }),
      detector({ id: 'comm-only', priority: 2, supportedModes: ['communication'] }),
    ]);

    expect(registry.getBestAgent('communication')?.id).toBe('comm-only');
    expect(registry.getBestAgent('execution')?.id).toBe('exec-only');
  });

  it('returns null rather than throwing when nothing is available', async () => {
    const registry = await registryWith([detector({ id: 'a', detect: unavailable })]);
    expect(registry.getBestAgent()).toBeNull();
    expect(registry.getAvailableAgents()).toEqual([]);
  });

  it('distinguishes "installed" from "has allowance" — the distinction P04-AC-047..049 requires', async () => {
    const registry = await registryWith([detector({ id: 'quota-dead' })]);
    const agent = registry.getBestAgent() as RegisteredAgent;

    // The registry says available. Whether it has allowance left is not representable here at
    // all — there is no field for it. Billing eligibility must remain a separate axis.
    expect(agent.status).toBe('available');
    expect(agent).not.toHaveProperty('billingEligibility');
    expect(agent).not.toHaveProperty('quotaRemaining');
  });

  it('clears state on refresh instead of accumulating stale entries', async () => {
    const registry = await registryWith([detector({ id: 'a' })]);
    expect(registry.getAvailableAgents()).toHaveLength(1);

    await registry.refresh();
    // refresh() clears then re-detects with the same detector, so one entry remains, not two.
    expect(registry.getAvailableAgents()).toHaveLength(1);
    expect(registry.getSnapshot()).toHaveLength(1);
  });

  it('coalesces a concurrent detect into one pass', async () => {
    let calls = 0;
    const registry = new AgentRegistry();
    registry.registerDetector(
      detector({
        id: 'a',
        detect: async () => {
          calls += 1;
          return { available: true };
        },
      }),
    );

    await Promise.all([registry.detect(), registry.detect(), registry.detect()]);
    expect(calls).toBe(1);
  });
});
