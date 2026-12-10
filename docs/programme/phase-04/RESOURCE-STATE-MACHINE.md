# Phase 04 — Resource State Machine

**Directive:** EAMILOS-MD-004 §W.5 · **Checkpoint:** CP-05
**Code:** `core/resources/AvailabilityState.ts` · **Recorded:** 2026-12-10

---

## 1. Why `HarnessStatus` was replaced, not extended

Phase 03's `HarnessStatusSchema` is one enum with eight values. `P04-AC-047`–`049` require installation,
authentication and billing eligibility to remain **distinct**, and a single enum cannot hold three
independent truths. The concrete failures:

- installed + authenticated + out of allowance → the enum says `QUOTA_EXHAUSTED` and destroys the
  information that it will work tomorrow.
- installed + authenticated + allowance + **billing class the policy forbids** → the enum has no value
  for this, so it says `AVAILABLE` and the router routes into a policy violation.
- `AUTH_REQUIRED` and `AUTH_FAILED` are different problems with different fixes; the enum merges them.

`HarnessStatus` survives as a **display projection** (`P04-AC-167`); the state of record is six axes.

## 2. The six axes

| Axis | Values | Who answers it |
|---|---|---|
| `installation` | not_probed, not_installed, installed, installed_unexecutable, version_incompatible | discovery probe |
| `authentication` | not_probed, authenticated, not_authenticated, expired, invalid_credentials, permission_insufficient | probe / observed 401/403 |
| `billing` | eligible, ineligible_by_policy, ineligible_unknown_class, ineligible_unverified_evidence, ineligible_spending_limit | registry + policy, **per request** |
| `allowance` | unknown, ample, low, exhausted, reset_pending, throttled_short_term | observation store |
| `health` | healthy, degraded, failing, circuit_open | failure history |
| `permission` | permitted, disabled_by_user, not_authorised | user controls (§C.4) |

`billing` is the only axis that is **policy-relative**, which is why it is recomputed per routing
request rather than cached. The same resource is eligible under Best Available and ineligible under
Free Only, simultaneously, and both statements are true.

## 3. Derived status and precedence

`deriveStatus(axes)` returns the coarse status **plus every blocker with its axis**. Precedence is
most-blocking-first, ordered by what a human can act on:

`PERMISSION_DENIED` → installation → authentication → billing → health → allowance.

Permission is first because it is a user decision that subsumes everything else. Installation before
authentication because there is no point recommending `login` for a program that is not installed.

## 4. `mayAttempt` is not `deriveStatus() === 'AVAILABLE'`

This distinction is load-bearing and was got wrong once during development.

- `deriveStatus` reports honestly: an unobserved allowance yields `UNKNOWN`, never `AVAILABLE`.
- `mayAttempt` is the **mechanical gate** — what can be decided without knowing the founder's policy.
  It blocks on installation, authentication, permission, `exhausted`, `reset_pending`, `throttled`,
  `failing` and `circuit_open`. It **does not block** on an unknown allowance, because whether an
  unobserved allowance is acceptable is precisely what the six policies disagree about. Gating there
  would make `Subscription Included`'s stated uncertainty rule unreachable.

The first implementation gated on unknown allowance, and the test suite showed a free resource being
refused for a reason belonging to the policy layer. The fix was to move the decision to where the
requirement put it.

## 5. Reset transitions (V.15)

```
exhausted --reset_time_passed--> reset_pending --allowance_observed(ample)--> ample
                                              \--allowance_observed(exhausted)--> exhausted
```

`reset_pending` **blocks routing**. A passed timestamp is a claim; the transition to `ample` requires
an observation. A failed post-reset observation returns the resource to `exhausted` with the new
evidence attached, and `Waiting.ts` refuses a second wait on the same exhaustion
(`already_waited_once`) precisely so this cannot become a loop that spends a real request each cycle.

`reset_time_passed` on a resource that is not `exhausted` is **refused**, not applied — the event is
meaningless there and applying it would let a stray timer reset an ample resource's state.

## 6. Health and circuit breaking

`execution_failed` with `repeatCount` ≥ 3 → `degraded`; ≥ 6 → `circuit_open`. `failing` and
`circuit_open` both **block** in `mayAttempt` (this too was caught by a test rather than by review:
`deriveStatus` degrades the status and the gate must independently refuse). `degraded` does not block
— a resource that failed once is still the best resource available, and refusing it would make the
product unusable after any single failure.

## 7. Clock behaviour (`P04-AC-057`)

There is no `Date.now()` in any resource module. Every time-dependent operation takes a `Clock`, and
tests drive a `ManualClock`. Consequence: a 30-day reset window, a stale observation, and a
post-reset confirmation are all exercised in microseconds, and the assertions are on **state
transitions**, not on elapsed time (§T.4).

`applyEvent` takes `context: { clockNow }` and currently does not need it — the parameter exists so a
time-dependent transition can be added without changing the signature every caller uses.

## 8. Requirement trace

`P04-AC-046`–`058`. Evidence: `AvailabilityState.test.ts` (12 tests), `Counterfactual.test.ts` CF-3,
`ResourceRouter.test.ts` "observation feeds the availability axes",
`phase04-demonstration.mjs` workload E (6 checks).
