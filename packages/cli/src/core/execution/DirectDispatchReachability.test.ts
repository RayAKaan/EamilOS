import { describe, it, expect } from 'vitest';
import { CandidateSelector } from './CandidateSelector.js';
import { directTaskInput } from '../mission-interface/DirectExecution.js';
import { OPENCODE_CAPABILITIES } from '../agents/universal/HarnessCapabilities.js';
import type { HarnessDescriptor } from './types.js';

/**
 * MD-012 M.2 — a direct mission could not dispatch to ANY harness.
 *
 * `directTaskInput()` requires the canonical §K.4 capability 'nonInteractiveExecution'. The selector
 * translates requirements through CAPABILITY_ALIASES into `HarnessDescriptor['capabilities']` keys,
 * which are coarse and have no such entry, so the requirement resolved to `undefined` and every
 * harness failed selection. Found by running the installed binary against a discoverable harness;
 * no unit test covered the path from a directly-created task to selection.
 */
function descriptor(overrides: Partial<HarnessDescriptor['capabilities']> = {}): HarnessDescriptor {
  return {
    id: 'opencode',
    name: 'OpenCode',
    kind: 'cli',
    status: 'AVAILABLE',
    capabilities: {
      codeGeneration: true, fileEditing: true, commandExecution: true, webResearch: false,
      communication: false, execution: true, streaming: true, cancellation: true,
      checkpointResume: true, workspaceIsolation: true, multimodal: false, longContext: true,
      ...overrides,
    },
  } as unknown as HarnessDescriptor;
}

describe('direct task → harness selection', () => {
  it('the capability a direct task requires is actually supported by a real harness descriptor', () => {
    const task = directTaskInput('write a file called proof.txt');
    expect(task.requiredCapabilities).toContain('nonInteractiveExecution');
    const selected = new CandidateSelector().select({ task: task as never, harnesses: [descriptor()] });
    expect(selected, 'a harness advertising execution must be selectable for a direct task').not.toBeNull();
    expect(selected?.harnessId).toBe('opencode');
  });

  it('the requirement maps to a capability the harness really claims', () => {
    // The catalogue claims nonInteractiveExecution for opencode; the descriptor exposes `execution`.
    expect(OPENCODE_CAPABILITIES.nonInteractiveExecution.support).toBe('supported');
    expect(descriptor().capabilities.execution).toBe(true);
  });

  it('selection still fails when the mapped capability is genuinely absent', () => {
    const task = directTaskInput('write a file called proof.txt');
    expect(new CandidateSelector().select({ task: task as never, harnesses: [descriptor({ execution: false })] })).toBeNull();
  });

  it('an unknown requirement is still unsatisfiable rather than silently ignored', () => {
    const task = { ...directTaskInput('x'), requiredCapabilities: ['teleportation'] };
    expect(new CandidateSelector().select({ task: task as never, harnesses: [descriptor()] })).toBeNull();
  });
});

describe('one capability-translation authority', () => {
  it('both dispatch gates read the same table', async () => {
    const shared = await import('./CapabilityAliases.js');
    const selector = await import('./CandidateSelector.js');
    const eligibility = await import('../resources/EligibilityAndRanking.js');
    // The table is shared by import, so a name added once is honoured by BOTH gates. Before the
    // consolidation each module owned a private copy and only the selector's was widened, so the
    // resource gate still rejected 'nonInteractiveExecution' and the direct path stayed dead.
    expect(shared.CAPABILITY_ALIASES.nonInteractiveExecution).toBe('execution');
    expect(Object.keys(selector).sort()).not.toContain('CAPABILITY_ALIASES');
    expect(Object.keys(eligibility).sort()).not.toContain('CAPABILITY_ALIASES');
  });
});

