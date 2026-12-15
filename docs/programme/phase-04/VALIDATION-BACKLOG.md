# Phase 04 — Final Validation Backlog

**Directive:** EAMILOS-MD-004 §AA.2 · **Recorded:** 2026-12-10

---

## 1. What this document is

`P04-AC-205` requires the validation backlog to be updated in the final state. MD-004 §AA.2 lists
**16 external-validation procedures** that cannot be executed in this engineering environment under
F-02. This document records each one with what it would establish, why it cannot run now, and what
Phase 04 already does instead.

**None of these is a Phase 04 requirement converted into a deferral.** Every implementation gap in
Phase 04 is recorded as an implementation gap in `DEFECT-REGISTER.md` and `ACCEPTANCE-MATRIX.md`
(2 FAIL), not here. §Z.3 forbids the substitution.

## 2. The 16 procedures

| # | Procedure | What it would establish | Blocker | Phase 04 substitute |
|---|---|---|---|---|
| V-01 | Authenticate one free-tier account and observe a real 429 | that our classification matches a real response body | F-02: no credential may be requested | documented signals only (`ProviderSignals`) |
| V-02 | Read OpenAI `x-ratelimit-*` headers from a real response | that the header set and units are as documented | requires an API key and a real request | documented shape recorded; parser not built |
| V-03 | Exhaust a real daily allowance and observe the reset | that an RPD really resets at midnight Pacific | requires consuming a real allowance (§AA.3 forbids) | `ResetKnowledge` handles stated and derived resets |
| V-04 | Observe Anthropic token-bucket replenishment | that remaining rises continuously | requires real requests | replenishment treated as normal (fix `92641dc`) |
| V-05 | Trigger a founder-set spend limit and confirm the 400 | that the 400 path is distinguishable in practice | requires a configured paid account | documented path implemented and tested against the doc |
| V-06 | Run two harnesses against one real shared allowance | that the pool model matches reality | requires two authenticated harnesses | pool model verified with controlled fixtures |
| V-07 | Confirm a real provider-stated reset restores the allowance | that probing after a reset actually succeeds | requires an exhausted real resource | probe-before-trust implemented; outcome unknown until run |
| V-08 | Measure real usage reporting across a session | that estimated vs reported stay in the documented relationship | requires a real session | three separate fields; no claim about real ratios |
| V-09 | Execute each of the 6 selectable harnesses under routing | that routing reaches a working harness | F-02: no harness installed or authenticated | real child-process execution against a controlled service |
| V-10 | Verify each harness's documented argv under routing | that `InvocationAuthority` matches upstream | as V-09 | documentation-verified argv, 24 `verifiedAgainst` strings |
| V-11 | Route across two providers in one mission | that cross-provider switching preserves the task | requires two credentialed providers | fallback logic verified with fixtures |
| V-12 | Observe a real credential expiry mid-execution | that the `expired` axis is entered correctly | requires a real credential | axis implemented; transition untested against reality |
| V-13 | Confirm the TUI path under routing | that P04-AC-151 is satisfied | **not a validation item — an implementation gap, P04-D-02** | none. This row exists to state it is *not* deferred. |
| V-14 | Measure memory with a very large resource registry | that the observation retention bound is adequate | not an external dependency; simply not done | **listed as unmeasured in PERFORMANCE-BASELINE §4** |
| V-15 | Run the product for a working day under real load | that no reservation leaks in practice | requires real usage | TTL expiry + leak report implemented |
| V-16 | Independent review of the resource layer | that the design is sound | no third party available | **none. Independent validation status: none** |

## 3. Honest total

- Procedures that genuinely require an authenticated provider account: **10** (V-01…V-08, V-11, V-12).
- Procedures that require an installed, working harness: **2** (V-09, V-10).
- Procedures that are measurement or time, not credentials: **2** (V-14, V-15).
- **Not a validation item at all**: **1** (V-13 — an implementation gap).
- Procedures requiring a third party: **1** (V-16 — review).

Real-environment verification of this phase is therefore **0 of 10** provider procedures and **0 of 2**
harness procedures. That is the number to carry forward, and it is the same number Phase 03 carried.

## 4. What must NOT be concluded from a green Phase 04

| Not established | Why |
|---|---|
| that any quota figure is correct for a real account | every figure in this phase is a synthetic fixture |
| that a real reset restores allowance | `reset_pending` exists precisely because it may not |
| that fallback works across real providers | fallback was verified against fixtures |
| that the 6 selectable harnesses route correctly | no harness was executed |
| that the product is usable | user readiness has not been measured |
| that the product is release-ready | release readiness is 0 of 7 |

## 5. Sequence for the founder, after Phase 12

Ordered so that the cheapest, least-scarce checks come first and no step consumes a scarce allowance
for testing (§AA.3):

1. V-10 (argv verification, read-only, no spend).
2. V-02 (read headers from one benign request).
3. V-09 (execute one harness on a trivial task).
4. V-01, V-05, V-12 (error paths, cheapest to provoke).
5. V-06, V-11 (requires two authorised resources).
6. V-03, V-07 (requires deliberate exhaustion — **must not** be provoked on a paid resource).
7. V-04, V-08, V-15 (observation over time).
8. V-14, V-16 (measurement and review).
