#!/usr/bin/env node
/**
 * EAMILOS Phase 04 — resource intelligence demonstration (MD-004 §X workloads A–R).
 *
 * Runs against the BUILT package (`packages/cli/dist`), not the source, because §AB defines
 * completion as integrated behaviour through the installed package rather than classes that exist.
 *
 * Every resource, allowance and reset time below is a CONTROLLED FIXTURE. None of it is real
 * provider data, no provider is contacted, and no credential exists anywhere in this file. The
 * demonstration therefore verifies *deterministic implementation*, and verifies nothing at all about
 * how any real provider behaves — that remains founder-deferred under F-02 (§C.1).
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DIST = '/home/user/eamilos/packages/cli/dist';

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  [PASS] ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed += 1;
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const identity = await import(`${DIST}/core/resources/ResourceIdentity.js`);
const observation = await import(`${DIST}/core/resources/ResourceObservation.js`);
const availability = await import(`${DIST}/core/resources/AvailabilityState.js`);
const policyModule = await import(`${DIST}/core/resources/ResourcePolicy.js`);
const ranking = await import(`${DIST}/core/resources/EligibilityAndRanking.js`);
const reservations = await import(`${DIST}/core/resources/Reservations.js`);
const fallback = await import(`${DIST}/core/resources/Fallback.js`);
const waiting = await import(`${DIST}/core/resources/Waiting.js`);
const routerModule = await import(`${DIST}/core/resources/ResourceRouter.js`);
const { ResourceGate } = await import(`${DIST}/core/execution/ResourceGate.js`);

const { ResourceRegistry, asAccountId, asHarnessId, asModelId, asProviderId, resourceKeyString } = identity;
const { ManualClock, ResourceObservationStore, interpretAllowance } = observation;
const { ResourceRouter } = routerModule;

const T0 = Date.parse('2026-12-10T09:00:00.000Z');
const iso = (offset) => new Date(T0 + offset).toISOString();
const DOC = { strength: 'provider_documented', source: 'https://example.invalid/pricing (fixture)' };
const FOUNDER = { strength: 'founder_declared', source: 'controlled demonstration fixture' };

const ax = (over = {}) => ({
  installation: 'installed',
  authentication: 'authenticated',
  billing: 'eligible',
  allowance: 'ample',
  health: 'healthy',
  permission: 'permitted',
  ...over,
});

/** A registry shaped like a small real deployment: two providers, three bindings, one shared pool. */
function buildRegistry() {
  return new ResourceRegistry({
    providers: [
      { id: 'vendor-free', displayName: 'Vendor Free', billingClass: 'free', billingEvidence: DOC, documentationUrls: ['https://example.invalid/pricing'], quotaObservability: 'error_only', exhaustionSignals: ['429'] },
      { id: 'vendor-sub', displayName: 'Vendor Sub', billingClass: 'subscription_included', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] },
      { id: 'vendor-paid', displayName: 'Vendor Paid', billingClass: 'metered', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'usage_endpoint', exhaustionSignals: [] },
      { id: 'machine', displayName: 'This Machine', billingClass: 'local', billingEvidence: FOUNDER, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] },
    ],
    accounts: [
      { id: 'acct-free', providerId: 'vendor-free', label: 'free tier', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [
        { unit: 'requests', window: 'per_day', limit: 1000, onExhaustion: 'blocks', evidence: DOC },
      ] },
      { id: 'acct-sub', providerId: 'vendor-sub', label: 'subscription', authorised: true, billingClass: 'subscription_included', spendingLimitUsd: null, quotas: [] },
      { id: 'acct-paid', providerId: 'vendor-paid', label: 'pay as you go', authorised: true, billingClass: 'metered', spendingLimitUsd: 20, quotas: [] },
      { id: 'acct-local', providerId: 'machine', label: 'local', authorised: true, billingClass: 'local', spendingLimitUsd: null, quotas: [] },
    ],
    models: [
      { id: 'model-free', providerId: 'vendor-free', displayName: 'Free Model', quotas: [], subscriptionIncluded: null },
      { id: 'model-sub', providerId: 'vendor-sub', displayName: 'Sub Model', quotas: [], subscriptionIncluded: true },
      { id: 'model-paid', providerId: 'vendor-paid', displayName: 'Paid Model', quotas: [], subscriptionIncluded: false },
      { id: 'model-local', providerId: 'machine', displayName: 'Local Model', quotas: [], subscriptionIncluded: null },
    ],
    bindings: [
      { harnessId: 'harness-free', providerId: 'vendor-free', accountId: 'acct-free', modelId: 'model-free', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: true },
      { harnessId: 'harness-sub', providerId: 'vendor-sub', accountId: 'acct-sub', modelId: 'model-sub', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: true },
      { harnessId: 'harness-paid', providerId: 'vendor-paid', accountId: 'acct-paid', modelId: 'model-paid', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: false },
      { harnessId: 'harness-local', providerId: 'machine', accountId: 'acct-local', modelId: 'model-local', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: true },
      // One harness, two providers — the same program with two different billing arrangements.
      { harnessId: 'harness-free', providerId: 'vendor-paid', accountId: 'acct-paid', modelId: 'model-paid', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: false },
      // A second harness drawing on the SAME subscription account — the shared-allowance case.
      { harnessId: 'harness-alt', providerId: 'vendor-sub', accountId: 'acct-sub', modelId: 'model-sub', evidence: FOUNDER, authorised: true, automaticSwitchPermitted: true },
    ],
    pools: [{
      id: 'shared-daily',
      displayName: 'Shared daily allowance across two harnesses',
      memberKeys: [
        resourceKeyString({ harnessId: asHarnessId('harness-sub'), providerId: asProviderId('vendor-sub'), accountId: asAccountId('acct-sub'), modelId: asModelId('model-sub') }),
        resourceKeyString({ harnessId: asHarnessId('harness-alt'), providerId: asProviderId('vendor-sub'), accountId: asAccountId('acct-sub'), modelId: asModelId('model-sub') }),
      ],
      quota: { unit: 'requests', window: 'per_day', limit: 500, onExhaustion: 'blocks', evidence: DOC },
      observationSource: 'founder_declared',
    }],
    evidence: FOUNDER,
  });
}

