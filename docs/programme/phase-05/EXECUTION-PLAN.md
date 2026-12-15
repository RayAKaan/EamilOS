# Phase 05 — Prospective Execution Plan

**Directive:** EAMILOS-MD-005 · **Allocation:** 8 % (cumulative planned 43 %) · **Branch:** `engineering/phase-05-cross-harness-continuity`
**Written:** 2026-12-10, **before implementation**. Nothing in this plan is a record of work done.

---

## 1. Purpose, in one sentence

Make a mission survive the loss of the harness running it — carrying its objective, mandatory
constraints, evidence and actual workspace state into a replacement execution, without a human
retyping context and without trusting a summary of a summary.

## 2. Checkpoints and weights (§E) — 18 CPs, 100 points

| CP | Title | Wt | Groups | Requirements |
|---|---|---|---|---|
| **CP-01** | Baseline and inherited P1 correction | **7** | Y.1 | 001–015 |
| CP-02 | Architecture recovery and authoritative boundary | 5 | Y.2 | 016–025 |
| CP-03 | Canonical engineering state | 7 | Y.3 | 026–042 |
| CP-04 | Durable engineering memory | 7 | Y.4 | 043–058 |
| CP-05 | Checkpoints | 8 | Y.5 | 059–077 |
| CP-06 | Workspace and Git reconciliation | 8 | Y.6 | 078–094 |
| CP-07 | Context reconstruction | 7 | Y.7 | 095–110 |
| CP-08 | Context budgeting | 6 | Y.8 | 111–124 |
| CP-09 | Native session continuation | 5 | Y.9 | 125–136 |
| CP-10 | Portable continuation packages | 7 | Y.10 | 137–153 |
| CP-11 | Handoff and ownership | 8 | Y.11 | 154–170 |
| CP-12 | Restart recovery | 6 | Y.12 | 171–184 |
| CP-13 | Resource-aware continuity | 5 | Y.13 | 185–195 |
| CP-14 | Runtime and interface integration | 4 | Y.14 | 196–205 |
| CP-15 | Security and integrity | 3 | Y.15 | 206–217 |
| CP-16 | Performance | 2 | Y.16 | 218–226 |
| CP-17 | Integrated verification | 3 | Y.17 | 227–250 |
| CP-18 | Governance and handoff | 2 | Y.18 | 251–263 |
| | **Total** | **100** | 18 | **263** |

Weights sum to 100. CP-01 is second-heaviest *because it carries an authorization defect*, not because
it is large.

## 3. Scope (§D)

**Authorized (§D.1):** cross-harness context transfer · portable engineering memory · checkpoint
creation and reconstruction · interruption and restart recovery · handoff between harnesses ·
resource-aware continuity · session continuation where documented · continuation packages · ownership
transfer · interface exposure of continuity state · minimal contracts for later phases.

**Excluded (§D.2), not started, not scaffolded:** Herdr integration · terminal subsystem replacement ·
distributed execution redesign · parallel coordination expansion · visual graph editor · advanced graph
orchestration · advanced loop engineering · comprehensive product redesign · production deployment ·
public release.

**Forbidden by §D.3:** a second mission engine · a second execution runtime · a second resource router ·
a second verification authority · a competing Git authority · a general-purpose vector database "because
memory is required". Every one of these is a plausible-looking way to satisfy a requirement by
building a rival to something that already exists. Where a requirement looks like it needs one, the
correct move is to read the existing authority and call it.

## 4. Invariants (§X) — 40, enforced by tests, not by intention

The six that decide whether the phase succeeded:

| ID | Invariant |
|---|---|
| **X.1** | Mission state persists independently of any individual harness. |
| **X.4** | Mandatory constraints cannot be silently omitted. |
| **X.10** | Actual workspace state overrides outdated workspace descriptions. |
| **X.19** | Original process termination must be established where required before replacement execution. |
| **X.30** | Repeated continuation reconstructs from authoritative state, not recursively summarized summaries. |
| **X.37** | External intelligence is not required for deterministic recovery. |

Each of X.1–X.40 is mapped to at least one executable test in CP-17. An invariant with no test is an
aspiration, and §AD does not accept aspirations.

## 5. Method, per checkpoint

1. Read the requirement text from `ACCEPTANCE-REQUIREMENTS-MD005-SECTION-Y.md` — quoted, not recalled.
2. Inventory what already exists. Phase 05's most likely failure is building a second copy of something.
3. Write the test first where the behaviour can be wrong (§AB.3).
4. Implement against existing authorities.
5. Run the gates. A red gate stops the checkpoint.
6. Counterfactually verify the protections the checkpoint owns (§V.9) — restore the defect, prove the
   test fails, restore the repair.
7. Record evidence with commit ids and command output.
8. Never mark a requirement PASS on the strength of a class existing. §AD: completion is integrated
   behaviour through the **installed package**.

## 6. Execution order (§AF, 158 steps, condensed to phases of work)

Steps 1–14 baseline · 15–40 CP-01 TUI repair · 41–55 CP-02 · 56–70 CP-03 · 71–85 CP-04 ·
86–100 CP-05 · 101–112 CP-06 · 113–125 CP-07 · 126–134 CP-08 · 135–142 CP-09 · 143–152 CP-10 ·
153–162 CP-11 · 163–172 CP-12 · 173–180 CP-13 · 181–188 CP-14 · 189–197 CP-15 · 198–204 CP-16 ·
205–250 CP-17 · 251–258 CP-18.

**CP-01 completes before CP-02 begins.** No continuity module, schema or store is created while an
execution path can bypass resource authorization.

## 7. Definition of completion (§AD)

Phase 05 is complete when all of the following hold simultaneously:

1. **263 / 263** requirements judged, each with evidence or an honest FAIL.
2. Behaviour demonstrated through the **installed package**, not by importing source or asserting a
   mock was called.
3. All 40 §X invariants covered by executable tests; the ten §V.9 protections counterfactually verified.
4. Phases 02, 03 and 04 demonstrations **re-run** and passing.
5. tsc 0, build 0, full suite green, audit 0.
6. Real-environment limitation recorded as **external only**; no unfinished implementation classified
   as an external deferral.
7. Submitted for founder acceptance — **not self-accepted** (§AB.8).

**Not required, and not claimed:** real-harness verification, real-provider verification, independent
validation, remote integration, release readiness.

## 8. Escalation (§Z.1, §AB.2)

Escalate only: product scope · billing authorization · security policy · destructive repository
operations · mandatory acceptance changes · significant licensing · irreversible data migration ·
unresolved architecture conflicts · external account access.

Routine implementation decisions are delegated and are **not** escalated. A blocker that is not on this
list is recorded in the defect register and worked around or deferred with reasons (§AB.4).
