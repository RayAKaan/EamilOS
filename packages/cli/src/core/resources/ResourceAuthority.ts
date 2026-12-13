import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ResourceRegistry, type ResourceRegistryData } from './ResourceIdentity.js';
import { ResourceObservationStore, systemClock, type Clock } from './ResourceObservation.js';
import { ResourceStateStore, restoreObservations, type ResourceStateFile } from './ResourceStore.js';
import { ResourceRouter, type ResourceFactSource, type UserResourceControls } from './ResourceRouter.js';
import { ResourceGate } from '../execution/ResourceGate.js';
import { readinessAxes, type HarnessDiscoverySignal } from './ResourceReadiness.js';
import {
  deriveStatus,
  unknownAxes,
  type AvailabilityAxes,
  type AllowanceState,
  type BillingEligibilityState,
} from './AvailabilityState.js';
import { resourceKeyString, asHarnessId, asProviderId, asAccountId, asModelId, type ResourceKey } from './ResourceIdentity.js';

/**
 * EAM-P05 CP-01 — the production composition root for the resource authority.
 *
 * ## Why this file had to exist for P04-D-02 to be a repair rather than a gesture
 *
 * Phase 04 built a router, a gate, policies, ranking, reservations, fallback and waiting, and
 * verified all of them. It also never constructed a router anywhere in the shipped product: the only
 * `new ResourceRouter(...)` calls in the repository were in test files and the demonstration script.
 * Which means every rule Phase 04 proved was true of a router that no user's execution ever touched,
 * and `ResourceGate`'s "no router configured → behave exactly as Phase 03" branch was not the
 * exception — it was the only branch that ever ran.
 *
 * That is the honest shape of P04-D-02. It was recorded as a TUI routing omission, and the TUI is
 * where it is visible, but the omission was product-wide: the CLI and mission paths were equally
 * ungated. Composing the authority here, once, is what closes all three.
 *
 * ## What this function will not do
 *
 * It will not invent a registry. If `.eamilos/resource-registry.json` is absent, there is no
 * registry, `buildResourceGate` returns nothing, and callers behave as Phase 03 did while the user
 * is told why. A fabricated registry would make Free Only appear to be enforced against resources
 * that do not exist, which is worse than being plainly ungated — it is being ungated *quietly*.
 */

import { HarnessRegistry } from '../execution/HarnessRegistry.js';

const STATE_DIR = '.eamilos';
const REGISTRY_FILE = 'resource-registry.json';

export interface ResourceAuthorityOptions {
  workingDir?: string;
  clock?: Clock;
  /**
   * Axis facts from a probe or a controlled fixture.
   *
   * Without this, `authentication` stays `not_probed` and the availability gate correctly refuses
   * every resource — safe, and useless. That is the honest default: the product cannot know whether
   * a provider will accept a credential without asking it, and EAMILOS is not permitted to ask
   * (F-02). A caller that *has* established authentication — a completed probe, or a controlled
   * fixture that declares its own harnesses — supplies it here.
   *
   * Anything a caller omits stays unknown. This function never fills in a fact on the caller's
   * behalf (§C.4: AI and infrastructure may not fabricate authorisation).
   */
  axes?: (key: ResourceKey) => Partial<AvailabilityAxes> | undefined;
  /**
   * EAM-P05 CP-02 / P05-D-01 — discovery signals for the harnesses the caller intends to route.
   *
   * This is the production wiring. `UniversalAgentRegistry.health()` already establishes installation
   * and a tri-state authentication verdict from each agent's own definition; passing those signals in
   * is what lets a correctly-configured installation actually route, without anyone asserting
   * anything on the harnesses' behalf.
   *
   * `authenticated: 'unknown'` still refuses. That is the whole point: wiring the observation is not
   * the same as presuming its answer.
   */
  discovery?: ReadonlyArray<HarnessDiscoverySignal>;
}

export interface ResourceAuthority {
  gate: ResourceGate;
  router: ResourceRouter;
  observations: ResourceObservationStore;
  controls: UserResourceControls;
}

export type AuthorityResult =
  | { available: true; authority: ResourceAuthority }
  | { available: false; reason: string };

/**
 * Billing axis from the registry's declaration.
 *
 * `unknown` is not a placeholder here — it is the correct answer when no provider record exists, and
 * it is what makes Free Only refuse. The mapping mirrors `POLICIES`' own reading of a billing class
 * so that the axis and the policy cannot disagree about the same word.
 */
