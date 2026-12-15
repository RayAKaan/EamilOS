# Phase 05 — Baseline and Inherited Work

**Phase:** 05 · **Directive:** EAMILOS-MD-005 · **Predecessor:** Phase 04, qualified acceptance at 98/100 (FD-004)
**Purpose:** state exactly what Phase 05 starts from, what it inherits, and what it must not quietly drop.

---

## 1. Repository baseline

| Field | Value |
|---|---|
| Repository | `/home/user/eamilos`, local only, no remote interaction |
| Base commit | Phase 04 final candidate `386243c` |
| Base branch | `engineering/phase-04-resource-intelligence` |
| Phase 05 branch | `engineering/phase-05-cross-harness-continuity` |
| `main` | `0f1519a` — untouched, unchanged, not merged into |
| `origin/main` | `8abf4da` — untouched |
| Commits at baseline | **1255** |
| Working tree at baseline | clean (0 porcelain lines) |
| Ancestry to verify | `0b0176f`, `b1d97a3`, `b07ae70`, `386243c` all ancestors of the Phase 05 base |

**Ancestry is checked against the branch name, not `HEAD`.** In a restored bundle copy no branch is
checked out and `git merge-base --is-ancestor <sha> HEAD` fails with `fatal: ambiguous argument 'HEAD'`
— that failure was misread once already and is recorded in `COMMIT-AND-BRANCH-REGISTER.md`.

## 2. Gate baseline to reproduce before touching anything (§F.4, §B.2)

These are the Phase 04 closing numbers. CP-01 must reproduce them, not approximate them.

| Gate | Expected |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` | 0 errors |
| `npm run build` | 0 errors |
| Full suite | **153 files / 1047 tests** |
| Phase 04 demonstration | **79 / 79** |
| Phase 03 demonstration | **37 / 37** |
| Phase 02 demonstration | **33 / 33** |
| `npm audit --omit=dev --audit-level=high` | 0 vulnerabilities |
| Counterfactual tests | 12 |
| Branches | 5 |

**A baseline that cannot be reproduced is a stop condition.** If any number differs, that difference is
diagnosed and recorded before implementation — it is not adjusted to.

## 3. Inherited implementation register (§B.4) — carried, not closed

**None of these is a founder-deferred verification item.** Each is engineering work with an owner
(§Z.3). FD-004 item 7 forbids silently closing them.

| # | Requirement | Phase | State entering Phase 05 | Missing | Phase 05 action | Owner |
|---|---|---|---|---|---|---|
| **P04-D-02** | P04-AC-018, P04-AC-151 | 04 | TUI execution path exists and runs; **does not route through the resource authority** | Routing, policy, eligibility, ranking, reservation and dispatch applied to every TUI-originated execution | **CP-01, mandatory first** — route through the existing gate/router, never duplicate the router in the TUI (§F.7) | **Phase 05 CP-01** |
| I-03 | P03-AC-073..090 | 03 | 6 documented harnesses of 29 catalogued | 23 catalog-only entries | Unchanged; excluded from routers that require resolved identity | Phase 06+ |
| I-04 | P03-AC-093 | 03 | — | Declarative adapter | Unchanged | Phase 06+ |
| I-06 | P03-AC-080 | 03 | catalog entry only | Resolved identity for `deepseek-harness` | Remains BLOCKED upstream; unselectable, and must stay unselectable | Founder/upstream |
| P04-D-08 | — | 04 | `D-08` P2 | Account-level `spendingLimitUsd` ignored by Budget Controlled | Documented; not repaired in Phase 05 unless a CP touches the budget path | Phase 06 |
| P04-D-03 | — | 04 | `D-03` P2 | Bounded history is length-only | Documented | Phase 06 |
| P04-D-06 | — | 04 | `D-06` P2 | Unbound-harness message is unclear | Documented | Phase 06 |
| P04-D-05/07 | — | 04 | `D-05`/`D-07` P3 | Minor | Documented | Backlog |

**I-05 is not carried separately.** It was assigned to Phase 04 CP-01/CP-12 and was not completed; it
*is* P04-D-02, now P1. Recording it twice would inflate the count of open defects and dilute the one
that blocks the phase.

## 4. Defects inherited at Phase 04 closure

| ID | Severity | Defect | Phase 05 handling |
|---|---|---|---|
| **P04-D-02** | **P1** | TUI execution bypasses the resource authority (`P04-AC-018`, `-151` FAIL) | Repaired in **CP-01**, before substantive continuity work |
| P04-D-08 | P2 | Account-level spend limit not consulted by Budget Controlled | Carried; not in Phase 05 scope |
| P04-D-03 | P2 | History bound is length-only, not semantic | Carried |
| P04-D-06 | P2 | Unbound-harness message does not say what to do | Carried |
| P04-D-05 | P3 | Minor | Carried |
| P04-D-07 | P3 | Minor | Carried |

Phase 04 found and repaired 8 defects; 7 had a failing test before the repair. Phase 05 holds the same
standard: **reproduce → diagnose → demonstrate the test detects the defect → repair → verify → record**
(§AB.3). A code-review conclusion is not a substitute for controlled execution.

## 5. Allocation carried (§B.5)

```
Phase 04 authorised                        9.00 pp
Phase 04 retained  (2/100 of 9 pp)         0.18 pp
Phase 04 released  (FD-004)                8.82 pp

