import type { Clock } from './ResourceObservation.js';
import { ResourceObservationStore } from './ResourceObservation.js';
import type { ResourceRegistry, ResourceKey } from './ResourceIdentity.js';
import { asHarnessId, asProviderId, asAccountId, asModelId, resourceKeyString } from './ResourceIdentity.js';
import type { ResourceCandidate } from './EligibilityAndRanking.js';
import { selectResource, explainSelection, contextFor } from './EligibilityAndRanking.js';
import type { PolicyId } from './ResourcePolicy.js';
import { resolvePolicy, POLICIES, revalidate, DEFAULT_PROPOSAL_TTL_MS } from './ResourcePolicy.js';
import type { PolicyDecisionProposal } from './ResourcePolicy.js';
import { buildLedger, ledgerKeyFor, type ReservationLedger, type Reservation } from './Reservations.js';
import type { FallbackCandidate, FailureContext, FallbackDecision } from './Fallback.js';
import { decideFallback } from './Fallback.js';
import type { RetryClass } from '../execution/errorTaxonomy.js';
import type { AvailabilityAxes } from './AvailabilityState.js';
import { deriveStatus, mayAttempt, applyEvent } from './AvailabilityState.js';

/**
 * EAM-P04 CP-11 (P04-AC §W.10, V.1, V.13) — the routing authority.
 *
 * ## V.1 is a structural claim, and this is the structure
 *
 * "One routing authority" is not a slogan about good intentions; it is the statement that exactly
 * one function in the codebase answers *which resource runs this task*. That function is
 * {@link ResourceRouter.route}. Everything else either supplies it facts or consumes its answer.
 *
 * The consequence is a design constraint that shows up everywhere below: the router **cannot** ask
 * an adapter, a scheduler, or a TUI which harness to use. If a caller already knows which harness it
 * wants, it passes a `manualSelection` — and the router still evaluates it, still applies the
 * availability gate, still checks the spending ceiling (V.19). Selection is not a bypass.
 *
 * ## The decision is a proposal (V.13)
 *
 * Routing returns a {@link RoutingDecision} carrying a `PolicyDecisionProposal` and a validity
 * window. The launch path calls {@link ResourceRouter.confirmBeforeLaunch}, which re-evaluates
 * against fresh facts. A decision that has aged, or whose allowance changed, is not launched.
 *
 * This exists because selection and launch are separated by a probe, a checkpoint write, and a
 * queue. A router that decides once and trusts that decision forever is correct in a unit test and
 * wrong in a real execution.
 */

// ---------------------------------------------------------------------------
// Inputs and outputs
// ---------------------------------------------------------------------------

export interface ResourceFactSource {
  /** Axes per resource key. Anything absent is treated as `unknownAxes()`. */
  axesFor(key: ResourceKey): AvailabilityAxes | undefined;
  /**
   * Capability flags per resource key, from discovery.
   *
   * Optional, and deliberately so: a fact source that cannot answer returns `undefined`, and the
   * router then reports **no** capabilities rather than a default matrix. An invented capability set
   * would make every task look eligible against every resource, which is worse than reporting that
   * nothing is known.
   */
  capabilitiesFor?(key: ResourceKey): Record<string, boolean> | undefined;
}

export interface UserResourceControls {
  /**
   * Policies the user has enabled. More than one is allowed; precedence is resolved by
   * `resolvePolicy`, most-restrictive-first.
   */
  activePolicies: PolicyId[];
  /** Harness ids the user disabled. Default is *not* enabled — see `enabledHarnesses`. */
  enabledHarnesses: string[];
  /** Resource keys the user explicitly authorised, when `enabledHarnesses` is empty. */
  authorisedAccounts: string[];
  /** Founder-configured spending ceiling in USD. `null` = not configured. */
  spendingLimitUsd: number | null;
  /** Priority overrides by resource key string. */
  priorities: Record<string, number>;
  /** Whether automatic switching to another resource is permitted at all (§C.4). */
  automaticSwitchingPermitted: boolean;
  /** The resource the user named, when they named one. */
  manualSelection: string | null;
}

export interface RoutingRequest {
  /** What the task needs. Aliases accepted, as in `CandidateSelector`. */
  requiredCapabilities: string[];
  /** Resource keys already attempted for this task. */
  excluded?: Set<string>;
  /** The harnesses the caller *could* run, from discovery. Never the decision. */
  availableHarnessIds?: string[];
}

export type RoutingOutcome =
  | 'selected'
  | 'no_eligible_resource'
  | 'no_policy_configured';

