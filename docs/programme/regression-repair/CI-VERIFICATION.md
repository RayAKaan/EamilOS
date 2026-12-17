# CI verification status

## Windows (authoritative — run locally)
- Command: `cd packages/cli && npx vitest run --reporter=dot` with `vitest.config.ts` (maxWorkers capped at 2 on win32).
- Result: **GREEN** — Test Files 248 passed, Tests 2030 passed | 50 skipped, 2080 total, 0 failures.
- Duration: ~6.3 min (2 workers; single-worker CI will be slower but less contention).
- Log: `H:\creator-network\.tmp\opencode\full-win4.log`.

## Ubuntu CI (NOT yet authoritatively verified)
- Local Linux/macOS execution is unavailable (WSL `bash` has no distro). Verification must occur via GitHub Actions after this branch is pushed.
- Pre-repair Ubuntu baseline: 6 failed files / 12 failed tests / 2022 passed / 46 skipped, 1 unhandled error, 10 dev advisories.
- Known Ubuntu failing files (baseline): `src/__tests__/MissionControlBlocked.regression.test.ts`, `src/__tests__/MissionControlLifecycle.test.ts`, `src/commands/mission-execution-view.test.ts`, `src/core/mission/ProductionLivenessWiring.test.ts`, `src/core/resources/DurableReservations.test.ts`, `src/core/graph/execution/GraphRuntime.test.ts`.
- Windows fixes relevant to Ubuntu: `ProcessLiveness` (esbuild bundling), `ProductionLivenessWiring`, `DurableReservations` (esbuild bundling), `GraphRuntime` (verification check grammar). These apply cross-platform.
- Status: **PENDING** — push branch, confirm GitHub Actions `ci.yml` (Node 20/22 matrix) green, then update this file with run IDs.

## CI workflow
`.github/workflows/ci.yml`: six-job Node 20/22 × Ubuntu/Windows/macOS matrix; tests run before build; fail-fast cancels other jobs on failure. Merged-main run `49650992126` fails at `Run test suite`.

## Merge gate
Do not merge until Windows (done) and Ubuntu CI are green, typecheck/build pass (done), dependency advisory remediation is done (done: 0 vulns), and mandatory records exist.