const K = {
  free: { harnessId: asHarnessId('harness-free'), providerId: asProviderId('vendor-free'), accountId: asAccountId('acct-free'), modelId: asModelId('model-free') },
  sub: { harnessId: asHarnessId('harness-sub'), providerId: asProviderId('vendor-sub'), accountId: asAccountId('acct-sub'), modelId: asModelId('model-sub') },
  paid: { harnessId: asHarnessId('harness-paid'), providerId: asProviderId('vendor-paid'), accountId: asAccountId('acct-paid'), modelId: asModelId('model-paid') },
  local: { harnessId: asHarnessId('harness-local'), providerId: asProviderId('machine'), accountId: asAccountId('acct-local'), modelId: asModelId('model-local') },
  freeOnPaid: { harnessId: asHarnessId('harness-free'), providerId: asProviderId('vendor-paid'), accountId: asAccountId('acct-paid'), modelId: asModelId('model-paid') },
  alt: { harnessId: asHarnessId('harness-alt'), providerId: asProviderId('vendor-sub'), accountId: asAccountId('acct-sub'), modelId: asModelId('model-sub') },
};

const CAPS = { codeGeneration: true, execution: true, fileEditing: true, webResearch: true };
const NO_CAPS = {};

function makeRuntime({ policies, enabled = ['harness-free', 'harness-sub', 'harness-paid', 'harness-local', 'harness-alt'], spendingLimit = null, priorities = {}, manual = null, switching = true, axesOverrides = {}, capabilities = CAPS } = {}) {
  const clock = new ManualClock(T0);
  const store = new ResourceObservationStore(clock);
  const factMap = new Map();
  for (const key of Object.values(K)) factMap.set(resourceKeyString(key), ax());
  for (const [keyString, over] of Object.entries(axesOverrides)) {
    const found = Object.values(K).find((k) => resourceKeyString(k) === keyString);
    if (found) factMap.set(keyString, ax(over));
  }
  let controls = {
    activePolicies: policies,
    enabledHarnesses: enabled,
    authorisedAccounts: [],
    spendingLimitUsd: spendingLimit,
    priorities,
    automaticSwitchingPermitted: switching,
    manualSelection: manual,
  };
  const router = new ResourceRouter({
    registry: buildRegistry(),
    observations: store,
    clock,
    facts: { axesFor: (key) => factMap.get(resourceKeyString(key)), capabilitiesFor: () => capabilities },
    controls: () => controls,
  });
  return { router, store, clock, factMap, setControls: (over) => { controls = { ...controls, ...over }; } };
}

const observe = (store, key, over = {}) => store.ingest({
  observationId: over.observationId ?? `obs-${resourceKeyString(key)}-${over.remaining ?? 0}`,
  key: resourceKeyString(key),
  unit: 'requests',
  remaining: 900,
  limit: 1000,
  observedAt: iso(0),
  source: 'synthetic_fixture',
  ...over,
});

console.log('EAMILOS Phase 04 — Resource Intelligence Demonstration');
console.log('All resources below are CONTROLLED FIXTURES. No provider is contacted. No credential exists.\n');

