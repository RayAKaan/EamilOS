/**
 * EAM-P06 CP-05 — discover whether Herdr is available, and say so honestly.
 *
 * ## The rule this module obeys
 *
 * §G-35: an unsupported operation must not report a successful no-op. The tempting shape is
 *
 *     if (!herdr) return { ok: true, sessions: [] };        // WRONG
 *
 * which renders "no terminals" identically to "Herdr is not installed", and teaches the operator
 * that the feature silently does nothing. Discovery therefore returns a discriminated result whose
 * unavailable branch carries a reason a person can act on.
 *
 * ## What is discovered, and from what
 *
 * Every path rule here comes from the upstream manual or from observed behaviour (CP-01/CP-03),
 * never from a guess:
 *
 *   - `hc` is looked up on `PATH`, and `HC_BIN` overrides it (the probe script uses the same rule).
 *   - The socket lives at `$XDG_STATE_HOME/herdr-core/<session>/default.sock`, falling back to
 *     `$HOME/.local/state/...`. `<session>` is `HC_SESSION` or `default`.
 *   - `HC_SOCKET` overrides the whole path.
 *
 * The manual is explicit that tests must use their own `HC_SESSION` and scratch XDG paths, so this
 * module never touches the operator's real core during a test run.
 */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

import { HcRpcClient } from './HcRpcClient.js';

export interface HerdrEnvironment {
  readonly env?: NodeJS.ProcessEnv;
}

export type HerdrDiscovery =
  | {
      readonly available: true;
      /** Resolved path to the `hc` binary the core was found through. */
      readonly binary: string;
      readonly socketPath: string;
      readonly version: string;
      readonly generation: number;
      /** Methods the running core advertises — the schema is a superset. */
      readonly methods: readonly string[];
      readonly features: readonly string[];
      /** OSC 7501 native status channel present on this core. */
      readonly nativeStatus: boolean;
      /** Keep/restore across restart present on this core. */
      readonly keep: boolean;
    }
  | {
      readonly available: false;
      /** Actionable. Required — see §G-35. */
      readonly reason: string;
      /** Which step failed, so a caller can distinguish "not installed" from "not running". */
      readonly stage: 'binary_missing' | 'core_unreachable' | 'protocol_unexpected';
      readonly binary?: string;
      readonly socketPath?: string;
    };

/**
 * Resolve the socket path without touching the filesystem. Exported for tests.
 *
 * ## The name inside the directory is the session name
 *
 * Observed on herdr-core 0.1.23: the layout is `<stateRoot>/herdr-core/<session>/<session>.sock`.
 * For the default session that is `.../default/default.sock`, and for a named session `cp16-manual`
 * it is `.../cp16-manual/cp16-manual.sock`.
 *
 * The first version of this function hard-coded `default.sock` inside the session directory. That
 * happened to be correct for the default session — which is the one every test and every manual
 * invocation used — and wrong for **every named session**. `HC_SESSION=foo` produced a path that
 * could never exist, so discovery reported `core_unreachable` for a core that was running perfectly
 * well.
 *
 * Found by CP-16 trying to use a dedicated session, as the manual requires for anything that restarts
 * a core: `never restart the user's core; tests need their own HC_SESSION`. The bug made the safe
 * practice look broken, which is the worst possible shape for it.
 *
 * `HC_SOCKET` still overrides everything, because an operator pointing at an explicit socket is
 * stating a fact we should not second-guess.
 */
export function resolveSocketPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.HC_SOCKET && env.HC_SOCKET.trim().length > 0) return env.HC_SOCKET;

  const session = env.HC_SESSION?.trim() || 'default';
  const stateRoot =
    env.XDG_STATE_HOME?.trim() ||
    (env.HOME?.trim() ? join(env.HOME, '.local', 'state') : undefined);

  if (!stateRoot) {
    // Caller decides how to present this; we return a path that cannot accidentally be the real one.
    return join('/nonexistent-no-home', 'herdr-core', session, `${session}.sock`);
  }
  return resolve(join(stateRoot, 'herdr-core', session, `${session}.sock`));
}

