# CP-01 — Acceptance Reconciliation, Ledger and Weight Arithmetic (FD-006 §2)

**Date:** 2026-12-10 · **Parent:** EAMILOS-MD-007 Rev 001 · **Decision:** EAMILOS-FD-006
**Supplements:** `CP-01-PREDECESSOR-RECONCILIATION.md` (unchanged; its classifications stand)

---

## 1. The accounting error — mine, and corrected

FD-006 §2 is right, and the error is real. My CP-01 report listed 15 requirements but tabulated
**13**, so two requirements were silently omitted from the reconciliation. §AI forbids exactly that
("Do not silently omit requirements"), so this is a defect in my reporting, not a clerical slip.

### The two missing requirements

| Requirement | Text | State | Basis |
|---|---|---|---|
| **P07-AC-002** | Recoverable Phase 06 commits are identified and preserved. | **PASS** | 13 commits enumerated with SHAs, ancestry verified reachable, branch unmodified. Present in the narrative (§2 of the CP-01 report) but **absent from the table**. |
| **P07-AC-006** | Phase 06 CP-19 ownership and lifecycle changes are recovered or correctly reimplemented. | **PASS** | Diff verified intact (+59/−1), re-verified green, committed `e404745`. Also present in narrative, **absent from the table**. |

Both were *evidenced* but not *tabulated*. The correction is to the table, not to the findings.

### Normalised CP-01 matrix — 15 of 15 accounted for

| # | Requirement | Classification | Evidence |
|---|---|---|---|
| 001 | Repository identity, branch, HEAD, working tree recorded | **PASS** | CP-01 §2 |
| 002 | Phase 06 commits identified and preserved | **PASS** | CP-01 §2 (13 SHAs) |
| 003 | Surviving uncommitted changes preserved | **PASS** | CP-01 §3; `e404745` |
| 004 | Lost work recorded without fabricated recovery | **PASS** | CP-01 §3; nothing was lost |
| 005 | Cumulative archives verified and restored | **PASS** | restore-verified, HEAD match |
| 006 | CP-19 ownership/lifecycle changes recovered | **PASS** | `e404745` |
| 007 | Repeated invocation cannot bypass ownership | **PASS** | `6736814`, exit 1 in built binary |
| 008 | Lifecycle closure reflects actual outcome | **PASS** | `markEnded` in `finally`; crash leaves open **by design** |
| 009 | Phase 06 installed-package verification | **BLOCKED** | `ENOTCONN` mid-install; retry CP-23 (FD-006 §11 authorises) |
| 010 | Phase 06 provenance reconciled without invented texts | **PASS** | provenance §3–4 |
| 011 | Inherited production handoff invocation | **FAIL** | `composeHandoff` has no production caller. **NOT MET → FAIL per FD-006 §2.** Repair is FD-006 §5. |
| 012 | Inherited startup recovery invocation | **PASS** | ordinary `run` path |
| 013 | Native restoration limitations reconciled | **PASS** | decided-only, documented |
| 014 | Allocation ledgers separate | **PASS** | §3 below |
| 015 | Predecessor conditions verified before dispatch | **PASS** | §B.7 gate applied; CP-08 ordered before CP-07 |

**Result: 12 PASS · 1 BLOCKED · 1 FAIL · 0 omitted · 15 accounted.**

P07-AC-011 is reclassified from `NOT MET` to **FAIL** per FD-006 §2. The historical `NOT MET`
classification is preserved in the superseded report rather than overwritten (§B: do not rewrite
history).

### What CP-01 may earn

CP-01's normalised weight is **6.8627** (§2). **14 of 15 requirements are not FAIL**, but
`P07-AC-011` is FAIL and FD-006 §2 says: *"Do not award the complete CP-01 weight while mandatory
requirements remain unresolved."*

Conservative reading, adopted: CP-01 earns **0 of 6.8627** until P07-AC-011 closes, because the
unresolved requirement is the one FD-006 §5 immediately prioritises and awarding partial credit for a
checkpoint whose defining gap is still open would be exactly the optimism §AG forbids. Recorded as
**withheld pending repair**, not as failed.

---

## 2. Weight arithmetic — a second defect, and a question the directive cannot answer

FD-006 §2 states the checkpoint weights total **105** and prescribes `weight × 100 / 105`.

I verified the published Section Z weights row by row. **They total 102, not 105.** Three figures are
involved, and all disagree:

