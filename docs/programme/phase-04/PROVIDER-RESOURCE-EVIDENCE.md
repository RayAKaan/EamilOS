# Phase 04 — Provider Resource Evidence

**Directive:** EAMILOS-MD-004 §H.6, `P04-AC-030`, `P04-AC-199`
**Recorded:** 2026-12-10 · **Accessed:** 2026-12-10

---

## 1. What this document is, and is not

MD-004 §H.6 requires the official documentation for each provider's usage, rate-limit, subscription,
free-tier, billing and error behaviour to be examined, **recording explicitly whether each exposes
programmatic quota information**.

This document is that record. It is **documentation reading only**. No provider was contacted, no
account authenticated, no credential used, no request sent, no allowance consumed. Every claim below
is attributable to a public documentation page, quoted or paraphrased with its URL.

**None of this is verification of provider behaviour.** It establishes what providers *say*, which is
the only thing an engineering environment without authenticated accounts can establish under F-02.

---

## 2. Findings, tier one — documentation-verified

### 2.1 Anthropic / Claude API

**Source:** `platform.claude.com/docs/en/api/rate-limits` (accessed 2026-12-10).

| Question | Documented answer |
|---|---|
| Limit dimensions | RPM, ITPM (input tokens/min), OTPM (output tokens/min), per **model class** |
| Scope | **organisation level**; also workspace-level configurable limits |
| Observability | documented **Console pages only** (`platform.claude.com/spending/rate-limits`, `/spending/spend-limits`, `/spending/api-usage`); **no documented remaining-quota response header** |
| Exhaustion signal | HTTP **429**, `error.type: rate_limit_error`, `retry-after` header **when present** |
| Reset semantics | **token bucket** — capacity "continuously replenished", explicitly **"rather than being reset at fixed intervals"** |
| Spend cap reached | 429 with `error.details.error_code: enforced_spend_limit_reached` and **no `retry-after`**; usage pauses until **00:00 UTC on the first of the next month** |
| Founder-set spend limit reached | **HTTP 400** `invalid_request_error`, message begins "You have reached your specified API usage limits" |
| Cache accounting | cached read tokens **do not** count toward ITPM; cache-write tokens **do** |

### 2.2 OpenAI API

**Source:** `developers.openai.com/api/docs/guides/rate-limits` (accessed 2026-12-10).

| Question | Documented answer |
|---|---|
| Limit dimensions | RPM, RPD, TPM, TPD, IPM, audio-minutes |
| Scope | **organisation and project level**, explicitly **not user level** |
| Observability | **response headers**: `x-ratelimit-limit-requests`, `x-ratelimit-limit-tokens`, `x-ratelimit-remaining-requests`, `x-ratelimit-remaining-tokens`, `x-ratelimit-reset-requests`, `x-ratelimit-reset-tokens`, `retry-after` |
| Free tier | **exists**: "Free — $100 / month" usage limit, subject to allowed geography |
| Shared limits | some model families have a **"shared limit"** — one allowance across several models |
| Spend controls | spend **alert** (notification, traffic continues) vs **hard spend limit** (affected requests return **429**) |
| Long-context models | a **separate** rate limit for long-context requests |

### 2.3 Google Gemini API

**Source:** `ai.google.dev/gemini-api/docs/rate-limits` (accessed 2026-12-10; served as `aistudio.google.com/docs/rate-limits`).

| Question | Documented answer |
|---|---|
| Limit dimensions | RPM, TPM (input), RPD; IPM and TPD for some models |
| Scope | **per project, not per API key** |
| Observability | **AI Studio rate-limit page only** (`aistudio.google.com/rate-limit`); no documented remaining-quota header |
| Reset semantics | RPD **reset at midnight Pacific time** — a documented fixed boundary, unlike Anthropic's bucket |
| Free tier | **exists**: "Free" usage tier with its own limits; some models "Not supported" on Free |
| Spend-based rate limit | per-10-minute window by tier: Free **N/A**, Tier 1 **$10**, Tier 2/3 **$200** |
| Exhaustion signal | **429 `RESOURCE_EXHAUSTED`** |
| Explicit caveat | **"Specified rate limits are not guaranteed and actual capacity may vary."** |

---

## 3. What these three sources change in the implementation

Reading them was not a formality; four findings contradict the obvious design.

### 3.1 A reset time is not a fixed point for every provider

Anthropic documents a **token bucket** that is "continuously replenished … rather than being reset at
fixed intervals". Gemini documents an RPD that "resets at midnight Pacific time". A model that stores
`resetAt` as a single timestamp and waits for it is **wrong for Anthropic** and right for Gemini.

Implementation consequence: `deriveResetKnowledge` records `kind: 'provider_stated' | 'window_derived'
| 'unknown'` and never converts a bucket replenishment into a timestamp. For a bucket provider the
honest answer is `retryAfterMs` (which Anthropic does send on rate limits) and, failing that, `unknown`.

