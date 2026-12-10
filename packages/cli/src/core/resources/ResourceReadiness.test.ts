/**
 * EAM-P05 CP-02 — P05-D-01 closure criteria (FD-005).
 *
 * The defect: a correctly-configured installation routed nothing, because nothing established
 * authentication. The temptation in fixing it is to make routing succeed by assuming. These tests
 * exist to make that specific temptation fail.
 *
 * The key case is `authenticated: 'unknown'`. It must **refuse**. An agent whose health check did not
 * run and an agent whose check ran and found nothing are different facts, and only the second is
 * evidence of absence. Treating both as "probably fine" is how a fail-closed system becomes a
 * fail-open one while every test still passes.
 */
import { describe, it, expect } from 'vitest';
import { projectReadiness, readinessAxes, type HarnessDiscoverySignal } from './ResourceReadiness.js';
import { loadResourceAuthority } from './ResourceAuthority.js';
import { ResourceRegistry, resourceKeyString, asHarnessId, asProviderId, asAccountId, asModelId } from './ResourceIdentity.js';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const DOC = { strength: 'provider_documented', source: 'https://example.invalid/pricing (fixture)' };
const KEY = { harnessId: asHarnessId('harness-free'), providerId: asProviderId('vendor-free'), accountId: asAccountId('acct-free'), modelId: asModelId('model-free') };

const signal = (over: Partial<HarnessDiscoverySignal> = {}): HarnessDiscoverySignal => ({
  harnessId: 'harness-free',
  installed: true,
  authenticated: true,
  ready: true,
  ...over,
});

const registryData = {
  providers: [{ id: 'vendor-free', displayName: 'VF', billingClass: 'free', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: ['429'] }],
  accounts: [{ id: 'acct-free', providerId: 'vendor-free', label: 'f', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [{ unit: 'requests', window: 'per_day', limit: 1000, onExhaustion: 'blocks', evidence: DOC }] }],
  models: [{ id: 'model-free', providerId: 'vendor-free', displayName: 'F', quotas: [], subscriptionIncluded: null }],
  bindings: [{ harnessId: 'harness-free', providerId: 'vendor-free', accountId: 'acct-free', modelId: 'model-free', evidence: DOC, authorised: true, automaticSwitchPermitted: true }],
  pools: [],
  evidence: DOC,
};

describe('CP-02 / P05-D-01 — readiness from discovery, never from assumption', () => {
  it('P05D01-a: authenticated true projects to the authenticated axis', () => {
    const axes = projectReadiness([signal()]).axesFor(KEY);
    expect(axes?.authentication).toBe('authenticated');
    expect(axes?.installation).toBe('installed');
    expect(axes?.health).toBe('healthy');
  });

  it('P05D01-b: authenticated false projects to not_authenticated, and says why', () => {
    const projection = projectReadiness([
      signal({ authenticated: false, ready: false, checks: { authentication: { ok: false, detail: 'credential environment not set' } } }),
    ]);
    expect(projection.axesFor(KEY)?.authentication).toBe('not_authenticated');
    // Health is NOT set to failing: that would make the gate report "recent attempts failed
    // repeatedly" to someone who has simply never configured a credential.
    expect(projection.axesFor(KEY)?.health).toBe('degraded');
    expect(projection.describe('harness-free')).toMatch(/authentication missing/);
    expect(projection.describe('harness-free')).toMatch(/credential environment not set/);
  });

  it('P05D01-c: authenticated unknown stays not_probed — an unchecked harness is not a permitted one', () => {
    const axes = projectReadiness([signal({ authenticated: 'unknown', ready: false })]).axesFor(KEY);
    expect(axes?.authentication).toBe('not_probed');
    expect(axes?.health).toBe('degraded');
  });

  it('P05D01-d: a harness absent from discovery yields no facts at all', () => {
    const projection = projectReadiness([]);
    expect(projection.axesFor(KEY)).toBeUndefined();
    expect(projection.describe('harness-free')).toMatch(/reported nothing/);
  });

  it('P05D01-e: not installed is failing, regardless of what authentication says', () => {
    const axes = projectReadiness([signal({ installed: false, authenticated: true, ready: false })]).axesFor(KEY);
    expect(axes?.installation).toBe('not_installed');
    // Not installed IS a health fact — there is nothing to be healthy.
    expect(axes?.health).toBe('failing');
  });

  it('P05D01-f: a probe fact wins over a discovery fact, because it came from a direct look', () => {
    const axes = readinessAxes([signal({ authenticated: 'unknown', ready: false })], {
      probe: () => ({ authentication: 'authenticated' }),
    })(KEY);
    expect(axes?.authentication).toBe('authenticated');
  });
});

