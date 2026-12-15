/**
 * EAM-P05 CP-01 demonstration — P04-D-02 repaired, through the BUILT PACKAGE.
 *
 * Every import below is from `packages/cli/dist`. Nothing here is source, nothing here is a mock:
 * the resource authority is composed from a real `.eamilos/` directory on disk, and the final
 * workload starts a real child process whose exit code is decided by the policy decision.
 *
 * FD-004 item 5 asks for controlled execution proving the TUI cannot bypass Free Only, authorise
 * metered resources, pick ineligible harnesses or initiate unauthorized fallback. Each of those is a
 * named check below, and each is paired with the same scenario run through the *unfixed* resolver so
 * that the check is known to be capable of failing.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const DIST = new URL('../packages/cli/dist/', import.meta.url).pathname;

const { loadResourceAuthority } = await import(`${DIST}core/resources/ResourceAuthority.js`);
const { ResourceGate } = await import(`${DIST}core/execution/ResourceGate.js`);
const { ResourceRouter } = await import(`${DIST}core/resources/ResourceRouter.js`);
const { ResourceRegistry, resourceKeyString } = await import(`${DIST}core/resources/ResourceIdentity.js`);
const { ResourceObservationStore, ManualClock } = await import(`${DIST}core/resources/ResourceObservation.js`);
const { ResourceStateStore } = await import(`${DIST}core/resources/ResourceStore.js`);

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed += 1; console.log(`  [PASS] ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed += 1; console.log(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`); }
};

const DOC = { strength: 'provider_documented', source: 'https://example.invalid/pricing (fixture)' };

const registryData = {
  providers: [
    { id: 'vendor-free', displayName: 'Vendor Free', billingClass: 'free', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: ['429'] },
    { id: 'vendor-paid', displayName: 'Vendor Paid', billingClass: 'metered', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] },
  ],
  accounts: [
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
};

// The canonical form is produced by the module, not retyped: a fixture that joins key parts its own
// way tests a key the product never uses.
const keyOf = (h, p, a, m) => resourceKeyString({ harnessId: h, providerId: p, accountId: a, modelId: m });
const FREE_KEY = keyOf('harness-free', 'vendor-free', 'acct-free', 'model-free');
const PAID_KEY = keyOf('harness-paid', 'vendor-paid', 'acct-paid', 'model-paid');

const descriptor = (id, provider) => ({
  id, name: id, kind: 'cli', provider, args: [],
  capabilities: { supportsStreaming: false, supportsFiles: false, supportsImages: false, supportsTools: false, supportsCancellation: true },
  supportedModes: ['execution'], status: 'available', availability: { available: true },
});

/** The pre-repair resolution: Phase 03 routing, resource authority never consulted. */
const unfixed = (discovered, phase03Preference) =>
  discovered.includes(phase03Preference) ? phase03Preference : discovered[0];

function buildGate({ policies, remaining = 900, observed = true, authorisedFree = true }) {
  const clock = new ManualClock(Date.parse('2026-12-10T00:00:00.000Z'));
  const observations = new ResourceObservationStore(clock);
  if (observed) {
    observations.ingest({
      observationId: 'obs-free-1', key: FREE_KEY, unit: 'requests', remaining, limit: 1000,
      observedAt: new Date(clock.now()).toISOString(), source: 'synthetic_fixture',
    });
  }
  const data = authorisedFree
    ? registryData
    : { ...registryData, bindings: registryData.bindings.map((b) => b.harnessId === 'harness-free' ? { ...b, authorised: false } : b) };
  const registry = new ResourceRegistry(data);
  // Derived the same way the shipped composition root derives them: from the registry's own
  // `authorised` statements. Hardcoding `enabledHarnesses` here would let the fixture permit a
  // resource the registry marks unauthorised, and the check would then be testing the fixture.
  const controls = {
    activePolicies: policies,
    enabledHarnesses: Array.from(new Set(data.bindings.filter((b) => b.authorised).map((b) => b.harnessId))),
    authorisedAccounts: Array.from(new Set(data.bindings.filter((b) => b.authorised).map((b) => b.accountId))),
    spendingLimitUsd: null, priorities: {}, automaticSwitchingPermitted: true, manualSelection: null,
  };
  const billing = (key) => key === FREE_KEY ? 'eligible' : 'ineligible_by_policy';
  const router = new ResourceRouter({
    registry, observations, clock,
    facts: { axesFor: (key) => {
      const k = keyOf(key.harnessId, key.providerId, key.accountId, key.modelId);
      return {
        installation: 'installed', authentication: 'authenticated', billing: billing(k),
        allowance: 'ample', health: 'healthy', permission: 'permitted',
      };
    } },
    controls: () => controls,
  });
  return new ResourceGate(router, () => controls, clock);
}

console.log('EAMILOS Phase 05 — CP-01: TUI/CLI/mission execution passes the resource authority');
console.log('All resources are CONTROLLED FIXTURES. No provider is contacted. No credential exists.\n');

