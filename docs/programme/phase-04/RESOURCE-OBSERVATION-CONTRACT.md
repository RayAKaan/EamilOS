# Phase 04 — Resource Observation Contract

**Directive:** EAMILOS-MD-004 §W.4 · **Checkpoint:** CP-04
**Code:** `core/resources/ResourceObservation.ts`, `core/resources/ProviderSignals.ts`
**Recorded:** 2026-12-10

---

## 1. The contract

`P04-AC-031` requires a canonical observation contract. It is `AllowanceObservationSchema`:

| Field | Purpose | Requirement |
|---|---|---|
| `observationId` | idempotence key | `P04-AC-044` |
| `key` | which resource (see `RESOURCE-IDENTITY-…`) | `P04-AC-032` |
| `unit` | requests / tokens / usd / messages / unknown | `P04-AC-036` |
| `remaining` | provider-stated remaining **or `null`** | `P04-AC-040` |
| `limit` | provider-stated limit **or `null`** | `P04-AC-040` |
| `observedAt` | when | `P04-AC-033` |
| `source` | where it came from | `P04-AC-032` |
| `usage` | what we consumed on this request | `P04-AC-039` |
| `resetAt` | provider-stated reset, else absent | `P04-AC-041`/`042`/`043` |
| `retryAfterMs` | provider-demanded wait | `P04-AC-131` |

`scope` is carried on the legacy `ResourceObservationSchema` in `errorTaxonomy.ts` and is preserved;
the Phase 04 contract adds `unit` and separates `reported` from `estimated`, which the legacy shape
conflated.

## 2. The five distinctions, and what breaks without each

| # | Distinction | Without it | Enforced by |
|---|---|---|---|
| 1 | never-observed ≠ observed-as-unknown | "no data" silently becomes "probably fine" | `neverObserved` flag + `interpretAllowance` |
| 2 | unknown ≠ zero ≠ unlimited | an unstated limit behaves like infinity | `limit: null` never arithmetically usable |
| 3 | reported ≠ estimated ≠ consumed | three quantities summed into one wrong one | three separate fields, three separate readers |
| 4 | stated reset ≠ estimated reset ≠ confirmed restoration | a timer masquerades as evidence | `resetAt`, `resetConfirmed`, `liveStatedReset` |
| 5 | contradiction ≠ disagreement to be averaged | a number nobody reported is invented | `Contradiction` records, `null` consensus |

### 1 — never observed vs could not tell

`snapshot()` returns `neverObserved: true` only when the store holds nothing for that key+unit. An
observation that said `remaining: null` produces `neverObserved: false` and `reported: null`. The two
are different verdicts — `never_observed` and `observer_could_not_tell` — and a caller may reasonably
treat them differently (a probe never run vs a probe that came back empty).

### 2 — unknown is not unlimited (V.4)

`estimated` is `null` unless **both** a limit and a remaining were stated. `null` never enters
arithmetic: `ReservationLedger` refuses to reserve against `capacity: null`, and the refusal message
says so. There is no default, no sentinel and no "large enough" constant anywhere in the codebase.

### 3 — three quantities, never summed

`reported` (provider said), `estimated` (limit − reported, ours), `usage()` (what we counted) are
siblings. `interpretAllowance` returns `basedOn: 'reported'` to make explicit that a decision used the
provider's number rather than our arithmetic.

`usage()` returns `incompleteObservations` — the count of observations that reported no token counts.
A total with `incompleteObservations > 0` is a **lower bound**, and the field exists so a report
cannot present it as a total.

### 4 — reset honesty (V.14, V.15)

- A reset is stored only when the provider stated one. No window length is converted into a timestamp
  by the store.
- `resetConfirmed` is `true` only when an observation **after** the stated reset shows remaining
  **above** the pre-reset low point. Time passing proves nothing.
- `liveStatedReset` takes the most recent *stated* reset, not the latest observation's — a probe taken
  after the reset has no reason to restate it, and reading only the latest row made a confirmed reset
  permanently unconfirmable. (This was a real defect caught by the test suite, fixed in the code.)
- A stated reset older than four freshness windows stops being reported as live context.

### 5 — contradiction is recorded, never averaged (V.24)

Two observations for the same key+unit that disagree by more than 10 % of the stated limit, within one
freshness window, produce a `Contradiction` with both sides and the delta. `interpretAllowance` then
returns `unknown { reason: 'contradicted' }`. The 10 % tolerance is a stated judgement, exported as
`CONTRADICTION_TOLERANCE_RATIO`, because providers' counters lag and a 1-token drift is not a dispute.

## 3. Provider signals → classification

`ProviderSignals.ts` maps a documented provider response onto `ExhaustionKind`, and the mapping is a
table of documented signals rather than a stderr heuristic. Four conditions produce four recoveries:

| Signal (Anthropic, documented) | Kind | Retry class | Waiting helps |
|---|---|---|---|
| 429 + `retry-after` | `rate_limit` | `transient` | yes, for the stated seconds |
| 429 + `enforced_spend_limit_reached` | `spend_cap_reached` | `resource_exhausted` | yes, but only after the month boundary |
| **400** `invalid_request_error` | `spend_limit_founder_set` | `policy` | **no — the founder must change a setting** |
| 401 / 403 | `auth_invalid` | `authentication` | no |

This distinction came directly from reading `platform.claude.com/docs/en/api/rate-limits`. Without it,
a 429 without `retry-after` and a 429 with one are indistinguishable, and the router loops against the
founder's own budget.

## 4. Units and dimensions

`P04-AC-037` — incompatible units are not combined. Observations are bucketed by `key#unit`, so a
`requests` observation and a `tokens` observation of the same resource never share a snapshot. There
is no conversion between units: the product does not know how many tokens a request costs, and
inventing a ratio would fabricate the one number the policy layer most needs to be true.

`P04-AC-038` — multiple dimensions are represented by multiple buckets for one key, which is what
Anthropic's (RPM, ITPM, OTPM) and OpenAI's (RPM, RPD, TPM, TPD) documented shapes require.

## 5. Freshness and staleness

Default freshness is **15 minutes**, shorter than every documented window examined (minute-level for
RPM, day-level for RPD). A stale snapshot still reports its number, but `interpretAllowance` returns
`unknown { reason: 'stale' }` — except for exhaustion, where a stale **zero** remains an exhaustion.
That asymmetry is deliberate: a stale zero is still a zero we observed, and routing into it spends a
request on a resource we know was empty.

## 6. Requirement trace

`P04-AC-031`–`045`. Evidence: `ResourceObservation.test.ts` (18 tests),
`ProviderSignals.test.ts` (10 tests), `Counterfactual.test.ts` CF-8,
`phase04-demonstration.mjs` workloads D, J, N, Q.
