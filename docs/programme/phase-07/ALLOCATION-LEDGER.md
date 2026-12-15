# Phase 07 — Allocation Ledger and Effective Weights

**Directive:** EAMILOS-MD-007 Rev 001 §Z, §AM · **Decision:** EAMILOS-FD-006 §2, §3

**Date:** 2026-12-10

---

## 1. The arithmetic defect (FD-006 §2), measured

| Source | Total |
|---|---|
| Section Z — sum of the 24 published rows | **102** |
| Section Z footer, "Total" | 100 |
| FD-006 §2 | 105 |

Applying FD-006's `x × 100 / 105` to the actual 102 gives **97.1429**, not 100.

**Both normalisations are recorded. Neither is presented as authoritative.** The original
weights are preserved unaltered. The question *is the divisor 105, 102, or a re-baseline?* is
escalated under FD-006 §13 and blocks no engineering work.

> **Read the two columns as alternatives, not as a sequence.** `A` is FD-006 as written.
> `B` restores a true 100-point scale from the measured total. They are within 1.5 points of
> each other everywhere, so no milestone decision turns on the choice.

---

## 2. Effective weights, full precision

| CP | Weight | Title | A: ×100/105 | B: ×100/102 |
|---|---|---|---|---|
| CP-01 | 7 | Predecessor recovery and reconciliation | 6.6667 | 6.8627 |
| CP-02 | 4 | Existing scheduling and distributed architecture audit | 3.8095 | 3.9216 |
| CP-03 | 4 | Canonical identities and authority consolidation | 3.8095 | 3.9216 |
| CP-04 | 5 | Task graph and dependency foundation | 4.7619 | 4.9020 |
| CP-05 | 7 | Deterministic scheduling and ranking | 6.6667 | 6.8627 |
| CP-06 | 6 | Resource-aware concurrent admission | 5.7143 | 5.8824 |
| CP-07 | 6 | Local parallel execution | 5.7143 | 5.8824 |
| CP-08 | 6 | Workspace and Git isolation | 5.7143 | 5.8824 |
| CP-09 | 5 | Conflict detection and integration foundation | 4.7619 | 4.9020 |
| CP-10 | 4 | Competitive execution | 3.8095 | 3.9216 |
| CP-11 | 4 | Collaborative execution | 3.8095 | 3.9216 |
| CP-12 | 4 | Worker registration and capability discovery | 3.8095 | 3.9216 |
| CP-13 | 5 | Distributed protocol and event reliability | 4.7619 | 4.9020 |
| CP-14 | 5 | Leases, fencing and durable ownership | 4.7619 | 4.9020 |
| CP-15 | 5 | Distributed dispatch and execution | 4.7619 | 4.9020 |
| CP-16 | 5 | Distributed recovery and continuity | 4.7619 | 4.9020 |
| CP-17 | 4 | Artifact admission and final integration | 3.8095 | 3.9216 |
| CP-18 | 3 | Scheduling optimization and fairness | 2.8571 | 2.9412 |
| CP-19 | 3 | CLI, TUI and terminal integration | 2.8571 | 2.9412 |
| CP-20 | 3 | Security and adversarial verification | 2.8571 | 2.9412 |
| CP-21 | 2 | Performance and resilience | 1.9048 | 1.9608 |
| CP-22 | 2 | Integrated production verification | 1.9048 | 1.9608 |
| CP-23 | 2 | Installed-package and regression verification | 1.9048 | 1.9608 |
| CP-24 | 1 | Acceptance, governance and Phase 08 handoff | 0.9524 | 0.9804 |
| **Total** | **102** | | **97.1429** | **100.0000** |
---

## 3. Checkpoint status and earned weight

Earned weight is awarded **only** where every mandatory requirement in the checkpoint is PASS or a
founder-authorised DEFERRED. BLOCKED or FAIL withholds the checkpoint's full weight (§2, FD-006).

| CP | Weight | A | B | PASS | BLOCKED | FAIL | Earned (A) | Earned (B) | State |
|---|---|---|---|---|---|---|---|---|---|
| CP-01 | 7 | 6.6667 | 6.8627 | 12 | 1 | 1 | **0** | **0** | withheld — P07-AC-011 FAIL |
| CP-02 | 4 | 3.8095 | 3.9216 | 15 | 0 | 0 | **3.8095** | **3.9216** | complete |
| CP-03 | 4 | 3.8095 | 3.9216 | 15 | 0 | 0 | 3.8095 | 3.9216 | complete (`7a8a704`) |
| CP-05 | 7 | 6.6667 | 6.8627 | 15 | 0 | 0 | 6.6667 | 6.8627 | complete; P07-AC-011 MET at CP-05 level (see limits) |
| CP-04…CP-24 | — | — | — | not started | | | | | open |
| **Total earned** | | | | | | | **14.2857** | **15.6863** | **of 100** |

