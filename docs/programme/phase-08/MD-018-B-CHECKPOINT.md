# MD-018-B execution checkpoint

## 2027-01-01 · Superseding checkpoint

Use the [08B handoff](08B-HANDOFF.md) and [current PR checks](https://github.com/RayAKaan/EamilOS/pull/92/checks). The older diagnostic instructions below are historical. Keep the bounded, opt-in diagnostic trace for support. It is off by default. Neither the legacy dispatch contract nor live-account authorization changed.

---

Updated: 2026-12-21. Repo: RayAKaan/EamilOS.

## MD-018 L1 continuation (2026-12-21)

- **CLI POSIX hang: root cause established, not a slow runner.** Opt-in trace `80adc07` captured on Ubuntu 22 and macOS 20 (run 50649792949 artifacts). In the dispatch-off `mission run` cases: every harness probe except `opencode` finished NOT_INSTALLED, `opencode` detected AVAILABLE (npm ci installs `opencode-ai`), then there was no `loop.execute.end`. Resource samples at 30/90/150s showed one live `ProcessWrap` with pipes, and the child was killed at the 180s deadline. `MissionControl.start()` falls through to the legacy autonomous loop when dispatch is off, and that loop really executes the discovered harness.
- **Fix (shared with #91):** policy tests now spawn the CLI with package-manager PATH entries removed, so no external harness executes. A separate dispatch-enabled case proves exactly one controlled Node harness run through the production OpenDots HTTP adapter, the expected artifact, verified completion and a prompt exit. #92 `9ee329b`; #91 `b0012fa`. POSIX proof: MD018 diagnostic run 50666259341 passed both matrix jobs; the trace now contains `loop.end` (~153-503ms) and `parent.return status=0`.
- **Fan-out interruption hardening (`d8a82c1`, `f4cb268`, `dab1d63`):** the harness journals every child entry with marker presence, a second pre-marker launch exits distinctly, the barrier requires owner plus the matching live pid, termination is confirmed from process identity, and recovery is proven to be one launch per generation with no third launch. POSIX runs proved attempt two was consumed by the original generation in the gap (two claims/leases, then `Recovery refused: attempt budget exhausted (2/2)`, summary WAITING). The adapter is now unregistered before the intended interruption and restored before recovery, so the original retry loop finds no candidate; production retry semantics and the durable budget are unchanged.
- **Verified head `45b5281`:** all six EamilOS CI jobs pass on #92 (run 50672466320) and the focused POSIX diagnostic passes both matrix jobs (run 50672466265). The bounded fan-out interruption/recovery case now proves one launch per generation, termination before replacement, attempt two completed by the recovery generation, cleared owner/lease and no third launch on macOS 20 and Ubuntu 22.
- **Retained repeat failure (not hidden):** at `b3f5785` (same code plus a 5x-repeat workflow change) the third consecutive fan-out repeat on macOS 20 failed with `expected 'RECOVERABLE' to be 'COMPLETED'` after recovery; repeats 1-2 passed. The ordinary CI on the same head also hit an unrelated macOS 22 flake in `src/__tests__/ProcessTermination.test.ts` (`stopAll` returned 1 observed result, expected 2). Neither is fixed or claimed as passing. The temporary workflow has been removed.
- **Still open:** root cause of the repeat-3 recovery flake; the ProcessTermination macOS flake under load; and removal or explicit adjudication of the opt-in `DiagTrace` instrumentation (default off, writes nothing unless `EAMILOS_DIAG=1`).
- **Next command:** `gh run list --repo RayAKaan/EamilOS --branch engineering/phase-08b-control-semantics --event pull_request --limit 3`, then reproduce the fan-out case five times on macOS 20 with the bounded task/owner/lease summary already in the assertion.

## Verified starting point
- PR #91 `engineering/regression-repair-and-ci-stabilization` head `8b246a4` (run 50629152651 failed 4/6; Windows 20/22 pass).
- PR #92 `engineering/phase-08b-control-semantics` head `2fec011` (run 50629128991 failed 5/6; Windows Node 20 pass).
- Worktrees: `H:\EamilOS-Takeover-20261216\repair-clone-20261216` (08B), `...\repair-clone-pr91` (#91).
- MD-018 launch amendment recorded in `EXECUTION-QUEUE.md` at `6ff234a`.

## Deterministic POSIX failures (latest CI logs)
- `src/commands/mission-execution-view.test.ts` P07-AC-273 and P07-AC-271/272: `spawnSync ETIMEDOUT`, `status=null` on Ubuntu 20/22 and macOS 20/22, even with `EAMILOS_MISSION_DISPATCH=off`.
- `src/core/graph/execution/GraphRuntime.test.ts` bounded fan-out: expected `VERIFIED_COMPLETE`, received `WAITING` on Ubuntu/macOS.
- `src/core/execution/ExecutionBenchmarks.test.ts` concurrency-2 wall clock fails on macOS Node 20 (2226ms vs 1818ms computed bound).
- `src/core/distributed/TransportConfidentiality.test.ts` hook timeout 10000ms on Windows Node 22 (OpenSSL cert setup).

## What is proven
- Windows-local focused suites all pass: mission-execution-view + GraphRuntime + ExecutionBenchmarks + TransportConfidentiality = 4 files / 69 tests (Node v24.15.0, npm 11.12.1). This does not prove POSIX behavior.
- Fan-out interruption/recovery passed repeatedly on Windows with a controlled harness (`attempt==2`, `maxAttempts==2`, one expanded child, one TASK_COMPLETED, owner/lease cleared).
- Reverted `TaskGraph.setOwner` claim-time throw (broke B18-8 legal exhaustion). Budget enforcement remains in `HarnessScheduler` (resumes from consumed attempts) and `MissionRuntimeDriver.recover` (blocks exhausted interrupted tasks).
- Skipping herdr/hardware discovery when dispatch is off did not resolve the CLI timeout.

## Leading hypotheses (unproven)
1. `EAMILOS_MISSION_DISPATCH=off` does not mean "no work": `MissionControl.start()` may fall through to `runtimeFor(policy).run(...)`, and `AutonomousLoopFactory` defaults to `new HarnessRegistry()` + scheduler, so a registry probe or loop iteration can still occur. Trace actual call path before changing semantics.
2. Fan-out: the first runtime may consume both attempts before `.interrupt-ok` exists; alternatively the child may complete while the parent stays WAITING. Need authoritative state journal (claim, launch, terminate, attempt, owner, lease, recovery decision, WAITING reason).
3. Benchmark `SleepHarness` is in-process `setTimeout`, so measured overlap is adapter concurrency, not independent OS processes. Keep CP-21 intent; separate deterministic assertions from environment-sensitive wall-clock bounds with evidence.
4. TLS hook: synchronous `openssl req` in the hook; measure resolution, spawn, cert generation, I/O, cleanup separately.

## Environment limitation
- `wsl -l -q` shows only `docker-desktop`; no general Linux distro with a Node toolchain, so POSIX reproduction must use GitHub Actions diagnostic jobs (existing runners, no new services).

## Next executable operations
1. Add opt-in trace (`EAMILOS_DIAG_TRACE_FILE`, default off) around MissionControl construction, discovery gates, `recoverOnStartup`, create/start/loop first iteration, ownership closure, output flush, and `process.getActiveResourcesInfo()` before exit; reproduce in a temporary directory.
2. Add a narrowly scoped temporary diagnostic job on Ubuntu Node 22 (CLI + graph) and macOS Node 20 (graph + benchmark), and Windows Node 22 (TLS), preserving the six required jobs. Capture sanitized traces before the deadline.
3. Use the trace boundary table to implement the smallest fix; rerun affected tests 5x; full regression, typecheck, build; push to #91 then propagate to #92.
4. Then finish B17-B20 and continue MD-018 L3-L7 after verified L2 closure.

## Constraints in force
No test weakening, blanket skips, speculative timeout raises, forced `process.exit`, disabling recovery/security, merge/publication, or fabricated success.

## Confirmed call path (2026-12-20, source inspection at 2fec011)

- MissionControl.start() (packages/cli/src/core/mission-interface/MissionControl.ts): when executeThroughHarnesses is false (EAMILOS_MISSION_DISPATCH=off), the deterministic dispatch block is skipped and execution falls through to wait this.runtimeFor(policy).run(missionId, 'USER_REQUESTED') - the legacy autonomous loop. So "dispatch off" does not mean "no work".
- AutonomousLoopFactory constructs 
ew HarnessRegistry() (default auto-registration) plus a scheduler, so the loop can probe registered adapters and reach scheduler.execute.
- This matches the brief's leading hypothesis #1. It is not yet proven which operation blocks for 180s; tracing/CI diagnostics are still required.
- Decision needed before changing production semantics: whether off should skip the legacy loop, or whether the CLI test must provide a controlled harness/zero-work path. Do not silently alter the contract.
