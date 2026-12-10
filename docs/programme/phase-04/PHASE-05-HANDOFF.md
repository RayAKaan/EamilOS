# Phase 04 → Phase 05 Handoff

**Directive:** EAMILOS-MD-004 `P04-AC-210`, `-212` · **Recorded:** 2026-12-10
**Phase 05 status: `AUTHORIZED`** by EAMILOS-MD-005 and Founder Decision 004. Read this with
`phase-05/MASTER-DIRECTIVE-005.md` and `phase-05/BASELINE-AND-INHERITED-WORK.md`.

**Closure addendum — Founder Decision 004 (2026-12-10).** Phase 04 accepted at **98 / 100**, qualified
development acceptance: **8.82 pp released, 0.18 pp retained** pending repair of `P04-AC-018`/`-151`.
The two FAILs are **not** converted. `P04-D-02` is **P1 and mandatory-first** in Phase 05 — CP-01
repairs the TUI path before any substantive continuity work. The standing F-02 deferral continues until
after Phase 12. Full record: `FOUNDER-DECISION-004.md`.

---

## 1. Repository state at handoff

| Item | Value |
|---|---|
| Branch | `engineering/phase-04-resource-intelligence` |
| Base | `b07ae70` (Phase 03 final candidate) |
| Final candidate | recorded in `COMMIT-AND-BRANCH-REGISTER.md` |
| `main` / `origin/main` | `0f1519a` / `8abf4da` — **unchanged, Phase 04 work was never merged into it** |
| Working tree | clean |
| Bundle | `eamilos-archive/eamilos-phase04-*.bundle`, verified by test-restore |
| Pushed / PR'd / reviewed / CI | **none** |

## 2. What Phase 04 added

Nine modules in `packages/cli/src/core/resources/`, plus one integration seam and one CLI command group.

| Module | Purpose |
|---|---|
| `ResourceIdentity.ts` | branded identities, registry, validation that refuses to load |
| `ResourceObservation.ts` | observation store, contradiction handling, injectable clock |
| `AvailabilityState.ts` | six orthogonal axes, transitions, mechanical gate |
| `ResourcePolicy.ts` | the six policies, precedence, revalidation |
| `EligibilityAndRanking.ts` | eligibility stages, deterministic ranking |
| `Reservations.ts` | pools, ledger, TTL, reconciliation |
| `Fallback.ts` | failure → recovery decision, §D.3 partial-work rule |
| `Waiting.ts` | reset knowledge, wait planning, probe-before-trust |
| `ResourceRouter.ts` | **the single routing authority (V.1)** |
| `ResourceStore.ts` | persistence, atomic writes, stale-owner guard |
| `ProviderSignals.ts` | documented provider exhaustion signals → classification |
| `execution/ResourceGate.ts` | the seam into `HarnessScheduler`, inert without a router |
| `commands/resources.ts` | `policies / set / status / why` |

## 3. What Phase 05 inherits

### Open defects (`DEFECT-REGISTER.md`)

| ID | Sev | Defect |
|---|---|---|
| **P04-D-02** | **P1** | TUI execution does not route through the resource authority. `P04-AC-018` and `-151` are **FAIL**. |
| P04-D-08 | P2 | Account-level `spendingLimitUsd` is not consulted by Budget Controlled; only the router-level control is. |
| P04-D-03 | P2 | `routeTask` failure history is length-only. |
| P04-D-06 | P2 | An unbound harness produces "no resource is bound" instead of naming the fix. |
| P04-D-05 | P3 | `AgentRegistry.getBestAgent` has no direct test. |
| P04-D-07 | P3 | `applyEvent` accepts an unused `clockNow` context. |

### Inherited from Phase 03, still open

- `CAT-04` — `deepseek-harness` blocked (two unrelated `dsh` packages).
- `CAT-03` (P2, aider), `CAT-05` (P2, no upstream for four entries).
- 23 catalog-only entries with no adapter.
- CP-07 and CP-08 remain partially complete; Phase 04 did **not** close them and must not be read as
  having done so.

### Carried allocation

Phase 03 earned 87/100; the unearned 13 % of a 9 % phase is **1.17 pp** of programme allocation,
still outstanding. Phase 04 does not absorb it.

## 4. Interfaces Phase 05 may rely on

These are stable and tested; Phase 05 may build on them without re-deriving them.

```ts
// The routing authority. Everything else supplies facts to it or consumes its answer.
router.route(request): RoutingDecision
router.confirmBeforeLaunch(decision): { valid, reason }
router.reserve(decision, opts) / router.release(reservation, consumed)
router.decideRecovery(input): FallbackDecision
router.observeAndApply(key, observation)
router.inspect(): { resource, displayName, status, blockers }[]

// Policies
POLICIES[id].evaluate(context): PolicyDecision
resolvePolicy(inUse[]): { effective, overridden, rationale }

// Observation
store.ingest(obs): IngestResult
store.snapshot(key, unit): AllowanceSnapshot
interpretAllowance(snapshot): AllowanceVerdict
```

**Do not** read resource state by recomputing it. `ResourceStateStore` is the loader; a second
computation is a second source of truth.

## 5. What Phase 05 must not assume

| Tempting assumption | Reality |
|---|---|
| "resource routing works, so the TUI is covered" | it is not. P9 is unrouted. |
| "the policies are proven against providers" | they are proven against fixtures. 0 real. |
| "quota numbers are real" | every figure is synthetic and labelled so. |
| "fallback was observed across providers" | it was not. |
| "the 6 selectable harnesses route correctly" | no harness was executed. |
| "Phase 03's CP-07/CP-08 can now be closed" | they cannot; nothing in Phase 04 closes them. |

## 6. Recommended Phase 05 order, if authorised

Recorded as a recommendation, not a plan:

1. **P04-D-02** (TUI routing) — the only P1 Phase 04 leaves open, and the only requirement FAIL that is
   a straightforward implementation gap.
2. **P04-D-08** (duplicate spending ceilings) — a schema decision that will get harder to change.
3. Complete CP-07/CP-08 of Phase 03, which would release the 1.17 pp.
4. Begin Phase 05 scope as the founder defines it.

**Phase 05 has not been started. No Phase 05 document exists in this repository.**
