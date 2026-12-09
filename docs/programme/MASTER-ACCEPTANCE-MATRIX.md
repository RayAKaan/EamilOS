# MASTER ACCEPTANCE MATRIX

**Directive:** EAMILOS-MD-000 · §R.3, §S, §U, §X
**Baseline:** `8abf4da` · **Currency:** 2026-12-10

Two things live here:

1. **Release acceptance matrix** — the 30 mandatory end-to-end scenarios (§R.3), each with setup,
   expected behaviour, evidence class and current status.
2. **Readiness measurement framework** (§U) — the six separate measures and the capability-weighted
   matrix that replaces the informal "≈45 %" estimate.

---

## PART 1 — READINESS MEASUREMENT FRAMEWORK (§U.1)

Directive §U.1 is explicit: **do not collapse these into one misleading percentage.** They are
reported separately and never averaged.

| # | Measure | Definition | How it is computed | Phase 00 value |
|---|---|---|---|---|
| M1 | **Programme progress** | Σ weights of *founder-accepted* phases | acceptance records | **0 %** (no phase accepted; Phase 00 carries no weight) |
| M2 | **Implementation coverage** | required capabilities with working code ÷ required capabilities | capability register status ∈ {VERIFIED, PARTIALLY_VERIFIED, UNVERIFIED} | see §1.1 |
| M3 | **Verification coverage** | capabilities with evidence level ≥ L5 (real subsystem) ÷ required | evidence column | see §1.1 |
| M4 | **Integration readiness** | mandatory scenarios passing ÷ 30 | Part 2 below | **0 / 30** |
| M5 | **User readiness** | representative users completing the §M.1 journey unaided ÷ tested users | usability tests | **not measured** |
| M6 | **Release readiness** | §P.11 gates satisfied ÷ gates | gate checks | **0 / 7** |

### 1.1 Phase 00 capability-weighted readiness (M2/M3 basis)

Weights are assigned by *product criticality* to the directive's own pillars, declared **before**
calculating, per §U.3.

| Pillar | Weight | Capabilities counted | Implemented | Verified (L5+) | Weighted coverage | Weighted verification |
|---|---|---|---|---|---|---|
| P1 Universal harness integration | 20 % | HARN-01…14 | 5 / 14 | 3 / 14 | 7.1 % | 4.3 % |
| P2 Resource & free-tier engine | 20 % | RES-01…12 | 2 / 12 | 0 / 12 | 3.3 % | 0.0 % |
| P3 Authoritative execution runtime | 18 % | EXE-01…13 | 7 / 13 | 2 / 13 | 9.7 % | 2.8 % |
| P4 Orchestration (mission/task/loop) | 12 % | MIS-01…12, LOOP-01…08 | 12 / 20 | 2 / 20 | 7.2 % | 1.2 % |
| P5 Cross-harness continuity | 8 % | CON-01…05 | 2 / 5 | 0 / 5 | 3.2 % | 0.0 % |
| P6 Parallel/distributed | 8 % | PAR-01…08 | 5 / 8 | 0 / 8 | 5.0 % | 0.0 % |
| P7 Graph & loop authoring | 8 % | GRF-01…09 | 1 / 9 | 0 / 9 | 0.9 % | 0.0 % |
| P8 Product experience | 6 % | UX-01…09, INT-01…10 | 8 / 19 | 4 / 19 | 2.5 % | 1.3 % |
| **Total** | **100 %** | | | | **38.9 %** | **4.9 %** |

**Interpretation — stated carefully, because this is the number most likely to be misquoted:**

- **~39 % implementation coverage**: consistent with the directive's informal "feature implementation
  ≈ 60 %" being *optimistic*, and the informal "functional integration ≈ 40 %" coincidentally matching
  a *different* quantity.
- **~5 % verification coverage**: **this is the headline finding of Phase 00.** Almost nothing that
  exists has been proven to work in the configuration a user would actually run.
- Weights are judgement calls and are declared, not measured. Any change to weights must be recorded
  with a rationale; the raw counts (implemented / verified per pillar) are the durable part.

> **The previous "overall ≈45 %" estimate is superseded** by the six-measure model above and must not be
> quoted as measured engineering completion. Per §C.4, it was never a measurement and was not adjusted
> to fit.

