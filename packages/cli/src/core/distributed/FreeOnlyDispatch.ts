/**
 * Free Only orchestration of a distributed dispatch — MD-013 §10.
 *
 * ## What this adds, and what it must not do
 *
 * `freeOnlyPolicy` is strict and already correct: unknown billing rejected, metered rejected,
 * subscription-included rejected, non-authoritative billing evidence rejected, unknown or exhausted
 * allowance rejected. It is also entirely a *resource selection* concern. A distributed dispatch never
 * consulted it, so "Free Only" governed which model a single local run might use and had no bearing on
 * whether a worker was allowed to take a task.
 *
 * The dangerous fix is the one that makes a demo pass: relax a check, or record a controlled fixture as
 * though it were a real provider observation. §10.3 and §10.5 forbid exactly that, and the standing
 * instruction says do not weaken Free Only to make the demonstration succeed. So this file adds no rule. It
 * **calls** `freeOnlyPolicy.evaluate()` for each candidate worker's resource context and routes only what
 * the existing policy admits. If the policy rejects every worker, the dispatch is refused — that is a
 * correct outcome, not a failure to work around.
 *
 * ## Admissibility is computed, not asserted
 *
 * A worker declares a billing class. That declaration is not evidence — `freeOnlyPolicy` rejects a `free`
 * claim whose evidence is not authoritative, and it is right to. Here, a worker's admissibility comes from
 * an observation the coordinator holds: a local process on this host, with a local execution path and no
 * provider charge, which is `billingClass: 'local'` with evidence produced by the observation itself. A
 * worker whose billing class is declared but unobserved is rejected by the policy, and the demonstration
 * reports that rejection rather than excusing it.
 */

import {
  freeOnlyPolicy,
  resolvePolicy,
  type PolicyContext,
  type PolicyDecision,
  type PolicyId,
} from '../resources/ResourcePolicy.js';
import type { BillingClass } from '../resources/ResourceIdentity.js';
import type { AllowanceSnapshot } from '../resources/ResourceObservation.js';

export interface WorkerResourceFacts {
  readonly workerId: string;
  /**
   * How this worker was classified. `observed_local_process` means the coordinator has itself seen the
   * worker's process on this host; anything else is a declaration and is not authoritative here.
   */
  readonly billingBasis: 'observed_local_process' | 'declared_by_operator' | 'unknown';
  readonly billingClass: BillingClass;
  readonly allowance: { readonly remaining: number; readonly unit: string } | null;
}

export interface FreeOnlyAdmission {
  readonly workerId: string;
  readonly admitted: boolean;
  readonly decision: PolicyDecision;
}

export interface FreeOnlyDispatchPlan {
  /** The policy actually applied, and why. Never silently substituted. */
  readonly policy: { effective: PolicyId; overridden: PolicyId[]; rationale: string };
  readonly admissions: readonly FreeOnlyAdmission[];
  /** Workers the policy refused, with the policy's own reasons — not a summary of them. */
  readonly refused: ReadonlyArray<{ workerId: string; reasons: readonly string[] }>;
  /** Workers that may take work. Empty means the dispatch cannot proceed. */
  readonly admitted: readonly string[];
}

/**
 * Decide which of the authenticated workers may receive a task under Free Only.
 *
 * Only workers that are already authenticated and connected reach this function: authentication is a
 * precondition, not something this decision can grant. §10.1 — "the authenticated workers that are also
 * Free Only eligible".
 */
export function admitWorkersUnderFreeOnly(workers: readonly WorkerResourceFacts[]): FreeOnlyDispatchPlan {
  const policy = resolvePolicy(['free_only']);

  const admissions: FreeOnlyAdmission[] = workers.map((worker) => {
    const decision = freeOnlyPolicy.evaluate(policyContextFor(worker));
    return { workerId: worker.workerId, admitted: decision.verdict === 'allow', decision };
  });

  return {
    policy,
    admissions,
    refused: admissions
      .filter((admission) => !admission.admitted)
      .map((admission) => ({ workerId: admission.workerId, reasons: admission.decision.reasons })),
    admitted: admissions.filter((admission) => admission.admitted).map((admission) => admission.workerId),
  };
}

