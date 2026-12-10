# Phase 04 — Resource Policy Specification

**Directive:** EAMILOS-MD-004 §W.6 · **Checkpoint:** CP-06
**Code:** `core/resources/ResourcePolicy.ts` · **Recorded:** 2026-12-10

---

## 1. The design rule

**A policy must state what it does when it does not know.** Not "handles unknown gracefully" — a
specific, written, testable rule. Each policy carries `uncertaintyRule` as data, and the rules differ
because the policies exist for different reasons.

| Policy | On unknown **billing** | On unknown **allowance** | Pins billing class |
|---|---|---|---|
| **Free Only** | **reject** (V.3) | reject | yes |
| **Subscription Included** | reject | **allow**, assumption recorded | yes |
| **Local Only** | reject (unknown is not local) | allow (nothing to observe) | yes |
| **Budget Controlled** | allow if spend observable and under ceiling | allow if ceiling observable | no |
| **Best Available** | allow, assumption recorded | allow, assumption recorded | no |
| **Manual** | allow for the named resource | allow for the named resource | no |

## 2. Free Only (`P04-AC-059`, `-067`, `-068`)

The one policy whose entire purpose is "guarantee I am not charged". Therefore:

1. `unknown` billing → **reject**. If it allowed unknown, the policy promising no spend would be the
   vector for spending.
2. `metered` → reject.
3. `subscription_included` → **reject**, with the reason stated: the subscription is itself a cost and
   using it consumes an allowance the founder paid for. A user who wants the subscription should
   select `Subscription Included`, and the message says so by name.
4. Evidence must be **authoritative** (`provider_documented`, `observed_response` or
   `founder_declared`). A catalog entry asserting "free" is `asserted` and is rejected
   (`P04-AC-072`). Without this check, registering a harness would be sufficient to make metered spend
   look free.
5. Allowance must be observed and non-zero.

`pinsBillingClass: true` — the fallback layer refuses to move this execution anywhere with a different
class (V.12). This is what stops "Free Only, but the free one ran out, so it quietly used the paid one".

## 3. Subscription Included (`P04-AC-060`, `-069`)

Rejects unknown billing (a subscription is a specific claim) and rejects metered and local.

**Permits an unobserved allowance**, and this is the single most consequential decision in the phase.
Rationale: a subscription with no visible counter is the *normal* case — two of the three providers
examined expose no remaining-quota header (`PROVIDER-RESOURCE-EVIDENCE.md` §3.4). A policy that
required an observation would refuse every subscription resource in practice. The cost falls on the
founder's own subscription, not on a per-use charge, so proceeding is the proportionate choice — and
the assumption is recorded so it is never invisible (`P04-AC-075`).

## 4. Local Only (`P04-AC-061`, `-070`)

Requires billing class `local` **positively**. `unknown` is not local. Nothing to observe is the
expected state for local execution, not a gap, so an unobserved allowance is allowed.

`P04-AC-070` — "prevents unauthorized hosted inference". Enforced by the class check: a hosted
resource is `free`, `metered` or `subscription_included`, never `local`, so it cannot be reached under
this policy.

## 5. Budget Controlled (`P04-AC-062`, `-074`)

Two explicit limitations (`-074`):

1. **No ceiling configured → reject.** An unbounded budget is not a budget; the product will not
   assume a founder statement that was never made.
2. **Spend not observable → reject.** A ceiling that cannot be enforced is not a control.

Permits metered resources inside the ceiling, and permits unknown billing **when** spend is observable
and bounded — because the ceiling, not the class, is the operative control.

## 6. Best Available (`P04-AC-063`)

The only policy that allows both unknowns, recording both. `pinsBillingClass: false`, so fallback may
cross classes under it.

## 7. Manual (`P04-AC-064`, `-071`)

Rejects anything the user did not name. Being named does **not** waive:
- the availability gate (a named but uninstalled harness still cannot run), or
- the spending ceiling (`P04-AC-071` / V.19).

Selection is permission to *prefer*, not permission to *violate*. Tested twice:
`ResourcePolicy.test.ts` "does not let a name override…" and `ResourceRouter.test.ts` "keeps a manual
selection subject to the availability gate".

## 8. Precedence (`P04-AC-066`)

`manual > free_only > local_only > subscription_included > budget_controlled > best_available`.

Most restrictive governs, with one exception: an explicit manual selection outranks the ordering,
because the user pressed a button and the router's job is then to check it rather than overrule it —
and it still cannot bypass the hard gate or a ceiling, so the exception is safe.

No policy configured → **nothing is eligible**. Default-deny, stated in the routing explanation rather
than failing silently.

## 9. Revalidation (`P04-AC-073`, V.13)

A decision is a **proposal** with a 30-second validity window (`DEFAULT_PROPOSAL_TTL_MS`). Before
launch, `confirmBeforeLaunch` re-checks:

1. the policy has not changed since selection,
2. the resource is still present in the registry,
3. the mechanical gate still passes,
4. the policy still returns `allow` against fresh facts.

Any failure refuses the launch with a user-facing reason. Selection and launch are separated by a
probe, a checkpoint write and a queue; a router that decides once and trusts forever is correct in a
unit test and wrong in an execution.

## 10. Evidence retention (`P04-AC-075`, V.23)

Every decision carries `reasons[]` and `assumptions[]`. Rejections from the router quote the policy's
own sentence, not a code:

> `harness-sub · Vendor Sub · model-sub [policy]: availability gate: billing: billing is
> ineligible_by_policy; resource is subscription-included, which is not free: the subscription itself
> is a cost…`

Getting that right required a fix: the router set the billing axis from a **full** policy evaluation,
so a free resource with an unobserved allowance was reported as "billing ineligible". Billing
eligibility is now computed counterfactually — same policy, same candidate, every other axis at best
case — so it answers the billing question alone.

## 11. Requirement trace

`P04-AC-059`–`075`. Evidence: `ResourcePolicy.test.ts` (24 tests),
`Counterfactual.test.ts` CF-1, CF-2, CF-5,
`phase04-demonstration.mjs` workloads B, C, F, K, L.