Cumulative accepted through Phase 03      26.00 pp
Cumulative accepted at Phase 04 close     34.82 pp
Phase 05 authorised                        8.00 pp
Cumulative planned through Phase 05       43.00 pp
Unrecovered from Phase 03                  1.17 pp
```

The **0.18 pp** released by repairing `P04-D-02` is Phase 04 allocation recognised late. It is reported
separately and **excluded from Phase 05's 8 % claim** (D-05-02). Phase 03's 1.17 pp stays unearned.

## 6. Verification status inherited — all of it zero

| Measure | Value |
|---|---|
| Real-harness-verified requirements | **0** |
| Real-provider-verified requirements | **0** |
| Phase 04 provider procedures executed | **0 of 10** |
| Independent validation | **none** |
| Remote integration / CI / review | **none** |
| Release readiness | **0 / 7** |

The standing F-02 deferral (FD-004 item 8, MD-005 §C.1) continues until after Phase 12. Phase 05 must
therefore complete every feasible implementation and controlled-verification requirement, and record
the real-environment remainder **as external limitation only** — never as an excuse for an unfinished
implementation (§C.2).

## 7. What Phase 05 inherits as working product

Preserved and re-verified, not replaced: authoritative runtime; independent verification; exact
cancellation; EPIPE protection; durable attempt recovery; stale-result rejection; capability-based
selection; canonical resource identities; policy enforcement; Free Only restrictions; shared pools;
observation provenance; deterministic ranking; safe fallback; durable waiting; probe-before-trust;
`ResourceGate`; state isolation; workspace path safety; process supervision; security gates;
shipped-package dependency remediation.

Phase 02, 03 and 04 demonstrations **must be re-run in Phase 05, not cited from memory**. A
demonstration that is not re-run is evidence about a past commit, not about the candidate.

## 8. Known documentation discrepancies — recorded, not normalised (§B.2)

1. `COMMIT-AND-BRANCH-REGISTER.md` records "8 commits on branch". The actual figure is **9** —
   `d72f39a` was the 8th, and `386243c` was added after the register was written.
2. A figure of "24 files" for `docs/programme/phase-04/` was carried in the Phase 04 closing
   conversation. **It does not appear in any committed file** — `PHASE-04-FINAL-REPORT.md` §2 is the
   gates table and carries no document count. The actual count at closure was **26**, and it is **27**
   now that `FOUNDER-DECISION-004.md` has been added. Recorded because a number repeated in
   conversation but absent from the record is exactly the kind of claim that later gets cited as
   though it were documented.

Both are recorded here rather than silently corrected in place, because a register that quietly
matches reality is indistinguishable from one that was never wrong. The originals are amended with a
dated note, not overwritten.