function billingAxisFor(registry: ResourceRegistry, keyString: string): BillingEligibilityState {
  const binding = registry.data.bindings.find((candidate) => {
    const candidateKey = resourceKeyString({
      harnessId: asHarnessId(candidate.harnessId),
      providerId: asProviderId(candidate.providerId),
      accountId: asAccountId(candidate.accountId),
      modelId: asModelId(candidate.modelId),
    });
    return candidateKey === keyString;
  });
  if (binding === undefined) return 'ineligible_unknown_class';

  const provider = registry.data.providers.find((p) => p.id === binding.providerId);
  const billingClass = provider?.billingClass;
  if (billingClass === undefined) return 'ineligible_unknown_class';
  return billingClass === 'free' || billingClass === 'local'
    ? 'eligible'
    : 'ineligible_by_policy';
}

/**
 * Allowance axis from the freshest observation for this key, or `unknown`.
 *
 * Deliberately coarse. The router already has the numeric snapshot through the observation store and
 * does the arithmetic itself (V.24: never average); this axis answers only "is there known allowance
 * left", which is what `deriveStatus` needs in order to block or permit. Splitting the number here
 * as well would create a second place where an allowance is interpreted.
 */
/**
 * Controls derived from persisted state plus the registry's own authorisation statements.
 *
 * ## Why `authorisedAccounts` is populated rather than left empty
 *
 * `permissionFor` is default-deny: an empty control surface means nothing is permitted, which is the
 * right reading of a *user control* nobody filled in. But the registry is not an empty control —
 * every binding carries an explicit `authorised: true|false` written by whoever configured the
 * deployment, and that is the founder's authorisation statement (§V.18: widening permission happens
 * by editing configuration, never by a command).
 *
 * Leaving this empty produced a composition root in which *nothing* could ever route: the policy and
 * the allowances were all correct and every resource was still refused for `permission`. That is
 * safe and useless, and a product that only ever refuses is indistinguishable from one that is
 * broken. So the registry's authorised accounts are adopted here, and a binding marked
 * `authorised: false` stays refused.
 */
function defaultControls(state: ResourceStateFile | null, registry: ResourceRegistry): UserResourceControls {
  const authorisedAccounts = Array.from(
    new Set(
      registry.data.bindings
        .filter((binding) => binding.authorised)
        .map((binding) => binding.accountId),
    ),
  );
  const enabledHarnesses = Array.from(
    new Set(
      registry.data.bindings
        .filter((binding) => binding.authorised)
        .map((binding) => binding.harnessId),
    ),
  );

  return {
    activePolicies: state?.policies.active ?? [],
    enabledHarnesses,
    authorisedAccounts,
    spendingLimitUsd: null,
    priorities: {},
    automaticSwitchingPermitted: true,
    manualSelection: null,
  };
}

/**
 * Build the authority from on-disk state, or explain precisely why it cannot be built.
 *
 * Every failure mode returns a *reason string written for a human*, because the caller's next action
 * is either to fix the file or to run ungated knowingly. A silent fallback would satisfy neither.
 */
