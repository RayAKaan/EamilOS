/**
 * EAM-P06 CP-06 — the Herdr (`hc` / herdr-core) terminal backend.
 *
 * Implements `TerminalBackend` (CP-04) over the verified JSON-RPC contract (CP-03).
 *
 * ## The three traps this adapter is built around
 *
 * 1. **A successful call is not a termination** (§G-31).
 *    `hc kill` on an already-finished terminal returns success. `stop()` therefore re-reads the
 *    record and reports what it observed — never `terminated: resp.ok`.
 *
 * 2. **A name is not an identity** (§G-24).
 *    Two terminals may share a name and `hc get <name>` silently resolves to the newest
 *    (CP-01 hazard 6.2). Everything here is keyed on `address`; names are labels we set and
 *    never use to address a terminal we did not just create.
 *
 * 3. **No status is normal; `done` is not completion** (§C.4, §G-19/20/21).
 *    Plain programs report `status: null`. A `done` report is the program's own word that it
 *    finished a turn, and is branded advisory in the contract type.
 *
 * ## What this class deliberately does not do
 *
 * It does not screen-scrape to infer state, does not use `--force` to get past a blocked
 * permission dialog (§C.4), and does not synthesize a status when the program reported none.
 */

import {
  observeNativeStatus,
  observeTermination,
  type NativeStatusObservation,
  type ScreenFidelity,
  type TerminalBackend,
  type TerminalBackendCapabilities,
  type TerminalFacts,
  type TerminalHandle,
  type TerminalStartRequest,
  type TerminationObservation,
} from '../backend/TerminalBackendContract.js';
import { HcRpcClient, HcRpcError } from './HcRpcClient.js';
import { discoverHerdr, type HerdrDiscovery } from './HerdrDiscovery.js';

/** The record shape `terminal.get` / `terminal.run` return, as observed in CP-01/CP-03. */
interface HcTerminalRecord {
  address: string;
  name?: string | null;
  state?: string;
  pid?: number | null;
  exit_code?: number | null;
  signal?: number | null;
  reason?: string | null;
  finished_ms?: number | null;
  screen?: string;
  reported?: boolean;
  status?: { state?: string; kind?: string | null; title?: string; msg?: string; progress?: number | null } | null;
  status_ms?: number | null;
  turn?: number | null;
}

export interface HerdrTerminalBackendOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  /** Injected discovery, so tests can exercise the unavailable paths without an hc binary. */
  readonly discovery?: HerdrDiscovery;
}

/** `terminal.read` result as observed: text, plus whether it is the whole truth. */
export interface HerdrReadResult {
  readonly text: string;
  /** False when part of what was asked for may be missing. */
  readonly complete: boolean;
  /** `screen`, `history`, or `stitched` (a full-screen app, read by scrolling it). */
  readonly how: string;
  /** Why it is incomplete: working|blocked|error for a screen, gap|unaligned for stitched. */
  readonly why?: string | null;
}

export interface HerdrStopResult {
  readonly address: string;
  /** True only when a finish record was observed. Never `resp.ok`. */
  readonly terminated: boolean;
  readonly alreadyExited: boolean;
  readonly termination: TerminationObservation;
  /** Present when termination could not be established. */
  readonly uncertainty?: string;
}

export class HerdrTerminalBackend implements TerminalBackend {
  private cached?: HerdrDiscovery;

  constructor(private readonly options: HerdrTerminalBackendOptions = {}) {}

  async capabilities(): Promise<TerminalBackendCapabilities> {
    const discovery = await this.discover();
    if (!discovery.available) {
      return {
        available: false,
        reason: discovery.reason,
        methods: [],
        nativeStatus: false,
        keep: false,
      };
    }
    return {
      available: true,
      version: discovery.version,
      generation: discovery.generation,
      methods: discovery.methods,
      nativeStatus: discovery.nativeStatus,
      keep: discovery.keep,
    };
  }

  async start(request: TerminalStartRequest): Promise<TerminalHandle> {
    const discovery = await this.requireAvailable();

    const labels: Record<string, string> = { ...(request.labels ?? {}) };
    // Correlate the core's events back to our own records without relying on the name.
    if (request.correlation?.missionId) labels['eamilos.mission'] = request.correlation.missionId;
    if (request.correlation?.taskId) labels['eamilos.task'] = request.correlation.taskId;
    if (request.correlation?.executionId) labels['eamilos.execution'] = request.correlation.executionId;

    const params: Record<string, unknown> = {
      argv: [...request.argv],
      cwd: request.cwd,
      cols: request.cols ?? 120,
      rows: request.rows ?? 40,
      labels,
    };
    if (request.env) params.env = { ...request.env };
    if (request.name) params.name = request.name;
    if (request.keep) params.keep = true;

    const record = await this.client(discovery).call<HcTerminalRecord>('terminal.run', params);

    if (!record || typeof record.address !== 'string' || record.address.length === 0) {
      // A run that produced no address did not start a terminal we can address.
      throw new Error(
        'hc accepted terminal.run but returned no address, so no terminal can be addressed. ' +
          'Refusing to report a start that cannot be observed.',
      );
    }

    const backend = this;
    return {
      address: record.address,
      facts: () => backend.facts(record.address),
    };
  }

