# Phase 05 → Phase 06 Handoff

**Date:** 2026-12-10 · **State:** Phase 05 complete at 100/100, awaiting founder acceptance.
**No Phase 06 implementation has begun** (`P05-AC-263`).

## What Phase 06 inherits that works

- **`src/core/continuity/`** — 13 modules, 183 tests. Memory, checkpoints, workspace reconciliation,
  context reconstruction and budgeting, native resume, packages, handoff, recovery, resource-aware
  switching, and the `SessionContinuity` facade.
- **The wiring seam** — `SessionConfig.continuity`. A caller that supplies it gets capture, checkpointing,
  memory and resumption for free. The pattern mirrors CP-01's `resourceGate` and should be reused.
- **The CLI surface** — `eamilos continuity checkpoints|recover|workspace`.

## What Phase 06 must not redo

- **Do not add a seventh checkpoint format or a sixth memory store.** CP-02's audit found six and five;
  CP-05 and CP-04 adopted contracts rather than adding shapes. `P05-AC-226` records this as a
  duplication control that should outlive the phase.
- **Do not rebuild state from summaries.** `assertNoRecursiveSummary` throws on a context derived from
  a prior context. That rule is more important in Phase 06, not less.
- **Do not treat `unknown` as support.** Capability `unknown`, ownership `unknown`, cleanliness
  `unknown` all refuse or block by design.

## Open items Phase 06 should pick up

| Item | State |
|---|---|
| Handoff coordinator wiring | **NOT_WIRED** — no product path requests a handoff. The natural caller is whatever Phase 06 adds that owns attempt replacement |
| Recovery startup wiring | **NOT_WIRED** — `planRecovery` is pure; nothing calls it at process start |
| TUI continuity panel | **PARTIAL** — `continuity.captured`/`recorded`/`failed` events are typed and emitted |
| `P04-D-08` account-level spend limit | OPEN, carried |
| `P04-D-03/05/06/07` | OPEN, carried |
| `R-C09` (P2) | OPEN |
| Inherited backlog | See `PRODUCTION-INTEGRATION-MATRIX.md` |
| Final validation backlog | 0 real-harness; 0 of 10 Phase 04 provider procedures |

## Standing constraints that carry forward

- §C.1 / F-02 until after Phase 12: no harness installation, no credentials, no provider auth.
- §B.7: no force-push, no history rewrite, no backdating.
- §AB.3: reproduce → diagnose → regression evidence → demonstrate the test detects the defect → repair.
- FD-005 item 7: Phase 04's router-was-not-wired finding stays in the record.
- Phase 05's own equivalent — three `NOT_WIRED`/`PARTIAL` rows — stays visible in the matrix.