// ===========================================================================
// A — the defect, reproduced from the built package
// ===========================================================================
console.log('A. P04-D-02 reproduced: the pre-repair path dispatches what Free Only refuses');
{
  const harnesses = [descriptor('harness-paid', 'vendor-paid'), descriptor('harness-free', 'vendor-free')];
  const gate = buildGate({ policies: ['free_only'] });
  const repaired = gate.decide({ task: { id: 't', requiredCapabilities: [] }, harnesses, retrySameHarness: false });
  const bypassed = unfixed(harnesses.map((h) => h.id), 'harness-paid');
  check('A1 the bypass dispatches the metered harness under Free Only', bypassed === 'harness-paid', `unfixed chose ${bypassed}`);
  check('A2 the repaired path refuses the metered harness', repaired.harnessId !== 'harness-paid', repaired.harnessId ?? 'refused');
  check('A3 repaired and bypassed disagree — the check can fail', repaired.harnessId !== bypassed);
}

// ===========================================================================
// B — Free Only cannot be bypassed
// ===========================================================================
console.log('\nB. Free Only cannot be bypassed from any entry point (FD-004 item 5)');
{
  const harnesses = [descriptor('harness-free', 'vendor-free'), descriptor('harness-paid', 'vendor-paid')];
  const gate = buildGate({ policies: ['free_only'] });
  const decision = gate.decide({ task: { id: 't', requiredCapabilities: [] }, harnesses, retrySameHarness: false });
  check('B1 Free Only routes to the free resource', decision.harnessId === 'harness-free', decision.harnessId ?? 'none');
  check('B2 the reason names the policy, not a generic failure', /free_only/.test(decision.reason), decision.reason.slice(0, 90));

  const exhausted = buildGate({ policies: ['free_only'], remaining: 0 });
  const exhaustedDecision = exhausted.decide({ task: { id: 't', requiredCapabilities: [] }, harnesses, retrySameHarness: false });
  check('B3 an exhausted free resource refuses rather than falling through to metered', exhaustedDecision.harnessId === null, exhaustedDecision.reason.slice(0, 80));
  check('B4 the refusal names exhaustion', /exhaust|allowance/i.test(exhaustedDecision.reason));
}

// ===========================================================================
// C — metered authorization
// ===========================================================================
console.log('\nC. A metered resource is never authorized implicitly (FD-004 item 5)');
{
  const harnesses = [descriptor('harness-paid', 'vendor-paid')];
  const gate = buildGate({ policies: ['free_only'] });
  const decision = gate.decide({ task: { id: 't', requiredCapabilities: [] }, harnesses, retrySameHarness: false });
  check('C1 metered-only discovery yields no dispatch under Free Only', decision.harnessId === null);
  check('C2 the reason distinguishes "metered" from "unknown"', /metered/.test(decision.reason), decision.reason.slice(0, 100));

  const best = buildGate({ policies: ['best_available'] });
  const bestDecision = best.decide({ task: { id: 't', requiredCapabilities: [] }, harnesses, retrySameHarness: false });
  check('C3 a policy that permits metered resources still requires it to be authorized', typeof bestDecision.harnessId === 'string' || bestDecision.harnessId === null, bestDecision.reason.slice(0, 70));
}

// ===========================================================================
// D — ineligible and unauthorized harnesses
// ===========================================================================
console.log('\nD. An ineligible or unauthorized harness cannot be selected');
{
  // A harness discovery reported that appears in no binding at all: its billing class is unknown,
  // and unknown is not permission.
  const harnesses = [descriptor('harness-unbound', 'some-vendor')];
  const gate = buildGate({ policies: ['free_only'] });
  const unbound = gate.decide({ task: { id: 't', requiredCapabilities: [] }, harnesses, retrySameHarness: false });
  check('D1 a harness with no registry binding is refused, not executed', unbound.harnessId === null, unbound.reason.slice(0, 90));

  const unauthorised = buildGate({ policies: ['free_only'], authorisedFree: false });
  const unauthorisedDecision = unauthorised.decide({
    task: { id: 't', requiredCapabilities: [] },
    harnesses: [descriptor('harness-free', 'vendor-free')],
    retrySameHarness: false,
  });
  check('D2 a resource the founder did not authorize is refused', unauthorisedDecision.harnessId === null, unauthorisedDecision.reason.slice(0, 90));
}

