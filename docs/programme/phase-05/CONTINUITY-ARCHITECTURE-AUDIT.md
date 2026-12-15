# Phase 05 — Continuity Architecture Audit

**Checkpoint:** CP-02 (weight 5) · **Requirements:** P05-AC-016…025 · **Date:** 2026-12-10
**Directive:** EAMILOS-MD-005 §Y.2, §D.3, §X.1 · **Founder Decision:** FD-005 (P05-D-01 is CP-02's)

---

## 1. Why this audit decides the phase

MD-005 §D.3 forbids building a second mission engine, execution runtime, resource router, verification
authority, Git authority or vector database "merely because memory is required". The way that
prohibition fails is never a deliberate decision to duplicate — it is a requirement that reads
naturally as *"create a checkpoint"* when six things in the codebase already claim to be one.

So this audit answers one question per requirement: **what already exists, what is authoritative, and
what is genuinely missing?** Everything Phase 05 builds is named against this document.

## 2. P05-AC-016 — Existing continuity infrastructure

Continuity capability exists in the product today, spread across seven areas with no shared model:

| Area | Module | What it actually does |
|---|---|---|
| Event sourcing | `core/session/EventSourcedSession.ts` | Append-only per-session event log |
| Mission events | `core/runtime/MissionEventStore.ts` | Canonical mission-level events + `MissionCheckpoint<T>` |
| Replay | `core/runtime/MissionReplay.ts` | Reconstructs mission state by replaying the event log |
| Recovery | `core/runtime/MissionRecovery.ts` | `recover(missionId)` — integrity-checks the log, then replays |
| Projection | `core/runtime/MissionProjection.ts` | Derives current state from events |
| Session persistence | `core/session/SessionStore.ts` | Records results, fallbacks, timings |
| Loop state | `core/loop/LoopStateStore.ts` | Persists autonomous-loop position |

**Assessment.** Continuity is not absent; it is **event-sourced and mission-scoped**. The mission can
already be reconstructed after a restart from `MissionEventStore` + `MissionReplay` +
`MissionRecovery`. What does not exist is continuity **across harnesses**: nothing carries the
objective, mandatory constraints, evidence and workspace reconciliation from one *harness* to another,
because the event log is the record of one mission run inside one process.

**This is the distinction the phase rests on.** X.1 ("mission state persists independently of any
individual harness") is *partly* satisfied — state persists independently of the process, but the
product's notion of "who is running" is not represented at all.

## 3. P05-AC-017 — Existing memory infrastructure

Five separate stores use the word "memory". They are not interchangeable and must not be merged:

| Module | Scope | Persistence | Authority |
|---|---|---|---|
| `core/memory.ts` `Memory` | project, typed (`fact`/`decision`/`mistake`/`procedure`) | **SQLite** (`getDatabase`) | Project fact store |
| `core/memory/SharedMemory.ts` | collaborative agent key/value, versioned, conflict-resolving | in-process | Multi-agent working set |
| `core/memory/DistributedMemory.ts` | cross-node key/value | in-process + transport | Fleet distribution |
| `core/learning/ExecutionMemory.ts` | execution outcomes for strategy tuning | its own store | **Learning signal, not record** |
| `core/diagnostics/ErrorMemory.ts` | error patterns | in-process | Diagnostics |

**The critical distinction** (`P05-AC-058`, `P05-AC-040`): these serve *recall*, *coordination* and
*learning*. **None of them is an authoritative record of what a mission required.** `ExecutionMemory`
in particular stores what worked in order to tune future choices — it is a prior, and using a prior as
a record of fact is exactly the "harness claim treated as verified fact" failure `P05-AC-040` names.

**Consequence for CP-04:** engineering memory is a **new record type with provenance and authority**,
not a fifth cache. It ingests from the existing stores where they are authoritative and cites them by
reference rather than copying content.

## 4. P05-AC-018 — Existing checkpoint infrastructure — **six implementations**

| # | Module | Shape | Storage | Integrity |
|---|---|---|---|---|
| 1 | `comms/a2a/EamilosCheckpointStore.ts` | `ExecutionCheckpoint`, sequenced, hash-chained | SQLite | `stateHash`, `StaleCheckpointError`, `CheckpointIntegrityError`, `assertCheckpointFresh` |
| 2 | `execution/types.ts` + `ExecutionStore.ts` | `ExecutionCheckpoint` (zod) | in-process store | schema validation |
| 3 | `mission/types.ts` + `MissionEngine` | `TaskCheckpoint` (zod) | mission store | schema validation |
| 4 | `runtime/MissionEventStore.ts` | `MissionCheckpoint<T>` | event log | log integrity |
| 5 | `swarm/types.ts` + `SwarmMemory.ts` | `SwarmCheckpoint` | in-process | max-count retention |
| 6 | `intelligence/types.ts` | `CheckpointContext` | — | none (a context object, not a checkpoint) |

Plus `runtime/types.ts` `RuntimeSnapshot` carrying a `lastCheckpointId`.

**Assessment.** Only **#1** has checkpoint integrity properties worth the name: content hash, sequence,
parent linkage, staleness assertion, explicit integrity errors. It is also the only one persisted
durably with those properties.

**What this means for CP-05.** The phase does **not** create a seventh checkpoint format. It adopts
**#1's properties** — identity, sequence, parent, hash, staleness — as the required contract, and makes
the *content* of a Phase 05 checkpoint the canonical engineering state of CP-03. Where #1 already
satisfies a `P05-AC-059…077` requirement, it is cited; where it does not (it is SQLite-backed, and this
phase must work in a plain `.eamilos/` directory), the gap is named rather than papered over.

**Recorded risk:** six formats is itself the finding. Unifying them is **out of scope** (§D.2 — not a
product redesign) and is recorded as an inherited architectural debt with an owner, not silently fixed.

## 5. P05-AC-019 — Existing session recovery

| Mechanism | Module | Recovery semantics |
|---|---|---|
| Mission recovery | `runtime/MissionRecovery.ts` | Integrity-check the event log; refuse if invalid; replay to reconstruct |
| Durable attempt recovery | `execution/ExecutionStore.ts`, `FailurePolicy.ts` | Attempt records survive; stale results rejected (Phase 03/04) |
| Loop resumption | `loop/LoopStateStore.ts` | Loop position persisted |
| Agent recovery | `agents/universal/AgentRecoveryCoordinator.ts` | Per-agent retry coordination |

**Assessment.** Recovery exists and is **fail-closed on log corruption** — `MissionRecovery.recover`
throws rather than reconstructing from a damaged log. That is the right default and CP-12 inherits it.

What is missing is recovery **of the resource and handoff dimensions**: `P05-AC-175` (resource state),
`-176` (waiting state), `-177` (reservation state), `-179` (incomplete handoff), `-180` (unknown process
ownership). Phase 04 built the resource state that would need recovering; nothing recovers it.

## 6. P05-AC-020 — Interruption paths traced

Every point at which an execution can stop, and what survives:

| Interruption | Where it happens | What survives today | What is lost today |
|---|---|---|---|
| Abort signal | `AbortController` in `sessionBridge`/`SessionOrchestrator` | session events, partial changes | nothing beyond the session |
| Process kill (SIGKILL) | anywhere | ledger/event files flushed before the kill | in-flight output since last flush |
| Harness exits non-zero | `HarnessScheduler` retry path | execution record, failure class | the harness's own conversation state |
| Harness unavailable | `ResourceGate` refusal | decision + reason | nothing (nothing started) |
| Allowance exhausted | router / policy | observation, decision | nothing |
| Resource becomes ineligible between select and launch | `confirmBeforeLaunch` (V.13) | refusal | nothing |
| Validation failure | `ChangeValidationPipeline` | staged changes | — |
| Host restart | — | event-sourced mission state | resource/waiting/handoff state (§5) |
| Network/provider failure | error taxonomy | classified failure | native session continuity |

**Assessment.** The interruption *taxonomy* exists across `errorTaxonomy.ts` and `FailurePolicy.ts`.
What is missing is a **continuity classification** (`P05-AC-171`, `-172`): the product can say *why an
attempt failed* but not *what kind of continuation is required as a result*.

## 7. P05-AC-021 — Information-loss boundaries

Where information is genuinely lost, and whether Phase 05 can recover it:

| Boundary | Lost | Recoverable? |
|---|---|---|
| Harness internal conversation state | Yes, at process exit | **No** — `P05-AC-126` requires this be evidence-backed, and §C.5 forbids extracting private reasoning |
| Native session id | Unless the harness documents resumption | Partly — CP-09, only where documented |
| Unflushed stdout | Yes | No; boundary is the last flush |
| Provider cache | Never held | **Must not be claimed** (§A.6) |
| In-memory resource observations | Yes | Recoverable from `ResourceStateStore` if persisted |
| Reservation ledger | Yes, if in-process only | Recoverable if persisted; `ResourceStateFile` already has `reservations` |
| **Mandatory constraints omitted from a summary** | — | **Preventable** (`X.4`) — this is the one boundary Phase 05 must make impossible |

**The honest statement Phase 05 must carry into every report:** cross-harness continuation transfers
*engineering state*, not *model state*. No claim of transferring hidden reasoning, reproducing provider
caches, or identical cross-model behaviour is made or implied (§A.6, §D.3).

## 8. P05-AC-022 — Duplicate continuity responsibilities

| Duplication | Instances | Risk | Phase 05 action |
|---|---|---|---|
| Checkpoint formats | **6** (§4) | Six answers to "what is a checkpoint" | Adopt one contract; do not add a seventh |
| Memory stores | **5** (§3) | Recall mistaken for record | New record type; cite, don't merge |
| Recovery entry points | 3 (§5) | Which one runs on restart? | One **continuity** boundary; mission recovery untouched |
| Event logs | `EventSourcedSession` + `MissionEventStore` | Two append-only logs per session | Both preserved; mission log is canonical (`MissionEventStore` already declares this) |
| Resource state | `ResourceStateStore` + observation store | Persisted vs in-memory | Persisted store is authoritative on restart |

**None of these is a Phase 05 defect.** All predate the phase and consolidating them is a product
redesign (§D.2). The action is: **do not add a seventh**, and record each as inherited architectural
debt in `PHASE-06-HANDOFF`.

## 9. P05-AC-023 — The authoritative continuity boundary

Established, and it is a **layering**, not a new subsystem:

```
Mission lifecycle        MissionEngine + MissionEventStore        ← authoritative, unchanged
Execution authority      HarnessScheduler                        ← authoritative, unchanged
Resource authority       ResourceRouter + ResourceGate           ← authoritative, unchanged (CP-01)
Verification authority   ChangeValidationPipeline                ← authoritative, unchanged
                                     ▲
                                     │ reads and cites, never replaces
                                     │
Continuity boundary      Phase 05: engineering state, memory, checkpoints, handoff
```

**The rule this establishes:** the continuity boundary **reads** from the authorities and **never
becomes** one. It may not decide whether a mission is complete, whether a resource is eligible, or
whether a change is verified. It records what those authorities decided, with provenance, so a
replacement harness can be told.

## 10. P05-AC-024 — Existing execution authority preserved

`HarnessScheduler` remains the only dispatcher. Phase 05 adds no execution path: continuation flows
through `SessionOrchestrator`/`HarnessScheduler` exactly as ordinary execution does, and inherits the
resource gate rather than re-implementing it. Verified by the inherited suite staying green and by
`P05-AC-197` (continuity reachable through mission execution).

## 11. P05-AC-025 — Existing resource authority preserved

`ResourceRouter` + `ResourceGate` remain the only routing authority, now with the CP-01 fix. Phase 05's
continuity-aware selection (`P05-AC-186`) passes **through** `ResourceRouter.route()`, adding
continuity facts to the request rather than choosing a harness itself.

**Corollary and a real constraint on CP-13:** a continuation that cannot be routed by the existing
router must **not** be executed. There is no continuity-specific bypass.

## 12. P05-D-01 — production observation and readiness (FD-005, P2)

The audit makes the gap concrete. `AgentRegistry.detect()` already establishes:

| Signal discovery has | Axis it can honestly support | Currently used? |
|---|---|---|
| harness present and executable | `installation: installed` | Partly (assumed when discovered) |
| `status: 'available'` | **nothing on its own** — availability is not authentication | No |
| `status: 'unavailable'` with an auth error | `authentication: not_authenticated` | **No** |
| version reported | `installation: installed` (corroborating) | No |
| registry `authorised` flag | `permission` | Yes (CP-01) |
| provider billing class + evidence strength | `billing` | Yes (CP-01) |
| observation store | `allowance` | Yes (CP-01) |

**The defect, precisely:** a harness that discovery reports **available** tells us it exists and runs.
It does **not** tell us a provider will accept a credential. CP-01 treated "not proven" as "not
authenticated" and refused — correct, but it means a working installation routes nothing, and the
product has the evidence to do better in exactly one direction: it can prove **failure**.

**Planned repair (CP-02, per the FD-005 plan):** derive readiness from discovery, where
- an auth failure reported by discovery ⇒ `authentication: not_authenticated` (refuse, naming it);
- **no** auth signal ⇒ remains `not_probed` and **still refuses**;
- a harness may be marked authenticated **only** by a completed probe or an explicit founder
  declaration recorded in configuration — never by inference from `available`.

That last line is the one that matters. It is the difference between wiring the observation the product
actually has and fabricating the one it wants.

## 13. Requirements

| Req | Status | Basis |
|---|---|---|
| 016 continuity inventoried | PASS | §2 |
| 017 memory inventoried | PASS | §3 |
| 018 checkpoint inventoried | PASS | §4 — six implementations, one with integrity |
| 019 session recovery inventoried | PASS | §5 |
| 020 interruption paths traced | PASS | §6 |
| 021 information-loss boundaries identified | PASS | §7 |
| 022 duplicate responsibilities identified | PASS | §8 |
| 023 authoritative continuity boundary established | PASS | §9 |
| 024 existing execution authority preserved | PASS | §10 |
| 025 existing resource authority preserved | PASS | §11 |

**CP-02 self-assessment: 5 of 5.** P05-D-01 is **repaired and verified** — see §15.

## 15. P05-D-01 — repaired, with the fail-closed behaviour intact

**Repair:** `core/resources/ResourceReadiness.ts` (pure projection) and
`core/resources/DiscoveryReadiness.ts` (probe runner), composed into `loadResourceAuthority` via a new
`discovery` input and wired at both entry points (`commands/run.ts`, `tui/app.ts`).

The existing infrastructure FD-005 pointed at was already there:
`UniversalAgentRegistry.health()` returns `authenticated: boolean | 'unknown'`, derived by
`AuthenticationManager.inspect()` from each agent's **own definition** — which credential environment
variables and config files it declares. `'missing'` is therefore established evidence: the definition
says a credential belongs here and none was found.

| Discovery reports | Axis | Routed? |
|---|---|---|
| `authenticated: true` | `authenticated` | **Yes** |
| `authenticated: false` | `not_authenticated` | No — refusal names authentication |
| `authenticated: 'unknown'` | `not_probed` | No — unknown is not permission |
| not installed | `not_installed` | No |
| absent from discovery | no facts | No |

Nothing is fabricated. The `'unknown'` row is the guard: a check that did not run is not a check that
passed.

### Closure criteria (FD-005) — all four met

| Criterion | Evidence |
|---|---|
| Fresh installation with one authenticated harness routes **without injected fixture facts** | `P05D01-g` |
| A reported authentication failure is refused, naming authentication | `P05D01-j` |
| No axis claims authenticated/eligible/ample without evidence | `P05D01-c`, and the projection answers **only** installation/authentication/health — billing comes from the registry, allowance from the observation store (§`provisions only axes…`) |
| Fail-closed demonstrated, not asserted | `P05D01-i` counterfactual: **remove the discovery signal and the route disappears**; `P05D01-k`: no policy still routes nothing |

### A defect found while repairing it

The first projection set `health: 'failing'` whenever authentication was missing, so the gate told the
user *"recent attempts have failed repeatedly"* when the actual problem was that no credential had ever
been configured. A derived symptom that masks its cause sends the user to fix the wrong thing. Health
now answers only its own question (have attempts failed?), and the gate names the first blocker —
authentication.

### Verified against this machine

```js
collectDiscoverySignals({only: ['claude-code','codex-cli','gemini-cli']})
→ [{installed:false, auth:false, ready:false}, …]
```

The real probe runs, finds nothing installed here, and reports that. It does not report
`authenticated: true` because it could not tell. That output is the honest baseline for this
environment and is why the standing F-02 deferral remains real rather than rhetorical.

**P05-D-01: CLOSED.** Severity history preserved: opened P3 at CP-01, raised **P2 by FD-005** as an
operational gap, closed with the wiring in place.

## 14. What this audit changes about the rest of the phase

1. **CP-05 does not create a checkpoint format.** It adopts #1's integrity properties.
2. **CP-04 does not merge memory stores.** It adds a record type with provenance.
3. **CP-12 does not replace mission recovery.** It extends recovery to the dimensions mission recovery
   does not cover.
4. **Every continuity path passes through the existing router and scheduler**, so `X.1` is achieved by
   *representation*, not by a second execution stack.
5. **Six checkpoint formats are recorded as inherited debt**, not fixed here.
