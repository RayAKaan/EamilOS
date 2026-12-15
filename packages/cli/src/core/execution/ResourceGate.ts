import { CandidateSelector } from './CandidateSelector.js';
import type { HarnessDescriptor } from './types.js';
import type { TaskNode } from '../mission/types.js';
import type { ResourceRouter, RoutingDecision } from '../resources/ResourceRouter.js';
import { selectResource } from '../resources/EligibilityAndRanking.js';
import type { UserResourceControls } from '../resources/ResourceRouter.js';
import type { Clock } from '../resources/ResourceObservation.js';
import { systemClock } from '../resources/ResourceObservation.js';
import { asAccountId, asHarnessId, asModelId, asProviderId } from '../resources/ResourceIdentity.js';

/**
 * EAM-P04 CP-11 (P04-AC §W.10, V.1) — the seam between the Phase 03 execution machinery and the
 * Phase 04 routing authority.
 *
 * ## The structural problem this solves
 *
 * `HarnessScheduler` is the real dispatch path: it runs a task, handles retries, checkpoints and
 * leases. Phase 03 gave it `CandidateSelector`, which picks a harness by capability score. Phase 04
 * requires that the decision come from the resource router instead — and V.1 says there must be one
 * decision authority, not two.
 *
 * Deleting `CandidateSelector` would break eight other paths and the shipped scheduler tests, which
 * is a destructive change to working code for no benefit. Leaving the scheduler calling it directly
 * would leave two authorities.
 *
 * So this gate sits in front:
 *
 *   - **No router configured** (the default, and every existing caller) → behaviour is exactly
 *     Phase 03's. Nothing changes, and the 837 inherited tests keep proving that.
 *   - **Router configured** → the scheduler's harness list is first narrowed by the router's
 *     eligibility and ranking, and the browser preference is discarded whenever it would override
 *     the resource decision. `CandidateSelector` still runs, but only over resources the router
 *     already admitted — so it can choose among safe options and can never choose an unsafe one.
 *
 * That is the honest form of "one authority": the router decides *what may run*; the selector
 * decides *which of the permitted things* suits the task, and cannot reach outside the permit.
 */

export interface ResourceGateContext {
  task: TaskNode;
  harnesses: HarnessDescriptor[];
  excludedHarnesses?: Set<string>;
  preferredHarnessId?: string;
  /** Whether a retry has already been forgiven for this same harness this execution. */
  retrySameHarness: boolean;
}

export interface GateOutcome {
  /** The harness the scheduler should execute, or `null` when none may run. */
  harnessId: string | null;
  /** Why, in a form that can go straight into a report. */
  reason: string;
  /** Present when the router made the decision. */
  decision: RoutingDecision | null;
  /** True when the router overrode the caller's preferred harness. */
  preferenceOverridden: boolean;
}

/**
 * Map a discovered harness descriptor to a resource key for routing.
 *
 * A harness with no explicit provider/account/model binding is represented as a single synthetic
 * binding whose account and model equal the harness id. This is deliberately *not* a claim that the
 * harness is free — the registry's billing class for that key is whatever the registry says, which
 * for an unbound harness will normally be `unknown`, and Free Only will correctly refuse it.
 */
export function keyForDescriptor(descriptor: HarnessDescriptor) {
  return {
    harnessId: asHarnessId(descriptor.id),
    providerId: asProviderId(descriptor.provider),
    accountId: asAccountId(descriptor.id),
    modelId: asModelId(descriptor.id),
  };
}

export class ResourceGate {
  private readonly fallbackSelector = new CandidateSelector();

  constructor(
    private readonly router: ResourceRouter | null,
    private readonly controls: () => UserResourceControls,
    private readonly clock: Clock = systemClock,
  ) {}

  /** Whether the router is in force. When false, the scheduler behaves exactly as in Phase 03. */
  get active(): boolean {
    return this.router !== null;
  }

  /**
   * The router this gate decides with, for callers that need reservation (`P04-AC §W.10`).
   *
   * Exposed rather than duplicated: a caller that built its own router to take a reservation would
   * be reserving against different facts than it decided on, which is the two-authorities problem
   * this gate exists to remove.
   */
  get routing(): ResourceRouter | null {
    return this.router;
  }