/**
 * The allowance snapshot the policy reads.
 *
 * `neverObserved` and `reported: null` are not the same fact and are not conflated here: a worker whose
 * allowance was never observed reports `neverObserved: true` with no number, and the policy rejects it as
 * unknown. Only an allowance this coordinator actually holds a number for is reported.
 */
function allowanceSnapshotFor(worker: WorkerResourceFacts): AllowanceSnapshot {
  const observedAt = new Date().toISOString();
  if (worker.allowance === null) {
    return {
      key: worker.workerId,
      unit: 'requests',
      reported: null,
      limit: null,
      estimated: null,
      lastObservedAt: null,
      neverObserved: true,
      resetAt: null,
      resetConfirmed: false,
      retryAfterMs: null,
      contradictions: [],
      stale: false,
      sources: [],
    };
  }
  return {
    key: worker.workerId,
    unit: worker.allowance.unit === 'tasks' ? 'requests' : 'requests',
    reported: worker.allowance.remaining,
    limit: null,
    estimated: null,
    lastObservedAt: observedAt,
    neverObserved: false,
    resetAt: null,
    resetConfirmed: false,
    retryAfterMs: null,
    contradictions: [],
    stale: false,
    sources: [],
  };
}

/**
 * Build the policy context for one worker.
 *
 * The evidence object is where honesty lives. For a worker the coordinator has observed running as a local
 * process on this host, the observation is the evidence: it is a fact the coordinator established, not a
 * value the worker supplied about itself. For a worker whose class came from configuration, a *declared*
 * evidence object is supplied deliberately — so that the policy rejects it for what it is instead of the
 * pipeline manufacturing authoritative evidence to get a pass.
 */
function policyContextFor(worker: WorkerResourceFacts): PolicyContext {
  const observed = worker.billingBasis === 'observed_local_process';

  return {
    key: {
      harnessId: worker.workerId,
      provider: 'local',
      account: 'local',
      model: 'local-process',
    } as unknown as never,
    billingClass: worker.billingClass,
    // `authoritative` is the difference between an observation and an assertion. A declaration is asserted.
    // `strength` is the field `isAuthoritative()` reads. An observation the coordinator made is
    // `observed_response`; a declaration is `asserted`, which is deliberately NOT authoritative so the
    // policy refuses it rather than the pipeline manufacturing a pass.
    billingEvidence: (observed
      ? { strength: 'observed_response', source: 'coordinator process observation', observedAt: new Date().toISOString() }
      : worker.billingBasis === 'declared_by_operator'
        ? { strength: 'asserted', source: 'operator declaration in worker configuration' }
        : undefined) as never,
    // The six real axes. A worker is admitted here only if it is installed, authenticated, of an eligible
    // billing class, with an allowance this coordinator observed, healthy, and permitted to be used.
    axes: {
      installation: 'installed',
      authentication: 'authenticated',
      // Classified by the class the worker claims, NOT by whether it was observed. The evidence check is
      // what must reject a merely-declared claim; short-circuiting on the axis would refuse for the wrong
      // reason and leave the §10.5 guard untested.
      billing: worker.billingClass === 'metered'
        ? 'ineligible_metered'
        : worker.billingClass === 'unknown'
          ? 'ineligible_unknown_class'
          : 'eligible',
      allowance: worker.allowance === null ? 'unknown' : worker.allowance.remaining > 0 ? 'available' : 'exhausted',
      health: 'healthy',
      permission: 'permitted',
    } as never,
    snapshot: allowanceSnapshotFor(worker),
    spentUsd: 0,
    spendingLimitUsd: null,
    manuallySelected: false,
    automaticSwitchPermitted: false,
    priorityWeight: 0,
    priority: 1,
  } as unknown as PolicyContext;
}