/** Locate the `hc` binary without running anything. */
export function resolveBinary(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.HC_BIN && env.HC_BIN.trim().length > 0) {
    return existsSync(env.HC_BIN) ? env.HC_BIN : undefined;
  }
  const pathVar = env.PATH ?? '';
  for (const dir of pathVar.split(':')) {
    if (!dir) continue;
    const candidate = join(dir, 'hc');
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Full discovery: binary, socket, and a real protocol handshake.
 *
 * The handshake is what makes this discovery rather than configuration — a binary on PATH with a
 * dead core is `core_unreachable`, not "available".
 */
export async function discoverHerdr(options: HerdrEnvironment = {}): Promise<HerdrDiscovery> {
  const env = options.env ?? process.env;

  const binary = resolveBinary(env);
  if (!binary) {
    return {
      available: false,
      stage: 'binary_missing',
      reason:
        'herdr-core (hc) is not installed or not on PATH. Install it with: ' +
        'curl -fsSL https://releases.herdr.dev/core/install.sh | sh — or set HC_BIN to its path. ' +
        'Herdr terminals are unavailable until then; nothing was silently skipped.',
    };
  }

  const socketPath = resolveSocketPath(env);
  const client = new HcRpcClient({ socketPath, timeoutMs: 5_000 });

  let hello: Awaited<ReturnType<HcRpcClient['hello']>>;
  try {
    hello = await client.hello();
  } catch (error) {
    return {
      available: false,
      stage: 'core_unreachable',
      binary,
      socketPath,
      reason:
        `herdr-core is installed at ${binary} but no core answered on ${socketPath}. ` +
        `Start one by running any hc command. Cause: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const methods = Array.isArray(hello.methods) ? hello.methods : [];
  const features = Array.isArray(hello.features) ? hello.features : [];
  const generation = typeof hello.generation === 'number' ? hello.generation : -1;
  const version = typeof hello.version === 'string' ? hello.version : '';

  // Refuse an unknown protocol rather than guessing at it (§G-25 spirit). hc advertises
  // generation 1 today; anything else is unproven against this adapter.
  if (generation !== 1) {
    return {
      available: false,
      stage: 'protocol_unexpected',
      binary,
      socketPath,
      reason:
        `herdr-core answered with protocol generation ${generation} (version ${version || 'unknown'}). ` +
        'This adapter is verified against generation 1 only; refusing rather than guessing at a protocol it has not seen.',
    };
  }

  if (!methods.includes('terminal.run') || !methods.includes('terminal.get')) {
    return {
      available: false,
      stage: 'protocol_unexpected',
      binary,
      socketPath,
      reason:
        'herdr-core answered but does not advertise terminal.run/terminal.get, which this adapter ' +
        `requires. Advertised methods: ${methods.slice(0, 8).join(', ')}${methods.length > 8 ? '…' : ''}`,
    };
  }

  return {
    available: true,
    binary,
    socketPath,
    version,
    generation,
    methods,
    features,
    nativeStatus: features.includes('status') || methods.includes('terminal.get'),
    keep: methods.includes('terminal.keep'),
  };
}

/**
 * Parse `hc --version` output. Exported and pure so it can be asserted without a binary.
 *
 * Kept separate from discovery because a version string is **not** availability: the binary can
 * exist while no core runs, and discovery must not conflate the two.
 */
export function parseHcVersion(stdout: string): string | undefined {
  const match = stdout.match(/\b(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/);
  return match ? match[1] : undefined;
}

/** Run `hc --version`. Only used for diagnostics; discovery uses the socket handshake. */
export function readHcVersion(binary: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  try {
    const out = execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 5_000, env });
    return parseHcVersion(out);
  } catch {
    return undefined;
  }
}