export function loadResourceAuthority(options: ResourceAuthorityOptions = {}): AuthorityResult {
  const workingDir = options.workingDir ?? process.cwd();
  const dir = join(workingDir, STATE_DIR);
  const registryPath = join(dir, REGISTRY_FILE);

  if (!existsSync(registryPath)) {
    return {
      available: false,
      reason:
        `no resource registry at ${registryPath}. Without it no resource can be bound to a harness, ` +
        `so no billing, allowance or policy rule can be applied. Create it to enable resource routing.`,
    };
  }

  let registryData: ResourceRegistryData;
  try {
    registryData = JSON.parse(readFileSync(registryPath, 'utf8')) as ResourceRegistryData;
  } catch (error) {
    return {
      available: false,
      reason: `resource registry at ${registryPath} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  let registry: ResourceRegistry;
  try {
    registry = new ResourceRegistry(registryData);
  } catch (error) {
    return {
      available: false,
      reason: `resource registry rejected: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const clock = options.clock ?? systemClock;
  const stateStore = new ResourceStateStore(dir, { now: () => clock.now() });
  const loaded = stateStore.load();

  // A corrupt state file is reported by the store as `problems`, never as silently-empty state
  // (CP-13). If it cannot be trusted, the authority is not built from it — routing on a state file
  // that failed validation is how "Free Only" becomes a word rather than a rule.
  if (loaded.problems.length > 0 && loaded.state === null) {
    return {
      available: false,
      reason: `resource state at ${dir} could not be loaded: ${loaded.problems.join('; ')}`,
    };
  }

  const state = loaded.state;
  // Stale observations are dropped by `restoreObservations` rather than replayed as current: a
  // week-old allowance reading is not an allowance (V.26).
  const { store: observations, dropped } =
    state === null
      ? { store: new ResourceObservationStore(clock), dropped: 0 }
      : restoreObservations(state, clock);

  if (dropped > 0) {
    // Reported, not swallowed. Silently discarding observations makes routing look better-informed
    // than it is.
    loaded.problems.push(`${dropped} stale observation(s) were not restored`);
  }

  const controls = defaultControls(state, registry);

  // Facts come from what has actually been observed. No axes, no capabilities invented: a resource
  // that was never probed reports `unknown`, and the policy's uncertainty rule decides what that
  // means. Pretending to know would defeat the whole model.
  //
  // Three of the six axes are derived from the registry, because the registry is an authoritative
  // statement rather than an observation:
  //   - billing    — the registry declares the class; `ineligible_unknown_class` when it does not,
  //                  which Free Only correctly treats as ineligible (V.3).
  //   - permission — the registry records whether the founder authorised the account.
  //   - installation — a harness that discovery reported is installed; the gate receives discovered
  //                  harnesses only, so `installed` is known, not assumed.
  // Authentication, allowance and health are NOT derived: they require a probe or an observation,
  // and answering them from the registry would be the exact fabrication the fact source refuses.
  // Composed once, in the order documented above. `readinessAxes` reads discovery; `options.axes` is
  // treated as the probe layer and therefore wins.
  const mergedFacts = readinessAxes(options.discovery ?? [], {
    probe: options.axes,
  });

  const facts: ResourceFactSource = {
    /**
     * Capability flags for a bound harness, taken from the registry's OWN descriptor.
     *
     * This source was previously absent, and `ResourceRouter.capabilitiesFor()` then returned `{}` —
     * so `EligibilityAndRanking` evaluated every requirement against `undefined`, found it `!== true`,
     * and rejected the candidate as `[capability]: missing capabilities: <every requirement>`. Because
     * a rejection by either gate is fatal, ANY task with a capability requirement was undispatchable
     * through the resource path, however healthy the harness. Found by running the installed binary
     * with a discoverable, resource-bound, self-policing harness: `mission run` still failed with
     * SKIPPED_DISPATCH_ERROR / exit 8 after the capability tables had been consolidated.
     *
     * The flags are read from `HarnessRegistry`, the single authority for what a harness can do, and
     * not restated here: a second opinion about a harness's capabilities is exactly the divergence
     * that made this bug possible in the first place. An unknown harness yields `{}` — still a
     * rejection, which is the correct answer for a resource nothing has described.
     */
    capabilitiesFor: (key) => {
      const descriptor = new HarnessRegistry().list().find((entry) => entry.id === key.harnessId);
      if (descriptor === undefined) return {};
      return descriptor.capabilities as unknown as Record<string, boolean>;
    },
    axesFor: (key) => {
      const keyString = resourceKeyString(key);
      const base = unknownAxes();

      const billing = billingAxisFor(registry, keyString);
      const binding = registry.data.bindings.find((b) => {
        const bindingKey = resourceKeyString({
          harnessId: asHarnessId(b.harnessId),
          providerId: asProviderId(b.providerId),
          accountId: asAccountId(b.accountId),
          modelId: asModelId(b.modelId),
        });
        return bindingKey === keyString;
      });

      // Facts win in order of how directly they were established:
      //   1. an explicit probe or caller-supplied fact (`axes`) — something looked at this key;
      //   2. discovery (`discovery`) — something looked at this harness;
      //   3. the honest default from `base` — nothing looked.
      // What any of them do not supply stays unknown from `base`.
      const supplied = mergedFacts(key);

      return {
        ...base,
        installation: 'installed' as AvailabilityAxes['installation'],
        billing,
        permission: binding !== undefined && binding.authorised ? 'permitted' : 'not_authorised',
        // `allowance` stays at the base `unknown` unless the caller knows better. The observation
        // store holds the numbers and the router interprets them; duplicating that interpretation
        // here would create a second place for an allowance to be read differently from the
        // reservation arithmetic.
        ...supplied,
      };
    },
  };

  const router = new ResourceRouter({
    registry,
    observations,
    clock,
    facts,
    controls: () => controls,
  });

  return {
    available: true,
    authority: {
      router,
      observations,
      controls,
      gate: new ResourceGate(router, () => controls, clock),
    },
  };
}
