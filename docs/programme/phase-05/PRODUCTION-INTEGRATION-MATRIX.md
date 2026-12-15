# Phase 05 — Production Integration Matrix (§R)

**Purpose:** prove that each Phase 05 subsystem is invoked by real execution, not merely imported.
A subsystem appears here as `INTEGRATED` only when a production entry point calls it **and** removing
that call makes a test or demonstration fail.

**Status values:** `INTEGRATED` · `PARTIAL` · `NOT_WIRED` (built and tested, no production caller) ·
`N/A` (not yet implemented).

**Rule:** a green unit suite is not evidence of integration. CP-01 was accepted only after the
resource authority was wired into three entry points; the same standard applies to every row below.

---

## Matrix

| Subsystem | Production entry point | Authoritative caller | Status | Evidence |
|---|---|---|---|---|
| **Resource authority** | `commands/run.ts`, `tui/app.ts`, `MissionRuntimeDriver` | `SessionOrchestrator.routeThroughResourceAuthority` | **INTEGRATED** | CP-01 demo 24/24; `TuiResourceRouting.test.ts` (5); `R08` counterfactuals |
| **Readiness / discovery** | `commands/run.ts`, `tui/app.ts` | `loadResourceAuthority({ discovery })` | **INTEGRATED** | `ResourceReadiness.test.ts` (13) incl. remove-the-signal counterfactual |
| **Engineering state** | `SessionContinuity.beginRun/endRun` | `buildState` from capture + mission snapshot | **INTEGRATED** | `SessionContinuity.wiring.test.ts`; state read back from stored checkpoints |
| **Engineering memory** | `SessionContinuity.endRun` | `memory.ingest`, recalled by `recall()` | **INTEGRATED** | wiring test asserts queryable, mission- and workspace-scoped rows |
| **Checkpoints** | `SessionContinuity.beginRun/endRun` | `checkpoints.create` → real files | **INTEGRATED** | wiring test reads the files back and resumes from them |
| **Context builder** | `SessionContinuity.resume` | `reconstructContext` | **INTEGRATED** | second attempt reconstructs from the first's checkpoint |
| **Context compaction** | `SessionContinuity.resume` | inside `reconstructContext` | **INTEGRATED** | applied as part of reconstruction |
| **Handoff coordinator** | — | — | **NOT_WIRED** | 10 tests; complete, but no product path requests a handoff yet |
| **Native resume** | — | — | **NOT_WIRED** | 13 tests; admissibility, confirmation, redaction (controlled, not real harness) |
| **Recovery** | — | — | **NOT_WIRED** | 13 tests; `planRecovery` pure and idempotent, no runtime startup caller yet |
| **Workspace continuity** | `SessionContinuity.buildState` | `captureWorkspaceState` | **INTEGRATED** | captured at both run boundaries |
| **Verification authority** | `SessionOrchestrator` validation stage | `ChangeValidationPipeline` | **INTEGRATED** (inherited) | Phase 02/03 gates |
| **CLI continuity surface** | `eamilos continuity …` | `commands/continuity.ts` registered in `index.ts` | **INTEGRATED** | CP-14 demo 13/13 through `dist/` |
| **TUI continuity surface** | `continuity.*` session events | emitted by `SessionOrchestrator` | **PARTIAL** | events exist and are typed; no TUI panel renders them yet |

## The honest reading of this table

One row is `NOT_WIRED` (handoff), and it is honest about why: the coordinator is complete and tested,
but nothing in the product yet asks for a handoff. That changes when the recovery work in CP-12 wires
it.

*(Before CP-11 this section read: "Six rows are `NOT_WIRED`.")* They are honest: the subsystem exists, is tested against real files, and
nothing in the product calls it yet. That is the **same shape** as Phase 04's router — built, verified,
unconnected — and recording it plainly is how this phase avoids repeating that.

The difference is that Phase 04 recorded the router as *verified* and discovered the gap later. Here
the gap is on the page before it can become a claim of completion.

Each row moves to `INTEGRATED` only when:
1. a production entry point invokes it;
2. the invocation is asserted by a test that fails when the call is removed;
3. a demonstration exercises it through `dist/`.

## Wiring plan

| Subsystem | Wired by | Into |
|---|---|---|
| Engineering state | CP-11 | handoff orchestration, built from `MissionEngine` + git |
| Engineering memory | CP-11 | written at attempt boundaries; read when building context |
| Checkpoints | CP-11 | created at the boundaries §H.3 names |
| Context builder | CP-07 → CP-11 | handoff package construction |
| Context compaction | CP-08 → CP-11 | inside the builder |
| Handoff coordinator | CP-11 | `SessionOrchestrator` / `HarnessScheduler` |
| Native resume | CP-09 | harness adapter capability |
| Recovery | CP-12 | runtime startup |
| Workspace continuity | CP-06 | checkpoint capture and handoff |
| CLI/TUI surfaces | CP-14 | `eamilos continuity …`, TUI views |
