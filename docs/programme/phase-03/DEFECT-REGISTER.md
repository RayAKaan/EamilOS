# Phase 03 — Defect Register

**Directive:** EAMILOS-MD-003 §Z.2, §Z.3, §U.9.
**Opened:** 2026-12-10 · **Baseline:** `b1d97a3`

Severity per §Z.2: **P0** critical execution/security/data · **P1** fundamental integration or runtime
correctness · **P2** significant reliability/compatibility · **P3** improvement/future phase.

---

## Open defects

| ID | Sev | Title | Status | Checkpoint |
|---|---|---|---|---|
| CAT-01 | **P1** | Two conflicting invocation catalogs; only 2 of 35 entries have any non-interactive argument | OPEN | CP-07 / CP-08 |
| CAT-02 | **P1** | Capability flags contradict official documentation for 4 harnesses | OPEN | CP-06 / CP-07 |
| CAT-03 | P2 | `aider` has a correct invocation only in the catalog the executor ignores | OPEN (subsumed by CAT-01) | CP-07 |
| CAT-04 | **P1** | `deepseek-harness` identity ambiguous — two unrelated projects ship `dsh`; upstream URL is the model provider, not the harness | OPEN — `BLOCKED`, needs founder/upstream disambiguation | CP-07 |
| CAT-05 | P2 | 4 catalog entries have no identifiable upstream project (`grok-build`, `forgecode`, `opensquilla`, `cursor-cli`) | OPEN — classified `UNSUPPORTED` | CP-08 |
| SEC-P02-001 | **P1** | Production audit gate red on stale advisory data | **CARRIED FORWARD** from Phase 02 | CP-12 |

## Carried forward from Phase 02 — all verified intact at `b1d97a3`

| ID | Sev | Title | Guarantee held by |
|---|---|---|---|
| DEF-201 | P0 | Cancellation targeted the wrong execution | `CancelTargeting.regression.test.ts` |
| DEF-202 | P0 | Missions ran with `executions: 0` | `MissionControlLifecycle.test.ts`, `MissionRuntimeDriver.test.ts` |
| DEF-203 | P1 | Mission control projection diverged from the engine | `MissionControlProjection.test.ts` |
| DEF-204 | P1 | Stop/cancel reported intent, not observed termination | `ProcessTermination.test.ts` |
| DEF-205 | P2 | Commands exited 0 for blocked, idle and failed-verification runs | `ExitCodes.test.ts` |
| DEF-206 | **P0** | A child exiting during cancel crashed the whole runtime (EPIPE) | `ProcessTermination.test.ts` (2 tests) |

These are re-run at every conformance checkpoint (CP-13). A regression in any of them is a P0 for
Phase 03 regardless of which change caused it.

## Phase 02 gaps inherited as Phase 03 work

| Item | Phase 02 disposition | Phase 03 treatment |
|---|---|---|
| Superficial / inconsistent UI cancellation effects | Deferred | CP-08 / CP-11 |
| Native session identifier not reliably propagated into adapter requests | Deferred | CP-09 |
| Two planning authorities (`RuntimeController`, `AutonomousLoopEngine`) | Flagged | CP-11 — boundaries reconciled, not redesigned |
| `ErrorHumanizer` collapses unexpected errors to "Something went wrong" | Deferred | CP-10 |
| Goal → task decomposition absent (`AWAITING_PLANNING`) | Deferred | CP-11 — deterministic single-task path |
| 126 of 133 `P02-AC` texts unrecoverable | Recorded `UNRECOVERABLE` | Founder action; MD-003 §U preserved in full to prevent recurrence |

---

## Defect detail

### CAT-01 (P1) — the catalog is not the executor

**Reproduced by:** reading both definitions files and comparing to official documentation.
`CLI_AGENT_DEFINITIONS` (6 entries, `definitions.ts`) carries invocation arguments;
`UNIVERSAL_AGENT_CATALOG` (35 entries) carries the model the runtime composes
`AgentLaunchContract` from — and has `runArgs` on only 2 of 35.

**Observable consequence:** `createLaunchContract()` on `claude-code` produces
`{ args: [], headless: false, promptDelivery: 'interactive-stdin' }`. The harness has a documented
non-interactive form (`claude -p`), the catalog marks it `production`, and EamilOS will start it
interactively and wait on a TUI that nothing is driving.

**Why it matters:** this is the single defect that makes "35 supported harnesses" false. Every
capability, readiness and routing decision downstream inherits it.

**Counterfactual test (to be written in CP-07):** assert the constructed `AgentLaunchContract.args` for
each documented harness equals the documented non-interactive form. This test fails against `b1d97a3`
by producing `[]` for all six.

### CAT-04 (P1) — `dsh` is two different programs

**Evidence:** `@deepseek-ai/dsh` (npm, official, Node, profile-based, Web UI on :3080) and PyPI
`deepseek-harness-cli` (unrelated, Python, also ships `dsh`) coexist. The catalog names the npm package
but sets `upstreamUrl` to `https://www.deepseek.com`, the model provider's site.

**Why it matters:** §T.3 forbids conflating harness, provider and model identity. Launching `dsh` by
name resolves through PATH to whichever the user installed — potentially a different tool than the
catalog claims to support.

**Not fixable by engineering alone.** Recorded `BLOCKED` with the exact disambiguation needed (§L.10:
*"do not fabricate compatibility where the underlying project cannot be identified"*).

---

## Closed defects

_None yet. This register is opened empty of closures by design._
