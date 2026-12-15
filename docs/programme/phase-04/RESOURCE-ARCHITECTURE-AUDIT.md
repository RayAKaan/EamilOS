# Phase 04 — Resource Architecture Audit

**Directive:** EAMILOS-MD-004 §E (CP-02), §F.
**Requirements:** P04-AC-011 … P04-AC-020 (§W.2).
**Audited at:** `7097d79` + CP-01 corrections · **Date:** 2026-12-10.

**Audit basis:** source inspection of `packages/cli/src` and the built `dist/`. Nothing in this
document was inferred from filenames; every claim names the file and symbol.

---

## 1. Executive finding

**There are four independent places where "which harness should run this" is decided, and none of
them knows what a resource is.** Phase 04 must establish one authority, and it must do so without
deleting the three that exist, because each is load-bearing for a different entry point.

The most consequential finding is not the missing resource manager — it is that **the path a TUI
user actually takes is the one with the least policy enforcement.** Three of the four authorities
were already tested in Phases 01–03. The fourth, reached from the interactive surface, has never
had a resource or billing concept anywhere in its execution path, and Phase 03 recorded that the
TUI execution boundary was never exercised (inherited gap I-05).

| # | Authority | Entry point | Selection basis | Knows about resources? |
|---|---|---|---|---|
| A1 | `AgentRegistry.getAvailableAgents` + `getBestAgent` | `SessionOrchestrator`, `AgentFactory.createBestAdapter` | `status === 'available'`, `priority` ascending, `preferredAgent` | ❌ nothing |
| A2 | `routeTask` (`core/routing/AgentRouter.ts`) | `SessionOrchestrator` line 192 | role preference tables, `priority`, `recentFailures` counts | ❌ nothing |
| A3 | `CandidateSelector.rank` (`core/execution/`) | `HarnessScheduler` line 78 | capability match score, then harnessId lexicographic | ❌ nothing (but extensible) |
| A4 | `UniversalAgentPlatform.scheduler` | `UniversalAgentAdapter.run` | `preferredAgentId`, `strictAgentId` | ❌ nothing |

**A1 → A2 is a chain, not a duplicate**: the orchestrator asks the registry for the available set,
then routes within it. **A3 and A4 are parallel** to that chain and are reached from a different
public surface (mission/loop dispatch).

---

## 2. The four authorities, in detail

### A1 — `AgentRegistry.getAvailableAgents` (`core/agents/AgentRegistry.ts:144`)

```ts
getAvailableAgents(mode?: AgentMode): RegisteredAgent[] {
  const available = Array.from(this.agents.values()).filter(a => a.status === 'available');
  ...
}
```

`priority` is a static integer from the agent definition. It is not configurable per task, is not
derived from any observation, and cannot express "this harness is cheaper", "this account has
allowance left" or "this one is rate-limited until 14:20". **Availability here means only
`installed && authenticated && executable`** — Phase 04's `P04-AC-047/048/049` require installation,
authentication and **billing eligibility** to remain distinct states. They are currently one boolean.

`getBestAgent` (line 162) sorts by `priority` and returns the first, honouring `preferId`. This is
a *selection authority* with a one-line body and no test of its own beyond indirect coverage.

### A2 — `routeTask` (`core/routing/AgentRouter.ts:107`)

Plans subtasks → assigns a primary plus fallback chain per subtask. Scoring in
`selectAgentsForSubtask` (line 55) starts from `ROLE_AGENT_PREFERENCE`, then adjusts on
`supportedModes`, `priority`, and failure history. Two properties matter for Phase 04:

- It is **per-subtask**, whereas resource policy in MD-004 is per-resource. Routing the same mission
  across three subtasks to three different accounts is exactly the shared-pool double-counting
  `V.10` forbids, and `routeTask` has no way to see it because each call is independent.
- `recentFailures` is a `Record<string, string[]>` — **length only**. It cannot distinguish a rate
  limit (wait) from a quota exhaustion (do not retry) from a crash (retry). `getFailureRecoveryDecision`
  in `FailurePolicy.ts` can, but `AgentRouter` does not use it.