export interface RoutingDecision {
  outcome: RoutingOutcome;
  /** The resource chosen, when `outcome === 'selected'`. */
  selected: ResourceCandidate | null;
  /** Every candidate considered, in ranked order, with explanations. */
  ranked: ReturnType<typeof selectResource>['eligible'];
  /** Every rejection with reasons. */
  rejections: string[];
  /** The policy that governed, and why it won. */
  policy: { effective: PolicyId; overridden: PolicyId[]; rationale: string };
  /** The proposal the launch path must confirm (V.13). */
  proposal: PolicyDecisionProposal | null;
  /** Human-readable decision record (V.23). */
  explanation: string;
  /** Assumptions carried into an allowed decision. */
  assumptions: string[];
  /**
   * The candidate set the decision was made from, with billing eligibility and allowance already
   * resolved against the policy in force.
   *
   * Exposed so that a caller which needs to *re-rank* a subset (the scheduler restricts to harnesses
   * discovery actually saw) re-ranks from the same prepared facts. Rebuilding candidates by calling
   * `candidates()` again would produce raw axes and a different answer — which is precisely the
   * divergence this field removes.
   */
  candidates: ResourceCandidate[];
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export interface ResourceRouterOptions {
  registry: ResourceRegistry;
  observations: ResourceObservationStore;
  clock: Clock;
  /** Supplies axes from discovery/probes. */
  facts: ResourceFactSource;
  /** Injected so the router does not own policy storage. */
  controls: () => UserResourceControls;
  /** Ledger; defaults to one built from the registry. */
  ledger?: ReservationLedger;
}

export class ResourceRouter {
  private readonly ledger: ReservationLedger;

  constructor(private readonly options: ResourceRouterOptions) {
    this.ledger = options.ledger ?? buildLedger(options.registry, options.clock);
  }

  get reservationLedger(): ReservationLedger {
    return this.ledger;
  }

  /**
   * Build the candidate set from the registry.
   *
   * Note what a candidate is *not*: it is not a harness. A harness with two bindings produces two
   * candidates with different billing classes, which is the entire reason CP-03 exists. The
   * registry's `allKeys()` is the enumeration, so a harness that has no binding simply cannot be
   * routed — its billing class would be unknown, and Free Only would correctly reject it.
   */
  candidates(controls: UserResourceControls = this.options.controls()): ResourceCandidate[] {
    return this.options.registry.allKeys().map((key) => {
      const keyString = resourceKeyString(key);
      const facts = this.options.facts.axesFor(key);
      const axes: AvailabilityAxes =
        facts === undefined
          ? {
              installation: 'not_probed',
              authentication: 'not_probed',
              billing: 'ineligible_unknown_class',
              allowance: 'unknown',
              health: 'healthy',
              permission: 'permitted',
            }
          : { ...facts };

      // §C.4 — the user's permission is folded into the axes here, in one place, so no policy can
      // forget to consult it.
      axes.permission = this.permissionFor(key, controls);

      // Billing eligibility is evaluated against the policy at filter time, not here; but the axis
      // must not claim `eligible` before anything has looked.
      if (axes.billing === 'eligible') axes.billing = 'ineligible_unknown_class';

      const snapshot = this.options.observations.snapshot(keyString, this.preferredUnit(key));

      return {
        key,
        displayName: this.displayName(key),
        billingClass: this.options.registry.billingClassOf(key),
        billingEvidence: this.options.registry.billingEvidenceOf(key),
        axes,
        snapshot,
        priority: controls.priorities[keyString] ?? 0,
        spentUsd: this.spentUsd(key),
        spendingLimitUsd: controls.spendingLimitUsd,
        manuallySelected: controls.manualSelection === keyString || controls.manualSelection === key.harnessId,
        automaticSwitchPermitted: controls.automaticSwitchingPermitted,
        capabilities: this.capabilitiesFor(key),
      };
    });
  }

