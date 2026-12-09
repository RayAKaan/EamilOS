# RESOURCE ROUTING AND FREE-TIER SPECIFICATION

**Directive:** EAMILOS-MD-000 · §F.1, §G
**Status:** Specification for Phase 04. **No implementation exists yet.**
**Baseline:** `8abf4da` · **Currency:** 2026-12-10

---

## 0. Current state (measured, not estimated)

| Element | Present? | Evidence |
|---|---|---|
| Resource identity | **No** | `HarnessAvailability.quotaAvailable?: boolean` is the whole model (`core/execution/types.ts:41`) |
| Provider ↔ quota pool | **No** | `provider: string` free text only |
| Billing classification | **No** | only USD arithmetic (`budget.ts`, `BudgetGuard`) |
| Usage observation | **No** | — |
| Quota observation | **No** | — |
| Reset observation | **No** | — |
| Rate-limit detection | Partial | `ExecutionFailure.RATE_LIMIT` + message regex in `AgentErrorClassifier.ts:22` |
| Cooldown | Enum value only | `HarnessStatus.COOLDOWN`, never driven |
| Free Only policy | **No** | no such config key or gate |
| Ranking by resource | **No** | `CandidateSelector` ranks by capability only |
| Routing rationale persisted | Partial | `ExecutionCandidate.reasons[]` computed, not stored |
| Fallback on exhaustion | Partial | `FailurePolicy` maps the failure; never triggered by observation |

**Therefore Phase 04 is a build.** It is not a repair of a partial system; it is the construction of a
subsystem whose *seams already exist* (`HarnessAvailability`, `HarnessStatus`, `HarnessDescriptor.limits`,
`ExecutionFailure`) and are currently unpopulated.

---

## 1. Resource model (normative)

### 1.1 Identity

```
ResourceIdentity = {
  harnessId      : string          // 'claude-code'
  providerId     : string          // 'anthropic'   ← the billing/permission entity
  accountId      : string | null   // 'work' | 'personal' | null when unobservable
  modelId        : string | null   // 'claude-sonnet-…' | null when provider-defaulted
  quotaPoolId    : string          // derived: providerId + accountId (+ plan)
}
```

Rules:
- **Two harnesses with the same `quotaPoolId` are one pool**, not two resources (§F.1, §G.7).
- `accountId` is `null` when EamilOS cannot observe it. `null` must **not** be treated as "unlimited"
  or as a distinct account.
- The resource graph is `harness → provider → account → pool`, many-to-one at every hop.

### 1.2 Classification (closed set — §G.3)

| Class | Meaning | Free-Only eligible |
|---|---|---|
| `FREE_ALLOWANCE` | Provider grants usage at no charge under stated terms | ✔ |
| `SUBSCRIPTION_INCLUDED` | Covered by a plan the user already pays for | ✘ (separate mode) |
| `METERED_AUTHORISED` | User explicitly authorised spend, with an enforceable cap | ✘ |
| `METERED_UNENFORCEABLE` | Metered, but provider exposes no enforceable cap | ✘ **and excluded from Budget mode** (§B.4) |
| `LOCAL` | Runs on user hardware. No per-token charge, but real compute/electricity cost (§G.3) | ✔ if user opts in |
| `UNKNOWN` | Cannot be classified | ✘ |
| `UNAVAILABLE` | Known unusable right now | ✘ |

`UNKNOWN` **fails closed**. This is the single most important rule in this document: the failure mode
we must design against is *"it looked free, so we ran it, and it billed the user"*.

### 1.3 Observation record

```
ResourceObservation = {
  poolId, observedAt,
  kind: 'usage' | 'quota' | 'rate_limit' | 'reset' | 'auth' | 'health',
  value: number | null,              // null = observed-but-unknown, never 0
  unit: 'tokens' | 'requests' | 'usd' | 'seconds' | null,
  windowStart?, windowEnd?,
  source: 'provider_api' | 'cli_output' | 'error_text' | 'user_declared' | 'derived',
  confidence: number,                // 0..1
  raw?: string                       // redacted provider evidence
}
```

Rules (§G.2):
- Never substitute `0`, `Infinity`, or an estimate for unknown.
- Every derived value (e.g. predicted reset) carries `source: 'derived'` and its confidence.
- Reset times are **estimates** and must be labelled as such in every UI (§G.5).
- Observations are append-only; current availability is a projection, not a mutation.

### 1.4 Availability states (§G.5)

```
AVAILABLE · LIMITED · RATE_LIMITED · EXHAUSTED · RESET_PENDING ·
AUTHENTICATION_REQUIRED · TEMPORARILY_UNAVAILABLE · UNKNOWN · DISABLED
```

Two axes must not be collapsed: **observed** (provider told us) vs **predicted** (we inferred).
UI and routing rationale record which.

---

## 2. Routing pipeline (normative order — §G.6)

Constraints precede ranking. A rank-1 harness that violates policy is never selected.

```
 1. Task requirements        capabilities, context need, tools, mode
 2. Enabled harnesses        user allow-list (not "installed")
 3. Capability filter        verified capabilities only, not declared ones
 4. Availability filter      drop DISABLED / UNAVAILABLE / AUTH_REQUIRED
 5. Billing policy gate      Free Only / subscription / budget  ← HARD
 6. Permission & approval    destructive ops, path scope, network
 7. Concurrency & resources  per-harness caps, pool shared caps, workspace availability
 8. Context fit              does the checkpoint fit the harness's context budget
 9. Rank                     see §3
10. Select + RESERVE         reserve budget/pool at reservation time, not mid-run
11. Record rationale         persisted evidence, not a log line
12. Execute via the runtime  single authoritative lifecycle
13. Observe outcome          usage/quota/errors → new ResourceObservations
14. Re-assess & reroute      on exhaustion, rate limit, or material change
```

