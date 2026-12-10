# FOUNDER DECISION 005 — CP-01 Acceptance, Requirements Reconciliation and Continuation

**Decision:** FD-005 · **Issued:** 2026-12-10 · **Recorded:** 2026-12-10 (not backdated)
**Scope:** CP-01 acceptance · Phase 04 `-018`/`-151` reconciliation · P05-D-01 reclassification · continuation authority

---

## 1. Decisions, recorded

| # | Decision |
|---|---|
| 1 | Accept the CP-01 engineering corrections reported at commit **`56692b8`**, subject to the recorded verification evidence. |
| 2 | Authorize reconciliation of `P04-AC-018` and `P04-AC-151`, together with `P05-AC-013` and `P05-AC-014`. |
| 3 | Mark those requirements PASS **only where the actual verification evidence satisfies their complete original requirement texts**. Engineering may update acceptance records for individual evidence-backed test outcomes without further founder approval. |
| 4 | Close `P04-D-02` and `P05-D-02` where recorded evidence establishes resolution. |
| 5 | Release the retained **0.18 pp** of Phase 04 allocation once both inherited acceptance requirements are verified. |
| 6 | Record CP-01 at **7/7** if all its acceptance conditions are satisfied. |
| 7 | **Preserve the historical discovery** that Phase 04's resource router was not connected to production execution. Do not erase or obscure it when updating acceptance records. |

## 2. Standing instruction on P05-D-01

A fresh installation being unable to route any resource because authentication and availability
observations are absent is an **operational implementation gap, not merely a messaging problem**.

- Preserve the fail-closed behaviour.
- Do not fabricate authentication, permission, billing classification or resource availability.
- Investigate and implement the feasible **production observation and readiness integration**, using
  documented harness capabilities and existing discovery infrastructure.
- Real-provider verification remains founder-deferred; **missing production wiring must not be
  deferred under that authorisation**.
- Record severity, owner, implementation plan and closure criteria.

## 3. Continuation authority

Proceed with **CP-02 … CP-18** in MD-005 dependency order, without stopping for approval after each
checkpoint. Delegated: routine engineering decisions, defect correction, verification of acceptance
requirements, and engineering records updated from actual evidence.

**Escalate only** material product, architectural, security, financial or irreversible decisions
outside authorized scope. Complete every feasible implementation and controlled-verification
requirement. Preserve all previous regression gates and repository history. Do not install or
authenticate external harnesses for verification; do not claim real-harness verification from
controlled fixtures; **do not self-grant final Phase 05 acceptance**; do not begin Phase 06.

## 4. How item 3 was applied — the standard used

Item 3 forbids marking a requirement PASS because the *spirit* was satisfied. Each of the four texts
was read in full before judgement:

| Requirement | Complete original text | Evidence judged against it |
|---|---|---|
| `P04-AC-018` | "Applicable TUI execution boundaries exercised." | TUI path exercised through the authority: `TuiResourceRouting.test.ts` D-02a/D-02b, demo B/C/D/E/G |
| `P04-AC-151` | "Applicable TUI execution uses resource authority." | Mechanism assertion — which adapter was constructed — plus gate refusal |
| `P05-AC-013` | "P04-AC-018 reverified." | The CP-01 verification is the reverification; recorded with the new commit |
| `P05-AC-014` | "P04-AC-151 reverified." | As above |

The judgement and its basis are recorded in `CP-01-BASELINE-AND-INHERITED-CORRECTION.md` §11 and in the
Phase 04 matrix addendum. Where evidence was partial, the status was not raised.

## 5. What this decision does not grant

Not Phase 05 acceptance · not Phase 06 authorisation · not real-harness or real-provider verification ·
not independent validation · not release readiness. Phase 05's own acceptance remains the founder's
act at the end of CP-18 (`P05-AC-262`, §AB.8).