  /**
   * Route. This is the only function that may decide which resource runs a task (V.1).
   */
  route(request: RoutingRequest): RoutingDecision {
    const controls = this.options.controls();
    const policy = resolvePolicy(controls.activePolicies);

    if (controls.activePolicies.length === 0) {
      return {
        outcome: 'no_policy_configured',
        selected: null,
        ranked: [],
        rejections: [],
        policy,
        proposal: null,
        explanation:
          'No resource policy is configured, so nothing is eligible. Select a policy — Free Only, Subscription Included, ' +
          'Local Only, Budget Controlled, Best Available, or Manual — before running work.',
        assumptions: [],
        candidates: [],
      };
    }

    const allCandidates = this.candidates(controls);
    // Billing reasons are computed once per candidate and attached to the context so a refusal can
    // quote the policy's own explanation instead of a status code (V.23).
    const billingReasons = new Map<string, string | undefined>();

    // Billing eligibility is a *policy-relative* fact. Compute it before filtering so the axes the
    // policy sees are already consistent with the policy in force.
    for (const candidate of allCandidates) {
      const decision = POLICIES[policy.effective].evaluate(contextFor(candidate, policy.effective));
      const eligibility = this.billingEligibility(candidate, policy.effective);
      candidate.axes.billing = eligibility.state;
      billingReasons.set(resourceKeyString(candidate.key), eligibility.reason);
      // Re-derive allowance axis from the observation snapshot so the hard gate and the policy
      // cannot disagree about the same fact.
      candidate.axes.allowance = this.allowanceAxis(candidate.snapshot, candidate.axes.allowance);
    }

    for (const candidate of allCandidates) {
      candidate.billingIneligibleReason = billingReasons.get(resourceKeyString(candidate.key));
    }

    const result = selectResource({
      policy: policy.effective,
      requiredCapabilities: request.requiredCapabilities,
      candidates: allCandidates,
      excluded: request.excluded,
    });

    const assumptions = result.selected === null
      ? []
      : POLICIES[policy.effective].evaluate(contextFor(result.selected.candidate, policy.effective)).assumptions;

    const explanation =
      `${policy.rationale}\n` +
      explainSelection(result);

    if (result.selected === null) {
      return {
        outcome: 'no_eligible_resource',
        selected: null,
        ranked: result.eligible,
        rejections: result.summary,
        policy,
        proposal: null,
        explanation,
        assumptions,
        candidates: allCandidates,
      };
    }

    const decision = POLICIES[policy.effective].evaluate(contextFor(result.selected.candidate, policy.effective));
    const proposal: PolicyDecisionProposal = {
      decision,
      key: result.selected.candidate.key,
      decidedAtMs: this.options.clock.now(),
      validForMs: DEFAULT_PROPOSAL_TTL_MS,
    };

    return {
      outcome: 'selected',
      selected: result.selected.candidate,
      ranked: result.eligible,
      rejections: result.summary,
      policy,
      proposal,
      explanation,
      assumptions,
      candidates: allCandidates,
    };
  }

  /**
   * V.13 — re-evaluate immediately before launch.
   *
   * Returns the refreshed decision. A caller must not launch when `valid` is false, and the reason
   * is written for a user: "the allowance was exhausted while you were queued" is actionable; a
   * boolean is not.
   */
  confirmBeforeLaunch(decision: RoutingDecision): { valid: boolean; reason: string } {
    if (decision.proposal === null || decision.selected === null) {
      return { valid: false, reason: 'no decision was made to confirm' };
    }

    const controls = this.options.controls();
    const policy = resolvePolicy(controls.activePolicies);

    // A policy change between selection and launch invalidates the decision outright: the decision
    // was made under a different rule than the one about to govern the launch.
    if (policy.effective !== decision.proposal.decision.policy) {
      return {
        valid: false,
        reason: `resource policy changed from '${decision.proposal.decision.policy}' to '${policy.effective}' after selection`,
      };
    }

    const fresh = this.candidates(controls).find(
      (candidate) => resourceKeyString(candidate.key) === resourceKeyString(decision.selected!.key),
    );
    if (fresh === undefined) {
      return { valid: false, reason: 'the selected resource is no longer present in the registry' };
    }
    fresh.axes.billing = 'eligible';

    const attempt = mayAttempt(fresh.axes);
    if (!attempt.allowed) {
      return { valid: false, reason: `resource became unusable after selection: ${attempt.reason}` };
    }

    const revalidated = revalidate(decision.proposal, contextFor(fresh, policy.effective), this.options.clock.now());
    return { valid: revalidated.valid, reason: revalidated.reason };
  }

