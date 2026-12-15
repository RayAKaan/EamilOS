import type { AvailabilityAxes, AuthenticationState, HealthState } from './AvailabilityState.js';
import type { ResourceKey } from './ResourceIdentity.js';

/**
 * EAM-P05 CP-02 — P05-D-01: production observation and readiness.
 *
 * ## The gap this closes
 *
 * CP-01 composed the resource authority correctly and then refused every resource on a fresh
 * installation, because nothing had established `authentication`. That refusal was right; the gap was
 * that the product already **had** the evidence and never connected it.
 *
 * `UniversalAgentRegistry.health()` reports `authenticated` as a genuine tri-state — `true`,
 * `false`, or `'unknown'` — derived from `AuthenticationManager.inspect()`, which checks declared
 * credential environment variables, config files, and agents that declare no auth requirement. That
 * is real observation, not inference: `'missing'` is established by finding nothing where the agent's
 * own definition says a credential belongs.
 *
 * ## What this module will and will not conclude
 *
 * | Discovery says | Axis | Refusal? |
 * |---|---|---|
 * | `authenticated: true` | `authenticated` | Permitted |
 * | `authenticated: false` | `not_authenticated` | **Refused**, naming authentication |
 * | `authenticated: 'unknown'` | `not_probed` | **Refused** — unknown is not permission |
 * | not installed | `installation: not_installed` | Refused |
 * | not reported at all | `not_probed` | Refused |
 *
 * The `'unknown'` row is the one that matters. It would be easy — and wrong — to treat "discovery did
 * not complain" as authentication. An agent whose definition declares credentials that the
 * AuthenticationManager could not locate is `missing`, not unknown; an agent whose check simply did not
 * run is `unknown`, and unknown refuses. **Nothing here fabricates a fact to make a route appear.**
 *
 * ## Why readiness is a separate module from the authority
 *
 * The authority (`ResourceAuthority.ts`) is deliberately ignorant of *how* facts are established. It
 * accepts an `axes` callback (CP-01) and refuses everything when the caller supplies nothing. This
 * module is the caller: it reads discovery and produces the callback. That separation is what lets a
 * test remove the discovery signal and require the route to disappear (P05-D-01 closure criterion),
 * and it is why the authority cannot be quietly taught to assume.
 */

/** What discovery reports about one harness, in the registry's own vocabulary. */
export interface HarnessDiscoverySignal {
  harnessId: string;
  installed: boolean;
  /**
   * The registry's tri-state. `'unknown'` means the check did not establish either answer, which is
   * materially different from `false` (the check ran and found nothing).
   */
  authenticated: boolean | 'unknown';
  /** The registry's own readiness verdict: every check passed. */
  ready: boolean;
  /** Failing check detail, when there is one. Surfaced in refusals so the user knows what to fix. */
  detail?: string;
  /** Per-check detail, keyed by check name (`platform`, `installed`, `protocol`, `authentication`). */
  checks?: Record<string, { ok: boolean; detail?: string }>;
}

export interface ReadinessOptions {
  /**
   * Whether a harness that is installed, authenticated and ready may be treated as healthy.
   *
   * Default `true`, and deliberately narrow: it asserts that a harness which passed its own health
   * checks is not currently circuit-broken. It says nothing about allowance, which comes from the
   * observation store.
   */
  treatReadyAsHealthy?: boolean;
}

export interface ReadinessProjection {
  axesFor(key: ResourceKey): Partial<AvailabilityAxes> | undefined;
  /** Human-readable explanation of what was and was not established, for inspection and refusal text. */
  describe(harnessId: string): string;
}

const AUTH_AXIS: Record<string, AuthenticationState> = {
  true: 'authenticated',
  false: 'not_authenticated',
  unknown: 'not_probed',
};

/**
 * Project discovery signals into availability axes.
 *
 * A harness absent from `signals` yields `undefined`, which the authority treats as "no facts" — the
 * refusal path CP-01 established. Absence must never read as success.
 */
export function projectReadiness(
  signals: ReadonlyArray<HarnessDiscoverySignal>,
  options: ReadinessOptions = {},
): ReadinessProjection {
  const byHarness = new Map<string, HarnessDiscoverySignal>();
  for (const signal of signals) byHarness.set(signal.harnessId, signal);
  const treatReadyAsHealthy = options.treatReadyAsHealthy ?? true;

  const axesFor = (key: ResourceKey): Partial<AvailabilityAxes> | undefined => {
    const signal = byHarness.get(key.harnessId);
    if (signal === undefined) return undefined;

    const installation: AvailabilityAxes['installation'] = signal.installed ? 'installed' : 'not_installed';
    const authentication = AUTH_AXIS[String(signal.authenticated)] ?? 'not_probed';

    // Health answers exactly one question: have recent attempts been failing? It is NOT a summary of
    // the other axes.
    //
    // The first version of this projection set `health: 'failing'` whenever authentication was
    // missing, which made the availability gate report "recent attempts have failed repeatedly" to a
    // user whose actual problem was that no credential was configured. A derived symptom that masks
    // its cause is worse than no symptom: the user fixes the wrong thing. Each axis now carries its
    // own fact, and the gate names the first blocker — which will be `authentication`.
    const health: HealthState =
      !signal.installed ? 'failing'
        : signal.ready && treatReadyAsHealthy ? 'healthy'
          : 'degraded';

    return { installation, authentication, health };
  };

  const describe = (harnessId: string): string => {
    const signal = byHarness.get(harnessId);
    if (signal === undefined) {
      return `${harnessId}: discovery reported nothing, so installation and authentication are unknown`;
    }
    const parts = [
      signal.installed ? 'installed' : 'not installed',
      signal.authenticated === true ? 'authenticated'
        : signal.authenticated === false ? 'authentication missing'
          : 'authentication not established by the check',
      signal.ready ? 'ready' : 'not ready',
    ];
    const failing = signal.checks
      ? Object.entries(signal.checks).filter(([, check]) => !check.ok).map(([name, check]) => `${name}: ${check.detail ?? 'failed'}`)
      : [];
    const detail = failing.length > 0 ? ` (${failing.join('; ')})` : signal.detail ? ` (${signal.detail})` : '';
    return `${harnessId}: ${parts.join(', ')}${detail}`;
  };

  return { axesFor, describe };
}

/**
 * Build the authority's `axes` callback from real discovery.
 *
 * This is the production wiring P05-D-01 was raised for. It composes the readiness projection with
 * any caller-supplied probe facts: a caller that has established something discovery cannot (an
 * allowance observed over the wire, say) supplies it, and it wins — because it came from something
 * that actually looked.
 */
export function readinessAxes(
  signals: ReadonlyArray<HarnessDiscoverySignal>,
  options: ReadinessOptions & { probe?: (key: ResourceKey) => Partial<AvailabilityAxes> | undefined } = {},
): (key: ResourceKey) => Partial<AvailabilityAxes> | undefined {
  const projection = projectReadiness(signals, options);
  return (key) => {
    const discovered = projection.axesFor(key);
    const probed = options.probe?.(key);
    if (discovered === undefined && probed === undefined) return undefined;
    return { ...(discovered ?? {}), ...(probed ?? {}) };
  };
}