describe('CP-02 / P05-D-01 — closure criteria through the composition root', () => {
  function withStateDir(fn: (dir: string) => void) {
    const dir = mkdtempSync(join(tmpdir(), 'p05d01-'));
    const stateDir = join(dir, '.eamilos');
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, 'resource-registry.json'), JSON.stringify(registryData));
    // An observed allowance, so Free Only has something to spend against. Authentication is the
    // variable under test, not allowance.
    writeFileSync(join(stateDir, 'resource-state.json'), JSON.stringify({
      version: 1, revision: 1, updatedAt: new Date().toISOString(),
      policies: { active: ['free_only'] },
      observations: [{ observationId: 'o1', key: resourceKeyString(KEY), unit: 'requests', remaining: 900, limit: 1000, observedAt: new Date().toISOString(), source: 'synthetic_fixture' }],
      decisions: [], reservations: [], waits: [], axesSnapshot: {},
    }));
    try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  const routeWith = (dir: string, discovery: HarnessDiscoverySignal[]) => {
    const result = loadResourceAuthority({ workingDir: dir, discovery });
    if (!result.available) return { available: false as const, reason: result.reason };
    const decision = result.authority.router.route({ requiredCapabilities: [] });
    return { available: true as const, harnessId: decision.selected?.key.harnessId ?? null, reason: decision.rejections.join('; ') };
  };

  it('P05D01-g: a fresh installation with one authenticated harness routes to it with NO injected fixture facts', () => {
    withStateDir((dir) => {
      const outcome = routeWith(dir, [signal()]);
      expect(outcome.available).toBe(true);
      expect(outcome.harnessId).toBe('harness-free');
    });
  });

  it('P05D01-h: the same installation with authentication unknown routes nothing', () => {
    withStateDir((dir) => {
      const outcome = routeWith(dir, [signal({ authenticated: 'unknown', ready: false })]);
      expect(outcome.harnessId).toBeNull();
      expect(outcome.available && outcome.reason).toMatch(/authentication/i);
    });
  });

  it('P05D01-i: COUNTERFACTUAL — remove the discovery signal and the route must disappear', () => {
    withStateDir((dir) => {
      const withDiscovery = routeWith(dir, [signal()]);
      const withoutDiscovery = routeWith(dir, []);
      // Both halves matter: the route exists when discovery says so, and vanishes when it does not.
      expect(withDiscovery.harnessId).toBe('harness-free');
      expect(withoutDiscovery.harnessId).toBeNull();
    });
  });

  it('P05D01-j: a reported authentication failure refuses, and the refusal names authentication', () => {
    withStateDir((dir) => {
      const outcome = routeWith(dir, [signal({ authenticated: false, ready: false })]);
      expect(outcome.harnessId).toBeNull();
      expect(outcome.available && outcome.reason).toMatch(/authentication/i);
    });
  });

  it('P05D01-k: fail-closed survives — no policy configured still routes nothing even when authenticated', () => {
    withStateDir((dir) => {
      rmSync(join(dir, '.eamilos', 'resource-state.json'));
      const outcome = routeWith(dir, [signal()]);
      expect(outcome.available).toBe(true);
      expect(outcome.harnessId).toBeNull();
    });
  });
});

describe('CP-02 — the readiness projection agrees with the router on billing, so nothing is invented', () => {
  it('provisions only axes the projection is entitled to answer', () => {
    const axes = projectReadiness([signal()]).axesFor(KEY) ?? {};
    // allowance and billing are NOT projected: the observation store and the registry answer those,
    // and answering them twice is how two components come to disagree about the same allowance.
    expect(axes).not.toHaveProperty('allowance');
    expect(axes).not.toHaveProperty('billing');
    expect(Object.keys(axes).sort()).toEqual(['authentication', 'health', 'installation']);
  });

  it('a registry with no bindings yields no routeable candidates — readiness cannot manufacture one', () => {
    // Correcting an over-confident assertion: `ResourceRegistry` does not reject a registry merely for
    // omitting `evidence` (it validates binding integrity, not provenance strength — that is the
    // policy's job, and Free Only applies it per-candidate). What matters here is narrower and
    // checkable: with no binding, there is nothing to route, so discovery cannot conjure one.
    const empty = new ResourceRegistry({ providers: [], accounts: [], models: [], bindings: [], pools: [], evidence: DOC } as never);
    expect(empty.allKeys()).toEqual([]);
  });
});
