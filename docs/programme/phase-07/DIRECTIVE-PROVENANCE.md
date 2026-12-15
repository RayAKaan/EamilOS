# Phase 07 — Directive Provenance

**Date:** 2026-12-10 · **Phase:** 07 · **Checked at:** CP-01

---

## 1. What was received

**EAMILOS-MD-007 Revision 001**, issued 2026-12-10, covering Phase 07 (Parallel Execution, Distributed
Engineering, Intelligent Scheduling and Multi-Harness Collaboration). Received in full: Sections
A–AQ, 24 checkpoints, 360 acceptance requirements, 36 mandatory controlled workloads, 23
counterfactual mechanisms, 7 evidence levels.

Preserved at:

| Artefact | Path | Status |
|---|---|---|
| Section AA requirement texts (all 360) | `docs/programme/phase-07/MD-007-SECTION-AA-REQUIREMENTS.md` | **verified: 360 distinct blocks, P07-AC-001…360, no gaps, no duplicates** |

Verification run, not asserted:

```
distinct requirement blocks: 360
range: 1 - 360
missing: NONE — all 360 present
```

Each checkpoint contains exactly 15 requirements as the directive states, checked per block:

```
CP-01 … CP-24 : 15 each   → 24 × 15 = 360
```

---

## 2. The Phase 06 situation does not repeat here

Phase 06's **Decision B** declared 340 requirement texts supplied; they were not. The payload
contained narrative and identifiers only, and every file in the repository and sandbox was searched to
establish that. That produced an administrative blocker on CP-20 that remains open today.

**MD-007 arrived complete.** Every requirement text is in the directive body. Nothing was
reconstructed, and nothing needed to be. This is recorded so the two situations are not confused: a
reader who knows Phase 06 was blocked might otherwise assume Phase 07 was blocked the same way and
that the texts above were written by the executor. They were not.

The machine-checked count above is the evidence for P07-AC-347.

---

## 3. Predecessor provenance is unchanged

Phase 06's provenance record (`docs/programme/phase-06/DIRECTIVE-PROVENANCE.md` §7) is **not edited,
superseded or reinterpreted** by this document. The Phase 06 requirement texts remain absent; CP-20
remains BLOCKED ON SOURCE; no Phase 06 acceptance is granted and no Phase 06 allocation is released.

MD-007 §B.6 is followed exactly: the Phase 06 limitation is recorded, its known identifiers and
structure are preserved, and the CP-01…CP-19 capability evidence is described as a **capability
evidence register** — never as the original acceptance matrix.

---

## 4. Interpretation decisions recorded up front

Where the directive leaves a genuine choice, the choice and its reason are recorded rather than
silently taken:

1. **Branch.** §AK prefers `engineering/phase-07-parallel-distributed-execution`. Phase 06's branch
   `engineering/phase-06-herdr-terminal-integration` is the predecessor baseline and is preserved
   unmodified. The Phase 07 branch is created **from** it, not in place of it.

2. **Predecessor work on the Phase 06 branch.** CP-01's recovery and the §B.4 identity fix were
   committed to the Phase 06 branch (`e404745`, `6736814`) because they are repairs to Phase 06
   obligations, not Phase 07 features. §B explicitly authorises "conditional predecessor recovery",
   and putting a Phase 06 repair on a Phase 07 branch would misattribute it.

3. **§B.7 gate taken literally.** Scheduler implementation does not begin until its conditions hold.
   Four of eleven were unmet or partial at CP-01; the identity defect was the blocking one and is
   now closed.

4. **"Production caller" means an ordinary product path** (§AD). A test that manually constructs
   production classes does not establish production wiring. This standard was applied against
   Phase 06's own evidence and downgraded handoff and native continuation accordingly.

---

## 5. What this document does not claim

- It does not claim Phase 06 is accepted.
- It does not claim MD-007's 360 requirements are satisfied; reconciliation is CP-24.
- It does not claim the Phase 06 requirement texts exist.
- It does not claim external archive durability; the archives live on the same mount that failed
  once already (§AK, and `PHASE-06-RECOVERY-REPORT.md` §5).