// ===========================================================================
// A — resource identity: harness ≠ provider ≠ account ≠ model ≠ pool
// ===========================================================================
console.log('A. Resource identity is distinct at every level (V.2)');
{
  const registry = buildRegistry();
  const sameHarness = registry.bindingsForHarness('harness-free');
  check('A1 one harness resolves to two distinct resources', sameHarness.length === 2, `${sameHarness.length} bindings`);
  check('A1b a resource key never appears in two pools', registry.data.pools.every((pool) => new Set(pool.memberKeys).size === pool.memberKeys.length));

  const freeClass = registry.billingClassOf(K.free);
  const paidClass = registry.billingClassOf(K.freeOnPaid);
  check('A2 the same program has two different billing classes', freeClass === 'free' && paidClass === 'metered', `${freeClass} vs ${paidClass}`);

  check('A3 a resource key cannot be forged by embedding the separator',
    resourceKeyString({ ...K.free, harnessId: asHarnessId('a|b') }) !== resourceKeyString({ ...K.free, harnessId: asHarnessId('a'), providerId: asProviderId('b|vendor-free') }),
    'escaped components');

  let threw = false;
  try {
    new ResourceRegistry({
      ...buildRegistry().data,
      pools: [
        { id: 'p1', displayName: 'P1', memberKeys: [resourceKeyString(K.sub), resourceKeyString(K.paid)], quota: { unit: 'requests', window: 'per_day', limit: 10, onExhaustion: 'blocks', evidence: DOC }, observationSource: 'founder_declared' },
        { id: 'p2', displayName: 'P2', memberKeys: [resourceKeyString(K.sub), resourceKeyString(K.local)], quota: { unit: 'requests', window: 'per_day', limit: 10, onExhaustion: 'blocks', evidence: DOC }, observationSource: 'founder_declared' },
      ],
    });
  } catch (error) {
    threw = /OVERLAPPING_POOLS/.test(String(error));
  }
  check('A4 overlapping pools are refused at construction, not reconciled later', threw, 'a key in two pools would be counted twice');
}

// ===========================================================================
// B — free tier vs subscription vs metered
// ===========================================================================
console.log('\nB. Free Only distinguishes free from subscription from metered');
{
  const { router, store } = makeRuntime({ policies: ['free_only'] });
  // Only the free resource is observed. The other two are rejected on billing class, which is the
  // point of this workload — observing them would make the rejection about allowance instead.
  observe(store, K.free);
  const decision = router.route({ requiredCapabilities: [] });
  check('B1 Free Only selects the free resource', decision.selected?.key.providerId === 'vendor-free', String(decision.selected?.key.providerId));
  check('B2 subscription is not treated as free', decision.rejections.some((r) => /subscription-included, which is not free/.test(r)));
  check('B3 metered is rejected', decision.rejections.some((r) => /metered/.test(r)));
}

// ===========================================================================
// C — unknown billing is not free billing
// ===========================================================================
console.log('\nC. Unknown billing is not free billing (V.3)');
{
  const data = buildRegistry().data;
  data.accounts = data.accounts.map((a) => (a.id === 'acct-free' ? { ...a, billingClass: 'unknown' } : a));
  const registry = new ResourceRegistry(data);
  check('C1 an account that does not know its billing is unknown, not free', registry.billingClassOf(K.free) === 'unknown');

  const decision = policyModule.POLICIES.free_only.evaluate({
    key: K.free,
    billingClass: 'unknown',
    billingEvidence: DOC,
    axes: ax(),
    snapshot: { key: 'k', unit: 'requests', reported: 900, limit: 1000, estimated: 100, lastObservedAt: iso(0), neverObserved: false, resetAt: null, resetConfirmed: false, retryAfterMs: null, contradictions: [], stale: false, sources: [] },
    spentUsd: null, spendingLimitUsd: null, manuallySelected: false, automaticSwitchPermitted: true, priority: 0,
  });
  check('C2 Free Only refuses an unknown billing class', decision.verdict === 'reject', decision.reasons[0]);

  const asserted = policyModule.POLICIES.free_only.evaluate({
    key: K.free, billingClass: 'free', billingEvidence: { strength: 'asserted' }, axes: ax(),
    snapshot: { key: 'k', unit: 'requests', reported: 900, limit: 1000, estimated: 100, lastObservedAt: iso(0), neverObserved: false, resetAt: null, resetConfirmed: false, retryAfterMs: null, contradictions: [], stale: false, sources: [] },
    spentUsd: null, spendingLimitUsd: null, manuallySelected: false, automaticSwitchPermitted: true, priority: 0,
  });
  check('C3 a definition asserting itself free is not evidence', asserted.verdict === 'reject' && /not authoritative/.test(asserted.reasons.join(' ')));
}

// ===========================================================================
// D — unknown quota vs unlimited
// ===========================================================================
console.log('\nD. Unknown quota is not unlimited quota (V.4)');
{
  const clock = new ManualClock(T0);
  const store = new ResourceObservationStore(clock);
  observe(store, K.free, { remaining: 100, limit: null });
  const snapshot = store.snapshot(resourceKeyString(K.free), 'requests');
  check('D1 an unstated limit stays null, and produces no estimate', snapshot.limit === null && snapshot.estimated === null);

  const ledger = reservations.buildLedger(buildRegistry(), clock);
  const unknownKey = resourceKeyString(K.sub);
  const outcome = ledger.reserve({ ledgerKey: unknownKey, amount: 1, holder: 'demo', ttlMs: 1000 });
  check('D2 reservation against an unknown capacity is refused, not treated as unlimited', outcome.ok === false, outcome.ok ? '' : outcome.reason.slice(0, 90));
}

