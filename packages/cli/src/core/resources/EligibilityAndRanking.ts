import type { BillingClass, ResourceEvidence, ResourceKey } from './ResourceIdentity.js';
import { resourceKeyString } from './ResourceIdentity.js';
import type { AllowanceSnapshot } from './ResourceObservation.js';
import { interpretAllowance } from './ResourceObservation.js';
import type { AvailabilityAxes } from './AvailabilityState.js';
import { deriveStatus } from './AvailabilityState.js';
import type { PolicyContext, PolicyDecision, PolicyId } from './ResourcePolicy.js';
import { POLICIES } from './ResourcePolicy.js';

/**
 * EAM-P04 CP-07 (P04-AC §W.6, V.20, V.21, V.22, V.23) — eligibility and deterministic ranking.
 *
 * ## Eligibility before ranking, always
 *
 * Ranking an ineligible resource is not merely wasteful, it is how "best available" ends up meaning
 * "cheapest to compute" rather than "safe to use". So this module has exactly two phases with a
 * hard boundary: nothing reaches `rank()` except what `filter()` admitted, and `rank()` cannot
 * consult a policy.
 *
 * ## Determinism (V.21) and no external model (V.22)
 *
 * The ranking is a **lexicographic comparison over a fixed tuple**. No scores are learned, nothing
 * is sampled, no provider is asked. Two runs over the same inputs must produce byte-identical
 * output, including ordering of ties, so the final comparator is the resource key itself — a total
 * order that never depends on input order.
 *
 * That property is what makes the router testable at all. A ranking that consulted a model could
 * not be unit-tested, could not be counterfactually verified, and would make every rejection reason
 * a lie about why the choice was made.
 *
 * ## Preference is a tie-break (V.20)
 *
 * `priority` is the *fourth* key, not the first. A user who marks a metered resource "priority 100"
 * still gets the free resource first under Free Only — because the metered one never survived
 * filtering — and under Best Available the billing rank still leads. Preference breaks ties between
 * comparable resources; it does not reorder economic reality.
 */

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

export interface ResourceCandidate {
  key: ResourceKey;
  /** Display name, for reports. Never a credential. */
  displayName: string;
  billingClass: BillingClass;
  billingEvidence: ResourceEvidence | undefined;
  axes: AvailabilityAxes;
  snapshot: AllowanceSnapshot;
  /** Higher is preferred. From user configuration. */
  priority: number;
  /** USD spent against the founder's ceiling, when observable. */
  spentUsd: number | null;
  /** The founder's ceiling, when configured. */
  spendingLimitUsd: number | null;
  /** Whether the user explicitly named this resource. */
  manuallySelected: boolean;
  /** Whether the founder authorised automatic switching onto this one (§C.4). */
  automaticSwitchPermitted: boolean;
  /** Capability flags, keyed by the same aliases the task uses. */
  capabilities: Record<string, boolean>;
  /** Why billing was found ineligible, when it was — carried into the rejection reason (V.23). */
  billingIneligibleReason?: string;
}

export interface EligibilityRequest {
  policy: PolicyId;
  /** Capabilities the task requires; all must be present. */
  requiredCapabilities: string[];
  candidates: ResourceCandidate[];
  /** Resource keys already excluded this execution (e.g. tried and failed). */
  excluded?: ReadonlySet<string>;
}

export interface RejectedCandidate {
  key: ResourceKey;
  displayName: string;
  decision: PolicyDecision;
  /** Which phase rejected it: capability, exclusion, or policy. */
  stage: 'excluded' | 'capability' | 'policy';
}

export interface EligibilityResult {
  eligible: ResourceCandidate[];
  rejected: RejectedCandidate[];
  /** Reasons for every rejection, in candidate order — never empty (V.23). */
  summary: string[];
}

/** Capability aliases, identical to `CandidateSelector`'s so the two cannot disagree. */
const CAPABILITY_ALIASES: Record<string, string> = {
  code: 'codeGeneration',
  codeGeneration: 'codeGeneration',
  file: 'fileEditing',
  fileEditing: 'fileEditing',
  shell: 'commandExecution',
  commandExecution: 'commandExecution',
  research: 'webResearch',
  webResearch: 'webResearch',
  communication: 'communication',
  execution: 'execution',
  streaming: 'streaming',
  cancellation: 'cancellation',
  checkpointResume: 'checkpointResume',
  workspaceIsolation: 'workspaceIsolation',
  multimodal: 'multimodal',
  longContext: 'longContext',
};

/**
 * Build the policy context for a candidate under the policy in force.
 *
 * Exported because the runtime integration and the demonstrations both need to construct one, and
 * two constructions of the same context is how a report and a decision drift apart.
 */