| Source | Total |
|---|---|
| Section Z, summing the 24 published rows | **102** |
| Section Z's own footer, "Total" | 100 |
| FD-006 §2 | 105 |

Applying FD-006's formula to the *actual* 102 gives **97.1429**, not 100 — so the formula does not
restore a 100-point scale either. This is a directive-level arithmetic defect **underneath** the one
FD-006 identifies.

### What I have done, and what I will not do

- **Original weights are preserved unaltered** (§2: "Preserve the original weights"), and the measured
  total of 102 is recorded as a fact.
- Two normalisations are recorded so neither is hidden:
  - **FD-006 as written:** `w × 100 / 105`;
  - **restores a true 100:** `w × 100 / 102`.
- Every checkpoint's effective weight appears under both in the ledger (`ALLOCATION-LEDGER.md`), to
  full precision, rounded only for presentation.
- **I have not chosen one and presented it as authoritative.** FD-006's constant does not match the
  directive it corrects, and picking the number that happens to make the scale reach 100 would be me
  overruling a founder directive on arithmetic grounds I cannot verify — the same class of mistake as
  inventing requirement texts in Phase 06.

**Escalated per FD-006 §13** ("material... requiring founder intervention") as a single question:
*is the intended divisor 105, 102, or should the scale be re-baselined?* It does not block engineering
and no allocation is released on either basis until answered.

---

## 3. Allocation ledger — three bases, separated (FD-006 §2, §AM)

`ALLOCATION-LEDGER.md` carries the full table. Headline:

| Phase | Planned | Earned (evidence) | Founder-accepted | Withheld |
|---|---|---|---|---|
| 03 | 12 | 9 | 9 | 3 |
| 04 | 12 | 12 | 12 | 0 |
| 05 | 27 | 27 | 13 | 14 (Decision D) |
| 06 | 51 | 43 | 0 | 51 |
| **07** | **9** | **in progress** | **0** | **9** |

Nothing was released, rounded, or retroactively re-weighted. A committed checkpoint is not an accepted
one.

---

## 4. What FD-006 §1 changed

Ten decisions authorised; all recorded and applied:

| # | Decision | Applied |
|---|---|---|
| 1 | Continue without routine approval | yes — §AO/FD-006 §13 |
| 2 | Preserve recovered Phase 06 work | yes — branch unmodified |
| 3 | Accept dependency-driven reordering | yes — §5 below |
| 4 | Keep the existing mission path | yes — CP-02 finding confirmed |
| 5 | Resolve the handoff gap | **in progress**, FD-006 §5 |
| 6 | Unify identity and ownership | **in progress**, FD-006 §4 |
| 7 | Workspace isolation before concurrent writers | yes — CP-08 before CP-07 |
| 8 | Continue locally verified bundles | yes |
| 9 | Archive durability = unresolved | yes — recorded, not solved |
| 10 | No Phase 08 | yes |

None of these is treated as acceptance of Phase 06 or Phase 07.

---

## 5. Status update — P07-AC-011 (added at CP-05b, `cfaa322`)

**Classification changed: `FAIL` → `BLOCKED`.** This is a narrowing, not a release.

What changed: `composeHandoff` now has production callers at **both** boundaries —
`MissionRuntimeDriver.recover` (CP-05) and startup recovery on `mission run` (CP-05b). The inherited
implementation gap FD-006 §5 identified is closed, and the counterfactual (remove the invocation ⇒ the
continuation workload fails) is demonstrated as a real configuration difference.

What did **not** change: an end-to-end handoff to a real installed coding harness has never been
observed, because **no harness is installed and F-02 forbids installing one**. Discovery in this
environment reports all 35 harnesses `installed=false`; the resource authority therefore has no
eligible resource and refuses every replacement. The product behaves correctly and says why.

So the requirement is `BLOCKED`, not `PASS`:

| | Before CP-05 | After CP-05b |
|---|---|---|
| production caller exists | **no** | **yes, both boundaries** |
| counterfactual demonstrated | no | **yes** |
| end-to-end handoff to an installed harness | never possible | **still not possible (F-02)** |
| classification | `FAIL` | **`BLOCKED`** |
| CP-01 weight earned | 0 | **0** |

A BLOCKED requirement withholds checkpoint weight exactly as a FAIL does (§2). **Nothing is
released.** The two other accounting properties of §2 remain in force: all 15 requirements are
accounted for, and the truncated 13-row table is not the basis of the matrix.

P07-AC-009 (installed-package smoke test) is in the same class: retry scheduled at CP-23, BLOCKED
until then.