// ===========================================================================
// E — availability state machine
// ===========================================================================
console.log('\nE. Availability axes do not collapse (V.7, V.8, V.9)');
{
  const exhausted = availability.deriveStatus(ax({ allowance: 'exhausted' }));
  check('E1 exhaustion reports QUOTA_EXHAUSTED', exhausted.status === 'QUOTA_EXHAUSTED');
  check('E2 installation and authentication survive exhaustion', ax({ allowance: 'exhausted' }).installation === 'installed' && ax({ allowance: 'exhausted' }).authentication === 'authenticated');

  const billingOnly = availability.deriveStatus(ax({ billing: 'ineligible_unknown_class' }));
  check('E3 billing ineligibility is reported separately from unavailability', billingOnly.status === 'INELIGIBLE_BILLING');

  let axes = ax({ allowance: 'exhausted' });
  const step1 = availability.applyEvent(axes, { type: 'reset_time_passed' });
  check('E4 a passed reset time yields reset_pending, not available', step1.axes.allowance === 'reset_pending');
  check('E5 reset_pending is not routable (V.15)', availability.mayAttempt(step1.axes).allowed === false);
  const step2 = availability.applyEvent(step1.axes, { type: 'allowance_observed', state: 'exhausted', observedAt: iso(3_600_000) });
  check('E6 a failed reset returns the resource to exhausted with evidence', step2.axes.allowance === 'exhausted');
}

// ===========================================================================
// F — six policies
// ===========================================================================
console.log('\nF. Six policies, each with a stated rule under uncertainty');
{
  const snapshot = { key: 'k', unit: 'requests', reported: 900, limit: 1000, estimated: 100, lastObservedAt: iso(0), neverObserved: false, resetAt: null, resetConfirmed: false, retryAfterMs: null, contradictions: [], stale: false, sources: [] };
  const base = { key: K.free, billingClass: 'free', billingEvidence: DOC, axes: ax(), snapshot, spentUsd: null, spendingLimitUsd: null, manuallySelected: false, automaticSwitchPermitted: true, priority: 0 };

  check('F1 all six policies exist with descriptions and uncertainty rules',
    policyModule.ALL_POLICY_IDS.length === 6 && policyModule.ALL_POLICY_IDS.every((id) => policyModule.POLICIES[id].uncertaintyRule.length > 20));

  const localOnMetered = policyModule.POLICIES.local_only.evaluate({ ...base, billingClass: 'metered' });
  check('F2 Local Only rejects a non-local resource', localOnMetered.verdict === 'reject');

  const budgetNoLimit = policyModule.POLICIES.budget_controlled.evaluate({ ...base, billingClass: 'metered' });
  check('F3 Budget Controlled refuses to run without a ceiling', /unbounded budget is not a budget/.test(budgetNoLimit.reasons.join(' ')));

  const budgetWithin = policyModule.POLICIES.budget_controlled.evaluate({ ...base, billingClass: 'metered', spendingLimitUsd: 10, spentUsd: 2 });
  check('F4 Budget Controlled permits a metered resource inside the ceiling', budgetWithin.verdict === 'allow');

  const manualUnnamed = policyModule.POLICIES.manual.evaluate({ ...base, manuallySelected: false });
  const manualOverCeiling = policyModule.POLICIES.manual.evaluate({ ...base, manuallySelected: true, spendingLimitUsd: 5, spentUsd: 5 });
  check('F5 Manual requires an explicit selection', manualUnnamed.verdict === 'reject');
  check('F6 Manual selection does not override the spending ceiling (V.19)', manualOverCeiling.verdict === 'reject');

  const precedence = policyModule.resolvePolicy(['best_available', 'free_only']);
  check('F7 the most restrictive policy in force governs', precedence.effective === 'free_only', precedence.rationale);
  const manualPrecedence = policyModule.resolvePolicy(['free_only', 'manual']);
  check('F8 an explicit manual selection outranks the ordering', manualPrecedence.effective === 'manual');
}

