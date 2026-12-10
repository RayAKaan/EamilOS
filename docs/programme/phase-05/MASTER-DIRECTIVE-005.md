# EAMILOS-MD-005 — Phase 05 Master Directive (repository record)

**Directive:** EAMILOS-MD-005 — Cross-Harness Continuity, Engineering Memory, Checkpointing and Execution Recovery
**Programme:** EamilOS Recovery, Consolidation and Product Readiness
**Authorized phase:** Phase 05 only · **Allocation:** 8 % · **Cumulative planned:** 43 %
**Predecessor:** EAMILOS-MD-004 · **Successor:** EAMILOS-MD-006
**Execution authority:** Project founder · **Recorded:** 2026-12-10

---

## 1. Status of this file

This is the **repository record** of MD-005. The authoritative directive text was issued by the
founder and is held by the founder.

What is preserved here **complete and verbatim** is everything that governs acceptance:

| Part of MD-005 | Where it lives |
|---|---|
| **§Y — all 263 requirement texts `P05-AC-001…263`** | **`ACCEPTANCE-REQUIREMENTS-MD005-SECTION-Y.md` — verbatim, 263/263** |
| §E — 18 checkpoints and weights | `EXECUTION-PLAN.md` §2 |
| §D — authorized and excluded scope | `EXECUTION-PLAN.md` §3 |
| §X — 40 continuity invariants | `EXECUTION-PLAN.md` §4, enforced by tests |
| §Z — 25 controlled workloads A–Y | `INTEGRATED-VERIFICATION-REPORT.md` |
| §AC — 20 real-environment procedures | `VALIDATION-BACKLOG.md` |
| §AD — definition of completion | `EXECUTION-PLAN.md` §7 |
| §AF — 158-step execution order | `EXECUTION-PLAN.md` §6 |

**The 263 requirement texts are committed before any Phase 05 implementation.** Same discipline as
Phases 03 and 04; Phase 02 lost 126 of 133 texts and that is not repeated.

## 2. The six sentences this phase exists to make true

1. **X.1** — The mission persists independently of any individual harness.
2. **X.4** — Mandatory constraints cannot be silently omitted.
3. **X.10** — Actual workspace state overrides outdated workspace descriptions.
4. **X.19** — Original process termination must be established where required before replacement execution.
5. **X.30** — Repeated continuation must reconstruct from authoritative state rather than recursively summarizing summaries.
6. **X.37** — External intelligence must not be required for deterministic recovery.

## 3. The inherited obligation, carried first

**P04-D-02 (P1)** — the TUI execution path does not route through the authoritative resource boundary.
`P04-AC-018` and `P04-AC-151` are FAIL. MD-005 §B.3 and Founder Decision 004 §2 require its repair as
the **first implementation checkpoint** of Phase 05, before substantive continuity work. 0.18 of the
Phase 04 allocation (9 %) is retained until it is repaired and verified.

## 4. What is explicitly out of scope

Herdr integration · terminal subsystem replacement · distributed execution redesign · parallel task
coordination expansion · visual graph editor · advanced graph orchestration · advanced loop
engineering · comprehensive product redesign · production deployment · public release. (§D.2)

§D.3 additionally forbids building a second mission engine, execution runtime, resource router,
verification authority, Git authority, or a general-purpose vector database "merely because memory is
required".

**END OF DIRECTIVE RECORD. AUTHORIZED SCOPE: PHASE 05 ONLY. PHASE 06 NOT AUTHORIZED.**