**Gap vs today:** steps 5, 7, 8, 10, 11, 13, 14 do not exist. Step 3 uses *declared* capabilities.

---

## 3. Ranking (advisory, over mandatory constraints)

Transparent weighted score; weights configurable; default proposal:

| Factor | Default weight | Source |
|---|---|---|
| Capability suitability (verified) | 0.30 | capability conformance evidence |
| Availability | 0.20 | latest observations |
| Remaining allowance (normalised, unknown-low) | 0.15 | observations |
| Historical success rate for this class of task | 0.12 | execution history |
| Expected latency | 0.08 | history |
| Context-transfer cost (checkpoint size fit) | 0.07 | checkpoint |
| User preference | 0.05 | config |
| Expected monetary cost (0 if free) | 0.03 | classification |

Rules:
- Factors with no data are **dropped and weights renormalised** — never defaulted to a middle value
  (that fabricates confidence).
- Model reputation is **not** a suitability signal (§G.7).
- The chosen score, all component scores, and the rejected candidates are persisted with the attempt.

---

## 4. Exhaustion and fallback (normative — §G.8)

```
observe exhaustion (provider evidence, not a guess)
  → settle current attempt safely (checkpoint; do not corrupt workspace)
  → classify: EXHAUSTED vs RATE_LIMITED (different reset horizons, different retry policy)
  → update pool state + append observation
  → identify alternatives passing steps 2–8
  → if found: new attempt with a portable checkpoint (Phase 05)
  → else: WAITING_FOR_RESOURCE or BLOCKED_REQUIRES_HUMAN, with the reason and the earliest
          estimated reset
```

Prohibited:
- Aggressive polling of provider quota endpoints (backoff with jitter; respect `Retry-After`).
- Silently switching a Free-Only mission to a metered resource.
- Reporting an exhausted mission as `FAILED` when it is actually `WAITING`.
- Retrying against a pool known to be exhausted.

---

## 5. Free Only mode — the hard contract (§G.4)

Free Only **must**:

1. Exclude `METERED_AUTHORISED`, `METERED_UNENFORCEABLE`, `SUBSCRIPTION_INCLUDED`, `UNKNOWN`, `UNAVAILABLE`.
2. Exclude any resource whose billing behaviour cannot be shown to satisfy the policy.
3. Respect provider terms: **no account creation, no identity rotation, no restriction circumvention.**
4. Prevent automatic paid fallback under any failure, including exhaustion, timeout, or "just one more try".
5. Preserve work and enter a waiting state when nothing eligible remains.
6. Surface uncertainty: if a resource is `UNKNOWN`-billing, say so and stop — do not guess.
7. Record every routing decision with the policy that produced it.
8. Require **explicit user authorisation** to change billing policy mid-mission. Silently relaxing
   Free Only is a critical defect, not a convenience.

**Acceptance probe for Free Only (used in Phase 04 and again in Phase 11):** configure a harness whose
billing is `UNKNOWN`; run a Free-Only mission; assert zero attempts reach it, and assert the run ends
in a waiting state with an explanatory, actionable message.

---

## 6. Shared-pool correctness (§F.1, §G.7)

Scenario that must be tested:

> `claude-code` and `aider` both use the user's single Anthropic account.
> Free-Only is off; the user has a monthly allowance near exhaustion.

Required behaviour: consuming 60 % of the pool through `aider` must reduce `claude-code`'s reported
remaining allowance by the same 60 %. Two harnesses must never be shown as two independent budgets.

This requires the `quotaPoolId` join above. Without it, every multi-harness installation will
overspend.

---

## 7. Unknown-quota discipline (§G.2, §S.2 Scenario 24)

| Situation | Correct | Wrong |
|---|---|---|
| Provider emits no quota info | `unknown` + confidence 0, route on other factors, tell the user | "unlimited" |
| Provider emits `Retry-After: 900` | `RESET_PENDING` + estimate 900 s, `source: error_text` | "rate limited, retrying in 5 min" as fact |
| Reset time inferred from a daily window | `source: derived`, confidence ~0.6, labelled "estimated" | presented as a schedule |
| User declares a budget in config | `source: user_declared` | treated as provider truth |

---

## 8. Data model additions (Phase 04)

New persistence namespace: `.eamilos/resources/`

```
pools.json                 # poolId → providerId, accountId, billingClass, policy
observations/<pool>.jsonl  # append-only ResourceObservation stream
accounts.json              # accountId → redacted label, never a secret
```

Extend (do not replace) `HarnessAvailability`:

```ts
quotaAvailable?: boolean          // keep
poolId?: string                   // NEW
billingClass?: BillingClass       // NEW
availabilityState?: AvailabilityState  // NEW (replaces the flat status enum's overloaded use)
lastObservationAt?: string        // NEW
```

Migration: all four are optional, so Phases 01–03 continue to compile and run unchanged.

---

## 9. What Phase 04 must NOT do

- Must not invent token allowances for any provider (§D.8, §G.1).
- Must not scrape provider dashboards in violation of terms.
- Must not create or rotate accounts to obtain more free usage (§G.4).
- Must not claim a reset time it did not observe or clearly derive.
- Must not require the resource engine for basic direct execution (it must degrade to `UNKNOWN`
  and let the user run their chosen harness explicitly).

That last point matters: **the resource engine is a router, not a gatekeeper.** A user who says
"run Claude Code, now" must always be able to do so, with the system telling them what it knows and
what it doesn't.