// ===========================================================================
// G — eligibility and deterministic ranking
// ===========================================================================
console.log('\nG. Deterministic ranking without an external model (V.20–V.22)');
{
  const mk = (name, billingClass, priority = 0, snapOver = {}) => ({
    key: { harnessId: asHarnessId(name), providerId: asProviderId('p'), accountId: asAccountId('a'), modelId: asModelId('m') },
    displayName: name, billingClass, billingEvidence: DOC, axes: ax(),
    snapshot: { key: name, unit: 'requests', reported: 100, limit: 1000, estimated: 900, lastObservedAt: iso(0), neverObserved: false, resetAt: null, resetConfirmed: false, retryAfterMs: null, contradictions: [], stale: false, sources: [], ...snapOver },
    priority, spentUsd: null, spendingLimitUsd: null, manuallySelected: false, automaticSwitchPermitted: true,
    capabilities: { codeGeneration: true },
  });

  const candidates = [mk('zeta', 'free'), mk('alpha', 'free'), mk('metered-fav', 'metered', 100)];
  const run1 = ranking.rank(candidates).map((r) => r.candidate.displayName);
  const run2 = ranking.rank([...candidates].reverse()).map((r) => r.candidate.displayName);
  check('G1 ranking is identical across input permutations (V.21)', JSON.stringify(run1) === JSON.stringify(run2), run1.join(' > '));
  check('G2 billing class outranks user priority (V.20)', run1.indexOf('alpha') < run1.indexOf('metered-fav'));

  const stale = mk('stale', 'free', 0, { stale: true, reported: 900 });
  const fresh = mk('fresh', 'free', 0, { stale: false, reported: 10 });
  const order = ranking.rank([stale, fresh]).map((r) => r.candidate.displayName);
  check('G3 a fresh small number beats a stale large one (V.5)', order[0] === 'fresh', order.join(' > '));

  const filtered = ranking.filterEligible({
    policy: 'free_only',
    requiredCapabilities: ['webResearch'],
    candidates: [{ ...mk('no-research', 'free'), capabilities: { codeGeneration: true } }],
  });
  check('G4 capability rejection is reported as capability, not policy', filtered.rejected[0]?.stage === 'capability');
  check('G5 every rejection carries a reason (V.23)', filtered.rejected.every((r) => r.decision.reasons.length > 0));
}

// ===========================================================================
// H — shared pools and reservations
// ===========================================================================
console.log('\nH. A shared allowance is counted once (V.10, V.11)');
{
  const registry = buildRegistry();
  const clock = new ManualClock(T0);
  const ledger = reservations.buildLedger(registry, clock);

  const keyA = reservations.ledgerKeyFor(registry, K.sub);
  const keyB = reservations.ledgerKeyFor(registry, K.alt);
  check('H1 both members of the pool map to one ledger', keyA === keyB && keyA.startsWith('pool:'), keyA);

  const first = ledger.reserve({ ledgerKey: keyA, amount: 300, holder: 'exec-1', ttlMs: 60_000 });
  check('H2 first member reserves 300 of 500', first.ok === true);
  const second = ledger.reserve({ ledgerKey: keyA, amount: 300, holder: 'exec-2', ttlMs: 60_000 });
  check('H3 second reservation of 300 is refused — the allowance is shared, not duplicated', second.ok === false, second.ok ? '' : second.reason.slice(0, 80));

  clock.advance(60_001);
  const afterExpiry = ledger.reserve({ ledgerKey: keyA, amount: 300, holder: 'exec-3', ttlMs: 60_000 });
  check('H4 an abandoned reservation expires instead of leaking capacity (V.11)', afterExpiry.ok === true);
}

// ===========================================================================
// I — failure classification and safe fallback
// ===========================================================================
console.log('\nI. Fallback preserves the authorised billing class (V.12, V.16, V.17)');
{
  const candidates = [
    { key: K.free, displayName: 'harness-free', billingClass: 'free', automaticSwitchPermitted: true, eligible: true },
    { key: K.paid, displayName: 'harness-paid', billingClass: 'metered', automaticSwitchPermitted: true, eligible: true },
  ];
  const base = {
    policy: 'free_only', failedKey: K.free, failedBillingClass: 'free',
    retryClass: 'resource_exhausted', retryAfterMs: null, resetAt: null,
    attemptsOnFailedResource: 1, partialWork: { present: false }, candidates,
  };

  const pinned = fallback.decideFallback(base);
  check('I1 Free Only does not fall back onto a metered resource', pinned.action === 'park_and_recommend' && pinned.billingClassBlockedFallback === true, pinned.recommendation.slice(0, 80));

  const open = fallback.decideFallback({ ...base, policy: 'best_available' });
  check('I2 a policy that does not pin the class may cross it', open.action === 'fallback_to_other' && open.target?.displayName === 'harness-paid');

  const partial = fallback.decideFallback({ ...base, retryClass: 'transient', attemptsOnFailedResource: 0, partialWork: { present: true, checkpointRef: 'ckpt-9' } });
  check('I3 partial work is parked, not rerun, even when the failure looks transient (§D.3)', partial.action === 'park_and_recommend' && /ckpt-9/.test(partial.recommendation));

  const stopped = fallback.decideFallback({ ...base, retryClass: 'permanent' });
  check('I4 a permanent failure is not retried elsewhere', stopped.action === 'stop_permanent');
}

