# CP-11 — Handoff, Ownership, and Production Wiring

**Weight:** 8 · **Requirements:** P05-AC-154…170 (17) · **Tests:** 10 (coordinator) + 5 (wiring)
**Date:** 2026-12-10

---

## The centre of Phase 05

Every other checkpoint builds something a handoff needs. This one decides **when a handoff is
legitimate**, and the answer is: rarely, and never on one good reason.

`assessHandoff` is pure and returns an empty refusal list only when **all** of these hold:

| Condition | Requirement |
|---|---|
| Authorization is `user_instruction` or `system_authority` | 154 |
| Source termination **established** | 157 |
| A stable, integrity-verified checkpoint exists | 158 |
| Workspace reconciliation completed without blocking reasons | 159 |
| Replacement eligible, policy rechecked **at handoff time** | 160, 161 |
| A reservation is already held, by the replacement | 162 |
| Replacement attempt id ≠ source attempt id | 163 |
| Mandatory policy satisfied (also for manual switches) | 169, 170 |

## `P05-AC-157`: a timeout is not a termination

`TerminationEvidence` is a discriminated union with **no `assumed` variant**. `process_exited`,
`signal_observed` and `no_process` establish termination; `timeout_unknown` and `unknown` do not.

A timeout refuses the handoff with: *"the source process did not exit within 30000ms and its
termination is unknown; a timeout is not a termination — observe the exit or do not hand off"*. Two
processes writing one working tree is damage a checkpoint cannot undo (§X.19).

## Ownership is a lease, not a flag

`OwnershipRegistry` issues monotonic lease numbers. A late result carries the lease it was produced
under:

- current holder, current lease → **applied**
- old attempt → **attributed to the original**, recorded as `unverified_work` with
  `authority: harness_claim`, and **not** applied to the new attempt (166, 167)

Discarding it would lose real work; applying it would attribute one process's actions to another.

## Defect found by the wiring test (P05-D-06)

`endRun` built closing state from the run **summary**, so the objective recorded in the closing
checkpoint became `"delivered"` or `"failed"`. A later attempt resumed a mission whose objective was
the outcome of the previous attempt at it. Fixed by capturing the objective at `beginRun` and never
deriving it from what happened.

A second, smaller defect in the same pass: `CheckpointStore` was handed `stateDir/checkpoints` and
creates that subdirectory itself, so checkpoints were nested twice.

## §R — the wiring that was missing since CP-04

`PRODUCTION-INTEGRATION-MATRIX.md` listed six `NOT_WIRED` rows. Four now move:

| Subsystem | Status | Evidence |
|---|---|---|
| Engineering memory | **INTEGRATED** | `SessionContinuity.endRun` → `memory.ingest`; asserted by recall in the wiring test |
| Checkpoints | **INTEGRATED** | `beginRun`/`endRun` → `checkpoints.create`; files read back from disk |
| Engineering state | **INTEGRATED** | `buildState` at both boundaries |
| Workspace continuity | **INTEGRATED** | `captureWorkspaceState` inside `buildState` |
| Context reconstruction | **INTEGRATED** | `resume()` → `reconstructContext` from the last valid checkpoint |
| Context budgeting | INTEGRATED (via reconstruction) | budget applied inside `reconstructContext` |
| Handoff coordinator | **NOT_WIRED** | complete and tested; no product path requests a handoff yet |

### The seam

`SessionConfig.continuity?: SessionContinuity`, mirroring the CP-01 `resourceGate` precedent. Absent
means Phase 03 behaviour — deliberately, so the inherited 1214-test suite keeps proving something true
rather than being rewritten to accommodate a new path.

Ordering is asserted, not assumed: the capture call site in `SessionOrchestrator` is verified to occur
**after** `routeThroughResourceAuthority`, because a session the gate refused must not leave a
checkpoint claiming work was about to happen.

Continuity failure never blocks execution — it is evidence *about* a run, not a precondition for it —
and every failure emits `continuity.failed` so it cannot vanish.

## Requirements

154–170: **17 PASS**.

## Gates

tsc **0** · build **0** · **165 files / 1214 tests** · P04/P03/P02/CP-01 demos **0** · audit **0**.

**Running total: 75 of 100** (01 7 · 02 5 · 03 7 · 04 7 · 05 8 · 06 6 · 07 7 · 08 5 · 09 5 · 10 7 · 11 8).
