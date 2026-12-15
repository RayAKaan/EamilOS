# Phase 04 — User Controls and Observability

**Directive:** EAMILOS-MD-004 §W.13, §C.4 · **Checkpoint:** CP-12
**Code:** `packages/cli/src/commands/resources.ts` · **Recorded:** 2026-12-10

---

## 1. Principle: EamilOS does not broaden its own authorisation

`P04-AC-159`–`167` require the user to be able to see and control resource behaviour. `§C.4` and V.18
require the product not to widen what the user permitted. Those pull in opposite directions, so the
surface is deliberately asymmetric:

| The user can | EamilOS can |
|---|---|
| choose a policy | refuse to replace an existing policy without `--force` |
| see every rejection and its reason | not hide a rejection |
| see unknown as unknown | not substitute a default |
| read the state file | not raise a spending limit, add an account, or widen a permission |

There is **no command** that raises a ceiling, enables a harness, adds an account or authorises automatic
switching. Those are edits to configuration by the user. A product that can widen a spending limit for
you is a product that can widen a spending limit without you.

## 2. Commands

| Command | Requirement |
|---|---|
| `eamilos resources policies` | `-159` mode selection, with each policy's uncertainty rule |
| `eamilos resources set <policy>` | `-159`, refuses to overwrite without `--force` |
| `eamilos resources status` | `-160`, `-161`, `-162`, `-166`, `-167` |
| `eamilos resources why` | `-163` routing explanation, `-164` waiting reasons |

## 3. Honest unknown (`P04-AC-161`)

`status` with no observations prints:

> `none observed. Allowance is unknown for every resource.`

Not `0`, not `unlimited`, not a blank field. A user reading `0` would think they were out; reading
`unlimited` would think they had no ceiling. Both would be the product inventing a fact.

An observation whose observer could not tell prints `remaining unknown (observer could not tell)`, and
an unstated limit prints `unstated` — distinct from `0` and from a large number (`P04-AC-040`).

## 4. Reset accuracy (`P04-AC-162`)

`status` prints a pending wait's `wakeAt` and its confidence. When the confidence is not
`provider_stated`, it prints, in yellow:

> `this is an inference, not a provider-stated time`

and when a previous wait failed to confirm restoration:

> `a previous wait did not confirm restoration; not waiting again`

`P04-AC-139` forbids fabricated countdowns; this is the mechanism by which the surface cannot show one.

## 5. Unsupported resources are not advertised as ready (`P04-AC-166`)

A resource with no billing evidence shows its class as `unknown`. `resources policies` states which
policy will refuse it. Nothing prints "ready" for a resource that has never been observed, installed or
authenticated — `deriveStatus` returns `UNKNOWN` in that case and the command prints that word.

## 6. State derives from the authority (`P04-AC-167`)

`status` reads `.eamilos/resource-state.json` through `ResourceStateStore` — the same loader the router
would use — and prints what is there. It does not compute a summary and cache it. A cached summary is a
second source of truth, and the failure mode is a UI that confidently disagrees with the router.

## 7. Waiting reasons (`P04-AC-164`)

Each pending wait shows its reason verbatim from `PersistedWait.reason`, which is the string
`Waiting.ts` produced: `provider stated a reset 42 minutes from now (…)`, or
`a previous wait for this exhaustion ended without a confirming observation…`. The user is told why, not
just that something is pending.

## 8. Authentication guidance (`P04-AC-165`)

`ProviderSignals.classifyProviderSignal` produces the sentence, and it is actionable rather than
diagnostic:

> `The provider rejected the credential. Waiting does not help; the account needs to be re-authenticated,
> and EamilOS will not attempt to work around a credential failure.`

The last clause is a commitment as much as a message: `§C.3` forbids account rotation and credential
workarounds, so the guidance cannot suggest one.

## 9. Requirement trace

`P04-AC-159`–`167`. Evidence: `resources.ts` through `dist/` (manual exercise recorded in
`INTEGRATED-VERIFICATION-REPORT.md` §6), `ResourceRouter.test.ts` "observability is read-only",
`phase04-demonstration.mjs` workloads K, L, P, R.