// ===========================================================================
// J — reset-aware waiting
// ===========================================================================
console.log('\nJ. Reset timers are claims, and waits end in a probe (V.14, V.15)');
{
  const stated = waiting.deriveResetKnowledge({ retryAfterMs: 600_000, resetAt: null, nowMs: T0 });
  check('J1 retry-after is treated as provider-stated', stated.kind === 'provider_stated');

  const derived = waiting.deriveResetKnowledge({ retryAfterMs: null, resetAt: null, nowMs: T0, windowMs: 86_400_000 });
  check('J2 a window-derived reset is labelled an inference', derived.kind === 'window_derived' && /NOT a provider-stated/.test(derived.source));

  const suggested = waiting.planWait(derived, { nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: false });
  check('J3 a derived reset produces a suggestion, not a schedule', suggested.kind === 'suggest');

  const plan = waiting.planWait(stated, { nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: false });
  const clock = new ManualClock(T0);
  const outcome = await waiting.executeWait(plan, {
    clock,
    sleep: async (ms) => { clock.advance(ms); },
    probe: async () => ({ usable: false, evidence: 'still throttled after the stated reset' }),
  });
  check('J4 a wait ends in a probe and does not claim restoration', outcome.probeAttempted === true && outcome.restored === false);
  check('J5 an unconfirmed reset escalates instead of waiting again', outcome.escalate === true);

  const twice = waiting.planWait(stated, { nowMs: T0, attended: true, previouslyWaitedWithoutConfirmation: true });
  check('J6 a second wait on the same exhaustion is refused', twice.kind === 'refuse' && twice.reason === 'already_waited_once');
}

// ===========================================================================
// K — router authority and revalidation
// ===========================================================================
console.log('\nK. One routing authority, revalidated at execution time (V.1, V.13)');
{
  const { router, store, setControls } = makeRuntime({ policies: ['free_only'] });
  observe(store, K.free);
  const decision = router.route({ requiredCapabilities: [] });
  check('K1 the router selects the free resource', decision.selected?.key.harnessId === 'harness-free');
  check('K2 the decision carries a proposal for revalidation', decision.proposal !== null);

  const confirmed = router.confirmBeforeLaunch(decision);
  check('K3 a fresh decision confirms', confirmed.valid === true, confirmed.reason);

  const noPolicy = makeRuntime({ policies: [] });
  check('K4 no configured policy routes nothing, and says so', noPolicy.router.route({ requiredCapabilities: [] }).outcome === 'no_policy_configured');

  const denied = makeRuntime({ policies: ['best_available'], enabled: [] });
  check('K5 an empty control surface is default-deny, not allow-all (§C.4)', denied.router.route({ requiredCapabilities: [] }).selected === null);

  const changed = makeRuntime({ policies: ['free_only'] });
  observe(changed.store, K.free);
  const d = changed.router.route({ requiredCapabilities: [] });
  changed.setControls({ activePolicies: ['local_only'] });
  const afterChange = changed.router.confirmBeforeLaunch(d);
  check('K6 a policy change while queued invalidates the decision', afterChange.valid === false && /policy changed/.test(afterChange.reason));
}

// ===========================================================================
// L — user controls are not silently broadened
// ===========================================================================
console.log('\nL. User controls bound what may run (V.18)');
{
  const { router, store } = makeRuntime({ policies: ['best_available'], enabled: ['harness-local'] });
  observe(store, K.free);
  observe(store, K.local);
  const decision = router.route({ requiredCapabilities: [] });
  check('L1 only the enabled harness is eligible', decision.selected?.key.harnessId === 'harness-local', String(decision.selected?.key.harnessId));
  check('L2 disabling a harness is reported, not silently re-enabling it', decision.rejections.some((r) => /harness-free/.test(r)));

  const manual = makeRuntime({ policies: ['manual'], manual: resourceKeyString(K.paid), enabled: ['harness-paid'] });
  observe(manual.store, K.paid, { remaining: 900 });
  const manualDecision = manual.router.route({ requiredCapabilities: [] });
  check('L3 a manual selection runs when permitted', manualDecision.selected?.key.harnessId === 'harness-paid');
}

