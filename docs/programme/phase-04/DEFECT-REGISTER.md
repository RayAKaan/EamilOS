# Phase 04 — Defect Register

**Directive:** EAMILOS-MD-004 §AC.7 · **Recorded:** 2026-12-10

---

## Open defects

| ID | Sev | Defect | Affected requirements | Owner | Status |
|---|---|---|---|---|---|
| **P04-D-02** | **P1** | The TUI execution path does not route through the resource authority. It can dispatch a harness without any billing, allowance or policy evaluation. | `P04-AC-018`, `-151` | Phase 04 → Phase 05 | **OPEN** |
| P04-D-03 | P2 | `routeTask` failure history is length-only; it cannot distinguish a wait from an exhaustion when choosing a role. | `P04-AC-096` | Phase 05 | OPEN |
| P04-D-05 | P3 | `AgentRegistry.getBestAgent` has no direct test. | `P04-AC-014` | Phase 05 | OPEN |
| P04-D-06 | P2 | An unbound harness (present in `catalog.ts`, absent from the resource registry) is unroutable and produces the reason "no resource is bound". Correct behaviour, poor message: the user is not told that the fix is to declare a binding. | `P04-AC-166` | Phase 04 | OPEN |
| P04-D-07 | P3 | `applyEvent` accepts a `clockNow` context it does not yet use. Harmless, but an unused parameter invites a future caller to believe time-dependence already exists. | — | Phase 05 | OPEN |
| P04-D-08 | P2 | A spending limit configured on an **account record** (`spendingLimitUsd`) is not consulted by `Budget Controlled`; only the router-level `controls.spendingLimitUsd` is. Two places express the same ceiling and one is ignored. | `P04-AC-062`, `-074` | Phase 04 | **OPEN** |

## Closed defects, with the evidence that closed them

| ID | Sev | Defect | Repaired in | How |
|---|---|---|---|---|
| P04-D-01 | P1 | `codex-cli` launch argv drifted between `definitions.ts` (`--prompt`) and the catalog (positional). A resource-authorisation bypass, because the router evaluates one object and the legacy path launched from another. | CP-01 | `InvocationAuthority` makes the registry authoritative; `assertLegacyParity` reports divergence |
| P04-D-04 | P2 | `ResourceObservationSchema` had no producer — the contract existed and nothing wrote to it. | CP-04 | `ResourceObservationStore` + `ProviderSignals` |
| P04-D-09 | P1 | A confirming observation that did not restate the reset made `resetConfirmed` permanently false: the store read `resetAt` from the latest row only. | CP-04 | `liveStatedReset` takes the most recent *stated* reset within four freshness windows |
| P04-D-10 | P1 | `billingEligibility` was computed by a full policy evaluation, so a free resource with an unobserved allowance was recorded as `ineligible_by_policy` and refused for the wrong reason. | CP-11 | eligibility computed counterfactually — same policy, every other axis at best case |
| P04-D-11 | P1 | `ResourceGate` rebuilt its own candidates instead of reusing the router's prepared set, so the gate and the router could answer differently from the same facts. | CP-11 | `RoutingDecision.candidates` carries the prepared set |
| P04-D-12 | P2 | Refusals read `billing: ineligible_by_policy` — a code, not a reason. | CP-11 | `billingIneligibleReason` carries the policy's own sentence |
| P04-D-13 | P2 | The mechanical availability gate blocked an unknown allowance, making `Subscription Included`'s stated uncertainty rule unreachable. | CP-04 | `mayAttempt` blocks only what policy cannot decide; `deriveStatus` still reports `UNKNOWN` |
| P04-D-14 | P2 | `failing` health did not block in `mayAttempt` even though `deriveStatus` degraded it. | CP-05 | explicit health check in the gate |
| P04-D-15 | P2 | `Free Only` rejection of `subscription_included` had no reason text naming the correct alternative. | CP-06 | reason names `Subscription Included` |

## Note on P04-D-09 through P04-D-15

Seven of the eight closed defects were found **by tests failing**, not by review. They are recorded
because the pattern is the point: the resource layer is the kind of code that looks correct and is
wrong, because every bug in it is a plausible-looking default. `P04-D-13` in particular survived a
careful design pass and a written policy table before a test showed a free resource being refused for
a reason belonging to the policy layer.

## Note on P04-D-08

Recorded as open rather than quietly fixed, because fixing it changes a schema decision (which of two
fields is authoritative for a ceiling) and that deserves to be visible in Phase 05 rather than buried
in a commit. Mitigation today: the router-level control is the one the CLI writes, so a user following
the documented path is not affected.

## Not defects

| Observation | Why it is not a defect |
|---|---|
| `deepseek-harness` cannot be selected | correct: `matchCapabilities` rejects `unknown` capabilities (Phase 03, unchanged) |
| 29 of 35 catalog harnesses have no resource binding | the catalog is a discovery surface; a harness without a binding is correctly unroutable |
| A resource with no billing evidence is refused by Free Only | that is `P04-AC-068` |
