# Phase 04 — Runtime Integration Report

**Directive:** EAMILOS-MD-004 §W.12, §G.4, §AB · **Checkpoint:** CP-11
**Code:** `core/execution/ResourceGate.ts`, `core/execution/HarnessScheduler.ts` · **Recorded:** 2026-12-10

---

## 1. The structural problem

`HarnessScheduler` is the real dispatch path. Phase 03 gave it `CandidateSelector`, which picks a
harness by capability score. Phase 04 requires the decision to come from the resource router — and V.1
requires **one** decision authority.

Deleting `CandidateSelector` would break eight other paths and the shipped scheduler tests: a
destructive change to working code for no benefit. Leaving the scheduler calling it directly would
leave two authorities.

## 2. What was built

`ResourceGate` sits in front, with two modes:

| Mode | Behaviour |
|---|---|
| **no router configured** (default, every existing caller) | exactly Phase 03's selection |
| **router configured** | router decides what may run; the capability selector may only reorder within the permit, and its disagreement is **recorded, not obeyed** |

The first row is the important one. It means the 837 inherited tests remain **evidence about the
product** rather than being conveniently obsolete, and it means a deployment that has not configured
resources is unaffected by Phase 04.

The second row is the honest form of "one authority": the router decides *what may run*; the selector
may decide *which permitted thing suits the task shape*, and cannot reach outside the permit.

### Order of operations, per dispatch

```
1. router.route()                    → prepared candidates, policy, ranking, proposal
2. restrict to discovered harnesses  → using the decision's prepared set, not fresh candidates
3. selectResource()                  → eligibility + deterministic ranking
4. confirmBeforeLaunch()             → V.13 revalidation
5. dispatch the ranked #1
```

Step 2 caused a real defect during development: rebuilding candidates via `candidates()` produced raw
axes and a different answer from the same facts. The routing decision now carries its prepared
candidate set, so the gate re-ranks from the same evidence.

## 3. The ten §G.4 selection paths

| # | Path | Resource authority | Evidence |
|---|---|---|---|
| P1 | `DirectExecution` single task | via scheduler → gate | `ResourceGate.test.ts` |
| P2 | mission execution | via scheduler → gate | as above |
| P3 | `CandidateSelector` direct | **superseded** when a router is present | `ResourceGate.test.ts` M3 |
| P4 | `routeTask` (routing/) | retained for **decomposition only**, primary-agent choice stripped | `RESOURCE-ARCHITECTURE-AUDIT.md` §6 |
| P5 | `UniversalAgentPlatform.scheduler` | dispatch only, does not choose | unchanged |
| P6 | `AgentFactory.getBestAgent` | **legacy**, isolated behind `InvocationAuthority` | CP-01 (`I-02`) |
| P7 | `ParallelExecutor` | inherits per-task routing | out of scope for redesign (§D.2) |
| P8 | `TaskDistributor` | inherits; `rerouteTask` documented | out of scope (§D.2) |
| P9 | **TUI execution** | **NOT exercised** — see §5 | `DEFECT-REGISTER` P04-D-02 |
| P10 | graph / loop execution | boundaries preserved, unchanged | `P04-AC-152`/`-153` |

## 4. Provenance (`P04-AC-154`–`157`)

The gate's `GateOutcome` carries the routing decision, which carries the policy, the resource key and
the full rejection list. `HarnessScheduler` records the dispatch; the decision is available to the
execution record. `P04-AC-157` — observations update resource state through
`ResourceRouter.observeAndApply`, which ingests and then applies the corresponding availability event.

`P04-AC-158` — **independent verification remains authoritative**. `AcceptanceVerifier` (Phase 02) is
untouched. A harness reporting success does not complete a task; the verifier does. Phase 04 changes
which resource runs work, not how completion is established.

## 5. What is not integrated, and is not claimed

| Item | Status |
|---|---|
| TUI (P9) routed through the resource authority | **not done** — `P04-AC-018` and `-151` remain **not satisfied**. Recorded as open defect P04-D-02. |
| `routeTask` primary-agent removal | partially reconciled; the decomposition path still names roles |
| Real harness execution under routing | **not possible under F-02** — every routing decision verified against controlled fixtures |
| Parallel/distributed execution under routing | out of scope (§D.2), interfaces only |

The TUI gap is an **implementation gap with an owner**, not an external deferral (§Z.3). It is not
classified as founder-deferred, and `P04-AC-151` is `FAIL`, not `DEFERRED_FOUNDER_AUTHORIZED`.

## 6. §AB definition of completion

§AB requires behaviour through the installed package rather than classes that exist. Evidence:

- `scripts/phase04-demonstration.mjs` imports from `packages/cli/dist`, not `src`, and exercises the
  registry, router, gate, ledger, fallback and persistence — 73 checks across workloads A–R.
- workload M drives `ResourceGate` through `dist/execution/ResourceGate.js` and asserts the free
  harness is dispatched despite a preference for the metered one.
- `npm run build` exits 0 and the built artefact is what the demonstration loads.

## 7. Requirement trace

`P04-AC-149`, `150`, `152`–`158` **PASS**. `P04-AC-151` **FAIL** (TUI not exercised).
`P04-AC-018` **FAIL** for the same reason. Evidence: `ResourceGate.test.ts` (7 tests),
`phase04-demonstration.mjs` workload M (3 checks), full suite 151 files.
