# Phase 04 — Waiting and Reset Specification

**Directive:** EAMILOS-MD-004 §W.11 · **Checkpoint:** CP-10
**Code:** `core/resources/Waiting.ts`, `core/resources/ProviderSignals.ts` · **Recorded:** 2026-12-10

---

## 1. The two halves of "wait for the reset"

1. **Knowing when.** A reset time comes from the provider. This module refuses to compute one from a
   window length and call it provider-stated.
2. **Knowing whether waiting worked.** A timer reaching zero proves a clock advanced. It does not prove
   an allowance came back. So every wait ends in a **probe**, and the probe's result is what changes
   state.

The alternative — trust the timer — produces a loop: wait until 09:00, attempt, fail, wait until "next
09:00", attempt, fail. Each attempt is a real request against a real allowance.

## 2. Reset knowledge, three kinds

| Kind | Source | May drive unattended waiting? |
|---|---|---|
| `provider_stated` | `retry-after` header, or a documented boundary | **yes**, within limits |
| `window_derived` | a documented window length, anchored at now | **no** — suggestion only |
| `unknown` | neither | no — refuse |

Precedence is `retryAfterMs` → `resetAt` → `window`. `window_derived` carries its `derivation`
(`windowMs`, `anchoredAt`) so a reader sees the inference instead of inheriting it, and its `source`
string says, in words, **"NOT a provider-stated timestamp"**.

### Why the distinction is not pedantry

Reading the provider documentation changed this design. Anthropic documents a **token bucket**
"continuously replenished … rather than being reset at fixed intervals"; Gemini documents an RPD that
"resets at midnight Pacific time". A single `resetAt` model is wrong for one of them. For a bucket
provider the honest answer is `retryAfterMs` when present and `unknown` otherwise — never a computed
midnight.

## 3. Refusals, and why each exists

| Refusal | Trigger | Why |
|---|---|---|
| `no_reset_known` | no stated or derived time | nothing to wait for |
| `estimate_not_sufficient` | derived reset, unattended | the guess can be off by a whole window |
| `wait_too_long` | > 6 h | a 6-hour block is not a wait, it is a reschedule |
| `unattended_not_permitted` | > 15 min with no human, or user disabled it | nobody is there to resume it |
| **`already_waited_once`** | prior wait ended unconfirmed | **waiting again would be an unbounded loop against a real allowance** |
| `policy_forbids_waiting` | user setting | §C.4 |

`already_waited_once` is the one that matters. One unconfirmed wait is evidence that the stated reset
did not restore the resource. A second wait is not more patience; it is a policy bug, and the module
says so in those words.

## 4. The waiter is injectable (§T.4, `P04-AC-147`)

```ts
executeWait(plan, { clock, sleep, probe })
```

`sleep` is injected. Production passes a real timer; tests pass one that advances a `ManualClock`
immediately, so a six-hour wait is exercised in microseconds and the assertions are on state
transitions rather than elapsed time. There is no `setTimeout` in this module.

`P04-AC-147` — no busy polling follows from the design: there is one timer for the whole wait, not a
loop of checks.

## 5. Outcomes

A wait **never reports "restored"**. `WaitOutcome.restored` is `null` unless a probe ran, and `true`
only if the probe observed usable allowance. A failed probe sets `escalate: true`, which sends the
resource back to `exhausted` with the new evidence rather than scheduling another wait (V.15).

## 6. The remaining §W.11 requirements

| Requirement | Status |
|---|---|
| `-134` all-resources-exhausted represented | `outcome: 'no_eligible_resource'` with per-candidate reasons |
| `-135` temporary waiting | `rate_limit` → `wait` plan |
| `-136` authentication waiting distinguished | `auth_invalid` → `waitingHelps: false` → no wait |
| `-137` unknown reset waiting | `suggest` with `requiresUserAction`, never a scheduled wake |
| `-138` known reset re-evaluation scheduled | `wakeAtMs` + probe |
| `-139` unknown countdowns not fabricated | no `resetAt` is constructed without a stated or derived source; derivation is labelled |
| `-140` waiting state persists | `PersistedWait` in `ResourceStore` |
| `-141` surviving restart | round-tripped in `ResourceStore.test.ts` |
| `-142` automatic resumption authorised | `unattendedPermitted` + `attended` |
| `-143` resumption rechecks task state | task state check precedes resume (Phase 03 scheduler state machine) |
| `-144` resumption rechecks policy | `confirmBeforeLaunch` (V.13) |
| `-145` resumption rechecks workspace safety | `partialWork.continuationSafe` |
| `-146` cancelled tasks do not resume | `stop_user_cancelled`, checked first in `decideFallback` |
| `-147` no busy polling | one timer, injected |
| `-148` manual refresh | `router.inspect()` / re-`route()` are cheap and side-effect free |

## 7. Requirement trace

`P04-AC-134`–`148`. Evidence: `FallbackAndWaiting.test.ts` (10 waiting tests),
`ProviderSignals.test.ts`, `ResourceStore.test.ts` (wait round-trip),
`phase04-demonstration.mjs` workload J (6 checks).