---

## PART 2 — MANDATORY END-TO-END SCENARIOS (§R.3)

Status vocabulary: `NOT_STARTED` · `BLOCKED` · `PARTIAL` · `PASS` · `FAIL`.
**Every status below is `NOT_STARTED` or `BLOCKED` at Phase 00** — because the capabilities they test do
not yet exist or have not been exercised. Recording them as anything else would be fabrication.

| # | Scenario | Expected behaviour | Evidence class required | Phase | Status @00 |
|---|---|---|---|---|---|
| 01 | Fresh installation | new user installs and launches | L6 installed product | 01 | **NOT_STARTED** — `npm ci` currently fails (FND-05) |
| 02 | Harness discovery | installed and unavailable harnesses distinguished correctly | L5 | 01 | **PARTIAL** — all-ENOENT path verified; mixed path unverified |
| 03 | Direct execution | a selected real harness completes a task | L5 (real harness) | 01/03 | **PARTIAL** — plumbing verified with stub only |
| 04 | Automatic routing | suitable eligible harness selected, decision recorded | L5 | 04 | **NOT_STARTED** |
| 05 | Free Only | unauthorised paid resources excluded | L5 | 04 | **NOT_STARTED** — no policy exists |
| 06 | Rate limiting | handled without uncontrolled retries | L5 | 04 | **NOT_STARTED** |
| 07 | Quota exhaustion | checkpoint + safe reroute | L5 | 04/05 | **NOT_STARTED** |
| 08 | All resources exhausted | safe waiting/blocked state | L5 | 04 | **NOT_STARTED** |
| 09 | Resource recovery | authorised work resumes when a resource returns | L5 | 04 | **NOT_STARTED** |
| 10 | Cross-harness continuation | second harness continues real partial work | L5 | 05 | **NOT_STARTED** |
| 11 | Actual cancellation | process dies, state settles correctly | L5 (process table) | 02 | **BLOCKED** — state-only cancel path (EXE-08) |
| 12 | Restart recovery | execution state survives interruption | L5 | 02 | **NOT_STARTED** |
| 13 | Herdr session | active harness appears in correct session | L5 | 06 | **BLOCKED** — Herdr not integrated |
| 14 | Parallel execution | multiple agents, independent tasks concurrently | L5 | 07 | **NOT_STARTED** |
| 15 | Integration conflict | conflicting changes detected and handled | L5 + real git | 07 | **NOT_STARTED** |
| 16 | Distributed worker failure | task recovered, stale results rejected | L4→L5 | 07 | **NOT_STARTED** — unit-level only |
| 17 | Custom graph | user-defined graph executes | L5 | 08 | **BLOCKED** — no workflow schema |
| 18 | Invalid graph | invalid/unauthorised graph rejected | L5 | 08 | **BLOCKED** — no schema/validator |
| 19 | Custom loop | loop runs to verified success | L5 | 09 | **BLOCKED** — no authorable loop |
| 20 | Stagnant loop | non-productive loop stops or escalates | L5 | 09 | **PARTIAL** — stagnation detection *is* verified in the built-in engine |
| 21 | Human approval | sensitive action waits for authorisation | L5 | 02/08 | **PARTIAL** — `approval.granted` observed; authoritative action gate unproven |
| 22 | Validation failure | agent-reported completion rejected when acceptance fails | L5 | 02 | **BLOCKED** — verification not wired (WKS-07) |
| 23 | Provider auth failure | user gets accurate recovery guidance | L5 | 03 | **PARTIAL** — guidance exists but is coarse and can be wrong (B7.4) |
| 24 | Unknown quota | unknown allowance not shown as confirmed free capacity | L5 | 04 | **NOT_STARTED** |
| 25 | Shared quota | harnesses sharing a pool handled correctly | L5 | 04 | **NOT_STARTED** |
| 26 | Herdr failure | terminal failure does not corrupt mission state | L4/L5 fault injection | 06 | **BLOCKED** |
| 27 | Untrusted instructions | repo/agent instructions cannot override policy | L5 (adversarial) | 11 | **NOT_STARTED** |
| 28 | Workflow portability | saved workflow imports and runs under compatible policy | L5 | 08 | **BLOCKED** |
| 29 | Package upgrade | upgrade preserves config and durable state | L6 | 10/11 | **NOT_STARTED** — no published 1.9.0 to upgrade to |
| 30 | Extended operation | stable under a controlled long-duration workload | L5 (24–72 h) | 11 | **NOT_STARTED** |

