# Phase 02 — Execution Architecture, Before and After

**Directive:** EAMILOS-MD-002 · Continuation Directive 001 §16.
**Baseline:** Phase 01 head `0b0176f` · **Current:** `engineering/phase-02-unified-runtime`

---

## 1. Before — two disconnected halves

The product had a lifecycle state machine and an execution engine, and **nothing joined them**.

```
                      ┌──────────────────────────────┐
   `run --mission` ──▶│  AutonomousLoopEngine        │  plan -> decide -> execute
                      │  (needs an intelligence      │  requires an intelligence
                      │   provider to decide)        │  decision to reach execute
                      └──────────────────────────────┘
                                     │
                             with no provider:
                             10 decisions, 10 plans,
                             executions: 0, ESCALATED

                      ┌──────────────────────────────┐
   (no caller)     ──▶│  RuntimeController           │  CREATED -> STARTING ->
                      │  state machine, complete     │  PLANNING -> SCHEDULING ->
                      │  VALIDATING->COMPLETED gate  │  EXECUTING -> VALIDATING
                      └──────────────────────────────┘
                                     │
                              driver: RuntimeDriver
                              implementation: NONE
                              (only a mock in a test)

                      ┌──────────────────────────────┐
   (no caller)     ──▶│  HarnessScheduler            │  leases, reservations,
                      │  real execution machinery    │  transitions -> VALIDATING
                      └──────────────────────────────┘
                                     │
                             leaves the task at VALIDATING
                             and nothing could move it
```

**Three findings, all established by running the product:**

1. Mission work could not execute without an intelligence provider — intelligence was silently gating
   all direct work.
2. `RuntimeDriver` had no implementation, so the lifecycle machine could not be driven at all.
3. A task that *did* execute stopped at `VALIDATING` forever, because nothing was authorised to produce
   a verdict.

Additionally, `MissionControlPlane` kept a durable projection whose `list()` filtered on the *stored*
status, so a mission cancelled through the operator surface still appeared as active (DEF-203).

## 2. After — one boundary, three roles

```
                 ┌─────────────────────────────────────────────────┐
  run --mission  │  MissionControl  (operator surface, CP-08)      │
  mission run    │  - classifies readiness, drives the lifecycle   │
       │         │  - never decides completion                      │
       ▼         └───────────────────────┬─────────────────────────┘
  ┌───────────────────────────────────── ▼ ─────────────────────────┐
  │  MissionRuntimeDriver  (production RuntimeDriver, CP-03)        │
  │    schedule  -> MissionEngine.readyTasks (deterministic order)  │
  │    execute   -> MissionTaskDispatcher (existing seam)           │
  │    validate  -> AcceptanceVerifier  <-- THE ONLY VERDICT AUTHORITY
  │    recover   -> re-derives from persisted state                 │
  │    isComplete-> CompletionEngine  (refuses empty graphs)        │
  └───────────────────┬──────────────────────────┬──────────────────┘
                      │                          │
        ┌─────────────▼────────────┐   ┌─────────▼──────────────────┐
        │ Execution                                    Validation   │
        │  HarnessScheduler                            │ Acceptance  │
        │   -> leases, reservations, fencing           │  Verifier   │
        │   -> HarnessRegistry (eligibility)           │  three-     │
        │   -> UniversalHarnessAdapter                 │  valued:    │
        │   -> UniversalAgentRuntime                   │  passed /   │
        │   -> TerminalSessionManager                  │  failed /   │
        │   -> real OS process                         │  inconclusive│
        │                                              └─────────┬───┘
        │  leaves task at VALIDATING                             │
        └──────────────────────────┬───────────────────────────┘
                                   ▼
                     ┌─────────────────────────────────┐
                     │  MissionEngine  <-- SINGLE       │
                     │  authoritative state owner       │
                     │  TRANSITIONS table is the law    │
                     │  VALIDATING -> COMPLETED only    │
                     │  by verdict; ESCALATED for       │
                     │  inconclusive                    │
                     └─────────────────────────────────┘
```

**No sixth engine was added.** Every box in the "after" diagram already existed. What was missing was
the arrow between the lifecycle machine and the execution machinery, plus an authority for the verdict.

## 3. The five distinctions the directive required

| Concept | How it is represented | Why it is separate |
|---|---|---|
| Process success | OS exit status; `TerminalSessionManager` observes it | A process can exit 0 having done nothing |
| Agent-reported success | `HarnessExecutionResult.status` | A harness can lie or be wrong; treated only as an input |
| Actual workspace change | The filesystem, read by `AcceptanceVerifier` | The only thing that is physically true |
| Independent validation | `driver.validate()` → checks | Independent of what the harness claims |
| Verified engineering completion | `TRANSITIONS` VALIDATING → COMPLETED by verdict; `CompletionEngine` for the mission | Requires evidence, not assertion |

A task reaches `COMPLETED` only through the last row. The first four are inputs to it, never substitutes.

## 4. Termination and cancellation

```
stopSession(id)
  ├─ 1. Ctrl-C on stdin (guarded: EPIPE-safe, DEF-206) + SIGINT to process group
  ├─ 2. SIGTERM to group            (1.5s budget each)
  ├─ 3. SIGKILL to group
  └─ observe: process.kill(pid, 0)
       ├─ gone   -> StopResult{terminated: true,  escalatedTo}
       └─ alive  -> StopResult{terminated: false, uncertainty: '<what is unknown>'}
```

An unknown id reports `terminated: false`. A session with no handle that was never observed to exit is
**unknown**, not dead. Nothing marks an execution CANCELLED on intent alone.

## 5. What remains un-unified

Stated plainly, because the phase's purpose was to find these:

- **Two planning authorities.** `RuntimeController` and `AutonomousLoopEngine` both have PLANNING states.
  The driver's `plan()` delegates to the mission graph and reports unplanned rather than driving either.
  CP-07 was scoped to the execution boundary; planning unification is Phase 03 work.
- **`MissionControlPlane` still keeps a durable projection.** It is now provably subordinate to the
  engine (DEF-203), but it remains a second *copy*. Removing it would lose the durable cross-mission
  aggregate, which is a real capability.
- **Real AI harnesses were never driven.** Every harness in this environment is absent or
  `AUTH_REQUIRED`. Founder-deferred (§B.2), and not claimed anywhere.
