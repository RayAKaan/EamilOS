# PHASE 07 — DURABLE EXECUTION LEDGER

**Authority:** EAMILOS-FD-008 §9. Updated at every coherent milestone.
**Branch:** `engineering/phase-07-parallel-distributed-execution`
**Last updated:** CP-05b complete (`fb0dcee`)

---

## 1. Current position

| Field | Value |
|---|---|
| Current checkpoint | **CP-08 — Workspace and Git isolation** |
| Candidate commit | `fb0dcee` |
| Working tree | clean |
| Completed this cycle | CP-05 (handoff caller), CP-05b (startup recovery) |
| Full suite | 189 files / 1418 tests pass, 0 skipped |

## 2. Checkpoint states

| CP | Name | State |
|---|---|---|
| CP-01 | Predecessor reconciliation | **accounted** — 15/15 tabulated; P07-AC-011 BLOCKED; weight withheld |
| CP-02 | Architecture audit | **complete** (`5404960`) |
| CP-03 | Unified identity and ownership | **complete** (`7a8a704`) — verified both directions in binary |
| CP-04 | Task graph and dependency semantics | **complete** (`3d35659`) — 45/45 mission tests; counterfactual proves a failed prerequisite blocks |
| CP-05 | Scheduling + production handoff | **complete** (`637e2f9`, `cfaa322`) |
| CP-06 | Resource-aware concurrent admission | **complete** (`b36ff03`) — `ready()` deterministic (priority,id) |
| CP-07 | Local parallel execution | **complete** (`b36ff03`) — measured overlap, 2708ms → 927ms |
| CP-08 | Workspace isolation | **complete** (`62eaa9f`) — 20/20, real worktrees + real merge conflict |
| CP-09 | Conflict detection and integration foundation | **complete** (`d6770db`) — 13 tests, real Git merges/conflicts |
| CP-10 | Competitive execution | **complete** (`2618920`) — 13 tests; selection on evidence, confidence counterfactual |
| CP-11 | Collaborative execution | **complete** (`6c742b7`) — 18 tests; review kept distinct from verification |
| CP-12 | Worker registration and discovery | **complete** (`59e212a`) — 16 tests + real-process registration + CLI exercised |
| CP-13 | Distributed protocol and event reliability | **complete** (`ff9ad2f`) — 17 tests incl. real TCP transport |
| CP-14 | Leases, fencing and durable ownership | **complete** (`2d48d90`, corrected `94dd379`) — 12 tests; 4-process race is the counterfactual. D-25 fixed: see §8 |
| CP-15 | Distributed dispatch and execution | **next** |
| CP-16…CP-24 | — | not started |

## 3. Open defects

| ID | Severity | Description | State |
|---|---|---|---|
| P07-D-01 | P1 | CP-01 tabulated 13 of 15 | fixed |
| P07-D-02 | P1 | `tasks.json` lost update | fixed (`c9d5fd9`) |
| P07-D-03 | P1 | dual identity schemes | fixed (`7a8a704`) |
| P07-D-04 | P2 | no attempt generation | fixed (`7a8a704`) |
| P07-D-05 | P1 | `recover()` claimed re-queue it never performed | fixed (`637e2f9`) |
| P07-D-06 | P2 | unwritable state dir crashed recovery | fixed |
| P07-D-07 | P2 | absent termination was a `TypeError` not a refusal | fixed |
| P07-D-08 | P2 | continuation context written to shared `/tmp` | fixed |
| P07-D-09 | P2 | ownership liveness hardcoded `'ended'` | fixed |
| P07-D-10 | P2 | missing handoff authority reported as silence | fixed (`cfaa322`) |
| P07-D-11 | P2 | resource authority unavailability lost its reason | fixed |
| P07-D-12 | P1 | `mission run` liveness always `'unknown'`; a dead claim cannot be escaped, and startup recovery now surfaces such claims every run with no supported release | **OPEN** |
| P07-D-13 | P2 | `git status --porcelain` output trimmed, corrupting the index-status column | fixed (`62eaa9f`) |
| P07-D-14 | P1 | `path_escape` symlink rejection was masked by a later check | fixed (`62eaa9f`) |
| P07-D-15 | P1 | a READY task stayed READY after a prerequisite FAILED, so work dispatched whose prerequisite had not completed (violates P07-AC-054) | fixed (`3d35659`) |
| P07-D-16 | P1 | `BLOCKED` overloaded: a task blocked for a NON-dependency reason was silently promoted to READY and re-run | fixed (`3d35659`) |
| P07-D-17 | P1 | `execFileSync` in workspace preflight blocked the event loop, serialising concurrent attempt setup | fixed (`b36ff03`) |
| P07-D-18 | **P1** | `scheduler.execute()` re-probed 35 adapters (~2.4s) per ATTEMPT, so a "parallel" dispatch cost the sum of its parts | fixed (`b36ff03`) |
| P07-D-19 | **P1** | `schedule()` (priority,`createdAt`) and the dispatcher (priority,id) used different orderings, so a different task than the one requested could run; `?? summary.tasks[0]` masked it and `execute()` reported COMPLETED for a task still in READY | fixed (`b36ff03`) |
| P07-D-20 | P1 | `advance()` transitioned against a graph view captured before an `await`, applying a mutation to state it had not checked | fixed (`b36ff03`) |
| P07-D-21 | **P1** | the scheduler replaced a caller-owned workspace with a fresh one, so competitive candidates ran unobserved and all appeared unverified | fixed (`2618920`) |
| P07-D-22 | **P1** | candidates are alternative attempts, but a VALIDATING task refused the second candidate — a competition of one reported as several | fixed (`2618920`) |
| P07-D-23 | **P1** | verification ran against `mission.workingDir` while CP-08 runs attempts in worktrees, so a correct isolated attempt was reported as failing and could never complete | fixed (`6c742b7`) |

