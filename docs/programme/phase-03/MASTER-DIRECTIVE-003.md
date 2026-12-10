# EAMILOS-MD-003 — Phase 03 Master Directive (repository record)

**Directive:** EAMILOS-MD-003 — Universal Harness Integration, Adapter Reliability and Execution Compatibility
**Programme:** EamilOS Recovery, Consolidation and Product Readiness
**Authorized phase:** Phase 03 only
**Phase allocation:** 9 % · **Cumulative through Phase 03:** 26 %
**Predecessor:** EAMILOS-MD-002 · **Successor:** EAMILOS-MD-004
**Execution authority:** Project founder
**Recorded:** 2026-12-10

---

## Status of this file

This is the **repository record** of MD-003, not the primary text. The authoritative directive was
issued by the founder in the authorising message and is held by the founder.

What is preserved here, verbatim and complete, is everything that governs acceptance:

| Part of MD-003 | Where it lives in this repository |
|---|---|
| §U — all 179 requirement texts `P03-AC-001…179` | **`ACCEPTANCE-REQUIREMENTS-MD003-SECTION-U.md` — verbatim, 179/179** |
| §E — the 14 checkpoints and their weights | `EXECUTION-PLAN.md` §2 |
| §D — authorised and excluded scope | `EXECUTION-PLAN.md` §3 |
| §T — 20 mandatory universality invariants | `EXECUTION-PLAN.md` §4, and enforced by tests |
| §AD — the 93-step execution order | `EXECUTION-PLAN.md` §6 (mapped to checkpoints) |
| §AA — real-environment validation backlog | `VALIDATION-BACKLOG.md`, extended each checkpoint |
| §AB — definition of completion | `EXECUTION-PLAN.md` §7 |

**Why this file exists.** Phase 02 closed with 126 of 133 acceptance requirement texts
`UNRECOVERABLE` because the directive was never written into the repository. MD-003 §U.172 requires the
complete directive text to be preserved and §B.4 calls the earlier gap a *programme governance defect*.
Recording the 179 texts before starting implementation is the direct remedy for that defect, and it was
done first — commit ordering in `COMMIT-AND-BRANCH-REGISTER.md` proves it.

## What is deliberately *not* reconstructed

The full prose of MD-003 §A, §B, §C, §F–§S, §V, §W, §X, §Y, §Z, §AC is **not rewritten here from
memory**. Summarising a directive and then filing the summary as the directive is how a programme loses
its own requirements. The governing text is in the founder's message; the acceptance-governing extracts
are reproduced exactly where they are cited above, and every checkpoint report quotes the specific
requirement it satisfies.

---

## Section index (as issued)

| § | Title | Phase 03 bearing |
|---|---|---|
| A | Master assignment, product identity, objective, architecture | Establishes the one-runtime / one-registry / one-contract principle |
| B | Phase 02 acceptance and predecessor reconciliation | Founder's qualified acceptance; recovery of missing directives; SEC-P02-001 |
| C | Standing environment and founder decisions | F-02 external harness verification remains deferred; implementation mandatory |
| D | Authorised scope | What Phase 03 may and may not touch |
| E | Checkpoint plan | CP-01…CP-14 with allocations |
| F–S | CP-01…CP-14 detailed objectives | The work itself |
| T | Mandatory universal harness invariants | T.1–T.20 |
| U | Mandatory acceptance matrix | 179 requirements |
| V | Required integrated test workloads A–L | The demonstration suite |
| W | Phase 04 preparation | Resource-observation handoff |
| X | Performance requirements | `PERFORMANCE-BASELINE.md` |
| Y | Required repository deliverables (22) | `docs/programme/phase-03/` |
| Z | Engineering governance | Plan-first, counterfactual testing, no self-acceptance |
| AA | Final real-environment validation backlog | Founder-executed after Phase 12 |
| AB | Definition of Phase 03 completion | The controlled demonstration |
| AC | Final Phase 03 report | 14 required subsections |
| AD | Final execution order | 93 steps |

**END OF DIRECTIVE RECORD. AUTHORISED SCOPE: PHASE 03 ONLY. PHASE 04 NOT AUTHORIZED.**
