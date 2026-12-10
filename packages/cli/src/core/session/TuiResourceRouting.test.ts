/**
 * EAM-P05 CP-01 — P04-D-02 reproduction.
 *
 * ## What is being tested, and why it is tested here
 *
 * FD-004 item 4: "every TUI-originated execution must pass the same authoritative resource-policy,
 * eligibility, ranking, reservation and execution boundaries as CLI and mission execution."
 *
 * The TUI executes through `runSession` → `SessionOrchestrator`, not through `HarnessScheduler`. So
 * the resource gate that protects mission dispatch protects nothing on this path. These tests assert
 * the *mechanism* — which adapter actually reached `createAdapter` — rather than asserting that some
 * mock was called, because a mocked router call proves only that a mock was called (§F.9).
 *
 * Written BEFORE the repair. They fail on the unfixed code; that failure is the reproduction of
 * P04-D-02 and is recorded in the CP-01 evidence.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const createAdapter = vi.fn();
const registryState = {
  agents: [
    { id: 'harness-free', name: 'Free', available: true, priority: 1, supportedModes: ['execution'], capabilities: { code: true }, provider: 'vendor-free' },
    { id: 'harness-paid', name: 'Paid', available: true, priority: 0, supportedModes: ['execution'], capabilities: { code: true }, provider: 'vendor-paid' },
  ],
};

vi.mock('../agents/AgentFactory.js', () => ({
  AgentFactory: {
    createAdapter: (id: string, opts: unknown) => createAdapter(id, opts),
    createBestAdapter: async () => createAdapter(registryState.agents[0].id, {}),
  },
}));

function fakeAdapter(id: string) {
  return {
    id,
    capabilities: { code: true },
    async execute() {
      return { success: true, output: 'done', files: [] };
    },
    async checkHealth() {
      return true;
    },
  };
}

const dispatched: string[] = [];

describe('CP-01 / P04-D-02 — TUI execution must not bypass the resource authority', () => {
  beforeEach(() => {
    dispatched.length = 0;
    createAdapter.mockReset();
    createAdapter.mockImplementation(async (id: string) => {
      dispatched.push(id);
      return fakeAdapter(id);
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('D-02a: refuses to execute when the resource policy admits no resource', async () => {
    const { runSession } = await import('../../tui/services/sessionBridge.js');

    const msgs: unknown[] = [];
    await runSession('do the thing', 'single', 'execution', {
      dispatch: (m) => msgs.push(m),
      getModel: () => ({ agents: new Map() }) as never,
      onLog: () => {},
      registry: {
        getAvailableAgents: () => registryState.agents,
        detect: async () => {},
        getAllAgents: () => registryState.agents,
      } as never,
      // Free Only, and the only free resource is exhausted. Nothing may run.
      resourceGate: {
        active: true,
        decide: () => ({
          harnessId: null,
          reason: 'no resource passed the resource policy: allowance exhausted',
          decision: null,
          preferenceOverridden: false,
        }),
      } as never,
    });

    // The mechanism assertion: no adapter was constructed, so no process could have started.
    expect(dispatched).toEqual([]);
  });

  it('D-02b: dispatches the harness the resource authority chose, not the registry favourite', async () => {
    const { runSession } = await import('../../tui/services/sessionBridge.js');

    await runSession('do the thing', 'single', 'execution', {
      dispatch: () => {},
      getModel: () => ({ agents: new Map() }) as never,
      onLog: () => {},
      registry: {
        getAvailableAgents: () => registryState.agents,
        detect: async () => {},
        getAllAgents: () => registryState.agents,
      } as never,
      resourceGate: {
        active: true,
        decide: () => ({
          harnessId: 'harness-free',
          reason: 'free_only admitted 1 resource',
          decision: null,
          preferenceOverridden: true,
        }),
      } as never,
    });

    // `harness-paid` outranks `harness-free` by priority, and Phase 03 routing would take it.
    // The resource authority said `harness-free`; that is the only acceptable answer.
    expect(dispatched).toContain('harness-free');
    expect(dispatched).not.toContain('harness-paid');
  });
});
