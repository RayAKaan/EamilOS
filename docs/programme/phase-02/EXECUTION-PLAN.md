# Phase 02 — Execution Plan

**Directive:** EAMILOS-MD-002.
**Branch:** `engineering/phase-02-unified-runtime`, stacked on `0b0176f`.
**Written:** 2026-12-10, **after** CP-01, CP-02 and the first two defect repairs. This is a material
deviation from §Y.7, which requires the plan to precede substantial implementation.

## 0. Deviation record (§Y.7) — read this first

§Y.7 requires `EXECUTION-PLAN.md` to exist **before** substantial implementation, and forbids
presenting a retrospective plan as prior intent. Both rules are honoured here by stating plainly:

- **At the time of writing, `e326d08` (the DEF-201/DEF-202 repairs) and `7a8af96` already exist.**
  The implementation of CP-02's defect repairs preceded this plan.
- This document is therefore **partly retrospective**. Sections 1–3 record the sequencing rule and
  the checkpoint contracts as they are now understood; §4 records, per checkpoint, whether the work
  preceded or followed this plan. Where work preceded the plan, it says so.
- The reason for the ordering was not convenience: CP-01 and CP-02 existed to establish whether the
  runtime could execute at all. Writing a 13-checkpoint plan before knowing that would have produced
  a confident document about a product whose central path was broken — which is the failure mode
  Phase 01's retrospective plan was written to avoid repeating.

This deviation is recorded rather than repaired. Backdating the plan would be a falsification.

## 1. The sequencing rule that governs the phase

The directive's allocations imply a dependency order; the checkpoints are not independent:

```
CP-01 baseline ─▶ CP-02 inventory + P0 defects ─▶ CP-03 lifecycle contract
                                                        │
                        ┌───────────────────────────────┴───────────────┐
                        ▼                                               ▼
              CP-05/CP-08 consolidation (DEF-203)             CP-06 DEF-201/DEF-204
                        │                                               │
                        └───────────────┬───────────────────────────────┘
                                        ▼
                             CP-04 state authority / persistence
                                        ▼
                             CP-07 execution + verification (heaviest)
                                        ▼
                             CP-09..CP-12 subsystems, consolidation, handoff
                                        ▼
                             CP-13 close
```

**Rule.** No checkpoint may declare the runtime "unified" while a competing source of truth remains.
Concretely: DEF-203 (two `MissionControl` APIs) must be closed before any checkpoint that claims a
single authority, and the `VALIDATING` → `COMPLETED` gap must be closed before any checkpoint that
claims verified execution.

## 2. Scope discipline

**Authorised, this phase:** the 133 requirements `P02-AC-001…133` across CP-01…CP-13, and the repair of
defects found while establishing them. The founder approved wiring the mission→harness seam within
Phase 02.

**Not authorised (§D.2):** Herdr, full catalog implementation, quota/free-tier routing,
parallel-execution redesign, graph editor, loop expansion, UI redesign, removal of the multi-terminal
subsystem, production release. Phase 03+ extension points (§V) are preserved, not consumed.

**Founder-standing constraints that shape every checkpoint:** no new execution engine; no tight
coupling of `MissionEngine` to individual harnesses; basic execution must not require an intelligence
provider; no mocked harness may stand in for real-harness verification (§B.2 — deferred, not re-asked);
a gate that cannot fail is not proof (§P.4); no retirement without parity (§P.6).

## 3. Per-checkpoint contract

Each checkpoint closes only when it has (a) each listed requirement addressed, (b) evidence recorded
in the deliverable set, and (c) any defect it exposes entered in `DEFECT-REGISTER.md` with a
reproduction. Weight in parentheses is the directive's allocation.

| CP | Weight | Contract | Plan vs. work ordering |
|---|---|---|---|
| CP-01 | 5 | Reproduce the baseline on `0b0176f`; reconcile Phase 00/01 predecessors. | **Preceded this plan** (done). `P02-AC-005` **BLOCKED**: MD-001 text is absent from every remote ref and git object. |
| CP-02 | 8 | Inventory the existing runtime; find P0 execution defects. | **Preceded this plan** (done). DEF-201/202 reproduced, repaired, regression-tested in `e326d08`. |
| CP-03 | 10 | Lifecycle contract: one state machine for execution, from dispatch to terminal, including `VALIDATING` → `COMPLETED`. | Follows this plan. **Blocking gap:** nothing closes `VALIDATING`, so DEF-202 is only half repaired. |
| CP-04 | 10 | State authority and persistence: one owner of mission/task/execution state; no repo-local writes (§960d060 rule preserved). | Follows this plan. |
| CP-05 | 7 | Consolidate the two `MissionControl` APIs (DEF-203) onto one. | Follows this plan. Depends on CP-03's contract. |
| CP-06 | 12 | Distributed-execution guarantees: assignment, lease, fencing; no duplicate dispatch, no competing ownership, no false completion; cancellation/timeout/retry/shutdown/recovery reach real execution. | **Partly preceded this plan:** DEF-201 cancelled-wrong-process is repaired and pinned; DEF-204 (cancel reports success without observing termination) is **open**. |
| CP-07 | 12 | Execution and verification against real harnesses. | Follows this plan. **Cannot be completed in this environment** — no harness is installed and authenticated, and installing/authenticating one is founder-deferred (§B.2). Will be reported as unmet, not mocked. |
| CP-08 | 9 | Subsystem consolidation; remove competing truths without adding an engine. | Follows this plan. |
| CP-09 | 8 | Observability: a blocked or failed mission must be legible to the operator (DEF-205). | Follows this plan. Partially done: blocked/idle now set a truthful exit code; the humaniser still collapses unexpected errors. |
| CP-10 | 8 | Performance and resource behaviour of the unified runtime. | Follows this plan. |
| CP-11 | 5 | Documentation and requirement traceability. | Follows this plan. |
| CP-12 | 4 | Integration handoff for the founder: branches, commits, bundle, what is and is not verified. | Follows this plan. |
| CP-13 | 2 | Phase close: six readiness measures reported separately, never averaged. | Follows this plan. |