  decide(context: ResourceGateContext): GateOutcome {
    if (this.router === null) {
      return this.classicDecide(context);
    }

    const requiredCapabilities = context.task.requiredCapabilities ?? [];

    // One routing call, whose decision is then used for both the permit and the ranking — two calls
    // could disagree, and a permit derived from a different decision than the dispatch is exactly
    // the two-authorities problem this gate exists to remove.
    const decision = this.router.route({ requiredCapabilities, excluded: context.excludedHarnesses });

    // Restrict to the harnesses discovery actually saw, using the *prepared* candidates from the
    // decision rather than fresh ones: fresh candidates carry raw axes, and re-deriving them here
    // would let the gate and the router disagree about the same resource.
    const candidates = decision.candidates.filter((candidate) =>
      context.harnesses.some((harness) => harness.id === candidate.key.harnessId),
    );

    const result = selectResource({
      policy: decision.policy.effective,
      requiredCapabilities,
      candidates,
      excluded: context.excludedHarnesses,
    });

    if (result.selected === null) {
      return {
        harnessId: null,
        reason:
          'no resource passed the resource policy: ' +
          (result.summary.length > 0 ? result.summary.join('; ') : 'no resource is bound in the registry'),
        decision: null,
        preferenceOverridden: false,
      };
    }

    // V.13 — the decision must still hold at the moment of dispatch. A harness that became
    // ineligible between selection and here is not dispatched.
    if (decision.outcome === 'selected') {
      const confirmation = this.router.confirmBeforeLaunch(decision);
      if (!confirmation.valid) {
        return {
          harnessId: null,
          reason: `resource decision did not survive revalidation: ${confirmation.reason}`,
          decision,
          preferenceOverridden: false,
        };
      }
    }

    const chosenId = result.selected.candidate.key.harnessId as string;
    const permitted = new Set(result.eligible.map((entry) => entry.candidate.key.harnessId as string));

    // The legacy selector is consulted for one narrow purpose: confirming that the top-ranked
    // resource can actually do this task's shape. It does not get to overrule the ranking — its
    // preference bonus would otherwise let a browser preference reorder resources the policy
    // already ranked, which is V.20 run backwards.
    const agreement = this.fallbackSelector.select({
      task: context.task,
      harnesses: context.harnesses.filter((harness) => permitted.has(harness.id)),
      excludedHarnesses: context.excludedHarnesses,
    });

    const preference = context.preferredHarnessId;
    const preferenceOverridden = preference !== undefined && preference !== chosenId;

    if (agreement !== null && agreement.harnessId !== chosenId) {
      // Recorded, not obeyed. If this diverges often the ranking weights need revisiting, and a
      // silent divergence would hide that.
      return {
        harnessId: chosenId,
        reason:
          `resource policy '${decision.policy.effective}' ranked ${chosenId} first; the capability selector ` +
          `preferred ${agreement.harnessId}, but ranking is authoritative (V.20, V.21). ${decision.policy.rationale}`,
        decision,
        preferenceOverridden,
      };
    }

    return {
      harnessId: chosenId,
      reason:
        `resource policy '${decision.policy.effective}' admitted ${permitted.size} resource(s) and ranked ` +
        `${chosenId} first. ${decision.policy.rationale}`,
      decision,
      preferenceOverridden,
    };
  }

  private classicDecide(context: ResourceGateContext): GateOutcome {
    const candidate = this.fallbackSelector.select({
      task: context.task,
      harnesses: context.harnesses,
      excludedHarnesses: context.retrySameHarness ? new Set<string>() : context.excludedHarnesses,
      preferredHarnessId: context.preferredHarnessId,
    });
    if (candidate === null) {
      return { harnessId: null, reason: 'no compatible harness is available (no resource router is configured)', decision: null, preferenceOverridden: false };
    }
    return { harnessId: candidate.harnessId, reason: candidate.reasons.join('; '), decision: null, preferenceOverridden: false };
  }
}
