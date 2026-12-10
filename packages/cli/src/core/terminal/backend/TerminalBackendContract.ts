/**
 * EAM-P06 CP-04 — the terminal backend contract.
 *
 * ## Why this file exists, and why it contains no adapter
 *
 * CP-02 found that the programme already had a complete PTY abstraction (`core/pty/`, 8 modules,
 * 27 tests) with **zero production importers**, and that the production `run` path reaches
 * `BaseAgent.spawn()` while the better-documented `UniversalAgentRuntime` path is unreachable from
 * it. Writing an adapter before resolving that would have settled the architecture by accident.
 *
 * So this file states only what a backend must be able to say. Every shape below exists because a
 * real experiment on `hc` 0.1.23 showed a naive adapter getting it wrong; the experiment is cited
 * per field so a future reader can re-check the reasoning rather than take it on trust.
 *
 * ## The three rules encoded in the types
 *
 * 1. **Termination is a record predicate, never a call result** (§G-31).
 *    `hc kill` returns success for an already-finished terminal (CP-01 hazard 6.1). The
 *    `TerminationObservation` union therefore has an `unknown` variant that a caller must handle.
 *
 * 2. **Native status is advisory, and its absence is normal** (§C.4, §G-19/20/21).
 *    Plain programs report `status: null` (CP-01 probe P12). `NativeStatusObservation` has an
 *    explicit `none` variant, and the `reported` variant is branded `advisory: true` so no consumer
 *    can mistake a program's self-report for verification.
 *
 * 3. **Screen fidelity is carried, not assumed** (§G-23).
 *    `hc` reports `screen: "exact" | "inexact"`; `inexact` after a core crash must propagate.
 *
 * This mirrors the discipline `TerminalSessionManager.StopResult` already applies (EAM-P01-DEF-013,
 * P02-DEF-204): never report a termination that was not observed.
 */

/** What the running core actually offers — negotiated, never assumed from a schema. */
export interface TerminalBackendCapabilities {
  readonly available: boolean;
  /**
   * Why it is unavailable, in words a user can act on. Required when `available` is false.
   *
   * §G-35: an unsupported operation must not report a successful no-op. "herdr-core is not
   * installed" is a result, not a silence.
   */
  readonly reason?: string;
  readonly version?: string;
  /**
   * Protocol generation from `hc` `hello`.
   *
   * CP-03 finding (P06-D-04): the published OpenRPC schema lists 44 methods; this core's
   * `rpc.discover` returns 36, the difference being the `network.*` and `machine.*` families.
   * A backend that trusts the schema attempts methods the core does not implement.
   */
  readonly generation?: number;
  /** Methods the running core advertises (`hello.methods`), not the published schema. */
  readonly methods: readonly string[];
  /** Does this core carry the OSC 7501 native status channel? */
  readonly nativeStatus: boolean;
  /** Does this core support keep/restore across restart (`run --keep`, OSC 7577 resume)? */
  readonly keep: boolean;
}

/** A request to start one terminal. Deliberately small: it is a process, not a workflow. */
export interface TerminalStartRequest {
  /** Program and arguments. Empty means the machine's own shell (hc semantics). */
  readonly argv: readonly string[];
  readonly cwd: string;
  /**
   * Explicit environment overrides.
   *
   * CP-08 finding: the core supplies the **terminal's** environment, not the caller's, so a PATH
   * change made by a caller does not reach the program. Passing env explicitly is the only way an
   * attempt inherits the environment the session actually composed.
   */
  readonly env?: Readonly<Record<string, string>>;
  /** Human label only. Never identity — CP-01 hazard 6.2 showed names collide. */
  readonly name?: string;
  readonly labels?: Readonly<Record<string, string>>;
  readonly cols?: number;
  readonly rows?: number;
  /** Opt into recovery across restart. Default false, matching hc. */
  readonly keep?: boolean;
  /** EamilOS correlation ids, carried as labels so the core's events stay attributable. */
  readonly correlation?: {
    readonly missionId?: string;
    readonly taskId?: string;
    readonly executionId?: string;
  };
}

