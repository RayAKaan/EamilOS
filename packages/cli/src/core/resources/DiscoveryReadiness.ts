import { getUniversalAgentPlatform } from '../agents/universal/UniversalAgentPlatform.js';
import type { HarnessDiscoverySignal } from './ResourceReadiness.js';

/**
 * EAM-P05 CP-02 / P05-D-01 — collect real readiness signals at startup.
 *
 * ## Why this is separate from `ResourceReadiness`
 *
 * `ResourceReadiness` is a pure projection: given signals, produce axes. It is testable without a
 * process, a filesystem or a harness. This module is the impure part — it runs the probes — and
 * keeping them apart is what allows the closure criterion "remove the discovery signal and the route
 * must disappear" to be tested with a fixture instead of by uninstalling a program.
 *
 * ## What runs, and what it costs
 *
 * `UniversalAgentRegistry.health()` spawns each agent's `--version` (or equivalent) and inspects its
 * declared credential locations. On a machine with no harnesses installed that is a handful of failed
 * `spawn` calls, each bounded by `timeoutMs`. It is the same work `AgentRegistry.detect()` already
 * does for the TUI's Agents view, so this does not add a new class of cost to startup — it reuses the
 * existing discovery path, which is what FD-005 asked for.
 *
 * ## What it refuses to do
 *
 * It does not catch an error and substitute `authenticated: true`. A probe that throws yields a
 * signal with `authenticated: 'unknown'`, which the projection turns into `not_probed`, which the
 * authority refuses. Failure to find out is reported as failure to find out.
 */

export interface CollectOptions {
  /** Per-probe timeout. Default 3000 ms, matching `UniversalAgentRegistry.health()`. */
  timeoutMs?: number;
  /** Harness ids to probe. Default: every catalogue entry. */
  only?: string[];
  /**
   * Skip probing entirely and return no signals.
   *
   * Used by non-interactive commands that must not spawn subprocesses, and by tests that are proving
   * the refusal path. Absence of signals is honest: it means nothing was checked.
   */
  skip?: boolean;
}

export async function collectDiscoverySignals(options: CollectOptions = {}): Promise<HarnessDiscoverySignal[]> {
  if (options.skip === true) return [];

  let registry: ReturnType<typeof getUniversalAgentPlatform>['registry'];
  try {
    registry = getUniversalAgentPlatform().registry;
  } catch {
    // No platform means no discovery, which means no facts. Not an error worth failing startup over;
    // it is an absence the authority will refuse on, correctly.
    return [];
  }

  const ids = options.only ?? registry.list().map((definition) => definition.id);
  const signals: HarnessDiscoverySignal[] = [];

  for (const id of ids) {
    try {
      const health = await registry.health(id, options.timeoutMs ?? 3000);
      const checks: Record<string, { ok: boolean; detail?: string }> = {};
      for (const check of health.checks) checks[check.name] = { ok: check.ok, detail: check.detail };
      signals.push({
        harnessId: id,
        installed: health.installed,
        authenticated: health.authenticated,
        ready: health.ready,
        detail: health.checks.find((check) => !check.ok)?.detail,
        checks,
      });
    } catch (error) {
      // A probe that could not run tells us nothing — including nothing good.
      signals.push({
        harnessId: id,
        installed: false,
        authenticated: 'unknown',
        ready: false,
        detail: `readiness probe failed: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  return signals;
}
