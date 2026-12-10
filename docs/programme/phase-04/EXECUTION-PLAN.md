# Phase 04 — Execution Plan

**Directive:** EAMILOS-MD-004 · **Branch:** `engineering/phase-04-resource-intelligence`
**This plan is prospective.** It is written before the work it describes, and every claim about
completion is left for `ACCEPTANCE-MATRIX.md` to make. Where a checkpoint is already done at the
time of writing, that is stated — and nowhere else.

---

## 1. Position against the directive

| Item | Value |
|---|---|
| Authorized directive | EAMILOS-MD-004 |
| Authorized phase | **Phase 04 only** |
| Phase allocation | 9 % of programme |
| Planned cumulative on acceptance | **35 %** |
| Predecessor | Phase 03, qualified acceptance at **87 %** |
| Successor | Phase 05 — **not authorized, not begun** |
| Requirements | **212** (`P04-AC-001…212`), preserved verbatim in `ACCEPTANCE-REQUIREMENTS-MD004-SECTION-W.md` |
| Invariants | **30** (§V.1–V.30) |
| Workloads | **18** (§X.A–R) |
| Deliverables | **23** (§Y) |
| External validation | **16** procedures deferred (§AA.2) |
| Execution order | **107 steps** (§AD) |

## 2. Checkpoints and weights (§E)

Weight total 100. `CP-01` and `CP-02` are prerequisite checkpoints — they earn little but gate
everything, because routing built on four unreconciled authorities would be routing in name only.

| CP | Scope | Weight | Status at plan time |
|---|---|---|---|
| CP-01 | Governance, prerequisites, invocation authority | 5 | **in progress** |
| CP-02 | Architecture audit, duplicate-authority reconciliation | 5 | **in progress** |
| CP-03 | Resource identity, provider registry | 7 | not started |
| CP-04 | Observation and quota model | 8 | not started |
| CP-05 | Availability state machine | 7 | not started |
| CP-06 | Six resource policies | 10 | not started |
| CP-07 | Eligibility and deterministic ranking | 7 | not started |
| CP-08 | Shared pools and reservations | 8 | not started |
| CP-09 | Failure classification and safe fallback | 7 | not started |
| CP-10 | Reset-aware waiting | 8 | not started |
| CP-11 | Runtime integration across all 10 paths | 7 | not started |
| CP-12 | User controls and observability | 6 | not started |
| CP-13 | Security, persistence, performance | 5 | not started |
| CP-14 | Integrated verification, 18 workloads | 4 | not started |
| CP-15 | Documentation set (§Y) | 4 | not started |
| CP-16 | Phase 05 handoff | 2 | not started |

## 3. Scope (§D)

**Authorized:** resource identity and provider registry · observation and quota model ·
availability state machine · six resource policies · eligibility and deterministic ranking ·
shared-pool and reservation handling · failure classification and safe fallback · reset-aware
waiting · runtime integration · user controls · security, persistence and performance ·
integrated verification · Phase 05 handoff.

**Excluded — do not start:** cross-harness context transfer · portable engineering memory ·
semantic checkpoint reconstruction · Herdr integration · terminal subsystem migration · parallel
execution redesign · distributed execution expansion · visual graph engineering · advanced loop
engineering · product-wide interface redesign · production release. Minimal interfaces for later
phases are permitted.

## 4. Invariants (§V) and how each is enforced

An invariant that is only written down is a hope. Each row names the mechanism.