/** A started session: facts about a real process, plus the means to act on it. */
export interface TerminalHandle {
  /** Stable identity: the core's `address` (`t7`). Never the name. */
  readonly address: string;
  /** Re-read the current facts. Every decision must be made from a fresh read. */
  facts(): Promise<TerminalFacts>;
}

/** Everything the backend is allowed to assert about a terminal. */
export interface TerminalFacts {
  readonly address: string;
  readonly name: string | null;
  readonly state: 'live' | 'finished';
  readonly pid: number | null;
  readonly termination: TerminationObservation;
  readonly nativeStatus: NativeStatusObservation;
  readonly screenFidelity: ScreenFidelity;
}

/**
 * Whether the process has ended — as an observation, with an explicit unknown.
 *
 * The `unknown` variant is not defensive padding. `hc` will happily report a live terminal whose
 * core connection just dropped; treating that as `running` invents liveness, and treating it as
 * `ended` invents termination. §G-19/20/21 forbid both.
 */
export type TerminationObservation =
  | { readonly kind: 'running' }
  | {
      readonly kind: 'ended';
      /**
       * Why it ended: `exited` for a normal exit, `killed` when signalled.
       * Carried verbatim from the core rather than normalised, so an operator can tell them apart.
       */
      readonly reason: string;
      readonly exitCode: number | null;
      readonly signal: number | null;
      /** When it ended. Its presence is what distinguishes "ended" from "reported finished". */
      readonly finishedMs: number;
    }
  | { readonly kind: 'unknown'; readonly why: string };

/**
 * The program's own word for what it is doing, or an explicit statement that it said nothing.
 *
 * `advisory: true` is a literal type, not a comment: under §C.4 an AI's self-report cannot mark
 * anything verified, approve a destructive operation, or grant permission. Branding it in the type
 * means a consumer that wants to treat it as authoritative has to write `advisory` out loud.
 */
export type NativeStatusObservation =
  | {
      readonly kind: 'reported';
      readonly state: 'idle' | 'working' | 'done' | 'blocked' | 'error';
      /** Present only when the program said, and only for `blocked`. */
      readonly kindOf?: 'permission' | 'question' | 'auth';
      readonly title?: string;
      readonly msg?: string;
      readonly progress?: number;
      readonly reportedAt: number;
      /** Increments each time the root record leaves `working`, for any reason. */
      readonly turn: number;
      readonly advisory: true;
    }
  | { readonly kind: 'none'; readonly why: string };

/** Whether the screen can be trusted to be the whole truth. */
export type ScreenFidelity = 'exact' | 'inexact';

/** The backend interface. One job: start a terminal and report facts about it. */
export interface TerminalBackend {
  /** Negotiate what this core offers. Must be callable when nothing is installed. */
  capabilities(): Promise<TerminalBackendCapabilities>;

  start(request: TerminalStartRequest): Promise<TerminalHandle>;
}

// ── pure guards, so the rules above are enforced rather than merely documented ──────────────────

/**
 * A capabilities object that is unavailable must say why.
 *
 * This is the difference between an honest absence and a silent no-op (§G-35). It is a pure
 * function so it can be asserted directly, and so a backend cannot compile its way past it.
 */
export function assertCapabilitiesUsable(capabilities: TerminalBackendCapabilities): void {
  if (!capabilities.available) {
    const reason = capabilities.reason?.trim();
    if (!reason) {
      throw new Error(
        'A terminal backend reported itself unavailable without a reason. ' +
          'An absence the user cannot act on is not an honest absence (§G-35).',
      );
    }
    return;
  }
  if (typeof capabilities.version !== 'string' || capabilities.version.trim().length === 0) {
    throw new Error('An available terminal backend must report the version it negotiated.');
  }
  if (!Array.isArray(capabilities.methods)) {
    throw new Error('An available terminal backend must report the methods the core advertises.');
  }
}