## 4. Evidence standard for this phase

- **Tests must be able to fail.** Every repair is accompanied by a test observed to fail with the
  repair removed. Two such checks were performed and recorded this cycle (DEF-201, DEF-202).
- **Process lifecycle is asserted at the OS level** (`process.kill(pid, 0)`), never by latency.
- **Synthetic fixtures verify process lifecycle only** (§Q.3/§Z.4). No fixture is described as
  real-harness verification.
- **Nothing is called complete because a harness returned `COMPLETED`.** Execution success is not
  verified success; only CP-03's verification step may promote a task.
- **Uncertainty stays explicit** (§S.20). Where a claim cannot be tested here, it is recorded as
  untested with the reason.

## 5. Durability discipline

A recoverable bundle is created, verified and restored at every completed checkpoint. The current
bundle is `/home/user/eamilos-archive/eamilos-phase02-20261210-0005.bundle` (1,220 commits, 3 branches,
`git fsck --strict` clean). Restore requires `git init` + `git fetch <bundle> 'refs/heads/*:refs/heads/*'`;
a plain `git clone` of a bundle silently leaves refs unfetched. Nothing is pushed; the founder handles
remote integration.

## 5a. CP-03 strategy — recorded prospectively, before implementation

**Date:** 2026-12-10, revised under MD-002 Continuation Directive 001, **before** the CP-03 code was written.

**What the inventory found** (reading, not assuming):

- `core/runtime/RuntimeController.ts` already contains the runtime lifecycle state machine
  (`CREATED→STARTING→PLANNING→SCHEDULING→EXECUTING→VALIDATING→…`) with a `validate()` seam that gates
  completion. It is **not a new engine** — it is the existing one.
- `RuntimeDriver` (`core/runtime/types.ts`) is the interface that machine drives. It has **no production
  implementation** — the only implementation in the repo is a mock in `AutonomousRuntime.test.ts`.
  **This is the missing lifecycle**, not a missing state machine.
- `core/mission/CompletionEngine.ts` already refuses to complete a mission without evidence. It is
  sound and is reused unchanged.
- `core/mission/TaskGraph.ts` already defines the authoritative `TRANSITIONS` table, including
  `VALIDATING → {COMPLETED, FAILED, RECOVERABLE, BLOCKED, ESCALATED}`. No new table will be added.
- `core/verification/` contains only ad-hoc `console.log` scripts, not a library. The reusable
  verification logic lives in `core/validation/`.

**Therefore the CP-03 approach is:**

1. **Implement `MissionRuntimeDriver implements RuntimeDriver`** — the missing production driver. It
   delegates: `schedule`/`execute` to the existing `MissionTaskDispatcher`/`HarnessScheduler`,
   `isComplete` to the existing `CompletionEngine`, `validate` to a new deterministic verifier.
2. **`AcceptanceVerifier`** — evaluates a task's `acceptanceCriteria: string[]` against the real
   workspace. Criteria use an explicit grammar (`file_exists:…`, `file_contains:…::…`,
   `command_succeeds:…`, …). **A criterion that does not parse is `inconclusive`, never `passed`.**
3. **Verdict authority is `driver.validate()` only.** `MissionTaskDispatcher` keeps its current
   behaviour of parking a task at `VALIDATING` and never completing it. The dispatcher cannot vote on
   completion.
4. **No duplicate state representation.** `RuntimeState` (runtime) and `TaskState` (task) remain the
   two existing axes; the driver maps between them, it does not add a third.

**Order of work:** verifier → driver → readiness classifier → wire into the kernel → tests with
demonstrated failure → interface integration (CP-08) → recovery/concurrency (CP-10).

This section is prospective. If the approach changes, the change is recorded here as it happens, not
backdated.

## 6. Known-open items carried into the next checkpoint

1. **`VALIDATING` → `COMPLETED`** — no verification step exists (CP-03, blocking).
2. **DEF-203** — two `MissionControl` APIs remain (CP-05).
3. **DEF-204** — `cancel()` reports success without observing termination (CP-06).
4. **DEF-205 residual** — unexpected errors still humanise to "Something went wrong" (CP-09).
5. **Goal→tasks decomposition** — a goal alone creates no tasks; now reported honestly as `idle`
   rather than hidden, but decomposition is not implemented.
6. **CP-07 real-harness verification** — deferred by the founder, cannot be closed here.
7. **`P02-AC-005`** — MD-001 source text unrecoverable (CP-01 blocker).