| # | Invariant | Enforcement |
|---|---|---|
| V.1 | One routing authority | structural test: no selection outside `core/execution` |
| V.2 | Identity is distinct at every level (harness ≠ provider ≠ account ≠ model ≠ pool) | branded types; compile-time |
| V.3 | Unknown billing is not free billing | policy tests reject `unknown` under Free Only |
| V.4 | Unknown quota is not unlimited quota | `unknown` ≠ `Infinity` in arithmetic |
| V.5 | Estimated usage is not actual usage | separate fields, separate types |
| V.6 | Estimated reset is not confirmed reset | separate fields; waiting requires confidence |
| V.7 | Availability is not installation | orthogonal axes in the state machine |
| V.8 | Authentication is not allowance | orthogonal axes |
| V.9 | Billing eligibility is not availability | orthogonal axes |
| V.10 | Shared allowances are not double counted | pool reservation test |
| V.11 | A reservation must be released or expired | ledger invariant test |
| V.12 | Fallback must not silently change billing class | fallback test asserts class equality |
| V.13 | Policy must be revalidated at execution time | revalidation test |
| V.14 | Reset timestamps must not be fabricated | no default constructor path |
| V.15 | A reset timer is not proof of restoration | requires confirmation to return to available |
| V.16 | A failed harness must not be retried past its classification | retry-class test |
| V.17 | Partial work must not be blindly rerun | §D.3 park-and-recommend test |
| V.18 | User authorization must not be silently broadened | control-surface test |
| V.19 | Manual selection cannot bypass mandatory policy | policy test |
| V.20 | Preference is a tie-break, not an override of eligibility | ranking test |
| V.21 | Ranking must be deterministic | repeated-rank equality test |
| V.22 | Ranking must not require an external model | no-network test |
| V.23 | Decisions must retain evidence | `reasons[]` non-empty for every rejection |
| V.24 | Contradictory observations must not be averaged | contradiction test |
| V.25 | Duplicate observations must be idempotent | idempotence test |
| V.26 | Persistence must not resurrect expired state | clock-based reload test |
| V.27 | Routing must operate without an external intelligence provider | injected-clock, offline test |
| V.28 | Clock must be injectable | no `Date.now()` in resource logic |
| V.29 | Security: no credentials in resource state | schema forbids secret material |
| V.30 | Resource state must be inspectable without side effects | read-only inspection test |

Detailed enforcement design is in `RESOURCE-POLICY-SPECIFICATION.md` and the state-machine
document. This table is the commitment; the tests are the proof.

## 5. Standing constraints (recap, binding)

- **§C.1/F-02** — no harness installation, no accounts, no provider requests, no AI spend, no
  consumption of founder allowances. Real-environment validation follows Phase 12.
- **§C.2** — a missing external verification never excuses missing deterministic implementation.
- **§C.3** — no account farming, credential sharing, rotation to evade limits, identity spoofing,
  rate-limit circumvention, private endpoints, dashboard scraping, automatic purchases or billing.
- **§C.4** — user-controlled authorization only; EamilOS must not broaden it.
- **§Z.3** — never classify an implementation defect as an external-environment deferral.
- **§T.4/§T.5** — injectable clocks; counterfactual verification mandatory.

## 6. Execution order (§AD, 107 steps) — grouped

| Group | Steps | Content | CPs |
|---|---|---|---|
| A | 1–8 | Preservation, branch, requirement capture, baseline reproduction | CP-01 |
| B | 9–18 | Audit, invocation authority, custom registration, TUI boundary | CP-01, CP-02 |
| C | 19–32 | Resource identity, provider registry, evidence | CP-03 |
| D | 33–46 | Observation schema, producer, store, idempotence | CP-04 |
| E | 47–56 | Availability state machine | CP-05 |
| F | 57–70 | Six policies, precedence, revalidation | CP-06 |
| G | 71–80 | Eligibility filtering, deterministic ranking | CP-07 |
| H | 81–90 | Pools, reservations, release/expiry | CP-08 |
| I | 91–96 | Failure classification, safe fallback | CP-09 |
| J | 97–101 | Reset-aware waiting | CP-10 |
| K | 102–104 | Runtime integration, all 10 paths | CP-11 |
| L | 105 | User controls, observability | CP-12 |
| M | 106 | Security, persistence, performance | CP-13 |
| N | 107 | Integrated verification, §Y, handoff | CP-14/15/16 |

## 7. Definition of completion (§AB)

A checkpoint is complete when the behaviour is **integrated through the installed package**, not
when classes exist. Concretely, for Phase 04:

1. The built `dist/` exhibits the behaviour, exercised by a demonstration script, not only by unit
   tests over source modules.
2. Every one of the 212 requirements has an individual status with evidence.
3. Counterfactual verification exists for each protection (§T.5).
4. Nothing is marked complete because a type or schema exists.
5. Acceptance is **recommended**, never self-granted.

## 8. Known risks

| Risk | Mitigation |
|---|---|
| Building a quota manager with no real provider data | fixtures are labelled synthetic; unknown is a first-class value |
| Reporting 6 catalog entries as resource coverage | provider evidence document separates documented from verified |
| Extending `CandidateSelector` breaking 8 other paths | it has one caller; pinned by CP-02 tests |
| Scope creep into Phase 05 concerns | §D.2 exclusions restated per checkpoint |