/**
 * Build a termination observation from a core record, refusing to overstate.
 *
 * The rule: `ended` requires a finish timestamp **and** a finished state. `state: 'finished'`
 * alone is insufficient, because a core that restarted may report a terminal finished without ever
 * having observed its exit (the upstream manual says as much about turn state after a crash).
 *
 * `callSucceeded` is accepted only so the function can demonstrate that it is ignored. Passing it
 * would otherwise be the natural mistake, and this signature makes that mistake impossible to make
 * silently.
 */
export function observeTermination(record: {
  state?: string | null;
  finishedMs?: number | null;
  exitCode?: number | null;
  signal?: number | null;
  reason?: string | null;
  /** Deliberately unused: a successful IPC response does not prove termination (§G-31). */
  callSucceeded?: boolean;
}): TerminationObservation {
  const finishedMs = record.finishedMs;
  if (record.state !== 'finished') return { kind: 'running' };

  if (typeof finishedMs !== 'number' || !Number.isFinite(finishedMs)) {
    return {
      kind: 'unknown',
      why:
        'The core reports the terminal finished but carries no finish timestamp, so the moment of ' +
        'exit was never observed. Treating this as termination would assert something unproven.',
    };
  }

  return {
    kind: 'ended',
    reason: record.reason ?? 'unknown',
    exitCode: record.exitCode ?? null,
    signal: record.signal ?? null,
    finishedMs,
  };
}

/**
 * Build a native-status observation from a core record.
 *
 * `done` is a turn ending, not a task completing. This function does not translate it, and callers
 * must not either — §AL lists "harness claims completion" among the things that are not completion.
 */
export function observeNativeStatus(record: {
  status?: { state?: string | null; kind?: string | null; title?: string; msg?: string; progress?: number | null } | null;
  reported?: boolean | null;
  statusMs?: number | null;
  turn?: number | null;
}): NativeStatusObservation {
  const status = record.status;
  if (!status || typeof status.state !== 'string' || status.state.length === 0) {
    return {
      kind: 'none',
      why: record.reported === false
        ? 'The program never sent a status report; plain programs report none.'
        : 'No status record is present for this terminal.',
    };
  }

  const state = status.state;
  if (!isNativeState(state)) {
    return { kind: 'none', why: `The core reported an unrecognised status state '${state}'.` };
  }

  const kindOf =
    status.kind === 'permission' || status.kind === 'question' || status.kind === 'auth'
      ? status.kind
      : undefined;

  return {
    kind: 'reported',
    state,
    ...(kindOf ? { kindOf } : {}),
    ...(status.title ? { title: status.title } : {}),
    ...(status.msg ? { msg: status.msg } : {}),
    ...(typeof status.progress === 'number' ? { progress: status.progress } : {}),
    reportedAt: typeof record.statusMs === 'number' ? record.statusMs : 0,
    turn: typeof record.turn === 'number' ? record.turn : 0,
    advisory: true,
  };
}

function isNativeState(value: string): value is 'idle' | 'working' | 'done' | 'blocked' | 'error' {
  return (
    value === 'idle' || value === 'working' || value === 'done' || value === 'blocked' || value === 'error'
  );
}

/**
 * Resolve a human-supplied name to an address, refusing ambiguous ownership.
 *
 * CP-01 hazard 6.2: two live terminals were both named `live1` and `hc get live1` silently resolved
 * to the newer. Under §G-24 that ambiguity is an ownership question, and an ownership question
 * blocks unsafe replacement rather than guessing.
 */
export function resolveAddressByName(
  name: string,
  candidates: readonly { readonly name: string | null; readonly address: string }[],
): { readonly kind: 'resolved'; readonly address: string } | { readonly kind: 'ambiguous'; readonly addresses: readonly string[] } | { readonly kind: 'absent' } {
  const matches = candidates.filter((candidate) => candidate.name === name);
  if (matches.length === 0) return { kind: 'absent' };
  if (matches.length > 1) return { kind: 'ambiguous', addresses: matches.map((m) => m.address) };
  return { kind: 'resolved', address: matches[0]!.address };
}
