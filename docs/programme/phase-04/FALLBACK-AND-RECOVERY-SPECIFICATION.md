# Phase 04 — Fallback and Recovery Specification

**Directive:** EAMILOS-MD-004 §W.10, §D.3 · **Checkpoint:** CP-09
**Code:** `core/resources/Fallback.ts`, `core/resources/ProviderSignals.ts`, `core/execution/FailurePolicy.ts` (Phase 03, unchanged)
**Recorded:** 2026-12-10

---

## 1. Three questions, kept apart

A failure can be (a) this resource's fault, temporarily; (b) this resource's fault, permanently; or
(c) **the task's** fault. `RetryClass` answers (a) and (b). Phase 04 adds (c), for one reason:

> §D.3 — a partially completed task must not be blindly rerun.

A timeout after a workspace edit is not a transient failure to be retried; retrying re-applies the
edit. So the decision depends on `partialWork`, which `RetryClass` cannot express.

## 2. Decision order

| # | Condition | Action |
|---|---|---|
| 1 | `cancelled_by_user` | `stop_user_cancelled` |
| 1 | `policy` | `stop_policy` |
| **2** | **`partialWork.present`** | **`park_and_recommend`** — for *every* retry class |
| 3 | `permanent` / `validation` | `stop_permanent` |
| 4 | `authentication` | fall back (another account may genuinely work) |
| 5 | `transient`, under bound | `retry_same` |
| 5 | `transient`, at bound, `retryAfter` stated | `wait_then_retry` |
| 5 | `transient`, at bound | fall back |
| 6 | `resource_exhausted` | fall back |
| 7 | `unknown` | `park_and_recommend` |

**Partial work is checked at position 2**, before any retry logic, and before the permanent/validation
branch. That ordering is the enforcement of §D.3: it must not be possible for a retry decision to
precede the partial-work check. CF-6 shows the naive implementation returning `retry_same`.

## 3. Fallback may not change the billing class (V.12)

If the policy declares `pinsBillingClass`, a candidate with a different billing class is refused with
the reason stated, and `billingClassBlockedFallback` is set so the report can say *why* nothing ran
rather than "no resource available".

This is what stops: *Free Only selected a free resource → it ran out → the router quietly completed the
task on a metered resource.* That would spend the founder's money to satisfy a policy whose entire
purpose was not spending. CF-5 demonstrates it.

The mechanism is a flag **the policy declares**, not a special case in `decideFallback`. A seventh
policy cannot forget to set it.

## 4. Automatic switching requires authorisation (`P04-AC-123`, §C.4)

A candidate is only eligible as a fallback if `automaticSwitchPermitted`. The founder's consent to
route automatically onto a resource is separate from authorising the resource at all, and EamilOS does
not infer one from the other.

## 5. The rest of §W.10

| Requirement | Where |
|---|---|
| `-116` temporary rate limit | `ProviderSignals` → `transient` → `retry_same` |
| `-117` confirmed exhaustion | `resource_exhausted` → fallback or wait |
| `-118` authentication failure | `authentication` → fallback, never a credential workaround |
| `-119` provider unavailable | `provider_capacity` → fallback |
| `-120` unknown failure bounded | `unknown` → park, never retry |
| `-121` user cancellation | `stop_user_cancelled`, checked first |
| `-122` permission rejection cannot bypass permission | `policy` → `stop_policy`; no path widens a permission |
| `-124` replacement rechecks policy | candidates are evaluated by the policy in `router.decideRecovery` |
| `-125` original attempt evidence preserved | `NormalizedFailure.origin` (Phase 03, unchanged) |
| `-126` partial workspace changes preserved | `park_and_recommend` never reverts; the checkpoint is named |
| `-127` unsafe replacement prevented | `eligibility.allowed && policyDecision.verdict === 'allow' && !excluded` |
| `-128` duplicate active attempts prevented | `ExecutionSupervisor` lease (Phase 03) + one reservation per holder |
| `-129` retry limits | `MAX_ATTEMPTS_PER_RESOURCE = 2` |
| `-130` cooldown | `health` axis degradation → `circuit_open` |
| `-131` retry-after respected | `wait_then_retry` when stated; no wait invented when not |
| `-132` fallback oscillation prevented | `excluded` set grows; a failed candidate is never retried for the same task |

## 6. Unknown failures (`P04-AC-120`)

Bounded means: **not retried at all**. `unknown` produces `park_and_recommend`. Retrying an
unclassified failure is how a task gets run three times and charged for twice. The recommendation tells
the user to inspect the evidence, and the evidence is there because `NormalizedFailure` keeps the
original exit code, signal and stderr excerpt rather than replacing them with a category.

## 7. Cross-harness continuity boundary (`P04-AC-133`)

**Not implemented, and out of scope.** MD-004 §D.2 excludes cross-harness context transfer, portable
engineering memory and semantic checkpoint reconstruction.

What Phase 04 does instead, and what it guarantees:

- the **original task**, its description, acceptance criteria and dependencies are preserved;
- **attempts and execution records** are preserved (`ExecutionStore`);
- **workspace state** is not reverted on park, so partial work is recoverable;
- **checkpoint references** are carried in the recommendation, by name;
- the task is **parked in a recoverable state**, not failed and not rerun.

What it explicitly does not do: transfer conversational context to a replacement harness. A fallback
runs the same task with the same acceptance criteria and an empty conversation. That is a real
limitation and it is stated here rather than discovered later.

## 8. Requirement trace

`P04-AC-116`–`133`. Evidence: `FallbackAndWaiting.test.ts` (18 tests),
`ProviderSignals.test.ts` (10 tests), `Counterfactual.test.ts` CF-5, CF-6,
`phase04-demonstration.mjs` workload I (4 checks).