export function contextFor(candidate: ResourceCandidate, policy: PolicyId): PolicyContext {
  return {
    key: candidate.key,
    billingClass: candidate.billingClass,
    billingEvidence: candidate.billingEvidence,
    axes: candidate.axes,
    snapshot: candidate.snapshot,
    spentUsd: candidate.spentUsd,
    spendingLimitUsd: candidate.spendingLimitUsd,
    manuallySelected: candidate.manuallySelected,
    automaticSwitchPermitted: candidate.automaticSwitchPermitted,
    priority: candidate.priority,
    billingIneligibleReason: candidate.billingIneligibleReason,
  };
}

/**
 * Phase 1 — eligibility.
 *
 * Three sequential stages, each of which records why it rejected a candidate:
 *   `excluded`   — the caller removed it (already tried, or user-excluded)
 *   `capability` — the task needs something this resource does not have
 *   `policy`     — the resource policy refused it
 *
 * Capability is checked before policy on purpose: "cannot do this task" is a different fact from
 * "not allowed to spend on it", and a report that conflates them sends the user to fix the wrong
 * thing.
 */
export function filterEligible(request: EligibilityRequest): EligibilityResult {
  const excluded = request.excluded ?? new Set<string>();
  const policy = POLICIES[request.policy];
  const eligible: ResourceCandidate[] = [];
  const rejected: RejectedCandidate[] = [];

  for (const candidate of request.candidates) {
    const keyString = resourceKeyString(candidate.key);

    if (excluded.has(keyString)) {
      rejected.push({
        key: candidate.key,
        displayName: candidate.displayName,
        stage: 'excluded',
        decision: {
          policy: request.policy,
          verdict: 'reject',
          reasons: ['excluded for this execution (already attempted or user-excluded)'],
          assumptions: [],
          pinsBillingClass: false,
        },
      });
      continue;
    }

    const missing = request.requiredCapabilities.filter((required) => {
      const flag = CAPABILITY_ALIASES[required] ?? required;
      return candidate.capabilities[flag] !== true;
    });

    if (missing.length > 0) {
      rejected.push({
        key: candidate.key,
        displayName: candidate.displayName,
        stage: 'capability',
        decision: {
          policy: request.policy,
          verdict: 'reject',
          reasons: [`missing capabilities: ${missing.join(', ')}`],
          assumptions: [],
          pinsBillingClass: false,
        },
      });
      continue;
    }

    const decision = policy.evaluate(contextFor(candidate, request.policy));
    if (decision.verdict === 'reject') {
      rejected.push({ key: candidate.key, displayName: candidate.displayName, stage: 'policy', decision });
      continue;
    }

    eligible.push(candidate);
    // Allowed-anyway assumptions are attached to the rejection summary too, so nothing that was
    // decided under an assumption disappears from the record.
    if (decision.assumptions.length > 0) {
      rejected.push({
        key: candidate.key,
        displayName: candidate.displayName,
        stage: 'policy',
        decision: {
          ...decision,
          verdict: 'allow',
          reasons: decision.assumptions.map((assumption) => `permitted under an assumption: ${assumption}`),
        },
      });
    }
  }

  const summary = rejected.map((entry) => {
    const tag = entry.decision.verdict === 'allow' ? 'allowed-with-assumption' : entry.stage;
    return `${entry.displayName} [${tag}]: ${entry.decision.reasons.join('; ')}`;
  });

  return { eligible, rejected, summary };
}

// ---------------------------------------------------------------------------
// Phase 2 — deterministic ranking
// ---------------------------------------------------------------------------

/**
 * Billing rank: lower is better.
 *
 * `free` and `local` tie at 0 because neither can produce a charge. `subscription_included` is 1 —
 * it costs nothing *marginal*, but it draws on something the founder paid for. `unknown` ranks last
 * among usable classes: a resource whose billing nobody established should never be preferred over
 * one that is known, under any policy.
 */
export const BILLING_RANK: Record<BillingClass, number> = {
  free: 0,
  local: 0,
  subscription_included: 1,
  metered: 2,
  unknown: 3,
};

/**
 * Allowance confidence rank: lower is better.
 *
 * Preference order encodes "how much do I know": a live reported number beats a stale one, which
 * beats never having looked. It is deliberately *not* "most remaining", because a resource with a
 * huge unverified number is less trustworthy than one with a small verified number, and a router
 * that always picked "most remaining" would chase estimates (V.5).
 */
export function allowanceRank(snapshot: AllowanceSnapshot): number {
  const verdict = interpretAllowance(snapshot);
  if (verdict.kind === 'exhausted') return 4;
  if (verdict.kind === 'unknown') {
    if (verdict.reason === 'never_observed') return 3;
    if (verdict.reason === 'contradicted') return 3;
    return 2; // stale or observer-could-not-tell — we looked, and the look was inconclusive
  }
  return snapshot.stale ? 1 : 0;
}

