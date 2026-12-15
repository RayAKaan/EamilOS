# Phase 05 — Defect Register

**Opened:** 2026-12-10 · **Directive:** EAMILOS-MD-005 §AB.3
**Method (all entries):** reproduce → diagnose → regression evidence → demonstrate the test detects the
defect → repair → verify → record. A code-review conclusion is not a substitute for controlled
execution where execution is feasible.

---

## Open

**No open P1/P2 defects at Phase 05 close.** All defects raised during CP-04…CP-17 are closed below with
their regression evidence. `P05-D-05` (a checkpoint store that could never reload) and `P05-D-07` (an
authority guard that was never called) are the two that mattered most: each was a subsystem that looked
finished, passed its own tests, and did not do the thing it existed to do.

| ID | Sev | Defect | Requirements | Owner | State |
|---|---|---|---|---|---|
| P05-D-05 | **P1** | **The checkpoint store could never reload its own writes.** The content hash was computed from the caller's input while verification recomputed it over the schema-parsed record, so every checkpoint failed its own integrity check on restart. Two sub-causes: (a) `JSON.stringify` drops `undefined` fields, so an in-memory record hashed differently from the same record on disk; (b) `CheckpointContextSchema.taskIds` has `.default([])`, so parsing *adds* a field the hash never saw. | CP-05 | **CLOSED** — parse first, then hash the parsed record; round-trip through JSON inside `hashCheckpointPayload`. 18 tests pass, incl. write→close→reopen→verify |
| P05-D-06 | **P2** | **A closing checkpoint recorded the run summary as the mission objective.** `endRun` built state from `outcome.summary`, so a later attempt resumed a mission whose objective was `"delivered"` or `"failed"`. The one thing an attempt must not rewrite is the mission it was given. | CP-11 | **CLOSED** — objective captured at `beginRun`, never derived from the outcome |
| P05-D-07 | **P2** | **`P05-AC-058`'s authority guard was never called.** `assertMemoryAuthorityAllowed` was exported and unit-tested but `ingest()` did not invoke it, so a harness could record `verified_work` through the documented API. The CP-04 tests exercised the guard directly; only the CP-15 API-level test found the gap. This is `P05-AC-204`'s exact failure mode. | CP-15 | **CLOSED** — guard called at the single write path; adversarial test asserts the throw |
| P05-D-08 | **P2** | **Checkpoint directories were world-traversable (0755).** Objectives, mandatory constraints, workspace paths and commit ids were readable by any local account. | CP-15 | **CLOSED** — `mkdirSync(..., { mode: 0o700 })`, verified by `statSync` |
| P05-D-09 | P3 | **O(n²) checkpoint writes.** `tip()` called `list()`, re-reading and re-parsing every checkpoint file per write: 17.11 ms/op at 100 checkpoints (`P05-AC-226`). | CP-16 | **CLOSED** — tip derived from the filename sequence; **2.40 ms/op** (7×), full checkpoint suite still green |
| P05-D-10 | P3 | **Mandatory context was charged twice and therefore dropped.** The budget reserved the mandatory floor and then re-charged those items in the fill loop; the doubled cost no longer fit, so mandatory constraints were *excluded* — the silent drop `P05-AC-119` forbids, reached by arithmetic. | CP-08 | **CLOSED** — mandatory items reserved once and marked accepted |
| P05-D-11 | P3 | **A non-git workspace could never continue.** `cleanliness: 'unknown'` was treated as always blocking, contradicting `P05-AC-091`. | CP-07 | **CLOSED** — not-a-repository and unreadable-repository separated; only the latter blocks |
| P05-D-12 | P3 | **Cancellation preservation was gated on checkpoint absence.** A mission with both cancelled work and a valid checkpoint lost the record that part of it was cancelled on purpose. | CP-12 | **CLOSED** — preservation independent of how much else survived |
| P05-D-13 | P3 | **Recovery corrected itself in the unsafe direction.** An in-flight handoff with no surviving checkpoint continued from mission state although the source was already terminated; waiting and an observed quota reset were not reconciliation triggers. | CP-12 | **CLOSED** — escalates to `awaiting_human`; both triggers added |
| P05-D-14 | P3 | **Two measurements that could not be trusted.** `P05-AC-237`'s regex could not match through ANSI colour codes and reported `null` for a green suite; the check also read the document it was supposed to produce. | CP-17 | **CLOSED** — ANSI stripped; the check runs the suite in a separate process |
| P05-D-02 | P3 | `P05-AC-013`/`-014` asked for reverification of Phase 04 rows, which engineering could not perform | `P05-AC-013`, `-014` | Founder | **CLOSED** — FD-005 items 2–3 authorized the reconciliation |
| **P05-D-01** | **P2** | **Production observation and readiness was not wired.** A correctly-configured installation routed nothing because discovery never fed the authority the facts it had. Raised P3→P2 by FD-005 as an operational gap, not a messaging problem. | `P05-AC-198`, `P05-AC-024` | CP-02 | **CLOSED** — `ResourceReadiness.ts` + `DiscoveryReadiness.ts`; 13 tests incl. the remove-the-signal counterfactual |
| P05-D-04 | P3 | The readiness projection set `health: 'failing'` when authentication was missing, so a user with no configured credential was told "recent attempts have failed repeatedly". | CP-02 | **CLOSED** — health answers only its own question; the gate names authentication |
| P05-D-03 | P3 | FD-004 item 4 names **five** boundaries; CP-01's first cut applied four. The session path never reserved. Two concurrent sessions could both be told the last unit was theirs. | `P04-AC-151` | CP-01 | **CLOSED** — reservation added before dispatch, released in `finally`; 3 tests |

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

## P05-D-01 — implementation plan (FD-005 standing instruction)

**Problem.** `loadResourceAuthority` builds the router from the registry and the observation store. On a
fresh installation the store is empty and nothing has probed authentication, so `billing`,
`authentication` and `allowance` are all unknown and the availability gate refuses every resource. The
fail-closed behaviour is correct and stays. What is missing is the **production wiring that would
establish those facts**: discovery already knows which harnesses exist and reports their status; none
of that reaches the authority.

**What must not happen.** Fabricating `authenticated`, `eligible` or `ample` to make routing succeed.
That would convert a visible gap into an invisible one, which is strictly worse than refusing.

**Plan (CP-02):**
1. Inventory what discovery actually establishes today — `AgentRegistry.detect()`, per-agent status,
   version, error, and the harness catalogue's declared capabilities.
2. Map each to the axis it can honestly support. Installation is already derivable. Authentication is
   derivable **only** to the extent discovery reports it (`status: 'available'` vs `'unavailable'` with
   an auth error is a real signal; a bare `available` is not).
3. Add a `readiness` projection the authority consumes at construction, replacing the injected `axes`
   callback for the facts discovery genuinely knows.
4. Where a fact cannot be established, keep it unknown and keep the refusal — with a message that names
   the fact and the way to supply it.

**Closure criteria:**
- A fresh installation with one discovered, authenticated harness routes to it **without any injected
  fixture facts**.
- A harness whose discovery status reports an authentication failure is refused, and the refusal says
  authentication.
- No axis is `authenticated`, `eligible` or `ample` in the absence of evidence saying so — proved by a
  counterfactual that removes the discovery signal and requires the route to disappear.
- Fail-closed is demonstrated, not asserted.