### A3 — `CandidateSelector` (`core/execution/CandidateSelector.ts`)

The best starting point. It already produces a **deterministic total order** with an explicit
tie-break on `harnessId`, which is precisely what `P04-AC` requires for reproducible ranking without
an external model (`V.27`). It ranks on capability satisfaction only.

**This is the authority to extend, not replace.** Its `evaluate()` already returns `reasons: string[]`,
which is the natural home for policy-decision evidence (`P04-AC-075`).

### A4 — `UniversalAgentPlatform.scheduler`

Reached only from `UniversalAgentAdapter.run`. Honours `preferredAgentId` / `strictAgentId`. No
selection logic of its own beyond that; it is a dispatch surface, not a ranking authority.

---

## 3. Duplicate invocation sources → resolved in CP-01

| Source | Status |
|---|---|
| `UNIVERSAL_AGENT_CATALOG[].runArgs` → `createLaunchContract()` | ✅ **authoritative** (documentation-verified, 24 `verifiedAgainst` strings) |
| `CLI_AGENT_DEFINITIONS[].runArgs` ("CLI_AGENT_DEFINITIONS" table) | ✅ **removed** (CP-01) — had drifted on `codex-cli` |

The drift was concrete, not theoretical: the legacy table launched `codex-cli` as
`exec --prompt <prompt>`, while the audited catalog uses the positional form. See
`InvocationAuthority.ts` and `P04-AC-016`.

---

## 4. Existing resource-adjacent machinery (what exists, honestly)

`P04-AC-012` asks for existing resource-management mechanisms. Here is everything found, none of
which is a resource manager:

| Mechanism | File | What it actually does | Why it is not resource management |
|---|---|---|---|
| `classifyFailure` / 25 categories | `core/execution/errorTaxonomy.ts` | Classifies a failure into a category with a retry class | Classifies events, holds no state, knows no allowance |
| `ResourceObservationSchema` | `core/execution/errorTaxonomy.ts` | Schema for an observation a provider *may* report | **The seam.** No producer exists; no store consumes it |
| `AgentErrorClassifier` | `core/agents/AgentErrorClassifier.ts` | Detects rate-limit/quota strings in error text | String matching → a *hint*, never a quota figure |
| `ErrorHumanizer`, `ErrorClassifier` | `core/*` | Present failure text to users | Presentation only |
| `ControlManager` | `core/control/` | Execution control state | Keyword hit only; not allowances |
| `getFailureRecoveryDecision` | `core/execution/FailurePolicy.ts` | Retry/fallback/wait/park decision from a `HarnessExecutionResult` | Decision exists, **but no resource state feeds it and nothing tracks what it decided** |
| `ParallelExecutor` | `core/execution/ParallelExecutor.ts` | Concurrency + dependency ordering | Concurrency, not allowance. Two parallel tasks can hit one account |
| `core/del/*`, `DistributedCommsGround`, `GraphAdaptationEngine` | — | Multi-agent/graph dispatch | Keyword hits only |

**Verdict for `P04-AC-012`:** there is **no** quota manager, no allowance ledger, no account
identity, no reset tracking, and no reservation system. `ResourceObservationSchema` is a type
without a producer or a consumer.

**This is the central honesty point of the audit.** A type that describes a quota observation is not
a quota observation. Phase 04 must build the producer, the store and the consumer, and must not
report the schema's existence as progress toward quota awareness.

---

## 5. Selection paths in scope (§G.4) — traced

Ten paths were required. Each is marked with where control actually flows.

