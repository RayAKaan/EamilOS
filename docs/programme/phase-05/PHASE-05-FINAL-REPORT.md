# Phase 05 — Final Report

**Mission directive:** EAMILOS-MD-005 — *Cross-Harness Continuity, Engineering Memory, Checkpointing
and Execution Recovery* · **Allocation:** 8% · **Cumulative planned:** 43%
**Branch:** `engineering/phase-05-cross-harness-continuity` · **Date:** 2026-12-10
**Assessment:** **100/100 weighted points · 263/263 requirements PASS · 0 FAIL**

---

## What this phase built

Eighteen checkpoints, 100 weighted points, 13 new production modules and 183 new tests, all in
`packages/cli/src/core/continuity/`. The central claim is narrow and testable: **a mission can be taken
from one harness and continued by another, from authoritative state, without losing what it was told to
do** — and where that cannot be established, the system refuses rather than continuing on a guess.

| CP | Weight | Subject |
|---|---|---|
| 01–03 | 19 | Baseline correction, architecture audit, canonical engineering state |
| 04 | 7 | Durable engineering memory (SQLite, authority-ranked, correction-capable) |
| 05 | 8 | Continuity checkpoints (integrity, parent chains, atomic publish) |
| 06 | 6 | Workspace and Git reconciliation (real repositories) |
| 07 | 7 | Context reconstruction from authoritative state |
| 08 | 5 | Context budgeting (mandatory never truncated) |
| 09 | 5 | Native session continuation (confirmed identity only) |
| 10 | 7 | Portable continuation packages (canonical vs rendered) |
| 11 | 8 | Handoff and ownership — **and the §R production wiring** |
| 12 | 6 | Restart recovery (idempotent, ownership-blocking) |
| 13 | 5 | Resource-aware continuity (bounded switching) |
| 14 | 5 | CLI interface, demonstrated through `dist/` |
| 15 | 3 | Adversarial security |
| 16 | 2 | Measured performance |
| 17 | 3 | Integrated verification |
| 18 | 2 | Governance |

## The four decisions that shaped everything

**1. A timeout is not a termination.** `TerminationEvidence` has no `assumed` variant. Two processes
writing one working tree is damage no checkpoint can undo, so an unobserved exit blocks the handoff and
says what would establish it.

**2. Hash what will be persisted.** Learned twice in one file: hashing the in-memory object (so
`JSON.stringify` dropped `undefined` fields) and hashing the caller's input (so zod filled defaults
afterwards) both made every checkpoint verify as corrupt on reload. The rule is now uniform across
checkpoints and packages.

**3. Never derive a mission's objective from the outcome of an attempt at it.** `endRun` recorded the run
*summary* as the objective, so a later attempt resumed a mission it had never been given.

**4. Refuse ambiguity in the safe direction.** Unknown process ownership blocks; an unobservable account
fails the compatibility check; `unknown` capability support is refused rather than assumed; mandatory
context that does not fit **fails the preparation** instead of being trimmed.

## §R — the wiring that Phase 04 lacked

Phase 04 built a resource router and never connected it; that finding is preserved in CP-01. Phase 05
recorded its own progress the same way — `PRODUCTION-INTEGRATION-MATRIX.md` listed six subsystems as
`NOT_WIRED` from CP-04 onward — and then closed them at CP-11 and CP-14:

| Subsystem | Status |
|---|---|
| Engineering state, memory, checkpoints, workspace capture, context reconstruction/budgeting | **INTEGRATED** via `SessionConfig.continuity` |
| CLI continuity surface | **INTEGRATED** via `eamilos continuity …` |
| Handoff coordinator | **NOT_WIRED** — complete and tested; no product path requests a handoff |
| Recovery | **NOT_WIRED** — pure and idempotent; no runtime startup caller |
| TUI continuity panel | **PARTIAL** — typed `continuity.*` events emitted; no panel renders them |

Three rows remain honestly unwired and are **not** counted as integrated.

## Verification

| Gate | Result |
|---|---|
| `tsc --noEmit` | **0 errors** |
| `npm run build` | **0** |
| Full suite | **168 files / 1251 tests** |
| Phase 02 demo | **33/33** |
| Phase 03 demo | **37/37** |
| Phase 04 demo | **79/79** |
| CP-01 demo | **24/24** |
| CP-14 demo (through `dist/`) | **13/13** |
| CP-17 integrated verification | **23/23** |
| CP-16 performance | measured, no thresholds |
| `npm audit --omit=dev` | **0 high, 0 critical** |

## Defects

Fourteen raised, **fourteen closed**, each with regression evidence: `P05-D-01`…`D-14`. The two that
mattered most:

- **`P05-D-05` (P1)** — the checkpoint store could not reload its own writes. A store whose reads fail
  its writes is worse than no store: it manufactures false corruption reports during recovery.
- **`P05-D-07` (P2)** — `P05-AC-058`'s authority guard was exported, unit-tested and **never called**.
  A harness could record `verified_work` through the documented API. This is exactly `P05-AC-204`'s
  failure mode, and it was found only by a test that used the API a harness would use.

## Archive and restoration

| Item | Value |
|---|---|
| Final candidate commit | **`3776431`** — `docs(05): CP-18 — acceptance matrix (263 rows), defect register, registers, handoff` |
| Commits at close | **1269** |
| Bundle | `eamilos-archive/eamilos-phase05-20261210-1841.bundle` (3.1 MiB, `--all`) |
| `git bundle verify` | *"The bundle records a complete history."* |
| Restoration test | cloned into a clean directory: **1269 commits**, HEAD `3776431`, all **six branches** present, 1030 tracked files, 13 continuity modules, 22 governance documents |

`P05-AC-256`…`-258` are satisfied by the figures above rather than by a claim. Phase 04's bundle and
every earlier one remain untouched; this is a new file, never an overwrite.

## Honest limits

| Limit | State |
|---|---|
| Real-harness verification | **0** — §C.1/F-02, unchanged since Phase 03 |
| Real-provider verification | **0** |
| Independent external validation | **none** |
| Remote integration | **none** |
| Release readiness | **0 of 7** |
| Phase 03's unearned ≈1.17 pp | preserved, not recovered |

`P05-AC-136` and `P05-AC-238` demonstrate **controlled processes**, labelled `controlled_process`
everywhere. No fixture is represented as real provider verification anywhere in this phase.

## Allocation

Phase 05 completed at **100/100**. Allocation released: **8.00 pp**. Cumulative accepted ≈ **43.00 pp**.
Founder acceptance of Phase 05 is **not self-granted**; this report states the evidence and stops.
