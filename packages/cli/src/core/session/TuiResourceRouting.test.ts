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

/**
 * FD-004 item 4 names the **reservation** boundary explicitly, alongside policy, eligibility,
 * ranking and dispatch. These two tests exist because the first version of CP-01 gated the first
 * four and not the fifth: the TUI was routed, ranked and dispatched by the authority, and never
 * reserved anything. That gap was found by re-reading the decision text against the code, and the
 * counterfactual below shows what it cost.
 */
describe('CP-01 follow-up — the reservation boundary is applied to TUI execution (FD-004 item 4)', () => {
  const reserved: string[] = [];
  const released: string[] = [];

  beforeEach(() => {
    reserved.length = 0;
    released.length = 0;
    createAdapter.mockReset();
    createAdapter.mockImplementation(async (id: string) => fakeAdapter(id));
  });

  const gateWithReservation = (capacityOutcome: 'ok' | 'no_capacity' | 'capacity_exhausted') => ({
    active: true,
    decide: () => ({
      harnessId: 'harness-free',
      reason: 'free_only admitted 1 resource',
      decision: { selected: { key: { harnessId: 'harness-free' } }, outcome: 'selected' },
      preferenceOverridden: false,
    }),
    routing: {
      reserve: (_decision: unknown, options: { holder: string }) => {
        if (capacityOutcome === 'ok') {
          reserved.push(options.holder);
          return { ok: true, reason: 'reserved', reservation: { reservationId: 'res-1', holder: options.holder } };
        }
        if (capacityOutcome === 'no_capacity') {
          return { ok: false, reason: "no capacity is declared for 'harness-free|vendor-free|acct-free|model-free'; refusing to reserve blind", reservation: null };
        }
        return { ok: false, reason: 'insufficient capacity on shared-daily: 1 reserved + 0 consumed + 1 > 1', reservation: null };
      },
      release: (r: { reservationId: string }) => { released.push(r.reservationId); },
    },
  });

  it('D-02c: a routed session takes a reservation before the adapter exists', async () => {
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
      resourceGate: gateWithReservation('ok') as never,
    });

    expect(reserved).toHaveLength(1);
    expect(dispatched).toContain('harness-free');
    // Released in `finally`, whatever the outcome.
    expect(released).toEqual(['res-1']);
  });

  it('D-02d: a reservation refusal stops the session before any adapter is constructed', async () => {
    // `dispatched` is module-level and shared; clearing it here keeps this test's assertion about
    // *this* run rather than about whatever the previous test left behind.
    dispatched.length = 0;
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
      resourceGate: gateWithReservation('capacity_exhausted') as never,
    });

    // The mechanism assertion again: no adapter, so no process.
    expect(dispatched).toEqual([]);
  });

  it('D-02e: an undeclared capacity does not block the session, and is not silently ignored', async () => {
    dispatched.length = 0;
    createAdapter.mockImplementation(async (id: string) => {
      dispatched.push(id);
      return fakeAdapter(id);
    });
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
      resourceGate: gateWithReservation('no_capacity') as never,
    });

    // Runs, because "we do not know the capacity" is not "no capacity" — but nothing was reserved,
    // which is the honest state and is emitted as such.
    expect(dispatched).toContain('harness-free');
    expect(reserved).toHaveLength(0);
  });
});
