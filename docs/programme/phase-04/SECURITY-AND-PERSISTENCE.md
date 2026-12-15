# Phase 04 — Security and Persistence

**Directive:** EAMILOS-MD-004 §W.14 · **Checkpoint:** CP-13
**Code:** `core/resources/ResourceStore.ts`, `core/resources/ResourceIdentity.ts` · **Recorded:** 2026-12-10

---

## 1. Billing-policy bypass (`P04-AC-168`)

Twelve counterfactual tests in `Counterfactual.test.ts` each remove a protection and show the bypass
appearing. Three are billing-specific:

| Bypass | Without the protection | Protection |
|---|---|---|
| unknown billing treated as free | a resource nobody classified gets routed by the policy promising no spend | Free Only rejects `unknown` (CF-1) |
| self-declared free | a catalog entry or custom definition makes metered spend look free | evidence strength must be authoritative (CF-2) |
| fallback across classes | Free Only completes the task on metered infrastructure | `pinsBillingClass` (CF-5) |

A fourth (§C.4) is control-surface: an empty authorisation list treated as "no restriction" would let
everything run (CF-9). The router treats an empty list as **default-deny**.

## 2. Credential handling (`P04-AC-169`, V.29)

| Control | Mechanism |
|---|---|
| Accounts have no secret field | `AccountRecordSchema` has `id`, `providerId`, `label`, `billingClass`, `quotas`, `spendingLimitUsd`, `notes`. There is nowhere to put a token. |
| A pasted key cannot be persisted | `containsCredentialMaterial` rejects on registry load (`CREDENTIAL_MATERIAL_IN_LABEL`) |
| Nothing secret reaches a terminal | `redactForDisplay` on every printed string in `resources.ts` |
| Observation state carries no secrets | asserted in `phase04-demonstration.mjs` O2 |
| No credential is requested | §C.1 — the engineering environment requests none, and `resources.ts` has no prompt for one |

### Limits of the credential check — stated, not hidden

`containsCredentialMaterial` matches provider prefixes (`sk-`, `sk-ant-`, `AIza`, `ghp_`,
`github_pat_`, `xox[baprs]-`, `Bearer …`, PEM banners) and long high-entropy runs. It **cannot**
recognise every secret and does not claim to:

- it will miss a provider whose key format it does not know;
- it will miss a key pasted in a form that matches no prefix;
- it can produce a false positive on a string that merely looks like a key.

It exists to close the **likely accidental** path, which for a `label` field is a human pasting a token.
It is defence in depth, not a guarantee. V.29's primary control is structural: the schema has no field
for a secret.

## 3. Persistence (`P04-AC-171`–`174`)

### What is persisted

| Thing | Field | Requirement |
|---|---|---|
| policies | `policies.active` | `-171` |
| observations | `observations[]` | `-172` |
| routing decisions | `decisions[]` with rejections and assumptions | `-173` |
| reservations | `reservations[]` | `-174` |

### What is deliberately not persisted

Any **conclusion**: no cached eligibility, no cached status, no remembered `remaining`. Those recompute
from observations on every read. A cached conclusion and its input can disagree, and the disagreement is
always silent (V.26). The test is a fingerprint: it is unchanged when the clock advances 6 hours with no
write, which proves nothing derived leaked into the file.

### Failed restart recovery (`P04-AC-189`)

On load, observations older than `maxAgeMs` (default 24 h) are **discarded**. Reloading a day-old
"remaining: 900" after the window rolled over would resurrect expired state; the resource becomes
`neverObserved`, which is honest. Tested in `ResourceStore.test.ts` and demonstration N3.

### Corrupt and version-mismatched files

The loader never crashes and never silently pretends the file was empty:

- invalid JSON → `problems: ['resource state is not valid JSON; treating it as absent']`
- unknown `version` → refused rather than interpreted (`"version 99 … ignoring it rather than guessing
  at its shape"`)
- a single corrupt observation among good ones → dropped, the rest recovered

The distinction matters: "there was no state" and "the state was unreadable" lead a user to different
actions, and a report that conflates them is a report that hides data loss.

## 4. Duplicate events and stale ownership (`P04-AC-175`, `-176`)

| Hazard | Handling |
|---|---|
| duplicate observation | idempotent on `observationId` (V.25) |
| duplicate release | idempotent; consumption applied once |
| duplicate policy write | revision guard |
| future-dated observation | rejected, because accepting one makes every other record look stale forever |
| two processes on one file | **stale ownership rejected**: each write carries the revision it was based on |

The stale-ownership guard is optimistic concurrency and it is the minimum needed to stop two processes
double-counting a shared allowance. A write from a stale revision is refused with an explanation rather
than applied, because applying it would discard whatever the other process observed in between.

Writes are atomic: temp file in the same directory, then `rename`. A half-written state file would be
worse than none — the loader would see fewer observations, conclude the resource was never observed,
and route.

## 5. Production dependency gate (`P04-AC-178`)

`npm audit --omit=dev --audit-level=high` → **exit 0, 0 vulnerabilities**, preserved from Phase 02
after `SEC-P02-001` was found to be a *real* vulnerability in Phase 03 and repaired (`51b5d9d`). Phase
04 adds no runtime dependency: the resource modules use `node:fs`, `node:path`, `node:crypto` and
`zod`, all already present.

## 6. What this does not secure

| Not covered | Note |
|---|---|
| File permissions on `.eamilos/resource-state.json` | relies on the OS; no `chmod` is applied |
| Encryption at rest | not implemented; the file contains no secrets by construction, but it does contain account labels and spending limits |
| Multi-machine concurrent access | the revision guard handles two *processes* on one file, not network filesystems with weak rename semantics |
| Tamper detection | no signature; a user who edits the file can set any policy, which is the intended authority model |

## 7. Requirement trace

`P04-AC-168`–`178`. Evidence: `Counterfactual.test.ts` (12 tests), `ResourceStore.test.ts` (11 tests),
`ResourceIdentity.test.ts` (credential cases), `phase04-demonstration.mjs` workloads N, O.