  /** Read the facts for one terminal. Every observation comes from a fresh `terminal.get`. */
  async facts(address: string): Promise<TerminalFacts> {
    const discovery = await this.requireAvailable();
    const record = await this.client(discovery).call<HcTerminalRecord>('terminal.get', { terminal: address });

    return {
      address: record.address,
      name: record.name ?? null,
      state: record.state === 'finished' ? 'finished' : 'live',
      pid: typeof record.pid === 'number' ? record.pid : null,
      termination: observeTermination({
        state: record.state ?? null,
        finishedMs: record.finished_ms ?? null,
        exitCode: record.exit_code ?? null,
        signal: record.signal ?? null,
        reason: record.reason ?? null,
      }),
      nativeStatus: observeNativeStatus({
        status: record.status ?? null,
        reported: record.reported ?? null,
        statusMs: record.status_ms ?? null,
        turn: record.turn ?? null,
      }),
      screenFidelity: (record.screen === 'inexact' ? 'inexact' : 'exact') as ScreenFidelity,
    };
  }

  /**
   * End a terminal and report **what was observed**.
   *
   * Reads the record first so an already-finished terminal is reported as `alreadyExited`
   * rather than as a fresh termination — `hc kill` returns success either way, and this is the
   * §G-31 hazard in the specific place it actually bites.
   */
  async stop(address: string): Promise<HerdrStopResult> {
    const discovery = await this.requireAvailable();
    const client = this.client(discovery);

    const before = await client.call<HcTerminalRecord>('terminal.get', { terminal: address });
    const priorTermination = observeTermination({
      state: before.state ?? null,
      finishedMs: before.finished_ms ?? null,
      exitCode: before.exit_code ?? null,
      signal: before.signal ?? null,
      reason: before.reason ?? null,
    });

    if (priorTermination.kind === 'ended') {
      return { address, terminated: true, alreadyExited: true, termination: priorTermination };
    }

    try {
      await client.call<HcTerminalRecord>('terminal.kill', { terminal: address });
    } catch (error) {
      // A refusal is information. `not_found` means our model is stale; `live`/`blocked` mean
      // the core declined. Neither is a termination.
      const kind = error instanceof HcRpcError ? error.kind : 'unknown';
      return {
        address,
        terminated: false,
        alreadyExited: false,
        termination: { kind: 'unknown', why: `hc refused to kill the terminal (kind: ${kind}).` },
        uncertainty: error instanceof Error ? error.message : String(error),
      };
    }

    // The kill call returned. That proves nothing (§G-31) — read the record.
    const after = await client.call<HcTerminalRecord>('terminal.get', { terminal: address });
    const termination = observeTermination({
      state: after.state ?? null,
      finishedMs: after.finished_ms ?? null,
      exitCode: after.exit_code ?? null,
      signal: after.signal ?? null,
      reason: after.reason ?? null,
    });

    if (termination.kind === 'ended') {
      return { address, terminated: true, alreadyExited: false, termination };
    }

    return {
      address,
      terminated: false,
      alreadyExited: false,
      termination,
      uncertainty:
        'hc accepted the kill and the terminal does not yet carry a finish record. ' +
        'Termination is not established; a signal was requested, not an exit observed.',
    };
  }

  /**
   * Read a terminal's text. Never used to infer state (§G-19/20/21).
   *
   * Returns the whole `ReadResult`, not just the text. Found by executing against hc 0.1.23:
   * the reply is `{text, complete, how, why}` and `complete` can be **false** — a stitched read
   * may have scrolled past blank rows taller than the screen (`why: "gap"`), and a read of a
   * busy full-screen app returns only the screen (`why: "working"|"blocked"|"error"`).
   *
   * Returning a bare string here would silently present partial output as the whole truth, which
   * is the same class of error as treating an `inexact` screen as authoritative.
   */
  async readScreen(address: string, lines = 0): Promise<HerdrReadResult> {
    const discovery = await this.requireAvailable();
    const result = await this.client(discovery).call<HerdrReadResult>('terminal.read', {
      terminal: address,
      lines,
    });
    if (!result || typeof result.text !== 'string') {
      throw new Error(
        'hc returned no readable text for this terminal. An empty read is not an empty screen; ' +
          'refusing to report output that was never observed.',
      );
    }
    return result;
  }

