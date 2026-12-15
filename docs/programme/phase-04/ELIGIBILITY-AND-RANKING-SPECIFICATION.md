# Phase 04 — Eligibility and Ranking Specification

**Directive:** EAMILOS-MD-004 §W.7, §W.8 · **Checkpoints:** CP-07
**Code:** `core/resources/EligibilityAndRanking.ts` · **Recorded:** 2026-12-10

---

## 1. Two phases with a hard boundary

Eligibility answers "may this run?"; ranking answers "which of the permitted should run?". Nothing
reaches `rank()` except what `filterEligible()` admitted, and `rank()` cannot consult a policy. A
ranking that could reach an ineligible resource would mean "best available" had come to mean
"cheapest to compute".

## 2. Eligibility, three stages (`P04-AC-076`–`090`)

| Stage | Checks | Requirement |
|---|---|---|
| `excluded` | caller removed it (already tried, user-excluded) | `-090` |
| `capability` | task's required capabilities present | `-080` |
| `policy` | the resource policy's own evaluation | `-085` |

**Capability is checked before policy, deliberately.** "Cannot do this task" and "not allowed to spend
on it" are different facts, and a report that conflates them sends the user to fix the wrong thing.
`Counterfactual.test.ts` CF-12 shows a naive implementation reporting a capability gap as an
ineligibility.

Requirement mapping for the individual checks:

| Requirement | Enforced by |
|---|---|
| `-076` installation | `axes.installation` via `mayAttempt` |
| `-077` version compatibility | `installation: 'version_incompatible'` |
| `-078` user enablement | `axes.permission` from `enabledHarnesses` |
| `-079` authentication | `axes.authentication` |
| `-080` mandatory capabilities | capability stage |
| `-081` workspace restrictions | `MandatoryPolicy.allowedWorkspaces` (Phase 03 `HarnessConfiguration`, unchanged) |
| `-082` permission requirements | `forbiddenPermissions` / `allowUnrestrictedPermissions` (unchanged) |
| `-083` provider restrictions | provider is part of the resource key; registry binds it |
| `-084` model restrictions | model is part of the resource key |
| `-085` billing eligibility | `axes.billing`, computed counterfactually |
| `-086` availability considered | `mayAttempt` gate |
| `-087` capacity considered | reservation ledger (`Reservations.ts`) |
| `-088` mandatory unknown conditions block | unknown allowance blocks Free Only; unknown billing blocks Free Only and Subscription Included |
| `-089` rejection reasons machine-readable | `RejectedCandidate.stage` + `decision.reasons[]` |
| `-090` no-eligible distinguished | `outcome: 'no_eligible_resource'` vs `'no_policy_configured'` vs `'selected'` |

## 3. Ranking (`P04-AC-091`–`103`)

### The comparator, in full

```
(billingRank, allowanceRank, -priority, healthRank, resourceKeyString)
  ↑ ascending      ↑ ascending  ↑ descending  ↑ asc     ↑ ascending — total order
```

| Component | Values | Requirement |
|---|---|---|
| `billingRank` | free/local 0 · subscription 1 · metered 2 · unknown 3 | `-085`, `-103` |
| `allowanceRank` | fresh-reported 0 · stale 1 · inconclusive 2 · never-observed/contradicted 3 · exhausted 4 | `-095`, `-098` |
| `priority` | user weight, descending | `-094` |
| `healthRank` | healthy 0 · degraded 1 · failing 2 · circuit_open 3 | `-097` |
| `key` | escaped resource key | `-099` |

The final component is the resource key, which makes the order **total**: ties never depend on input
order. `EligibilityAndRanking.test.ts` asserts identical output across three input permutations.

### Preference is a tie-break, not an override (V.20)

`priority` is the **third** component. A user who marks a metered resource priority 100 still gets the
free resource first, because the metered one either never survived filtering (Free Only) or loses on
`billingRank` (Best Available). CF-7 shows the naive priority-only sort returning the metered resource.

### Freshness beats size (`P04-AC-098`)

`allowanceRank` orders by *confidence*, not by remaining quantity. A resource with 900 stale units
ranks below one with 10 freshly reported, because a router that always picks the biggest number is
chasing estimates (V.5). CF-8's counterpart test asserts this directly.

### No external model (`P04-AC-102`, V.22)

`rank` is synchronous, pure, single-argument, and does no I/O. That signature *is* the enforcement: a
model call would have to be `await`ed, and there is nowhere to await. Measured at 0.109 ms per full
routing decision including candidate construction (`PERFORMANCE-BASELINE.md`).

### Historical performance cannot override policy (`P04-AC-103`)

`healthRank` is the fourth component, after billing and allowance confidence. A resource with a
perfect history still loses to one that is free when the metered one is metered. `priority` and
`health` can only reorder resources the policy already admitted.

### Oscillation (`P04-AC-100`)

Nothing in the comparator is time-varying except through observations, and the total order means the
same inputs always give the same answer. Oscillation would require the inputs to change, and a change
of inputs that genuinely changes the answer is not oscillation. The `healthRank` degradation path
provides the only sticky element, and it moves in one direction until a success.

## 4. Explainability (`P04-AC-101`, V.23)

Every ranked entry carries its comparison tuple and a sentence:

> `rank 1: billing class free/local (0), allowance confidence fresh-reported, priority 0, health 0`

`explainSelection` renders the decision and every rejection. The signature takes *what the selection
function returned and nothing else*, so a report cannot be assembled from a different decision than
the one that was made.

## 5. Continuity and reliability (`P04-AC-096`, `-097`)

`P04-AC-096` wants continuity considered "where evidence exists". The evidence that exists in this
phase is `healthRank` (recent successes and failures) and checkpoint references on the task. Continuity
of *context* across harnesses is MD-004 §D.2 out-of-scope work and is documented as a boundary in
`FALLBACK-AND-RECOVERY-SPECIFICATION.md` §7 rather than half-implemented here.

## 6. Requirement trace

`P04-AC-076`–`103`. Evidence: `EligibilityAndRanking.test.ts` (14 tests),
`ResourceRouter.test.ts`, `Counterfactual.test.ts` CF-7, CF-12,
`phase04-demonstration.mjs` workload G (5 checks).
