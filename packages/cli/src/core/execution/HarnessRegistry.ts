import { UniversalAgentRegistry } from '../agents/universal/UniversalAgentRegistry.js';
import { diagTrace } from '../diagnostics/DiagTrace.js';
import { ExecutionStore as UniversalExecutionStore } from '../agents/universal/ExecutionStore.js';
import { createUniversalHarnessAdapters } from './UniversalHarnessAdapter.js';
import type { HarnessAdapter } from './HarnessAdapter.js';
import type {
  HarnessAvailability,
  HarnessDescriptor,
  HarnessHealth,
  HarnessStatus,
} from './types.js';
import { HarnessDescriptorSchema } from './types.js';
import { OpenDotsHarnessAdapter } from './OpenDotsHarnessAdapter.js';

export class HarnessRegistry {
  private readonly adapters = new Map<string, HarnessAdapter>();
  private readonly descriptors = new Map<string, HarnessDescriptor>();
  private readonly healthState = new Map<string, HarnessHealth>();
  /** Whether availability has been detected for the current dispatch wave (P07-D-18). */
  private waveRefreshed = false;
  private waveRefreshInFlight: Promise<unknown> | null = null;

  constructor(autoRegisterCli = true, universalRegistry = new UniversalAgentRegistry(), store = new UniversalExecutionStore()) {
    if (autoRegisterCli) {
      for (const adapter of createUniversalHarnessAdapters(universalRegistry, store)) {
        this.register(adapter);
      }
    }

    const openDotsUrl = process.env.EAMILOS_OPENDOTS_URL?.trim();
    if (openDotsUrl) {
      this.register(new OpenDotsHarnessAdapter({
        baseUrl: openDotsUrl,
        agentId: process.env.EAMILOS_OPENDOTS_AGENT_ID?.trim() || 'default',
        token: process.env.EAMILOS_OPENDOTS_TOKEN,
      }));
    }
  }

  register(adapter: HarnessAdapter): void {
    const descriptor = HarnessDescriptorSchema.parse(adapter.descriptor);
    this.adapters.set(descriptor.id, adapter);
    this.descriptors.set(descriptor.id, descriptor);
  }

  unregister(harnessId: string): boolean {
    this.healthState.delete(harnessId);
    this.descriptors.delete(harnessId);
    return this.adapters.delete(harnessId);
  }

  get(harnessId: string): HarnessAdapter | undefined {
    return this.adapters.get(harnessId);
  }

  descriptor(harnessId: string): HarnessDescriptor | undefined {
    return this.descriptors.get(harnessId);
  }

  list(): HarnessDescriptor[] {
    return Array.from(this.descriptors.values()).map((descriptor) => ({
      ...descriptor,
      availability: { ...descriptor.availability },
    }));
  }

  health(harnessId: string): HarnessHealth | undefined {
    return this.healthState.get(harnessId);
  }

  /**
   * Descriptors already established, without re-probing.
   *
   * ## Why this exists (P07-D-18, P1)
   *
   * `refresh()` re-detects EVERY registered adapter — 35 of them — and each detect spawns a version
   * probe of a real CLI. In this environment that costs ~2.4 seconds, and `HarnessScheduler.execute`
   * called it unconditionally at the start of every execution. Three concurrent executions therefore
   * serialised behind three separate 2.4-second refreshes: measured `refresh` 2427ms, `lease` 2ms,
   * `harness run` 411ms. The attempts overlapped only AFTER a serialised prologue, so a three-way
   * parallel dispatch took ~2.7s for 3 x 400ms of actual work.
   *
   * A probe result does not change between two executions dispatched in the same wave, so refreshing
   * once per wave is enough. `refreshOncePerWave` supplies that; the public `refresh` is unchanged for
   * callers that genuinely want fresh detection.
   */
  async refreshOncePerWave(): Promise<HarnessDescriptor[]> {
    if (this.waveRefreshed) return this.list();
    if (this.waveRefreshInFlight !== null) {
      // A concurrent caller waits for the SAME refresh rather than starting a second.
      await this.waveRefreshInFlight;
      return this.list();
    }
    this.waveRefreshInFlight = this.refresh().finally(() => {
      this.waveRefreshInFlight = null;
      this.waveRefreshed = true;
    });
    await this.waveRefreshInFlight;
    return this.list();
  }