  /**
   * Reserve capacity for a routed execution.
   *
   * Returns the reservation or the reason it was refused. A pooled resource reserves against its
   * pool and **never** against itself (V.10) — `ledgerKeyFor` is the only place that mapping exists.
   */
  reserve(decision: RoutingDecision, options: { amount: number; holder: string; ttlMs: number }) {
    if (decision.selected === null) {
      return { ok: false as const, reason: 'no resource was selected, so nothing can be reserved', reservation: null };
    }
    const ledgerKey = ledgerKeyFor(this.options.registry, decision.selected.key);
    const outcome = this.ledger.reserve({ ledgerKey, amount: options.amount, holder: options.holder, ttlMs: options.ttlMs });
    if (!outcome.ok) return { ok: false as const, reason: outcome.reason, reservation: null };
    return { ok: true as const, reason: 'reserved', reservation: outcome.reservation };
  }

  release(reservation: Reservation | null, actualConsumption?: number): void {
    if (reservation === null) return;
    this.ledger.release(reservation.reservationId, actualConsumption);
  }

  /**
   * Decide recovery after a failure (§D.3, V.12, V.16, V.17).
   *
   * Deliberately thin: it builds the `FailureContext` from the router's own view of the world —
   * which is the point. A caller that assembled its own candidate list could hand the fallback
   * logic a resource the router would never have selected.
   */
  decideRecovery(input: {
    failedKey: ResourceKey;
    retryClass: RetryClass;
    retryAfterMs: number | null;
    resetAt: string | null;
    attemptsOnFailedResource: number;
    partialWork: FailureContext['partialWork'];
    excluded?: Set<string>;
  }): FallbackDecision {
    const controls = this.options.controls();
    const policy = resolvePolicy(controls.activePolicies).effective;
    const all = this.candidates(controls);
    const failed = all.find((candidate) => resourceKeyString(candidate.key) === resourceKeyString(input.failedKey));

    const fallbackCandidates: FallbackCandidate[] = all.map((candidate) => {
      const keyString = resourceKeyString(candidate.key);
      const eligibility = mayAttempt(candidate.axes);
      const policyDecision = POLICIES[policy].evaluate(contextFor(candidate, policy));
      const excluded = input.excluded?.has(keyString) ?? false;
      return {
        key: candidate.key,
        displayName: candidate.displayName,
        billingClass: candidate.billingClass,
        automaticSwitchPermitted: candidate.automaticSwitchPermitted,
        eligible: eligibility.allowed && policyDecision.verdict === 'allow' && !excluded,
        ineligibilityReason: excluded ? 'already attempted' : policyDecision.verdict === 'reject' ? policyDecision.reasons.join('; ') : eligibility.reason,
      };
    });

    return decideFallback({
      policy,
      failedKey: input.failedKey,
      failedBillingClass: failed?.billingClass ?? 'unknown',
      retryClass: input.retryClass,
      retryAfterMs: input.retryAfterMs,
      resetAt: input.resetAt,
      attemptsOnFailedResource: input.attemptsOnFailedResource,
      partialWork: input.partialWork,
      candidates: fallbackCandidates,
    });
  }

  /** Record an observation and fold it into the availability axes (V.15). */
  observeAndApply(
    key: ResourceKey,
    observation: Parameters<ResourceObservationStore['ingest']>[0],
  ): { accepted: boolean; reason: string; axes?: AvailabilityAxes } {
    const result = this.options.observations.ingest(observation);
    if (!result.accepted) return { accepted: false, reason: result.reason };

    const current = this.options.facts.axesFor(key);
    if (current === undefined) return { accepted: true, reason: 'recorded (no axes to update)' };

    const next = applyEvent(
      current,
      {
        type: 'allowance_observed',
        state: observation.remaining === 0 ? 'exhausted' : observation.remaining === null ? 'unknown' : 'ample',
        observedAt: observation.observedAt,
      },
      { clockNow: this.options.clock.now() },
    );
    return { accepted: true, reason: result.reason, axes: next.axes };
  }

  /** Read-only status for every resource (CP-12, V.30). */
  inspect(): Array<{ resource: string; displayName: string; status: string; blockers: string[] }> {
    return this.candidates().map((candidate) => {
      const status = deriveStatus(candidate.axes);
      return {
        resource: resourceKeyString(candidate.key),
        displayName: candidate.displayName,
        status: status.status,
        blockers: status.blockers.map((blocker) => `${blocker.axis}: ${blocker.detail}`),
      };
    });
  }

  // -------------------------------------------------------------------------

  private permissionFor(key: ResourceKey, controls: UserResourceControls): AvailabilityAxes['permission'] {
    // An empty enabled-harness list means "nothing is enabled", not "everything is". Default-deny is
    // the only safe reading of a control surface the founder may not have filled in yet (§C.4).
    if (controls.enabledHarnesses.length === 0 && controls.authorisedAccounts.length === 0) {
      return controls.manualSelection === null ? 'not_authorised' : 'not_authorised';
    }
    const harnessPermitted =
      controls.enabledHarnesses.includes(key.harnessId) || controls.authorisedAccounts.includes(key.accountId);
    return harnessPermitted ? 'permitted' : 'disabled_by_user';
  }

