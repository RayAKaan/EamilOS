import { existsSync, lstatSync, statSync, accessSync, constants, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { probeProcess, firstLine } from './probeProcess.js';
import type { UniversalAgentDefinition } from './types.js';
import {
  deriveReadiness,
  type ReadinessDimensions,
  type ReadinessVerdict,
} from '../../execution/UniversalAdapterContract.js';

/**
 * EAM-P03 CP-04 / CP-05 — executable resolution and readiness.
 *
 * MD-003 §I.3 is the reason this is more than a `which` call: "Do not assume the first
 * matching executable is necessarily the intended harness." A user may have `dsh` from one
 * project and mean another; may have a shell wrapper ahead of the real binary on PATH; may
 * have an `npx` shim that resolves a package rather than their installed harness.
 *
 * So resolution returns WHAT it found, HOW it found it, and what it had to assume — and
 * every ambiguity is surfaced rather than resolved silently.
 */

export type ResolutionMethod =
  | 'user_override'
  | 'path_lookup'
  | 'absolute_path'
  | 'not_found';

export type ExecutableIdentity = 'real_file' | 'symlink' | 'shell_wrapper' | 'package_shim' | 'unknown';

export interface ResolvedExecutable {
  found: boolean;
  /** Path actually used. Absolute when resolved through PATH. */
  path?: string;
  method: ResolutionMethod;
  identity: ExecutableIdentity;
  /** True when the file is executable by this user. */
  executable: boolean;
  /** Symlink target, when the path is a symlink. */
  realPath?: string;
  /** Why resolution failed, in the §I.6 vocabulary. */
  failure?:
    | 'not_installed'
    | 'executable_not_found'
    | 'invalid_configured_path'
    | 'permission_denied'
    | 'disabled_by_user';
  detail?: string;
}

export interface DiscoveryOptions {
  /** Explicit per-harness override (§I.3). Wins over every other source. */
  overrides?: Record<string, string>;
  /** Harnesses the user has disabled (§I.6). Never probed. */
  disabled?: string[];
  /** Bounded probe budget; discovery must never hang (§I.4). */
  timeoutMs?: number;
  /** Injectable for tests so PATH resolution is deterministic. */
  platform?: NodeJS.Platform;
}

/** Classify what kind of thing we resolved to (§I.3). */
function classifyIdentity(path: string): { identity: ExecutableIdentity; realPath?: string } {
  try {
    // lstatSync, not statSync: statSync follows the link, so isSymbolicLink() would
    // always be false and a symlinked harness would be reported as a real file.
    const stats = lstatSync(path);
    if (stats.isSymbolicLink()) {
      return { identity: 'symlink', realPath: realpathSync(path) };
    }
  } catch {
    return { identity: 'unknown' };
  }
  const base = path.split('/').pop() ?? path;
  // A shim lives in a package-manager directory or is one of the known dispatchers.
  if (/^(npx|pnpx|bunx)$/.test(base) || /[\\/](\.npm|\.local[\\/]share[\\/]pnpm)[\\/]/.test(path)) {
    return { identity: 'package_shim' };
  }
  if (base === 'sh' || base === 'bash' || base === 'zsh') {
    return { identity: 'shell_wrapper' };
  }
  return { identity: 'real_file' };
}

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve an executable without launching anything.
 *
 * This deliberately does NOT spawn processes: resolution is a filesystem question. Probing
 * (version, help) is a separate, bounded step — see `probeVersion`.
 */
export function resolveExecutable(
  definition: UniversalAgentDefinition,
  options: DiscoveryOptions = {},
): ResolvedExecutable {
  if (options.disabled?.includes(definition.id)) {
    return {
      found: false,
      method: 'not_found',
      identity: 'unknown',
      executable: false,
      failure: 'disabled_by_user',
      detail: 'Harness is disabled by user configuration.',
    };
  }

  const override = options.overrides?.[definition.id];
  if (override) {
    // §I.6: an invalid configured path is its own failure, not "not installed".
    if (!isAbsolute(override)) {
      return {
        found: false,
        method: 'user_override',
        identity: 'unknown',
        executable: false,
        failure: 'invalid_configured_path',
        detail: `Configured path is not absolute: ${override}`,
      };
    }
    if (!existsSync(override)) {
      return {
        found: false,
        method: 'user_override',
        identity: 'unknown',
        executable: false,
        failure: 'invalid_configured_path',
        detail: `Configured path does not exist: ${override}`,
      };
    }
    if (!isExecutableFile(override)) {
      return {
        found: false,
        method: 'user_override',
        path: override,
        identity: 'unknown',
        executable: false,
        failure: 'permission_denied',
        detail: `Configured path is not an executable file: ${override}`,
      };
    }
    const { identity, realPath } = classifyIdentity(override);
    return { found: true, path: override, method: 'user_override', identity, realPath, executable: true };
  }

  const pathVar = process.env.PATH ?? '';
  const separator = options.platform === 'win32' || process.platform === 'win32' ? ';' : ':';
  const extensions =
    (options.platform ?? process.platform) === 'win32'
      ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')
      : [''];

  for (const candidate of definition.executableCandidates) {
    // An absolute candidate is used directly.
    if (isAbsolute(candidate)) {
      if (isExecutableFile(candidate)) {
        const { identity, realPath } = classifyIdentity(candidate);
        return { found: true, path: candidate, method: 'absolute_path', identity, realPath, executable: true };
      }
      continue;
    }
    for (const dir of pathVar.split(separator)) {
      if (!dir) continue;
      for (const ext of extensions) {
        const full = join(dir, candidate + ext);
        if (isExecutableFile(full)) {
          const { identity, realPath } = classifyIdentity(full);
          return { found: true, path: full, method: 'path_lookup', identity, realPath, executable: true };
        }
      }
    }
  }

  return {
    found: false,
    method: 'not_found',
    identity: 'unknown',
    executable: false,
    failure: 'executable_not_found',
    detail: `None of the expected executables were found on PATH: ${definition.executableCandidates.join(', ')}`,
  };
}

/**
 * §I.3: report every executable that matches, so the UI can show a user that more than one
 * candidate exists rather than silently picking the first.
 */
export function findCandidates(
  definition: UniversalAgentDefinition,
  options: DiscoveryOptions = {},
): Array<{ path: string; identity: ExecutableIdentity }> {
  const found: Array<{ path: string; identity: ExecutableIdentity }> = [];
  const pathVar = process.env.PATH ?? '';
  const platform = options.platform ?? process.platform;
  const separator = platform === 'win32' ? ';' : ':';
  const extensions = platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const candidate of definition.executableCandidates) {
    if (isAbsolute(candidate)) {
      if (isExecutableFile(candidate)) {
        found.push({ path: candidate, identity: classifyIdentity(candidate).identity });
      }
      continue;
    }
    for (const dir of pathVar.split(separator)) {
      if (!dir) continue;
      for (const ext of extensions) {
        const full = join(dir, candidate + ext);
        if (isExecutableFile(full)) {
          found.push({ path: full, identity: classifyIdentity(full).identity });
        }
      }
    }
  }
  return found;
}