  /**
   * Begin a new dispatch wave: the next `refreshOncePerWave` will re-detect.
   *
   * Called by the dispatcher at the start of each wave, so freshness is bounded by the wave rather
   * than by the individual execution.
   */
  beginWave(): void {
    this.waveRefreshed = false;
  }

  async refresh(harnessId?: string): Promise<HarnessDescriptor[]> {
    const adapters = harnessId
      ? [this.adapters.get(harnessId)].filter(
          (adapter): adapter is HarnessAdapter => Boolean(adapter),
        )
      : Array.from(this.adapters.values());

    const refreshes = await Promise.all(
      adapters.map(async (adapter, index) => {
        const harness = adapter.descriptor.id;
        diagTrace('registry.probe.start', { index, harness });
        const availability = await adapter.detect();
        diagTrace('registry.probe.detected', { index, harness, installed: availability.installed, executable: availability.executable });
        const health = await adapter.health();
        diagTrace('registry.probe.end', { index, harness, status: health.status });
        const descriptor = this.descriptors.get(adapter.descriptor.id);
        if (!descriptor) return undefined;

        const status = this.statusFor(availability, health);
        const updated: HarnessDescriptor = HarnessDescriptorSchema.parse({
          ...descriptor,
          status,
          version: descriptor.version,
          availability,
        });

        return { updated, health };
      }),
    );

    for (const refreshed of refreshes) {
      if (refreshed === undefined) continue;
      this.descriptors.set(refreshed.updated.id, refreshed.updated);
      this.healthState.set(refreshed.updated.id, refreshed.health);
    }

    return this.list();
  }

  available(): HarnessDescriptor[] {
    const now = Date.now();

    return this.list().filter((descriptor) => {
      if (descriptor.status !== 'AVAILABLE') return false;

      const health = this.healthState.get(descriptor.id);
      if (!health?.cooldownUntil) return true;

      return Date.parse(health.cooldownUntil) <= now;
    });
  }

  markFailure(
    harnessId: string,
    status: Extract<
      HarnessStatus,
      'QUOTA_EXHAUSTED' | 'AUTH_FAILED' | 'UNAVAILABLE' | 'COOLDOWN'
    >,
    failure: HarnessHealth['lastFailure'],
    cooldownUntil?: string,
  ): void {
    const descriptor = this.descriptors.get(harnessId);
    if (!descriptor) return;

    const previous = this.healthState.get(harnessId);
    const now = new Date().toISOString();

    this.descriptors.set(harnessId, {
      ...descriptor,
      status,
    });

    this.healthState.set(harnessId, {
      harnessId,
      status,
      lastCheckedAt: now,
      successCount: previous?.successCount ?? 0,
      failureCount: (previous?.failureCount ?? 0) + 1,
      consecutiveFailures: (previous?.consecutiveFailures ?? 0) + 1,
      lastFailure: failure,
      cooldownUntil,
    });
  }

  markSuccess(harnessId: string): void {
    const descriptor = this.descriptors.get(harnessId);
    if (!descriptor) return;

    const previous = this.healthState.get(harnessId);
    const now = new Date().toISOString();

    this.descriptors.set(harnessId, {
      ...descriptor,
      status: 'AVAILABLE',
    });

    this.healthState.set(harnessId, {
      harnessId,
      status: 'AVAILABLE',
      lastCheckedAt: now,
      successCount: (previous?.successCount ?? 0) + 1,
      failureCount: previous?.failureCount ?? 0,
      consecutiveFailures: 0,
    });
  }

  private statusFor(
    availability: HarnessAvailability,
    health: HarnessHealth,
  ): HarnessStatus {
    if (!availability.installed) return 'NOT_INSTALLED';
    if (!availability.authenticated) return 'AUTH_REQUIRED';
    if (!availability.executable) return 'UNAVAILABLE';
    if (health.status === 'QUOTA_EXHAUSTED') return 'QUOTA_EXHAUSTED';
    return 'AVAILABLE';
  }
}
