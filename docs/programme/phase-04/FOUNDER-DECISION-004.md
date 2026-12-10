# FOUNDER DECISION 004 — Phase 04 Qualified Acceptance

**Decision:** FD-004 · **Issued:** 2026-12-10 · **Recorded:** 2026-12-10 (not backdated)
**Scope:** Phase 04 closure and Phase 05 authorization

---

## 1. The decision, verbatim in substance

The founder grants **qualified development acceptance of Phase 04 at the reported weighted
completion of 98/100**, and authorizes the following:

| # | Decision |
|---|---|
| 1 | Accept Phase 04 at 98/100, preserving the two failed acceptance requirements and the founder-deferred external verification requirement. |
| 2 | Authorize **P04-D-02** to carry into Phase 05 as a **mandatory inherited P1 defect**; its correction must be the **first implementation checkpoint** of Phase 05, before substantive cross-harness continuity work. |
| 3 | Release **8.82 percentage points** of Phase 04's 9 % allocation. **Retain 0.18 pp** until P04-AC-018 and P04-AC-151 are repaired and verified. |
| 4 | Do not treat TUI routing as cosmetic. Every TUI-originated execution must pass through the same authoritative resource-policy, eligibility, ranking, reservation and execution boundaries as CLI and mission execution. |
| 5 | Demonstrate through controlled execution that the TUI cannot bypass Free Only, authorize metered resources, select ineligible harnesses or initiate unauthorized fallback. |
| 6 | Preserve all existing Phase 04 corrections, tests, demonstrations and security gates. |
| 7 | Preserve all inherited implementation gaps. Do not silently close outstanding requirements. |
| 8 | Continue the standing F-02 deferral of real-harness and real-provider verification until after Phase 12. Complete every feasible implementation and controlled verification requirement. |
| 9 | Record this decision in the decision register, Phase 04 acceptance record, programme status, acceptance matrix, implementation backlog and Phase 05 handoff. |
| 10 | Preserve and verify the final Phase 04 candidate, commit ancestry and cumulative Git bundle. Continue the local-only repository strategy. |

**Not granted:** independent validation · complete real-environment verification · remote integration ·
production release.

## 2. What accepted, precisely

| Field | Value |
|---|---|
| Weighted completion accepted | **98 / 100** |
| Requirements | **209 PASS · 2 FAIL · 1 DEFERRED_FOUNDER_AUTHORIZED** of 212 |
| Real-provider verified | **0** |
| Real-harness verified | **0** |
| Independent validation | **none** |
| Remote integration | **none** |
| Allocation released | **8.82 pp** of 9 % |
| Allocation retained | **0.18 pp**, held against P04-D-02 |

**Qualified acceptance is not technical acceptance.** The two FAILs are preserved as failures, not
converted into deferrals, not closed, and not rounded into the 98.

## 3. Why 8.82 and 0.18

The phase is 9 % of the programme. 2 of 100 weighted points are unmet, so 2 % of 9 % = **0.18 pp** is
retained. The arithmetic is recorded so it cannot drift:

```
9.00 pp authorised
− 0.18 pp retained (2/100 of 9 pp, CP-11)
= 8.82 pp released
```

**No double counting.** When P04-D-02 is repaired in Phase 05, the release of the retained 0.18 pp is
submitted as a *reconciliation of previously earned but withheld* allocation. It is **not** new Phase
05 progress, and it must not be counted as both.

## 4. Consequences carried into Phase 05

1. `P04-D-02` is **P1 and mandatory-first** (§B.3, §F). Substantive continuity work does not begin
   while an unresolved TUI path can bypass billing or execution authorization.
2. `P04-AC-018` and `P04-AC-151` remain **FAIL** in the Phase 04 matrix. Their repair produces *new*
   evidence and a *new* verification commit; the historical FAIL is preserved (§F.10).
3. Decision 4 makes TUI routing an **authorization** requirement, not a presentation one. It is
   therefore in CP-01, not in the interface-integration checkpoint.
4. Decision 5 requires **controlled execution**, not mocked-routing assertions (§F.9 explicitly rejects
   "a test that merely asserts a mocked router function was called").

## 5. Preservation

Phase 04 corrections, 1047 tests across 153 files, three demonstrations, the twelve counterfactual
tests, the security gates, and every inherited gap are preserved unchanged. No Phase 04 commit was
rewritten, squashed, rebased or deleted to accommodate this decision.