/**
 * Probe the version, bounded (§I.4). Never installs (§T.5), never authenticates (§I.4).
 */
export async function probeVersion(
  executable: string,
  definition: UniversalAgentDefinition,
  timeoutMs = 3000,
): Promise<{ ok: boolean; version?: string; raw?: string; timedOut: boolean; error?: string }> {
  const args = definition.versionArgs.length ? definition.versionArgs : ['--version'];
  const result = await probeProcess(executable, args, timeoutMs);
  if (result.timedOut) {
    return { ok: false, timedOut: true, error: `version probe timed out after ${timeoutMs}ms` };
  }
  if (!result.ok) {
    return { ok: false, timedOut: false, error: result.error ?? `exit code ${result.code ?? 'unknown'}` };
  }
  const raw = firstLine(result.output);
  return { ok: true, version: parseVersion(raw), raw, timedOut: false };
}

/**
 * Extract a semver-ish version from arbitrary CLI banner text.
 *
 * Harness banners vary wildly (`claude 2.1.211`, `codex-cli 0.9.0`, `gemini 0.34.0`), so
 * this returns `undefined` rather than guessing a number that is not there (§J.2, §U.52).
 */
export function parseVersion(banner: string | undefined): string | undefined {
  if (!banner) return undefined;
  // No leading \b: harness banners commonly print "v1.2.3", and 'v' followed by '1'
  // is not a word boundary, which made every "vX.Y.Z" banner unparseable.
  const match = banner.match(/(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/);
  return match?.[1];
}

/**
 * §J.2 — a supported range is a claim that needs evidence. Without documentation stating a
 * range, compatibility is `unknown`, never assumed compatible.
 */
export function assessVersionCompatibility(
  version: string | undefined,
  supportedRange: { min?: string; maxExclusive?: string } | undefined,
): 'compatible' | 'incompatible' | 'unknown' {
  if (!version || !supportedRange) return 'unknown';
  const compare = (a: string, b: string): number => {
    const pa = a.split(/[-+]/)[0].split('.').map(Number);
    const pb = b.split(/[-+]/)[0].split('.').map(Number);
    for (let i = 0; i < 3; i += 1) {
      const d = (pa[i] ?? 0) - (pb[i] ?? 0);
      if (d !== 0) return d;
    }
    return 0;
  };
  if (supportedRange.min && compare(version, supportedRange.min) < 0) return 'incompatible';
  if (supportedRange.maxExclusive && compare(version, supportedRange.maxExclusive) >= 0) return 'incompatible';
  return 'compatible';
}

export interface ReadinessInput {
  definition: UniversalAgentDefinition;
  resolution: ResolvedExecutable;
  /** Set by the caller from user configuration. */
  enabled?: boolean;
  /** Result of a version probe, when one was run. */
  version?: string;
  supportedRange?: { min?: string; maxExclusive?: string };
  /** Authentication state. §J.3 — never inferred from installation. */
  authentication?: ReadinessDimensions['authentication'];
  /** Capability satisfiability for the requested execution. */
  requiredCapabilities?: ReadinessDimensions['requiredCapabilities'];
  verificationEvidence?: ReadinessDimensions['verificationEvidence'];
  temporarilyUnavailable?: boolean;
  resourceEligible?: boolean;
}

/**
 * Build the readiness verdict. §J.5 forbids collapsing to one boolean, and §J.6 requires
 * actionable reasons — both are enforced by `deriveReadiness`.
 */
export function assessReadiness(input: ReadinessInput): ReadinessVerdict {
  const dimensions: ReadinessDimensions = {
    catalogPresent: true,
    installation: input.resolution.found ? 'installed' : input.resolution.failure === 'disabled_by_user' ? 'unknown' : 'not_installed',
    versionCompatibility: assessVersionCompatibility(input.version, input.supportedRange),
    adapterAvailability: input.resolution.found ? 'available' : 'unavailable',
    userEnablement: input.enabled === false ? 'disabled' : 'enabled',
    // §T.6 — installation is not authentication. Absent evidence is `unknown`.
    authentication: input.authentication ?? 'unknown',
    requiredCapabilities: input.requiredCapabilities ?? 'unknown',
    runtimeDependencies: 'satisfied',
    temporaryAvailability: input.temporarilyUnavailable ? 'unavailable' : 'available',
    resourceEligibility: input.resourceEligible === false ? 'ineligible' : 'unknown',
    verificationEvidence: input.verificationEvidence ?? 'none',
  };
  return deriveReadiness(dimensions);
}

/**
 * §J.7 — user guidance, only where the remediation is evidenced. Never a guessed command.
 */
export function remediationFor(
  definition: UniversalAgentDefinition,
  resolution: ResolvedExecutable,
  verdict: ReadinessVerdict,
): string | undefined {
  if (verdict.ready) return undefined;
  if (resolution.failure === 'disabled_by_user') {
    return `Enable ${definition.name} in your harness configuration to use it.`;
  }
  if (verdict.reasons.includes('not_installed') || verdict.reasons.includes('executable_not_found')) {
    const install = definition.installation.command;
    if (install) return `Install ${definition.name}: ${install}`;
    if (definition.installation.notes) return `${definition.installation.notes}`;
    // No evidenced command — say so rather than invent one.
    return `Install ${definition.name} using its official instructions (${definition.upstreamUrl ?? 'no upstream URL recorded'}).`;
  }
  if (resolution.failure === 'invalid_configured_path') {
    return `The configured path for ${definition.name} is invalid. ${resolution.detail ?? ''}`.trim();
  }
  if (verdict.reasons.includes('authentication_required')) {
    return `Authenticate ${definition.name} before running work.`;
  }
  return undefined;
}