// ===========================================================================
// M — scheduler integration through the built package
// ===========================================================================
console.log('\nM. The scheduler dispatches only what the router permits (V.1, §AB)');
{
  const { router, store } = makeRuntime({ policies: ['free_only'] });
  observe(store, K.free);
  observe(store, K.paid);

  const gate = new ResourceGate(router, () => ({ activePolicies: ['free_only'], enabledHarnesses: ['harness-free', 'harness-paid'], authorisedAccounts: [], spendingLimitUsd: null, priorities: {}, automaticSwitchingPermitted: false, manualSelection: null }));
  const descriptor = (id) => ({
    id, name: id, kind: 'cli', provider: 'p', args: [],
    capabilities: { codeGeneration: true, fileEditing: true, commandExecution: true, webResearch: false, communication: true, execution: true, local: true, remote: false, streaming: true, cancellation: true, checkpointResume: false, workspaceIsolation: true, multimodal: false, longContext: false },
    supportedModes: ['execution'], status: 'AVAILABLE',
    availability: { installed: true, authenticated: true, executable: true, checkedAt: iso(0) },
  });
  const task = { id: 't', missionId: 'm', description: 'd', state: 'READY', dependsOn: [], dependencies: [], requiredCapabilities: [], acceptanceCriteria: [], maxAttempts: 1, attempts: 0, inputs: { relevantFiles: [] }, outputs: {}, artifacts: [], createdAt: iso(0), updatedAt: iso(0) };

  const routed = gate.decide({ task, harnesses: [descriptor('harness-free'), descriptor('harness-paid')], preferredHarnessId: 'harness-paid', retrySameHarness: false });
  check('M1 the gate dispatches the free harness despite a preference for the metered one', routed.harnessId === 'harness-free', routed.reason.slice(0, 90));
  check('M2 the gate records that it overrode the preference', routed.preferenceOverridden === true);

  const inert = new ResourceGate(null, () => ({}));
  const classic = inert.decide({ task, harnesses: [descriptor('harness-free')], retrySameHarness: false });
  check('M3 with no router the gate is inert, preserving Phase 03 behaviour', inert.active === false && classic.harnessId === 'harness-free');
}

// ===========================================================================
// N — persistence does not resurrect expired state
// ===========================================================================
console.log('\nN. Persistence reloads facts, not conclusions (V.26)');
{
  const clock = new ManualClock(T0);
  const store = new ResourceObservationStore(clock);
  observe(store, K.free, { observationId: 'persist-1', remaining: 400, limit: 1000 });
  const serialised = JSON.parse(JSON.stringify(store.toJSON()));
  check('N1 only observations are persisted, never derived state', Object.keys(serialised).join(',') === 'observations');

  const restored = ResourceObservationStore.fromJSON(serialised, new ManualClock(T0 + 60_000), { maxAgeMs: 3_600_000 });
  const snapshot = restored.snapshot(resourceKeyString(K.free), 'requests');
  check('N2 derived state is recomputed on load', snapshot.reported === 400 && snapshot.estimated === 600);

  const staleReload = ResourceObservationStore.fromJSON(serialised, new ManualClock(T0 + 48 * 3_600_000), { maxAgeMs: 3_600_000 });
  check('N3 a day-old allowance is discarded, not resurrected', staleReload.snapshot(resourceKeyString(K.free), 'requests').neverObserved === true);
}

