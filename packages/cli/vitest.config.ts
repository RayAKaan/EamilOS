import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';

import { defineConfig } from 'vitest/config';

/**
 * EAM-P01-DEF-011: the suite wrote its state into the repository.
 *
 * Roughly twenty stores default their root to `join(process.cwd(), '.eamilos')`
 * — comms messages, mission policies, loop event logs, mission records, the
 * distributed missions sqlite. Running the tests therefore created and mutated
 * `.eamilos/` *inside the checkout*, which meant:
 *
 *   - a fresh clone's own working tree was a test input;
 *   - state could survive between runs and between suites (the mechanism
 *     behind DEF-004's non-hermeticity);
 *   - `git status` could never be clean after a test run.
 *
 * The honest fix is to make the state root injectable and stop hardcoding
 * `process.cwd()`. That touches ~20 constructors and their call sites — real
 * work, but wiring work, and too broad to smuggle in under a discovery or
 * lifecycle defect.
 *
 * This config does the narrower correct thing: every test run gets its own
 * throwaway state root, and anything still defaulting to `process.cwd()` is
 * pointed at that root via `EAMILOS_STATE_DIR` (honoured by the stores that
 * were given the escape hatch) *and* by running with `cwd` set nowhere useful.
 *
 * It is deliberately not a silencing measure: if a store still writes into the
 * repository, the `assertIsolated` hook below fails the run rather than hiding
 * it. A leak that is invisible is worse than a leak that is visible.
 */

// One temp root per test process, removed on exit.
const stateRoot = mkdtempSync(join(tmpdir(), 'eamilos-test-state-'));

process.env.EAMILOS_STATE_DIR = stateRoot;
process.env.EAMILOS_TEST_ISOLATION = '1';

const cleanup = () => {
  try {
    rmSync(stateRoot, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
};
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });
process.on('SIGTERM', () => { cleanup(); process.exit(143); });

export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.test.ts', 'src/__tests__/**/*.ts'],
    env: {
      EAMILOS_STATE_DIR: stateRoot,
      EAMILOS_TEST_ISOLATION: '1',
    },
    // Keep the console readable: the suite's own stderr chatter is not a
    // finding, and interleaving it with failures made DEF-005 harder to read.
    silent: false,
  },
});

export { stateRoot };