## 4. Requirement classification (running)

| Classification | Count | Meaning |
|---|---|---|
| PASS | — | evidenced by controlled verification through production composition |
| BLOCKED | 1 (P07-AC-011) + P07-AC-009 | implementation present; verification environment unavailable under F-02 |
| FAIL | 0 | |
| not yet assessed | 358 | |

## 5. Verification environment

| Item | State |
|---|---|
| herdr-core | available via `hc server start`; `HOME=/tmp/fakehome2` |
| AI harnesses installed | **none** — all 35 report `installed=false` |
| F-02 | binding: no installs, no provider credentials, no charges |
| Consequence | harness-backed end-to-end demonstrations must use controlled executable harnesses, not mocks |
| `node-pty` native module | **fragile**: `npm ci` must complete (its postinstall builds `build/Release/pty.node`), and the sandbox has ~2 GB RAM. An interrupted install leaves the PTY tests failing at import. Recovery: `npm rebuild node-pty --build-from-source` in `node_modules/node-pty`. |
| Memory discipline | a second full `npm ci` in another directory exhausted memory (58 MB free, load 14.6) and made `tsc` take minutes instead of ~17 s. Do not keep a restore-verification clone beside the working tree. |

## 5b. CP-07 measured evidence

Timings are real wall clock in this environment, not estimates.

| Measurement | Before | After |
|---|---|---|
| 3 x 400ms attempts, `maxConcurrency: 3` | 2708 ms | 927 ms |
| per-attempt `registry.refresh()` | 2427 ms | one per wave |
| per-attempt `acquireLease` | 2 ms | 2 ms |
| per-attempt harness run | 411 ms | 411 ms |
| sequential default (counterfactual) | peak overlap 1, >1200 ms | unchanged |

`LocalParallelExecution.test.ts` asserts real timestamp overlap (peak > 1) with a
counterfactual proving the sequential default gives peak 1. `DispatchTargeting.test.ts`
pins P07-D-19/D-20 using fixed ids chosen so the two orderings provably disagree; both
counterfactuals were executed and observed to fail.

## 8. D-25 — a test that depended on unbuilt build output (CLOSED)

Restore-verifying the CP-14 archive exposed a defect that every previous verification had missed,
because every previous verification ran in the working tree **after** `npm run build`.

| | |
|---|---|
| Symptom | A fresh clone of the bundle failed `lets exactly ONE of several real processes win each simultaneous claim` with `ERR_MODULE_NOT_FOUND` on `dist/core/distributed/FencedOwnership.js`. |
| Cause | The race test spawned children that imported the **built** module. `dist/` is build output and is not committed, so the test depended on a step that is not part of the repository. |
| Scope | Not one test. `src/core/state/FileLock.test.ts` had the same defect — its four-process lost-update test failed in a clean clone. The CP-03 archive had been reported as verified; it was not reproducible either. |
| Fix (`ffaad75`, `94dd379`) | Child processes now import the **committed source**, bundled at test time with esbuild into a temp dir. Nothing in the test suite references `dist/` by path any more (checked by grep). |
| Proof the fix did not weaken the tests | CP-14: `withFileLock` replaced by a direct call ⇒ race fails with **2 and 3 winners** across two runs. CP-03: `TaskStore.save` called without `withFileLock` ⇒ loses `claim-A` and `claim-B`. Both counterfactuals still fail, so the tests still measure what they claim. |
| Isolated repetition | CP-14 file ×10 ⇒ 12/12 every run. |
| Restore verification | Fresh clone of `eamilos-phase07-cp14fix-20261212-1827.bundle` (HEAD `94dd379`, **no `dist/` present**): `tsc` clean, full suite **202 files / 1553 tests, 0 failed, 0 skipped**. |
| Not claimed | This does not make `dist/` reproducible or remove the need to build before running the CLI. It makes the **test suite** independent of build output. A test that only passes after a build was not evidence; it was a local artifact. |

## 6. Next executable action

Implement **CP-15 distributed dispatch and execution**: a coordinator that selects only authorised
eligible workers, places work across real processes with fencing, and executes an actual distributed
mission end to end rather than in one event loop.

## 7. Archive

Latest verified cumulative archive: `eamilos-phase06-cp19-20261211-0324.bundle`
SHA-256 `95fa736acf5c87552b63dfaabd560221b554a4dacac4676ad9856ef5bd435bd1`.
New archive due at each significant boundary; retrievability limitation recorded in
`ALLOCATION-LEDGER.md` §7.