  /**
   * Send input to a terminal.
   *
   * `--force` is never passed. A blocked terminal is a human decision point: `hc` refuses the send
   * with `kind: blocked`, and under §C.4 neither an agent nor infrastructure may answer a
   * permission prompt on the user's behalf.
   */
  async send(address: string, data: string): Promise<{ accepted: boolean; blocked?: NativeStatusObservation }> {
    const discovery = await this.requireAvailable();
    try {
      await this.client(discovery).call('terminal.send', { terminal: address, text: data });
      return { accepted: true };
    } catch (error) {
      if (error instanceof HcRpcError && error.kind === 'blocked') {
        const facts = await this.facts(address);
        return { accepted: false, blocked: facts.nativeStatus };
      }
      throw error;
    }
  }

  /**
   * Interrupt the current turn without ending the process (CP-09).
   *
   * `hc interrupt` stops what the agent is doing and leaves the terminal live. That distinction
   * matters: an interrupt is not a cancellation, and reporting it as termination would be the
   * §G-19/20/21 error.
   */
  async interrupt(address: string): Promise<{ live: boolean; termination: TerminationObservation }> {
    const discovery = await this.requireAvailable();
    await this.client(discovery).call('terminal.interrupt', { terminal: address });
    const facts = await this.facts(address);
    return { live: facts.state === 'live', termination: facts.termination };
  }

  /** Re-read facts for every terminal carrying our label — discovery without guessing names. */
  async listOwned(label: Readonly<Record<string, string>>): Promise<
    Array<{ address: string; name: string | null; state: 'live' | 'finished' }>
  > {
    const discovery = await this.requireAvailable();
    const result = await this.client(discovery).call<{
      terminals?: Array<{ address: string; name?: string | null; state?: string }>;
    }>('terminal.list', { labels: label, all: true });
    return (result.terminals ?? []).map((terminal) => ({
      address: terminal.address,
      name: terminal.name ?? null,
      state: terminal.state === 'finished' ? 'finished' : 'live',
    }));
  }

  /**
   * The core's own liveness, identity and restart count.
   *
   * ## Why this is not `capabilities()`
   *
   * `capabilities()` answers "can I start a terminal". CP-16 needs a different question: *"is the
   * core I am talking to the same one I was talking to before?"* Without that, a core restart is
   * invisible — addresses keep working, and every read succeeds, so nothing looks wrong. But if the
   * core restarted, in-memory facts (native status reports, turn counters) may have been reset, and a
   * stale read that looks fresh is worse than an admitted gap (P06-D-19).
   *
   * `pid` and `uptime_ms` are the discriminator: a restarted core has a new pid and near-zero uptime
   * even though its terminal addresses are unchanged.
   */
  async coreStatus(): Promise<{
    readonly reachable: boolean;
    readonly pid: number | null;
    readonly uptimeMs: number | null;
    readonly version: string | null;
    readonly liveTerminals: number | null;
    readonly finishedTerminals: number | null;
    readonly reason?: string;
  }> {
    const discovery = await this.discover();
    if (!discovery.available) {
      return {
        reachable: false,
        pid: null,
        uptimeMs: null,
        version: null,
        liveTerminals: null,
        finishedTerminals: null,
        reason: discovery.reason,
      };
    }
    try {
      const status = await this.client(discovery).call<{
        pid?: number;
        uptime_ms?: number;
        version?: string;
        live?: number;
        finished?: number;
      }>('server.status');
      return {
        reachable: true,
        pid: status.pid ?? null,
        uptimeMs: status.uptime_ms ?? null,
        version: status.version ?? null,
        liveTerminals: status.live ?? null,
        finishedTerminals: status.finished ?? null,
      };
    } catch (error) {
      // Unreachable is reported, never thrown as absence: a core we cannot ask is not a core that
      // said "gone", and the two demand different recovery (§G-23/24).
      return {
        reachable: false,
        pid: null,
        uptimeMs: null,
        version: null,
        liveTerminals: null,
        finishedTerminals: null,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  // ── internals ────────────────────────────────────────────────────────────────────────────────

  private async discover(): Promise<HerdrDiscovery> {
    if (this.cached) return this.cached;
    this.cached = this.options.discovery ?? (await discoverHerdr({ env: this.options.env }));
    return this.cached;
  }

  private async requireAvailable(): Promise<Extract<HerdrDiscovery, { available: true }>> {
    const discovery = await this.discover();
    if (!discovery.available) {
      // §G-35: refuse loudly rather than degrade into a successful no-op.
      const error = new Error(`Herdr terminals are unavailable: ${discovery.reason}`);
      error.name = 'HerdrUnavailableError';
      throw error;
    }
    return discovery;
  }

  private client(discovery: Extract<HerdrDiscovery, { available: true }>): HcRpcClient {
    return new HcRpcClient({ socketPath: discovery.socketPath, timeoutMs: this.options.timeoutMs ?? 20_000 });
  }
}