### 3.2 Exhaustion is not one condition — it is four, with different signals

Three separate conditions produce "you cannot spend right now", and they are distinguishable:

| Condition | Anthropic signal | Correct response |
|---|---|---|
| rate limit | 429 + `retry-after` | wait `retryAfter`, then retry |
| monthly spend cap | 429 + `enforced_spend_limit_reached`, **no** `retry-after` | wait until month boundary, or change resource |
| founder-set spend limit | **400** `invalid_request_error` | **not retryable — cannot be fixed by waiting** |
| provider capacity | 429 (generic) | wait, or fall back |

An implementation that treats every 429 as "wait and retry" retries the founder's own spend limit
forever. `classifyFailure` maps 400-spend-limit to `policy` (stop), and 429-spend-cap to
`resource_exhausted` with a month-boundary reset. This distinction did not exist in Phase 03's
taxonomy; it was added because the Anthropic documentation states it explicitly.

### 3.3 Shared limits exist *within* a provider, not only across harnesses

OpenAI documents "shared limits" where several models draw on one allowance. This is the V.10
double-counting problem occurring **inside a single provider**, with no harness boundary at all. A
pool model keyed only on (provider, account) and ignoring the model dimension would miss it.

Implementation consequence: pool membership is by **resource key**, which includes the model, so a
shared-model allowance and a shared-harness allowance are the same mechanism.

### 3.4 Only one of three providers exposes remaining quota to a client

- OpenAI: **yes**, documented response headers with remaining requests and tokens.
- Anthropic: **no documented header**; Console pages only.
- Gemini: **no documented header**; AI Studio page only.

So for two of three providers the observation store will hold `reported: null` for most of its life,
and the policy layer must behave sensibly on that basis — which is exactly why
`Subscription Included` is the one policy that permits an unobserved allowance and `Free Only` is not.
A design that assumed a usage endpoint would have been unimplementable against the two providers that
do not document one.

---

## 4. Tier two — documentation claims not independently verified

Every row below is a **documented claim**, not something this phase executed.

| Provider | Claim | Why not verified |
|---|---|---|
| Anthropic | tier-based RPM/ITPM/OTPM tables | Console shows live tier; requires an authenticated account |
| Anthropic | token-bucket replenishment behaviour | requires real requests |
| OpenAI | header values and formats | requires an API key and a real request |
| OpenAI | "$100/month" free-tier limit | requires a free-tier organisation |
| Gemini | midnight-Pacific RPD reset | requires a project to observe |
| Gemini | 429 `RESOURCE_EXHAUSTED` body | requires a real exhausted project |
| All | that the documented limits are the limits one's own account has | requires the account |

## 5. Tier three — providers with no consulted documentation in this phase

`P04-AC-199` requires the limitation be stated rather than glossed.

| Provider | Status | Consequence |
|---|---|---|
| OpenCode Zen | **no rate-limit/quota documentation consulted** | billing class `unknown` until the founder supplies evidence; **Free Only will refuse it** |
| DeepSeek (`dsh`) | **BLOCKED** — two unrelated `dsh` packages, no documented one-shot invocation (CAT-04) | cannot be routed |
| Block Goose | no quota documentation consulted | `unknown` |
| aider + its supported providers | inherits the upstream provider's terms; no separate allowance | treated as a *harness* over an upstream resource |
| Anthropic/OpenAI-compatible local proxies (Ollama, LM Studio) | local; no provider allowance | `local` class, no quota to observe |

**A registry entry with no evidence is not a registry entry with a guess.** These resources are
`unknown`, and Free Only refuses them. That is the designed behaviour, and the demonstration
workload C exercises it.

---

## 6. What a real-environment phase must establish

Recorded here so Phase 12 does not have to rediscover the questions:

1. Do Anthropic's Console usage pages expose anything a script may read, and under what terms?
2. Does the `enforced_spend_limit_reached` code appear on all 429 spend-cap responses or only Messages?
3. Does OpenAI's `x-ratelimit-remaining-tokens` reflect the *shared* limit for shared-model families?
4. Is Gemini's midnight-Pacific boundary stable across projects and regions?
5. For each of the 35 catalog harnesses: does it expose any quota information at all, and does it
   surface the upstream 429 verbatim or humanise it?
6. Does any harness rotate accounts or otherwise evade a limit (which §C.3 forbids and which the
   product must not enable)?

None of these can be answered in the engineering environment. All are recorded rather than assumed.

---

## 7. Requirement trace

`P04-AC-030` provenance on provider metadata · `P04-AC-199` external-verification limitations recorded
accurately · `P04-AC-040` unknown quota represented · `P04-AC-043` unknown reset represented ·
`P04-AC-051` confirmed exhaustion represented · `P04-AC-199` **no claim of real verification**.

Evidence: this document; `ResourceObservation.test.ts` (18 tests); `phase04-demonstration.mjs`
workloads C, D, J.