CP-01 is withheld rather than failed: 14 of its 15 requirements are satisfied, but the one that is not
(P07-AC-011) is the checkpoint's defining gap and FD-006 §5 prioritises its repair. It closes on repair,
and the historical classification is preserved.

**CP-05 note (added at `CP-05-PRODUCTION-HANDOFF.md`).** CP-05 satisfies all fifteen §5 behaviours and
carries the counterfactual §5 requires. The startup-recovery boundary it originally lacked has since
landed (CP-05b, `cfaa322`): `mission run` scans for interrupted missions and continues them through
the ordinary entry point, and a genuinely killed process is re-queued on the next invocation —
observed in the built binary.

**CP-01 remains WITHHELD, and the reason has narrowed.** Its only FAIL was P07-AC-011, whose missing
production caller now exists at both boundaries. What still prevents a full PASS is environmental, not
implementation: an end-to-end handoff to an *installed* coding harness is **BLOCKED under F-02**
(no harness installed; installing one is prohibited). So P07-AC-011 moves from `FAIL` to
**`BLOCKED`**, not to `PASS`. A checkpoint does not earn weight on BLOCKED either, so CP-01 stays at
`earned 0` — but the distinction matters for the record: the defect is repaired, the verification is
not completable under current constraints, and that is exactly the classification FD-006 §5 forbids
dressing up as a founder-deferred external check.

---

## 4. Programme allocation across phases (§AM)

| Phase | Planned | Earned | Founder-accepted | Withheld | Note |
|---|---|---|---|---|---|
| 03 | 12 | 9 | 9 | 3 | carried, unresolved |
| 04 | 12 | 12 | 12 | 0 | accepted |
| 05 | 27 | 27 | 13 | 14 | Decision D — acceptance withheld |
| 06 | 51 | 43 | **0** | 51 | not self-released; CP-20 BLOCKED |
| **07** | **9** | **in progress** | **0** | **9** | this phase |

Cumulative planned after Phase 07: **60** (48 + 12 across 03–06, + 9) — a programme *planning* figure,
not measured product completion (§AM.12).

---

## 5. Four ledgers kept separate (FD-006 §2, §AM)

1. **Planned** — fixed by directive, never adjusted to fit outcome.
2. **Earned** — evidence-backed, computed above under both normalisations.
3. **Founder-accepted** — **0 for Phases 06 and 07.** No allocation self-released.
4. **Withheld / deferred** — named per phase, never rounded away:

| Item | Status |
|---|---|
| Phase 06 CP-20 requirement texts | **BLOCKED ON SOURCE** — administrative |
| Phase 06 installed-package verification | **BLOCKED** — retry CP-23 |
| Phase 06 handoff production wiring | **FAIL** — FD-006 §5 repair |
| Phase 05 presentation subsystem | **withheld** — Decision D |
| Independent archive durability | **UNRESOLVED** — FD-006 §3, §9 |
| All external provider verification | **DEFERRED** — F-02 binding |

---

## 6. Archive register (FD-006 §3)

| Field | Value |
|---|---|
| Filename | `eamilos-phase06-cp19-20261211-0324.bundle` |
| Size | 3 404 052 bytes |
| SHA-256 | `95fa736acf5c87552b63dfaabd560221b554a4dacac4676ad9856ef5bd435bd1` |
| Included branches | all 13 refs, including phase-01…phase-06 and phase-07 |
| Expected candidate commit | `e404745` |
| Restoration result | **restored into `/tmp/restore-test`, HEAD matched exactly** |
| Repository integrity | `git bundle verify` → **okay**, 13 refs |
| External retrievability | **UNRESOLVED** — same filesystem as the failure domain |

A fresh archive is created at each stage boundary and re-verified by restoration, not inspection.

### 6.1 Archive register

| Bundle | Bytes | SHA-256 | Refs | Restored |
|---|---|---|---|---|
| `eamilos-phase06-cp06-20261210.bundle` | 2 518 632 | *(not recorded at creation; `verify` → okay)* | 13 | no — superseded |
| `eamilos-phase06-cp19-20261211-0324.bundle` | 3 404 052 | `95fa736acf5c87552b63dfaabd560221b554a4dacac4676ad9856ef5bd435bd1` | 13 | **yes — HEAD `e404745` matched** |

Checksums are computed with `sha256sum` at creation time. The pre-existing bundle has no recorded
checksum because it was created before this register existed; that gap is stated rather than
backfilled.


---

## 7. External retrievability (FD-006 §3, §9)

**UNRESOLVED, and deliberately not claimed otherwise.**

The archives live at `/home/user/eamilos-archive/` — the **same mount that failed with `ENOTCONN`**.
Writing there is precisely what stopped working. This is not independent of the workspace failure
domain, so it is not durable backup; it is an interim recovery mechanism, which FD-006 §3 authorises
as exactly that.

Making the bundle downloadable is attempted where the platform supports it. No credentials are
requested, no external storage is configured, and nothing is pushed to GitHub (§AK, §E.5).
