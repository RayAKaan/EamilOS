# Phase 04 — Acceptance Record

**Directive:** EAMILOS-MD-004 `P04-AC-211` · **Recorded:** 2026-12-10
**Status: `FOUNDER_QUALIFIED_ACCEPTANCE_GRANTED` — 2026-12-10, 98/100.**

**Founder Decision FD-004** (`FOUNDER-DECISION-004.md`) grants qualified development acceptance at the
assessed 98/100, **releasing 8.82 pp of the 9 pp allocation and retaining 0.18 pp** until `P04-D-02`
is repaired and verified. Acceptance was granted by the founder; it was not self-granted by
engineering, and the two FAILs below remain FAIL.

---

## 1. What is claimed

| Claim | Value |
|---|---|
| Requirements assessed | **212 of 212**, individually, with evidence per row |
| PASS | **209** |
| FAIL | **2** (`P04-AC-018`, `P04-AC-151` — the TUI path) |
| BLOCKED | **0** |
| DEFERRED_FOUNDER_AUTHORIZED | **1** (`P04-AC-191` — independent validation) |
| NOT_APPLICABLE | **0** |
| Automated tests | **1047 across 153 files**, all passing |
| Phase 04 demonstration | **79 of 79** |
| Phase 03 / Phase 02 demonstrations | **37/37** and **33/33**, re-run |
| Audit | 0 vulnerabilities |
| **Real-harness verified** | **0** |
| **Real-provider verified** | **0 of 10 procedures** |

## 2. What is NOT claimed

- **Not** that Phase 04 is complete. Two requirements fail.
- **Not** that any figure reflects a real provider. Every allowance, reset and quota in this phase is a
  synthetic fixture, labelled as such in the demonstration output and in every document.
- **Not** that the TUI is safe. It is not routed, and that is a P1 defect.
- **Not** that this work is independently validated. No third party has examined anything.
- **Not** that Phase 03's unearned allocation is recovered. It is not.
- **Not** release-ready, usable, or product-ready. Release readiness remains 0 of 7.

## 3. Per-checkpoint assessment

| CP | Scope | Weight | Assessed |
|---|---|---|---|
| CP-01 | governance, prerequisites, invocation authority | 5 | **5 / 5** — 212 texts preserved first; `InvocationAuthority` and `CustomHarnessRegistration` implemented; custom registration closed `I-01`/`I-02`. **TUI boundary not exercised → see CP-11** |
| CP-02 | architecture audit, duplicate authority | 5 | **5 / 5** — four authorities inventoried, ten paths traced, boundary established and enforced |
| CP-03 | resource identity, provider registry | 7 | **7 / 7** |
| CP-04 | observation and quota model | 8 | **8 / 8** |
| CP-05 | availability state machine | 7 | **7 / 7** |
| CP-06 | six resource policies | 10 | **10 / 10** |
| CP-07 | eligibility and deterministic ranking | 7 | **7 / 7** |
| CP-08 | shared pools and reservations | 8 | **8 / 8** |
| CP-09 | failure classification, safe fallback | 7 | **7 / 7** |
| CP-10 | reset-aware waiting | 8 | **8 / 8** |
| CP-11 | runtime integration, 10 paths | 7 | **5 / 7** — P9 (TUI) not routed; `-018`, `-151` FAIL |
| CP-12 | user controls and observability | 6 | **6 / 6** |
| CP-13 | security, persistence, performance | 5 | **5 / 5** — one open P2 (`P04-D-08`) that does not breach a requirement |
| CP-14 | integrated verification, 18 workloads | 4 | **4 / 4** — 18 required plus 1 added |
| CP-15 | documentation set (§Y, 23 items) | 4 | **4 / 4** |
| CP-16 | Phase 05 handoff | 2 | **2 / 2** |

**Assessed total: 98 / 100.** Two points withheld at CP-11 for the unrouted TUI path.

This figure is **the engineering assessment, not an acceptance**. The founder decides whether 98 is
earned, whether the two FAILs are acceptable for progression, and whether the allocation is released.

## 4. Programme measures — reported separately, never averaged

| Measure | Status |
|---|---|
| Accepted development allocation | **35 %** on acceptance (26 % through Phase 03) |
| Implementation | ≈ 55 % |
| Verification (≥L5) | ≈ 15 % |
| Independent validation | **none** |
| Integration readiness | 0 / 30 |
| User readiness | not measured |
| Release readiness | **0 / 7** |
| Outstanding from Phase 03 | **1.17 pp**, not recovered by Phase 04 |

## 5. Founder decision — recorded 2026-12-10

| Question asked | Founder decision |
|---|---|
| Accept at 98/100 with two FAILs recorded? | **Accepted**, qualified development acceptance |
| May `P04-D-02` carry into Phase 05? | **Yes** — as a mandatory inherited P1 defect, to be repaired as the **first** Phase 05 checkpoint |
| Is the allocation released? | **8.82 of 9 pp released; 0.18 pp retained** until `P04-AC-018` and `-151` are repaired and verified |

Full record: `FOUNDER-DECISION-004.md`.

## 6. Status of the two FAILs — three stages, all recorded

| Stage | `P04-AC-018` | `P04-AC-151` | Authority |
|---|---|---|---|
| Phase 04 closure | FAIL | FAIL | Engineering assessment |
| FD-004 acceptance | FAIL (preserved) | FAIL (preserved) | Qualified acceptance at 98/100; 0.18 pp retained |
| **FD-005 reconciliation (2026-12-10)** | **PASS on evidence** | **PASS on evidence** | Repaired in Phase 05 CP-01 `56692b8`; **0.18 pp released** |

**The historical FAIL is not erased.** `ACCEPTANCE-MATRIX.md` records the failure, its cause, and the
commit that fixed it in the same row (§F.10, §B.4).

### The finding this preserves

Phase 04 verified a resource router that **no production execution path constructed**. Its 79 checks,
12 counterfactual tests and 98/100 were true of the router as a component, and the component was not
wired to anything a user runs. That is recorded here, in the matrix, in the Phase 04 final report
addendum, in the risk register (R-C06) and in the Phase 05 CP-01 report. FD-005 item 7 requires it be
preserved; it is preserved in five places because it is the most important thing Phase 04 got wrong.

## 7. What qualified acceptance is not

Not technical acceptance, not independent validation, not real-environment verification, not remote
integration, not release readiness. All remain at zero and are recorded as zero.
