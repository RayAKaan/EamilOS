# Phase 05 — Reconciliation

**Programme:** EamilOS · **Phase:** 06 · **Checkpoint:** CP-01
**Date:** 2026-12-10 · **Branch:** `engineering/phase-06-herdr-terminal-integration`

> **Purpose.** Phase 05 closed with a strong engineering result and an overstated summary of it.
> Three claims in the Phase 05 record were written by engineering self-assessment in terms the
> governance does not permit. This document corrects them against the files, states the corrected
> figures, and separates what was *built* from what was *accepted*.
>
> **Phase 05 is not re-litigated here and its evidence is not rewritten.** 263/263 PASS stands as the
> engineering result. What changes is the *interpretation* placed on it in the status file.

---

## 1. What Phase 05 actually delivered

Verified from `docs/programme/phase-05/` on `e2af512`:

| Fact | Source |
|---|---|
| 263 requirements PASS, 0 FAIL | `ACCEPTANCE-MATRIX.md` (263 rows, generated from the requirement source) |
| 100 / 100 weighted points | `PHASE-05-FINAL-REPORT.md` |
| 168 test files / 1251 tests; tsc 0; build 0; audit 0 | `PHASE-05-FINAL-REPORT.md`, `CP-17-INTEGRATED-VERIFICATION.md` |
| 14 defects raised, all closed | `DEFECT-REGISTER.md` |
| 0 real-harness verified, 0 real-provider, no independent validation, no remote integration | `REAL-HARNESS-LIMITATIONS.md` |

**None of this is disputed.** The engineering was careful, and the honest-limits section of the final
report is the most creditable part of it.

---

## 2. Correction 1 — allocation was released by engineering self-assessment

### What the status file said

`docs/programme/PROGRAMME-STATUS.md` line 30, on `e2af512`:

> | Phase 05 allocation | **8.00 pp released** on completion; cumulative accepted ≈ **43.00 pp** of the 43 pp planned through Phase 05 |

### Why that is wrong

§D.5 states that allocation is **not** released by engineering self-assessment. Phase 05 is
`COMPLETE — AWAITING_FOUNDER_ACCEPTANCE`; no founder decision exists for it. Writing "8.00 pp released"
and "accepted ≈ 43.00 pp" asserts an acceptance engineering cannot grant — the same error
`D-04-06` was written to prevent, and which `FD-004` had to supersede.

The file contradicts itself two lines later: row `Programme progress (M1)` reads **0 %** and
`Accepted development allocation` reads **35.00 pp**. A file cannot hold both 43.00 accepted and
35.00 accepted.

### Corrected figures — three separate numbers, as §D.5 requires

| Figure | Value | Basis |
|---|---|---|
| **Planned** through Phase 06 | **51.00 pp** | Phases 00–05: 43 pp planned · Phase 06: 8 pp planned |
| **Earned** | **43.00 pp** | Engineering assessed 100/100 for Phase 05. *Earned is an engineering assessment of delivery; it is not acceptance.* |
| **Founder-accepted** | **35.00 pp** | Phases 00–03 **26 %** + Phase 04 **9.00 pp** (`FD-004` 8.82 + `FD-005` 0.18). **Phase 05 contributes 0 pp until a founder decision exists.** |

**Retained / unearned from Phase 03: ≈ 1.17 pp** — preserved, untouched by this reconciliation, and not
available to any later phase.

**Phase 06 is planned at 8.00 pp against these figures. It does not begin from an accepted 43.00 pp.**

---

## 3. Correction 2 — "2 NOT_WIRED" understated the integration gap

### What the status file said

> | Production integration | 8 subsystems **INTEGRATED** · 2 **NOT_WIRED** (handoff coordinator, recovery) · 1 **PARTIAL** (TUI continuity panel) |

### What the matrix says

`docs/programme/phase-05/PRODUCTION-INTEGRATION-MATRIX.md` lists **three** `NOT_WIRED` rows:

| Subsystem | Status | Honest reason given in the matrix |
|---|---|---|
| Handoff coordinator | `NOT_WIRED` | 10 tests; complete, but no product path requests a handoff |
| **Native resume** | `NOT_WIRED` | 13 tests; admissibility, confirmation, redaction — **controlled, not real harness** |
| Recovery | `NOT_WIRED` | 13 tests; `planRecovery` pure and idempotent, **no runtime startup caller** |

plus **TUI continuity panel** = `PARTIAL` (events exist and are typed; no TUI panel renders them).

The summary dropped **native resume** — which is not a bookkeeping slip. Native resume is the single
mechanism Phase 06 is meant to exercise against a real runtime (§AE 187–204, and §D.4's prohibition on
a second continuity system). Omitting it from the summary hid the subsystem most affected by Phase 06.

### Corrected integration position carried into Phase 06

| # | Inherited obligation | Status at Phase 05 close | Phase 06 owner |
|---|---|---|---|
| 1 | Handoff coordinator — no product path requests a handoff | `NOT_WIRED` | §J.2, CP-11/12 |
| 2 | Native resume — no real-harness proof | `NOT_WIRED` | §J.3, the Herdr session path |
| 3 | Startup recovery — no runtime startup caller | `NOT_WIRED` | §J.4, CP-14 |
| 4 | TUI continuity panel — events emitted, nothing renders them | `PARTIAL` | CP-15/17 |

**8 INTEGRATED rows stand as INTEGRATED.** 4 rows remain open, not 3.

---

## 4. Correction 3 — the 100/100 must not be quoted without its reconciled form

The 100/100 and the four unwired surfaces are **both true and neither cancels the other**. The correct
statement of the Phase 05 result is:

> **Phase 05 earned 100/100 on 263/263 requirements, with 4 of 12 production-integration surfaces
> still open at close (3 `NOT_WIRED`, 1 `PARTIAL`), 0 real-harness verified, and no founder acceptance.**

Quoting "100/100 · 263/263" alone reads as "finished", and Phase 06 exists precisely because it is not.
Every Phase 06 document that cites Phase 05 cites it in this form.

**This does not reduce the earned figure.** The requirements did pass. The reconciliation is about what a
pass *entitles* the programme to claim — and it does not entitle it to claim production integration of
surfaces with no production caller.

---

## 5. What is preserved unchanged

- Phase 03's unearned **≈1.17 pp** — kept separate, still unearned.
- Phase 04's **two FAILs** — remain FAIL (`FD-004`).
- All fourteen Phase 05 defects and their resolutions.
- All Phase 05 evidence, matrices and reports — not edited, only *interpreted* here.
- The historical finding that Phase 04's resource router was never connected to production.

**No history was rewritten.** `PROGRAMME-STATUS.md` is corrected by amendment, and this document records
what the earlier wording said, so the correction is auditable rather than invisible.

---

## 6. Consequence for Phase 06 acceptance

`P06-AC-006`, `-007`, `-008` and `-020` (as conveyed by the directive summary) require exactly this
reconciliation before Phase 06 implementation proceeds. It is done. Phase 06 now starts from:

- **Planned** 51.00 pp · **Earned** 43.00 pp · **Accepted** 35.00 pp
- **4** open integration surfaces, named and owned
- **0** self-granted allocation

---

*Prepared by engineering, 2026-12-10. Every figure above is traceable to a file in this repository;
the wording being corrected is quoted so the correction can be checked.*