/** Health rank: lower is better. */
const HEALTH_RANK: Record<string, number> = {
  healthy: 0,
  degraded: 1,
  failing: 2,
  circuit_open: 3,
};

export interface RankedCandidate {
  candidate: ResourceCandidate;
  /** The comparison tuple, exposed so a report can explain the order without recomputing it. */
  tuple: {
    billingRank: number;
    allowanceRank: number;
    priority: number;
    healthRank: number;
    key: string;
  };
  /** Position, 0-based. */
  position: number;
  explanation: string;
}

/**
 * Rank eligible candidates.
 *
 * Comparison is lexicographic over `(billingRank, allowanceRank, -priority, healthRank, key)`.
 * Negating priority makes it descending; the key makes the order total, so ties never depend on
 * input order (V.21).
 */
export function rank(candidates: ResourceCandidate[]): RankedCandidate[] {
  const tuples = candidates.map((candidate) => ({
    candidate,
    tuple: {
      billingRank: BILLING_RANK[candidate.billingClass],
      allowanceRank: allowanceRank(candidate.snapshot),
      priority: candidate.priority,
      healthRank: HEALTH_RANK[candidate.axes.health] ?? 3,
      key: resourceKeyString(candidate.key),
    },
  }));

  tuples.sort((a, b) => {
    if (a.tuple.billingRank !== b.tuple.billingRank) return a.tuple.billingRank - b.tuple.billingRank;
    if (a.tuple.allowanceRank !== b.tuple.allowanceRank) return a.tuple.allowanceRank - b.tuple.allowanceRank;
    if (a.tuple.priority !== b.tuple.priority) return b.tuple.priority - a.tuple.priority;
    if (a.tuple.healthRank !== b.tuple.healthRank) return a.tuple.healthRank - b.tuple.healthRank;
    return a.tuple.key.localeCompare(b.tuple.key);
  });

  return tuples.map((entry, position) => ({
    candidate: entry.candidate,
    tuple: entry.tuple,
    position,
    explanation: explain(entry.tuple, position),
  }));
}

function explain(tuple: RankedCandidate['tuple'], position: number): string {
  const billing = Object.entries(BILLING_RANK)
    .filter(([, value]) => value === tuple.billingRank)
    .map(([name]) => name)
    .join('/');
  return (
    `rank ${position + 1}: billing class ${billing} (${tuple.billingRank}), ` +
    `allowance confidence ${['fresh-reported', 'stale-reported', 'inconclusive', 'never-observed', 'exhausted'][tuple.allowanceRank] ?? 'unknown'}, ` +
    `priority ${tuple.priority}, health ${tuple.healthRank}`
  );
}

/**
 * The complete selection: filter, then rank, then take the head.
 *
 * Returns `null` when nothing is eligible — with `summary` explaining every rejection, so "no
 * resource available" is never an unexplained outcome.
 */
export function selectResource(request: EligibilityRequest): {
  selected: RankedCandidate | null;
  eligible: RankedCandidate[];
  rejected: RejectedCandidate[];
  summary: string[];
} {
  const eligibility = filterEligible(request);
  const ranked = rank(eligibility.eligible);
  return {
    selected: ranked[0] ?? null,
    eligible: ranked,
    rejected: eligibility.rejected,
    summary: eligibility.summary,
  };
}

/**
 * V.23 — every rejection retains evidence.
 *
 * Given a selection, produce the report a user sees. The signature is narrow on purpose: it takes
 * what `selectResource` returned and nothing else, so a report cannot be assembled from a different
 * decision than the one that was made.
 */
export function explainSelection(result: ReturnType<typeof selectResource>): string {
  const lines: string[] = [];
  if (result.selected === null) {
    lines.push('No resource is eligible. Every candidate was rejected:');
  } else {
    lines.push(`Selected ${result.selected.candidate.displayName} (${result.selected.explanation}).`);
    const alternatives = result.eligible.slice(1);
    if (alternatives.length > 0) {
      lines.push(`Next best: ${alternatives.map((a) => a.candidate.displayName).join(', ')}.`);
    }
  }
  for (const entry of result.summary) lines.push(`  - ${entry}`);
  return lines.join('\n');
}

/** Status of each candidate, for observability (CP-12). Read-only, no side effects (V.30). */
export function describeCandidates(candidates: ResourceCandidate[]): string[] {
  return candidates.map((candidate) => {
    const status = deriveStatus(candidate.axes);
    return `${candidate.displayName}: ${status.status}${status.blockers.length > 0 ? ` (${status.blockers[0].detail})` : ''}`;
  });
}