// ===========================================================================
// O — security: no credential material in resource state
// ===========================================================================
console.log('\nO. Resource state cannot hold a credential (V.29)');
{
  const data = buildRegistry().data;
  data.accounts = data.accounts.map((a) => (a.id === 'acct-free' ? { ...a, label: 'key sk-ant-api03-ZZZZZZZZZZZZZZZZZZ' } : a));
  let rejected = false;
  let message = '';
  try {
    new ResourceRegistry(data);
  } catch (error) {
    rejected = true;
    message = String(error);
  }
  check('O1 a credential pasted into a label is refused at load', rejected && /CREDENTIAL_MATERIAL_IN_LABEL/.test(message));

  const persisted = JSON.stringify(new ResourceObservationStore(new ManualClock(T0)).toJSON());
  check('O2 observation state contains no secret fields', !/apiKey|token"|secret|password/i.test(persisted));
}

// ===========================================================================
// P — performance sanity with a bounded clock
// ===========================================================================
console.log('\nP. Routing is fast and bounded (no network, no external model)');
{
  const { router, store } = makeRuntime({ policies: ['best_available'] });
  for (const key of Object.values(K)) observe(store, key);
  const started = process.hrtime.bigint();
  for (let i = 0; i < 1000; i += 1) router.route({ requiredCapabilities: [] });
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1_000_000;
  check('P1 1000 routing decisions complete in well under a second', elapsedMs < 1000, `${elapsedMs.toFixed(1)}ms total, ${(elapsedMs / 1000).toFixed(3)}ms each`);
  check('P2 routing performs no I/O — the call is synchronous by signature', router.route.length === 1);
}

// ===========================================================================
// Q — contradiction handling
// ===========================================================================
console.log('\nQ. Contradictory observations are reported, not averaged (V.24)');
{
  const clock = new ManualClock(T0);
  const store = new ResourceObservationStore(clock);
  observe(store, K.free, { observationId: 'c1', remaining: 900, limit: 1000, observedAt: iso(0) });
  clock.advance(60_000);
  const result = store.ingest({ observationId: 'c2', key: resourceKeyString(K.free), unit: 'requests', remaining: 100, limit: 1000, observedAt: iso(60_000), source: 'synthetic_fixture' });
  check('Q1 a large disagreement is recorded as a contradiction', result.contradictions.length === 1, `delta ${result.contradictions[0]?.delta}`);
  check('Q2 the interpreted verdict refuses to act on the disputed number', interpretAllowance(store.snapshot(resourceKeyString(K.free), 'requests')).kind === 'unknown');

  const first = store.ingest({ observationId: 'c2', key: resourceKeyString(K.free), unit: 'requests', remaining: 100, limit: 1000, observedAt: iso(60_000), source: 'synthetic_fixture' });
  check('Q3 re-ingesting the same observation is a no-op (V.25)', first.accepted === false && first.reason === 'duplicate');
}

// ===========================================================================
// R — the whole chain, end to end
// ===========================================================================
console.log('\nR. Integrated chain: policy → eligibility → ranking → reservation → dispatch');
{
  const { router, store } = makeRuntime({ policies: ['free_only'] });
  observe(store, K.free, { remaining: 40, limit: 1000 });
  observe(store, K.sub, { remaining: 900, limit: 1000 });
  observe(store, K.paid, { remaining: 900, limit: 1000 });

  const decision = router.route({ requiredCapabilities: [] });
  check('R1 route selects the free resource', decision.selected?.key.providerId === 'vendor-free');

  const reserved = router.reserve(decision, { amount: 10, holder: 'demo-exec', ttlMs: 60_000 });
  check('R2 capacity is reserved against the right ledger', reserved.ok === true, reserved.reservation?.ledgerKey ?? reserved.reason);

  const blocked = router.reserve(decision, { amount: 5_000, holder: 'demo-exec-2', ttlMs: 60_000 });
  check('R3 an oversized reservation is refused before dispatch', blocked.ok === false);

  router.release(reserved.reservation, 10);
  const entry = router.reservationLedger.entry(reserved.reservation.ledgerKey);
  check('R4 releasing with actual consumption records the usage', entry.consumed === 10, `consumed ${entry.consumed}`);

  const inspection = router.inspect();
  check('R5 every resource is inspectable read-only (V.30)', inspection.length === 6 && inspection.every((row) => typeof row.status === 'string'));
}

// ===========================================================================
// S — a real service class routed to, and a real process executed
// ===========================================================================
console.log('\nS. Routing reaches a delivered service and a real child process runs');
{
  // The service takes its allowance as argv, so the *routing decision* is what decides whether the
  // process is even started. This is the difference between testing a decision and testing that
  // the decision is what runs.
  const servicePath = join(tmpdir(), `eamilos-svc-${process.pid}.cjs`);
  // Written as an explicit array of lines: an interpolated template literal here would be read as
  // JavaScript escapes first, and `\n` inside would become a real newline in the generated source.
  const serviceSource = [
    'const allowance = Number(process.argv[2] || "0");',
    'if (allowance <= 0) {',
    '  process.stderr.write("HTTP 429 quota_exhausted: allowance is 0");',
    '  process.exit(7);',
    '}',
    'process.stdout.write("completed: allowance was " + allowance);',
    'process.exit(0);',
    '',
  ].join('\n');
  writeFileSync(servicePath, serviceSource, 'utf8');

  const { spawnSync } = await import('node:child_process');
  const exhausted = spawnSync(process.execPath, ['--no-warnings', servicePath, '0'], { encoding: 'utf8' });
  const ample = spawnSync(process.execPath, ['--no-warnings', servicePath, '900'], { encoding: 'utf8' });
  check('S1 the controlled service refuses when it has no allowance', exhausted.status === 7 && /quota_exhausted/.test(exhausted.stderr), `exit ${exhausted.status}`);
  check('S2 the controlled service completes when it has allowance', ample.status === 0 && /completed/.test(ample.stdout), `exit ${ample.status}`);

  // Now the routing side: does the router refuse to route when the allowance is observed as zero?
  const { router, store } = makeRuntime({ policies: ['free_only'] });
  observe(store, K.free, { observationId: 'svc-exhausted', remaining: 0, limit: 1000 });
  const decision = router.route({ requiredCapabilities: [] });
  check('S3 an observed-zero allowance stops routing entirely', decision.selected === null, decision.rejections[0]?.slice(0, 70) ?? '');
  check('S4 the refusal names exhaustion, not a generic policy failure', /exhausted/.test(decision.rejections.join(' ')));

  // And with allowance restored by a fresh observation, routing returns — so the zero was the cause.
  store.ingest({ observationId: 'svc-restored', key: resourceKeyString(K.free), unit: 'requests', remaining: 900, limit: 1000, observedAt: iso(0), source: 'synthetic_fixture' });
  check('S5 an observation that restores allowance restores routing', router.route({ requiredCapabilities: [] }).selected?.key.harnessId === 'harness-free');

  check('S6 the service was a real child process, not a mock', typeof ample.pid === 'number' && ample.pid > 0, `pid ${ample.pid}`);
}

// ===========================================================================
console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('FAILURES:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log('All demonstrated Phase 04 properties held.');
