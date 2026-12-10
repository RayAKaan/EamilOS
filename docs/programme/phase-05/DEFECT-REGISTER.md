# Phase 05 — Defect Register

**Opened:** 2026-12-10 · **Directive:** EAMILOS-MD-005 §AB.3
**Method (all entries):** reproduce → diagnose → regression evidence → demonstrate the test detects the
defect → repair → verify → record. A code-review conclusion is not a substitute for controlled
execution where execution is feasible.

---

## Open

| ID | Sev | Defect | Requirements | Owner | State |
|---|---|---|---|---|---|
| **P05-D-01** | P3 | On a fresh installation, every resource is refused until a probe has established authentication. The refusal is correct (`authentication: not probed`); the first-run message does not tell the user that supplying probe facts is the remedy. | `P05-AC-198` | CP-14 | OPEN |
| **P05-D-02** | P3 | `P05-AC-013` and `-014` are worded as *reverification* of Phase 04 acceptance rows `-018`/`-151`. Engineering cannot reverify a row in a closed acceptance matrix; the repair evidence lives in CP-01 and the rows remain FAIL until the founder acts under FD-004 item 3. | `P05-AC-013`, `-014` | Founder | OPEN — for resolution in the acceptance record |

## Carried from Phase 04

| ID | Sev | Defect | State |
|---|---|---|---|
| **P04-D-02** | **P1** | TUI execution bypassed the resource authority. Diagnosis in CP-01 §4: the bypass was product-wide — no shipped path constructed a router. | **REPAIRED in CP-01** — failing tests first, counterfactuals, installed-package demonstration |
| P04-D-08 | P2 | Account-level `spendingLimitUsd` not consulted by Budget Controlled | OPEN — not in Phase 05 scope |
| P04-D-03 | P2 | `routeTask` history bound is length-only | OPEN — carried |
| P04-D-06 | P2 | Unbound-harness message does not say the fix is to declare a binding | OPEN — carried |
| P04-D-05 | P3 | `AgentRegistry.getBestAgent` has no direct test | OPEN — carried |
| P04-D-07 | P3 | `applyEvent` accepts an unused `clockNow` | OPEN — carried |

## Closed

| ID | Sev | Defect | Closed by | Evidence |
|---|---|---|---|---|
| P04-D-02 | P1 | TUI/CLI/mission execution bypassed the resource authority | CP-01 | `CP-01-BASELINE-AND-INHERITED-CORRECTION.md` §3–§8; `TuiResourceRouting.test.ts` (failed before, passes after); `TuiResourceRouting.counterfactual.test.ts` (3 checks); `scripts/phase05-cp01-demonstration.mjs` (24/24) |

**P04-D-02's closure is behavioural, not administrative.** The Phase 04 matrix rows stay FAIL. Closing
the defect means the defect no longer exists in the code; it does not mean the requirement history was
edited.

## Found during CP-01 and repaired before commit

Recorded because each was a real mistake found by a failing check, and because the fix was never to
weaken the check:

| # | Mistake | Consequence | Correction |
|---|---|---|---|
| 1 | Composition root left `enabledHarnesses`/`authorisedAccounts` empty | Every resource refused for `permission` — a product that only ever refuses | Derive controls from the registry's `authorised` statements |
| 2 | Hypothetical: assume authentication to make routing work | Would fabricate authorisation (§C.4) | Added an explicit `axes` injection point; refuses when the caller supplies nothing |
| 3 | Demonstration key format `::` instead of `\|` | Observations never matched | Call `resourceKeyString()` rather than retyping the format |
| 4 | Fixture claimed `free` with non-authoritative evidence | Correct refusal misread as a routing bug | Use a real evidence strength |
| 5 | Fixture account declared no quota | No bucket to observe, so no observation findable | Declare the quota the router reads |
| 6 | Fixture hardcoded `enabledHarnesses`, bypassing its own `authorised` flags | Check D2 tested the fixture, not the product | Derive them as the composition root does |