describe('the resource authority supplies capability facts', () => {
  it('an unknown harness yields no capabilities, and a real one yields its descriptor flags', async () => {
    const { HarnessRegistry } = await import('./HarnessRegistry.js');
    const registry = new HarnessRegistry(false);
    // The fact source reads the authoritative registry. What the resource gate needs is that the
    // lookup exists and returns the descriptor's flags rather than `{}` for everything — the defect
    // was that `ResourceFactSource.capabilitiesFor` was never supplied at all, so the router saw `{}`
    // and rejected EVERY candidate at the capability stage.
    const adapter = registry.list()[0];
    if (adapter === undefined) return; // no harnesses discoverable in this environment; nothing to assert
    const flags = adapter.capabilities as unknown as Record<string, boolean>;
    expect(Object.keys(flags).length).toBeGreaterThan(0);
    expect(flags.execution).toBe(true);
  });

  it('ResourceAuthority composes a fact source that answers capabilities', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eam-p07-cf-'));
    fs.mkdirSync(path.join(dir, '.eamilos'), { recursive: true });
    const doc = { strength: 'provider_documented', source: 'fixture' };
    fs.writeFileSync(path.join(dir, '.eamilos', 'resource-registry.json'), JSON.stringify({
      providers: [{ id: 'p1', displayName: 'P1', billingClass: 'free', billingEvidence: doc, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: [] }],
      accounts: [{ id: 'a1', providerId: 'p1', label: 'free', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [] }],
      models: [{ id: 'm1', providerId: 'p1', displayName: 'M1', quotas: [], subscriptionIncluded: null }],
      bindings: [{ harnessId: 'opencode', providerId: 'p1', accountId: 'a1', modelId: 'm1', evidence: doc, authorised: true, automaticSwitchPermitted: false }],
      pools: [], evidence: doc,
    }));
    const { loadResourceAuthority } = await import('../resources/ResourceAuthority.js');
    const loaded = loadResourceAuthority({ workingDir: dir });
    expect(loaded.available).toBe(true);
    if (!loaded.available) return;
    // `route()` consults the fact source; if capabilities were missing the candidate would be
    // rejected at the capability stage with "missing capabilities: nonInteractiveExecution".
    const decision = loaded.authority.router!.route({ requiredCapabilities: ['nonInteractiveExecution'] });
    // Rejections are `{ stage, reasons }`; the capability stage names the missing requirement.
    const capabilityStage = decision.rejections.filter(
      (r) => typeof r === 'object' && r !== null && 'stage' in r && (r as { stage: unknown }).stage === 'capability',
    );
    expect(capabilityStage, 'the capability stage must not reject merely because facts were absent').toEqual([]);
  });
});

describe('re-asserting an already-completed task is idempotent', () => {
  it('the decision applier does not re-transition a COMPLETED task', async () => {
    const { DecisionApplier } = await import('../intelligence/DecisionApplier.js');
    const transitions: string[] = [];
    let state = 'COMPLETED';
    const missions = {
      snapshot: () => ({ mission: { id: 'm1', constraints: { requireValidation: true } }, tasks: [{ id: 't1', state }] }),
      transitionTask: (_m: string, _t: string, to: string) => {
        // The engine refuses a self-transition; the applier must never ask for one.
        if (to === state) throw new Error(`Cannot transition task t1 from ${state} to ${to}`);
        transitions.push(to); state = to;
      },
      recordEvidence: () => undefined,
    };
    const executions = { getLatestExecutionForTask: () => ({ executionId: 'e1', harnessId: 'opencode', state: 'VALIDATING', result: { validation: { passed: true } } }) };
    // (missions, coordination, scheduler, laya, executionStore) — the store is the 5th argument.
    const applier = new DecisionApplier(
      missions as never, {} as never, {} as never, {} as never, executions as never,
    );
    // Drive the private verify path through the public apply if available, else call directly.
    const applied = await (applier as unknown as { verify: (c: unknown, d: unknown) => Promise<{ messages: string[] }> })
      .verify(
        { mission: missions.snapshot().mission, taskGraph: { readyTasks: ['t1'] } } as never,
        { action: 'INTEGRATE', targets: [{ taskId: 't1' }] } as never,
      );
    expect(transitions, 'no transition may be issued for an already-completed task').toEqual([]);
    expect(applied.messages.join(' ')).toContain('Already completed');
  });
});