| # | Path | Reachable from | Authority used | Resource-aware |
|---|---|---|---|---|
| P1 | `eamilos run <task>` | CLI `commands/run.ts` → `DirectExecution` | A3 (`HarnessScheduler`) | ❌ |
| P2 | `eamilos run --plan` | same, plan branch | A3 | ❌ |
| P3 | Mission dispatch | `MissionTaskDispatcher` → `HarnessScheduler` | A3 | ❌ |
| P4 | Autonomous loop | `AutonomousLoopFactory` → `HarnessScheduler` | A3 | ❌ |
| P5 | Intelligence | `IntelligenceFactory` → `HarnessScheduler` | A3 | ❌ |
| P6 | Session orchestrator (single) | TUI / programmatic → `SessionOrchestrator` | A1 → A2 | ❌ |
| P7 | Session orchestrator (fallback) | `SessionOrchestrator.findFallbackAgent` | A1 (re-queried) | ❌ |
| P8 | Session orchestrator (swarm) | `SessionOrchestrator` swarm branch | A2 per subtask | ❌ |
| P9 | TUI interactive execution | `src/tui/services/sessionBridge.ts` → `SessionOrchestrator` | A1 → A2 | ❌ |
| P10 | Universal agent platform | `UniversalAgentAdapter.run` → platform scheduler | A4 | ❌ |

**P9 is the gap Phase 03 flagged and never closed.** It is the only path reachable by a human
typing at a terminal, and it is the least instrumented.

---

## 6. The authoritative boundary (P04-AC-014, -015, -019)

**Decision (internal, not escalated — §Z.1):** the authoritative routing boundary is
**`core/execution/CandidateSelector`, extended**, not a new parallel module.

Rationale, in order of weight:

1. It already satisfies the determinism requirement and has a total order with a stable tie-break.
2. It already carries `reasons[]`, which becomes policy evidence without changing the shape.
3. It has **no callers outside `HarnessScheduler`**, so extending it cannot silently change
   behaviour on the other eight paths. A new module would have to be wired into all ten.
4. Creating a fifth authority called "ResourceRouter" would be repeating the exact defect this
   audit reports.

**Authority rule (V.1 candidate, enforced by test):** no code outside `core/execution` may decide
which harness runs. Any path that needs a selection must obtain it from the resource router.
Enforcement is structural (a test that greps for direct `getBestAgent`/`routeTask` use outside a
named allowlist), not by convention.

### Reconciliation plan for A1, A2, A4

| Authority | Phase 04 treatment | Reason |
|---|---|---|
| A1 `AgentRegistry` | **Retained as a discovery surface.** Its `status === 'available'` becomes an *input* to eligibility, not the decision. | It answers "is it installed/authenticated", which is genuinely orthogonal |
| A2 `routeTask` | **Retained for subtask decomposition, stripped of primary-agent choice.** The plan it produces is still needed; the *selection* moves behind the router. | Role preferences describe work shape, not resource cost |
| A3 `CandidateSelector` | **Extended into the resource router.** | See above |
| A4 platform scheduler | **Retained as dispatch.** Receives a decided harness, does not choose one. | It is a transport |

This preserves existing execution authority (`P04-AC-019`) and the catalog backlog (`P04-AC-020`).

---

## 7. What CP-02 does *not* claim

- Not one of the ten paths was executed against a real harness (§C.1). The traces above are
  **static source reads**, verified by import graph and call sites.
- TUI path P9 remains **unexercised** as of this document. It is closed in CP-12 by routing through
  the same authority and exercising it with a controlled fixture. Until then `P04-AC-018` is
  **not** satisfied.
- No performance claim is made here. `PERFORMANCE-BASELINE.md` is separate (`P04-AC` in §W.14).

---

## 8. Findings carried into the defect register

| ID | Severity | Finding |
|---|---|---|
| P04-D-01 | P1 | `codex-cli` launch argv drifted between two tables — **repaired CP-01** |
| P04-D-02 | P1 | TUI path (P9) selects harnesses with no resource or billing concept — **open, CP-12** |
| P04-D-03 | P2 | `routeTask` failure history is length-only; cannot distinguish wait from exhaust — **open, CP-07** |
| P04-D-04 | P2 | `ResourceObservationSchema` has no producer — **open, CP-04** |
| P04-D-05 | P3 | `AgentRegistry.getBestAgent` has no direct test — **open, CP-02** |