  /**
   * Whether a resource's *billing* is acceptable to the policy in force.
   *
   * This must answer the billing question and nothing else. Evaluating the policy on the real
   * candidate would conflate "your allowance is unobserved" with "your billing class is wrong",
   * and the gate would then refuse a perfectly good free resource for the wrong reason — which is
   * exactly the bug this method was rewritten to remove.
   *
   * The technique is a counterfactual: evaluate the same policy on the same candidate with every
   * *other* axis at its best case and a generously-known allowance. Any remaining rejection is
   * then attributable to billing alone. It reuses the policy's own rules rather than duplicating
   * them, so the two can never drift apart.
   */
  private billingEligibility(
    candidate: ResourceCandidate,
    policy: PolicyId,
  ): { state: AvailabilityAxes['billing']; reason?: string } {
    if (candidate.billingClass === 'unknown') {
      return { state: 'ineligible_unknown_class', reason: 'billing class is unknown; an unknown billing class is not a free one' };
    }

    const hypothetical: ResourceCandidate = {
      ...candidate,
      axes: {
        installation: 'installed',
        authentication: 'authenticated',
        billing: 'eligible',
        allowance: 'ample',
        health: 'healthy',
        permission: 'permitted',
      },
      snapshot: {
        ...candidate.snapshot,
        reported: 1_000_000,
        limit: 1_000_000,
        estimated: 0,
        neverObserved: false,
        stale: false,
        contradictions: [],
        retryAfterMs: null,
      },
      // A ceiling, when configured, is evaluated with zero spend so that *this* question is about
      // the class; the real ceiling is enforced by the policy at selection time.
      spentUsd: candidate.spendingLimitUsd === null ? null : 0,
    };

    const decision = POLICIES[policy].evaluate(contextFor(hypothetical, policy));
    if (decision.verdict === 'allow') return { state: 'eligible' };
    return {
      state: decision.reasons.some((reason) => reason.includes('evidence'))
        ? 'ineligible_unverified_evidence'
        : 'ineligible_by_policy',
      reason: decision.reasons.join('; '),
    };
  }

  private allowanceAxis(snapshot: ResourceCandidate['snapshot'], fallback: AvailabilityAxes['allowance']): AvailabilityAxes['allowance'] {
    if (snapshot.neverObserved) return 'unknown';
    if (snapshot.reported === 0) return 'exhausted';
    if (snapshot.retryAfterMs !== null && snapshot.retryAfterMs > 0) return 'throttled_short_term';
    if (snapshot.resetAt !== null && !snapshot.resetConfirmed && snapshot.reported !== null && snapshot.reported > 0) {
      // A future reset on a resource that currently has allowance is not a pending reset — it is
      // just a known window boundary. Only an exhausted-and-unconfirmed resource is reset_pending.
      return 'ample';
    }
    if (snapshot.reported === null) return 'unknown';
    return snapshot.stale ? fallback : 'ample';
  }

  private preferredUnit(key: ResourceKey): 'requests' | 'tokens' | 'usd' | 'messages' | 'unknown' {
    const quotas = this.options.registry.quotasFor(key);
    return quotas[0]?.unit ?? 'unknown';
  }

  private spentUsd(key: ResourceKey): number | null {
    const unit = this.preferredUnit(key);
    if (unit !== 'usd') return null;
    return this.options.observations.usage(resourceKeyString(key), 'usd').costUsd;
  }

  private displayName(key: ResourceKey): string {
    const provider = this.options.registry.getProvider(key.providerId);
    return `${key.harnessId} · ${provider?.displayName ?? key.providerId} · ${key.modelId}`;
  }

  private capabilitiesFor(key: ResourceKey): Record<string, boolean> {
    // Capability facts live with discovery, not the registry. A fact source that cannot answer
    // yields an empty set, never a default.
    return this.options.facts.capabilitiesFor?.(key) ?? {};
  }
}

/** Convenience constructor for a key from plain strings. */
export const keyOf = (harness: string, provider: string, account: string, model: string): ResourceKey => ({
  harnessId: asHarnessId(harness),
  providerId: asProviderId(provider),
  accountId: asAccountId(account),
  modelId: asModelId(model),
});
