# Regression repair baseline (MASTER DIRECTIVE 016)

## Branch
`engineering/regression-repair-and-ci-stabilization`, created from remote `main` at `c7db238e01a9917bbd102a01ef4243446249290c`.

## Working tree
`H:\EamilOS-Takeover-20261216\repair-clone-20261216` (clean repair clone; branch `engineering/regression-repair-and-ci-stabilization`).
Package: `packages/cli` (@eamilos/cli 1.9.0), Node `v24.15.0`.

## Pre-repair Windows baseline (full suite, `npm test` = `vitest run`)
- Test files: 248
- Tests: 2080 total (1974 passed, 59 failed, 47 skipped)
- Failed files: 23
- Log: `ci-failed-ubuntu.log` is the Ubuntu baseline; Windows baseline captured as `repair-baseline-test.log` / `repair-baseline-vitest.json`

## Pre-repair Ubuntu CI baseline
- Failed files: 6 (`src/__tests__/MissionControlBlocked.regression.test.ts`, `src/__tests__/MissionControlLifecycle.test.ts`, `src/commands/mission-execution-view.test.ts`, `src/core/mission/ProductionLivenessWiring.test.ts`, `src/core/resources/DurableReservations.test.ts`, `src/core/graph/execution/GraphRuntime.test.ts`)
- Tests: 12 failed / 2022 passed / 46 skipped, plus 1 unhandled error
- Dependency advisories: 10 dev, 0 production vulnerabilities
- CI workflow `49650992126` fails at `Run test suite`; fail-fast cancels remaining jobs

## Published state (already complete, not part of this branch)
- PR `https://github.com/RayAKaan/EamilOS/pull/90` merged into `main`; no force-push / history rewrite.
- 99 remote heads, 6 tag names, 1,604 unique reachable commits published; all 90 non-`main` pre-existing heads and 4 existing tags unchanged.
- External records archived at `docs/archive/engineering-records-20261216/`.
- Phase 08 branch `768c73bc80570eeb15db9b7edb91bb77b685ce1e`; Phase 08B acceptance `OPEN`.

## Constraints (non-negotiable)
- No test deletion or weakening; no unconditional skips; no platform removal; no timeout inflation without documented root cause; no suppressed errors; no mocks replacing integration tests; no security bypass; no force-push/history rewrite; no fabricated evidence.
- Do not begin Phase 08C / Phase 09 / unrelated features; do not claim founder acceptance or release readiness.
