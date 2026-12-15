# Phase 03 → Phase 04 Handoff

**Directive:** EAMILOS-MD-003 §W, §AC.13.
**Required starting commit:** the Phase 03 final candidate (see `COMMIT-AND-BRANCH-REGISTER.md`).
**Phase 04 not begun.**

---

## 1. What Phase 04 receives

### The canonical interfaces

| Interface | Module | Phase 04 may rely on |
|---|---|---|
| Adapter contract | `core/execution/UniversalAdapterContract.ts` | `AdapterCapabilities` (25 keys × support × evidence), `ReadinessDimensions` (11), `Observation` (15 kinds), `Invocation` (argv array) |
| Capability declarations | `core/agents/universal/HarnessCapabilities.ts` | Per-harness claims with `verifiedAgainst` source URLs |
| Readiness derivation | `deriveReadiness()` | Evaluated reasons as stable codes, never one boolean |
| Error taxonomy | `core/execution/errorTaxonomy.ts` | 25 categories, 8 retry classes, `ResourceObservation` |
| Discovery | `core/agents/universal/DiscoveryResolver.ts` | Resolution + identity + failure states |
| Configuration | `core/agents/universal/HarnessConfiguration.ts` | Precedence resolution, mandatory policy narrowing |

### Resource observation contract (W.5)

`ResourceObservationSchema` already carries **source, timestamp, scope, harness, provider, confidence
(`reliability`), retryAfterMs, resetAt**. Fields that are unknown are **absent**, not defaulted — a
fabricated reset time would make Phase 04 schedule work against a quota that does not exist.

### Resource identity (W.2)

Present: harness id, provider (where documented), model (where documented), authentication mode.
**Deliberately absent:** account references. No account identifier is collected or persisted, and no
credential is stored anywhere.

## 2. What Phase 04 must NOT assume

| Assumption | Reality |
|---|---|
| "35 harnesses are available" | **6** have a documented invocation. 23 are `CATALOG_ONLY`. |
| Provider is known for every harness | Only where documentation states it. `providerSelection` is `unknown` on 4 of 6. |
| Quota is observable | **No** harness exposes remaining allowance or a reset time through any interface Phase 03 verified. `remainingAllowance` and `resetAt` will be absent in practice. |
| A 429 means the allowance is gone | False. It is `short_term_throttle` / `transient` and is never auto-retried. |
| Authentication state is knowable | `inspection_unsupported` on most harnesses. Installation is not authentication. |

## 3. Existing routing and resource machinery — current state (W.6)

| Component | State | Phase 04 action |
|---|---|---|
| `CandidateSelector` | Exists; selects on capability/availability | Extend with resource evidence |
| `HarnessCompetition` | Exists (differential) | Not a resource router |
| `CrossHarnessDelegator` | Exists (differential) | Phase 05's concern, not 04 |
| `ExceptionOracle` | P1 defect from Phase 01, unfixed | **Blocking for trustworthy routing** |
| Quota manager | **None exists** | Phase 04 must build it |
| Rate-limit handler | **None** — only the classifier in `errorTaxonomy.ts` | Phase 04 must build it |
| Fallback logic | `FailurePolicy` exists | Extend, do not replace |

## 4. Known billing uncertainties (W.4, §T.9)

- **Free to install ≠ free to execute.** Every harness here is free to install; none has a verified
  statement about execution cost.
- **Claude Code** — subscription access and API-key billing are *not* interchangeable, and the
  documentation says so. EamilOS must not treat them as one pool.
- **Codex** — reuses saved CLI auth by default; `CODEX_API_KEY` is per-invocation billing.
- **Gemini** — Gemini API key, Vertex AI and ADC are three different billing paths.
- **OpenCode** — the provider is encoded in the model id; OpenCode itself does not determine billing.
- **Goose** — 15+ providers; provider determines billing entirely.
- **Aider** — provider from `--model` / environment.

## 5. Shared allowance risk

Multiple harnesses may draw on the **same** provider account (e.g. Claude Code and any Anthropic-keyed
tool). Phase 04 must not treat per-harness allowance as independent. Phase 03 exposes no account
identity, so Phase 04 cannot yet detect this — **it is a known gap, recorded rather than papered over.**

## 6. Recommended implementation order

1. Resolve `P03-AC-080` (which `dsh`) and implement custom harness registration (CP-08 remainder).
2. Build the declarative adapter so the 23 `CATALOG_ONLY` entries become reachable.
3. Build the quota/rate-limit manager on top of `ResourceObservation`.
4. Extend `CandidateSelector` with resource evidence and billing class.
5. Fix `ExceptionOracle` before routing depends on it.
6. Only then implement free-tier optimisation.

## 7. What Phase 04 inherits as unfinished

- 23 `CATALOG_ONLY` entries
- `deepseek-harness` BLOCKED
- Custom harness registration not implemented
- Declarative adapter not implemented
- TUI path unexercised
- Capability/risk/decision registers not updated
- Zero real-harness verification (founder-deferred to after Phase 12)