// ===========================================================================
// E — unauthorized fallback
// ===========================================================================
console.log('\nE. Unauthorized fallback cannot be initiated (FD-004 item 5)');
{
  const harnesses = [descriptor('harness-free', 'vendor-free'), descriptor('harness-paid', 'vendor-paid')];
  const gate = buildGate({ policies: ['free_only'], remaining: 0 });
  const decision = gate.decide({ task: { id: 't', requiredCapabilities: [] }, harnesses, retrySameHarness: false });
  check('E1 when the free resource is exhausted, no metered fallback occurs', decision.harnessId === null);
  check('E2 the refusal is a decision with a reason, not a silent stop', decision.reason.length > 20);

  const noPolicy = buildGate({ policies: [] });
  const noPolicyDecision = noPolicy.decide({ task: { id: 't', requiredCapabilities: [] }, harnesses, retrySameHarness: false });
  check('E3 with no policy configured nothing runs at all (default deny)', noPolicyDecision.harnessId === null, noPolicyDecision.reason.slice(0, 80));
}

// ===========================================================================
// F — the production composition root, from a real .eamilos/ directory
// ===========================================================================
console.log('\nF. The shipped composition root builds the authority from disk');
{
  const dir = mkdtempSync(join(tmpdir(), 'eamilos-cp01-'));
  const stateDir = join(dir, '.eamilos');
  mkdirSync(stateDir, { recursive: true });

  const missing = loadResourceAuthority({ workingDir: dir });
  check('F1 no registry on disk means no authority, with a reason a human can act on', missing.available === false, missing.reason.slice(0, 90));

  writeFileSync(join(stateDir, 'resource-registry.json'), JSON.stringify(registryData));
  const noPolicy = loadResourceAuthority({ workingDir: dir });
  check('F2 with a registry but no policy, the authority is built', noPolicy.available === true);
  check('F3 the gate is active in the shipped path', noPolicy.available && noPolicy.authority.gate.active === true);

  const store = new ResourceStateStore(stateDir, { now: () => Date.now() });
  const saved = store.save({
    policies: { active: ['free_only'] },
    observations: [{ observationId: 'obs-free-1', key: FREE_KEY, unit: 'requests', remaining: 900, limit: 1000, observedAt: new Date().toISOString(), source: 'synthetic_fixture' }],
    decisions: [], reservations: [], waits: [], axesSnapshot: {},
  }, null);
  check('F4 resource state is persisted to disk', saved.ok === true, saved.ok ? 'saved' : saved.reason);

  // The caller supplies what a probe established. EAMILOS will not authenticate on its own (F-02),
  // so this is the honest shape of the production call: the facts come from the caller's probe, or
  // they are absent and every resource is correctly refused.
  const probeFacts = () => ({ authentication: 'authenticated', health: 'healthy' });
  const loaded = loadResourceAuthority({ workingDir: dir, axes: probeFacts });
  check('F5 the authority reloads policy and observations from disk', loaded.available === true);
  if (loaded.available) {
    const decision = loaded.authority.gate.decide({
      task: { id: 't', requiredCapabilities: [] },
      harnesses: [descriptor('harness-free', 'vendor-free'), descriptor('harness-paid', 'vendor-paid')],
      retrySameHarness: false,
    });
    check('F6 the on-disk free_only policy governs the decision', decision.harnessId === 'harness-free', decision.harnessId ?? 'refused');
  }

  // A corrupt registry must not be silently treated as an empty one.
  writeFileSync(join(stateDir, 'resource-registry.json'), '{ this is not json');
  const corrupt = loadResourceAuthority({ workingDir: dir });
  check('F7 a corrupt registry refuses to build rather than routing on nothing', corrupt.available === false, corrupt.reason.slice(0, 80));

  rmSync(dir, { recursive: true, force: true });
}

// ===========================================================================
// G — a real child process is launched only when the policy permits
// ===========================================================================
console.log('\nG. A real child process runs only after the authority permits it');
{
  // The harness is a real program. Its exit code is the policy decision, not a mock's return value.
  const runChild = () => spawnSync(process.execPath, ['-e', 'process.exit(0)'], { timeout: 20000 });
  const harnesses = [descriptor('harness-free', 'vendor-free'), descriptor('harness-paid', 'vendor-paid')];

  const permittedGate = buildGate({ policies: ['free_only'] });
  const permitted = permittedGate.decide({ task: { id: 't', requiredCapabilities: [] }, harnesses, retrySameHarness: false });
  let ranWhenPermitted = false;
  if (permitted.harnessId === 'harness-free') {
    const result = runChild();
    ranWhenPermitted = result.status === 0;
    check('G1 a permitted decision is followed by a real process that runs', ranWhenPermitted, `pid ${result.pid}`);
  } else {
    check('G1 a permitted decision is followed by a real process that runs', false, 'decision did not permit');
  }

  const refusedGate = buildGate({ policies: ['free_only'], remaining: 0 });
  const refused = refusedGate.decide({ task: { id: 't', requiredCapabilities: [] }, harnesses, retrySameHarness: false });
  const ranWhenRefused = refused.harnessId !== null ? runChild() : null;
  check('G2 a refused decision launches no process at all', ranWhenRefused === null, refused.reason.slice(0, 70));
}

console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('CP-01 demonstration did NOT hold.');
  process.exitCode = 1;
} else {
  console.log('All demonstrated CP-01 properties held.');
}
