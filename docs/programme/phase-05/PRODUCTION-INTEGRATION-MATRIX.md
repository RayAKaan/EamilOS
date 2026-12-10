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
| **Engineering state** | — | — | **NOT_WIRED** | 27 tests; assembler exists, no runtime caller yet |
| **Engineering memory** | — | — | **NOT_WIRED** | 23 tests on real SQLite files |
| **Checkpoints** | — | — | **NOT_WIRED** | 18 tests on real files |
| **Context builder** | — | — | **NOT_WIRED** | 22 tests; reconstruction + budget complete, no production caller yet |
| **Context compaction** | — | — | **NOT_WIRED** | same module: dedupe, supersession, bounding, summarisation under policy |
| **Handoff coordinator** | — | — | **N/A** | CP-11 (next) |
| **Native resume** | — | — | **NOT_WIRED** | 13 tests; admissibility, confirmation, redaction (controlled, not real harness) |
| **Recovery** | — | — | **N/A** | CP-11/CP-12 |
| **Workspace continuity** | — | — | **NOT_WIRED** | 15 tests against real git repositories |
| **Verification authority** | `SessionOrchestrator` validation stage | `ChangeValidationPipeline` | **INTEGRATED** (inherited) | Phase 02/03 gates |
| **CLI continuity surface** | — | — | **N/A** | CP-14 |
| **TUI continuity surface** | — | — | **N/A** | CP-14 |

## The honest reading of this table

Six rows are `NOT_WIRED`. They are honest: the subsystem exists, is tested against real files, and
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