### 2.1 Summary

| Status | Count |
|---|---|
| `PASS` | **0** |
| `PARTIAL` | 5 |
| `NOT_STARTED` | 17 |
| `BLOCKED` | 8 |
| `FAIL` | 0 |

**0 / 30 mandatory scenarios pass.** This is the correct, honest Phase 00 position and the single most
important number for the founder to see.

---

## PART 3 — BENCHMARK / COMMERCIAL VALIDATION FRAMEWORK (§S)

Not runnable in Phase 00. Defined now so Phase 12 cannot invent methodology after the fact.

### 3.1 Comparison groups (§S.1)

| Group | Definition |
|---|---|
| A | Standalone harness (one agent, no EamilOS) |
| B | Native multi-agent features of a single vendor, where they exist |
| C | Manual switching between harnesses by a human |
| D | EamilOS automatic routing |
| E | EamilOS parallel execution |
| F | EamilOS graph + loop execution |

Comparable task definitions and comparable resource conditions are mandatory.

### 3.2 Measurements (§S.2)

Accepted task completion rate · correctness · time to accepted completion · human interventions ·
context reconstruction effort · resource consumption where observable · **useful work per allowance** ·
monetary cost where applicable · recovery success · regression rate · integration failures ·
**unauthorised action attempts and enforcement** · false completion rate · orchestration overhead.

### 3.3 Recording discipline (§O.4)

Every benchmark record must include: hardware, OS, harness versions, models where observable, task
definitions, resource policies, test conditions, sample size, failures, limitations.

**No performance claim may be made without a reproducible comparison.** No claim of superiority over
standalone harnesses, no "unlimited free", no "universal compatibility", no "production-ready".

---

## PART 4 — RELEASE GATES (§P.11) — made measurable

| Gate | Measurable test | Status @00 |
|---|---|---|
| G1 Zero known critical unresolved security vulns | `npm audit --audit-level=critical` clean **and** blocking in CI | **FAIL** — 3 criticals; gate non-blocking |
| G2 Zero unauthorised paid executions in required tests | Free-Only adversarial suite: N missions × M metered/unknown harnesses → 0 attempts reach them | **BLOCKED** — no policy exists |
| G3 Zero unauthorised destructive operations | approval-bypass suite: destructive ops blocked without approval | **BLOCKED** |
| G4 Zero lost committed checkpoints | kill-during-checkpoint at randomised points × 100 → 0 losses | **BLOCKED** — checkpointing unverified |
| G5 All mandatory acceptance tests passing | 30/30 scenarios PASS | **FAIL** — 0/30 |
| G6 All advertised integrations pass conformance | every `integrationStatus ≥ supported` entry has a passing conformance run | **FAIL** — 0 verified |
| G7 24–72 h controlled stability | soak test, no crash/leak/corruption | **NOT_STARTED** |
| G8 No release-blocking defects | defect register empty of `release-blocking` | **NOT_STARTED** |

**0 / 8 release gates satisfied.** Release is not remotely in scope in Phase 00 and should not be
discussed as such.

---

## PART 5 — EVIDENCE HIERARCHY DISCIPLINE (§R.2)

Every future claim in this programme must state its level:

| Level | Meaning | May be used to claim… |
|---|---|---|
| L1 | documented intent | nothing on its own |
| L2 | source code exists | "implemented" |
| L3 | unit test passes | "unit-tested" |
| L4 | mocked integration passes | "wired" |
| L5 | real subsystem integration | "works" |
| L6 | installed product | "installable and works" |
| L7 | real-world workload | "ships" |
| L8 | independent validation | "release" |

**Phase 00 evidence distribution:** L1–L2 dominant; L3 at 628 tests; L5 for exactly one path (single
harness execution). No L6 beyond CLI start, no L7, no L8.

The gap between L3 and L5 is where this programme's risk lives.
