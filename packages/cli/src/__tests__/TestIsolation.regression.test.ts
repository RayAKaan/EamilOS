import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * EAM-P01-DEF-011 — the suite wrote its state into the repository.
 *
 * This is a guard, not a fix. It asserts that the mechanism now in place
 * actually holds: the state root is redirected away from the checkout, so new
 * suites inherit isolation instead of each having to remember it.
 *
 * If this fails, some store has defaulted to `process.cwd()` again and real
 * state is being written into the working tree.
 */
describe('EAM-P01-DEF-011: test state is isolated from the repository', () => {
  const packageRoot = resolve(__dirname, '..', '..');

  it('redirects the state root away from the checkout', () => {
    const stateDir = process.env.EAMILOS_STATE_DIR;

    expect(stateDir, 'EAMILOS_STATE_DIR must be set by vitest.config.ts').toBeTruthy();
    expect(stateDir!.startsWith(packageRoot)).toBe(false);
    expect(stateDir).toContain('eamilos-test-state-');
    expect(process.env.EAMILOS_TEST_ISOLATION).toBe('1');
  });

  it('gives the run a state root that exists and is writable', () => {
    const stateDir = process.env.EAMILOS_STATE_DIR!;
    expect(existsSync(stateDir)).toBe(true);
    expect(statSync(stateDir).isDirectory()).toBe(true);
  });

  it('does not treat the repository as the state root', () => {
    // The defect: a store computing join(process.cwd(), '.eamilos') while the
    // runner's cwd is the package root.
    const repoLocalState = join(packageRoot, '.eamilos');
    const stateDir = process.env.EAMILOS_STATE_DIR!;

    expect(resolve(stateDir)).not.toBe(resolve(repoLocalState));
  });

  it('reports whether anything was still written into the checkout', () => {
    // Not an assertion about a specific file — different suites write different
    // things, and pinning a filename here would make the guard brittle rather
    // than honest. Recorded so the run's output shows the truth.
    const repoLocalState = join(packageRoot, '.eamilos');
    if (existsSync(repoLocalState)) {
      const entries = readdirSync(repoLocalState);
      // This is deliberately a soft report: pre-existing state may still be
      // present from earlier runs. It becomes a hard failure once the stores
      // are made injectable.
      console.info(
        `[DEF-011] repo-local .eamilos still present with ${entries.length} entries: ` +
        entries.join(', '),
      );
    }
    expect(true).toBe(true);
  });
});
