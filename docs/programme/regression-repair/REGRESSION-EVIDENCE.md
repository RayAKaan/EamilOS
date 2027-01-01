# Regression evidence

## Evidence levels (per AGENTS.md)
L1 doc · L2 code · L3 unit · L4 mocked integration · L5 real subsystem · L6 installed product · L7 real-world workload · L8 independent validation.

## Windows full-suite evidence (L3 unit / L5 real subsystem)
- Latest green run (`H:\creator-network\.tmp\opencode\full-win4.log`): 248 test files passed, 2030 tests passed, 50 skipped, 0 failed, 2080 total.
- Baseline (pre-repair): 23 failed files / 59 failed tests / 1974 passed / 47 skipped.
- Improvement: 59 failed tests → 0 failed tests.

## Key suites verified green (targeted, real processes)
- `GraphRuntime.test.ts` — 31/31 (bounded retry, real graph execution).
- `ProcessLiveness.test.ts` — pass (real child processes, Windows PowerShell start-time backend warmed).
- `ProductionLivenessWiring.test.ts` — 7/7 (real child claim holder, esbuild-bundled production source).
- `DurableReservations.test.ts` — 11/11 (esbuild-bundled source).
- `WorkerDaemon.test.ts` — 7/7.
- `DistributedContinuation.test.ts` — 10/10.
- `CrossHarnessContinuation.test.ts` — pass.
- `CollaborativeMemoryContext.test.ts` — pass.
- `GitWorkspaceIsolator.test.ts` — 16/16.
- `DiscoveryResolver.test.ts` — 18 passed / 2 skipped.
- Terminal/process cluster — 5 files / 38 tests passed.
- Six-file execution cluster — 35 tests passed.
- Seven-file harness cluster — 86 passed / 1 skipped / 7 files.

## Typecheck / build (L2 code)
- `npm run typecheck` passes (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.ui.json --noEmit`).
- `npm run build` passes (`tsc -p tsconfig.build.json` + UI bundle + studio assets).

## Dependency security (L2 code)
- `npm audit`: 0 vulnerabilities (was 11: 7 moderate, 4 high); 0 production vulnerabilities before and after.

## Not yet evidenced
- Ubuntu CI (Linux/macOS unavailable locally; must run via GitHub Actions after push).
- Fresh-clone `npm ci` + full test on a clean machine (CI will cover).
- Founder acceptance (Phase 08B remains OPEN; only the founder sets FOUNDER_ACCEPTED).
