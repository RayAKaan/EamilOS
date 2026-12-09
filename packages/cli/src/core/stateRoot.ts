import { join } from 'node:path';

/**
 * Canonical location for EamilOS runtime state.
 *
 * EAM-P01-DEF-011: roughly twenty stores each computed their own
 * `join(process.cwd(), '.eamilos', ...)`. That made the current working
 * directory the de facto state owner, which meant the test suite wrote into the
 * repository checkout, state survived between runs, and `git status` could
 * never be clean after tests.
 *
 * Resolution order:
 *   1. `EAMILOS_STATE_DIR` — an explicit root (tests set this to a temp dir).
 *   2. `process.cwd()/.eamilos` — the existing behaviour, preserved so that
 *      normal CLI use is completely unchanged.
 *
 * This deliberately does not migrate existing state, does not change any file
 * layout, and does not pick a "better" default. Choosing where state actually
 * belongs is a state-ownership decision and is Phase 02 work; this only makes
 * the root an input instead of a hardcoded expression.
 */
export function stateRoot(): string {
  const explicit = process.env.EAMILOS_STATE_DIR;
  if (explicit && explicit.trim().length > 0) {
    return explicit.trim();
  }
  return join(process.cwd(), '.eamilos');
}

/** Path to a named store inside the state root, e.g. `statePath('comms')`. */
export function statePath(...segments: string[]): string {
  return join(stateRoot(), ...segments);
}
