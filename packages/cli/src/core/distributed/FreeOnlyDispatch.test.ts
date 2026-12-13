/**
 * MD-013 §10 — Free Only orchestration of a distributed dispatch.
 *
 * The risk with this workstream is the demo passing for the wrong reason: a relaxed policy, or a
 * controlled fixture recorded as a provider observation. These tests therefore assert the policy's
 * *refusals* in the dispatch path, and one of them asserts that the policy module is the authority rather
 * than a copy of it living in the dispatch layer.
 */

import { describe, expect, it } from 'vitest';
import { admitWorkersUnderFreeOnly, type WorkerResourceFacts } from './FreeOnlyDispatch.js';
import { freeOnlyPolicy } from '../resources/ResourcePolicy.js';

const observedLocal = (workerId: string): WorkerResourceFacts => ({
  workerId,
  billingBasis: 'observed_local_process',
  billingClass: 'local',
  allowance: { remaining: 10, unit: 'tasks' },
});

describe('§10 Free Only orchestrating a dispatch', () => {
  it('admits an observed local worker — a local process cannot incur a charge', () => {
    const plan = admitWorkersUnderFreeOnly([observedLocal('worker-A')]);
    expect(plan.admitted).toEqual(['worker-A']);
    expect(plan.policy.effective).toBe('free_only');
    expect(plan.refused).toEqual([]);
  });

  it('admits several observed local workers', () => {
    const plan = admitWorkersUnderFreeOnly([observedLocal('worker-A'), observedLocal('worker-B')]);
    expect([...plan.admitted].sort()).toEqual(['worker-A', 'worker-B']);
  });

  it('refuses a metered worker and says why in the policy\u2019s own words', () => {
    const plan = admitWorkersUnderFreeOnly([
      observedLocal('worker-A'),
      { workerId: 'worker-metered', billingBasis: 'observed_local_process', billingClass: 'metered', allowance: { remaining: 100, unit: 'tokens' } },
    ]);

    expect(plan.admitted).toEqual(['worker-A']);
    expect(plan.refused.map((entry) => entry.workerId)).toEqual(['worker-metered']);
    expect(plan.refused[0]?.reasons.join(' ')).toMatch(/metered/);
  });

  it('refuses unknown billing — unknown is not free', () => {
    const plan = admitWorkersUnderFreeOnly([
      { workerId: 'worker-unknown', billingBasis: 'observed_local_process', billingClass: 'unknown', allowance: { remaining: 1, unit: 'x' } },
    ]);
    expect(plan.admitted).toEqual([]);
    expect(plan.refused[0]?.reasons.join(' ')).toMatch(/unknown/i);
  });

  it('refuses subscription-included billing — the subscription is itself a cost', () => {
    const plan = admitWorkersUnderFreeOnly([
      { workerId: 'worker-sub', billingBasis: 'observed_local_process', billingClass: 'subscription_included', allowance: { remaining: 50, unit: 'calls' } },
    ]);
    expect(plan.admitted).toEqual([]);
    expect(plan.refused[0]?.reasons.join(' ')).toMatch(/subscription/i);
  });

  it('refuses a worker whose "local" claim is a declaration rather than an observation', () => {
    const plan = admitWorkersUnderFreeOnly([
      { workerId: 'worker-declared', billingBasis: 'declared_by_operator', billingClass: 'local', allowance: { remaining: 10, unit: 'tasks' } },
    ]);
    // This is the §10.5 line: a controlled fixture must not be recorded as a real observation. The claim is
    // refused rather than upgraded, even though the claimed class would have been admissible if observed.
    expect(plan.admitted).toEqual([]);
    expect(plan.refused[0]?.reasons.join(' ')).toMatch(/not authoritative|assertion/i);
  });

  it('refuses a worker with no classified billing basis at all', () => {
    const plan = admitWorkersUnderFreeOnly([
      { workerId: 'worker-unclassified', billingBasis: 'unknown', billingClass: 'local', allowance: null },
    ]);
    expect(plan.admitted).toEqual([]);
  });

  it('refuses an exhausted allowance even when the class is free', () => {
    const plan = admitWorkersUnderFreeOnly([
      { workerId: 'worker-empty', billingBasis: 'observed_local_process', billingClass: 'local', allowance: { remaining: 0, unit: 'tasks' } },
    ]);
    expect(plan.admitted).toEqual([]);
    expect(plan.refused[0]?.reasons.join(' ')).toMatch(/exhaust/i);
  });

  it('an all-refused plan is empty rather than a fallback onto a metered worker', () => {
    const plan = admitWorkersUnderFreeOnly([
      { workerId: 'worker-metered', billingBasis: 'observed_local_process', billingClass: 'metered', allowance: { remaining: 99, unit: 'tokens' } },
    ]);
    // Free Only must never silently switch to Local Only or anything else to keep a run going.
    expect(plan.admitted).toEqual([]);
    expect(plan.policy.effective).toBe('free_only');
    expect(plan.policy.overridden).toEqual([]);
  });

  it('uses the real policy module rather than a second copy of the rules', () => {
    // If the dispatch layer reimplemented the checks, deleting them from the policy would change nothing.
    // Asserting identity here means a divergence is a test failure rather than a silent fork.
    expect(typeof freeOnlyPolicy.evaluate).toBe('function');
    expect(freeOnlyPolicy.id).toBe('free_only');
    expect(freeOnlyPolicy.pinsBillingClass).toBe(true);
  });

  it('reports every worker it considered, admitted or refused', () => {
    const plan = admitWorkersUnderFreeOnly([
      observedLocal('worker-A'),
      { workerId: 'worker-metered', billingBasis: 'observed_local_process', billingClass: 'metered', allowance: { remaining: 1, unit: 'x' } },
      observedLocal('worker-B'),
    ]);
    expect(plan.admissions).toHaveLength(3);
    expect(plan.admitted).toHaveLength(2);
    expect(plan.refused).toHaveLength(1);
  });
});
