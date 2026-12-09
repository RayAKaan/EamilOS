# EXECUTION LIFECYCLE AND STATE OWNERSHIP

**Directive:** EAMILOS-MD-000 · §E.4, §F, §V.9
**Baseline:** `8abf4da` · **Currency:** 2026-12-10

This document states the authoritative lifecycle EamilOS **must** have, records the lifecycle it
**does** have, and lists the gaps between them with owning phases.

It does not implement anything. It exists so that Phase 02 cannot accidentally create a *fifth*
execution path.

---

## 1. The invariant

> Exactly one component owns the lifecycle of an execution attempt, including the OS process handle
> that runs it. Everything else observes.

A component that can change execution state without holding the process handle is a bug; a component
that holds a process handle but does not own state is also a bug. Today EamilOS has both.

---

## 2. Lifecycle states (normative)

Aligned to the existing `ExecutionStateSchema` in `core/execution/types.ts`, which is already close to
correct. Two additions and one removal recommended.

```
CREATED
  └─→ RESERVED ──→ STARTING ──→ RUNNING ──┬─→ CHECKPOINTING ─┐
                       │                  │                  │
                       │                  ├─→ VALIDATING ─→ COMPLETED
                       │                  ├─→ FAILED      ─→ RECOVERABLE ─→ RESCHEDULED ─→ STARTING
                       │                  ├─→ CANCELLED
                       │                  ├─→ TIMED_OUT
                       │                  ├─→ QUOTA_EXHAUSTED
                       │                  ├─→ AUTH_FAILED
                       │                  └─→ INTERRUPTED  ─→ RECOVERABLE
                       └─→ FAILED (spawn error)
ESCALATED  (terminal for this attempt chain until a human acts)
```

| State | Meaning | Who may set it |
|---|---|---|
| `CREATED` | Attempt record exists, no resources held | scheduler |
| `RESERVED` | Harness + workspace + budget reserved | scheduler (after policy check) |
| `STARTING` | Process spawned, no output yet | runtime |
| `RUNNING` | Output flowing / agent working | runtime |
| `CHECKPOINTING` | Portable context being captured | runtime |
| `VALIDATING` | Execution finished, acceptance checks running | runtime |
| `COMPLETED` | **Acceptance checks passed** | runtime, after verifier |
| `FAILED` | Unrecoverable failure | runtime |
| `RECOVERABLE` | Failure that another attempt may survive | runtime |
| `RESCHEDULED` | New attempt created from this one | scheduler |
| `CANCELLED` | User/system cancellation confirmed by process exit | runtime |
| `TIMED_OUT` | Deadline exceeded, process terminated | runtime |
| `QUOTA_EXHAUSTED` | Provider refused on quota grounds | runtime (from adapter evidence) |
| `AUTH_FAILED` | Provider refused on auth grounds | runtime (from adapter evidence) |
| `INTERRUPTED` | Process died without a verdict (crash, kill, host restart) | runtime (on reconciliation) |
| `ESCALATED` | Needs a human | runtime |

**Recommended changes** (Phase 02, decision D-02):
- Add `RECONCILING` — for "we know an attempt existed but not how it ended", which is the honest
  state after a host crash. Today the code jumps straight to `RECOVERABLE`, which overstates knowledge.
- Rename `RESERVED` semantics to *explicitly* include budget reservation, so Free-Only mode can
  refuse at reservation time rather than mid-run.
- `COMPLETED` must be unreachable except through `VALIDATING` **with evidence**. Any code path that
  writes `COMPLETED` directly is a defect.

---

## 3. State ownership map

| State | Authoritative owner | Current reality |
|---|---|---|
| Attempt lifecycle | **execution runtime** | **4 competing owners** (below) |
| Process handle | execution runtime | `TerminalSessionManager` (a *terminal* concern) |
| Mission + tasks | `MissionEngine` | OK, but `MissionControlPlane` duplicates a shadow copy |
| Runtime snapshot | `RuntimeStateStore` | OK, but `RuntimeController` cannot cancel |
| Events | 3 separate logs | OK severally; no unified read model |
| Checkpoints | `ExecutionStore` | partial |
| Resource observations | **nobody** | missing |
| Approvals | `ApprovalStore` | OK |
| Git workspace | `GitWorkspaceCoordinator` | OK |

## 4. The four competing lifecycle owners (verified)

| # | Component | Owns state? | Holds process? | Can cancel? | Persists? | Used by |
|---|---|---|---|---|---|---|
| 1 | `core/runtime/RuntimeController` | **yes** (rich FSM) | **no** | **no** (state only) | yes (`RuntimeStateStore`) | `AutonomousRuntime` |
| 2 | `core/execution/HarnessScheduler` | partial (attempt loop) | via adapter | yes (adapter) | yes (`ExecutionStore`) | `AutonomousLoopFactory`, `IntelligenceFactory` |
| 3 | `core/session/SessionOrchestrator` | partial | via `AgentFactory` | via `AbortController` | yes (`SessionStore`) | **TUI** |
| 4 | `core/agents/universal/UniversalAgentScheduler` | partial | via `AgentRuntime` | partial | yes (`ExecutionStore`) | **CLI `agents run`**, `HarnessRegistry` |

Only #1 has the correct *conceptual* shape ("I own execution lifecycle"), and it is the only one that
cannot actually stop anything. Only #4 is verified to work end-to-end.

**Target:** one owner with #1's state machine + #4's process control + #2's attempt/retry semantics.
Phase 00 recommendation: build it as `core/execution/ExecutionRuntime` wrapping `HarnessAdapter`, move
`TerminalSessionManager` *under* it, and reduce `RuntimeController` to a projection of it. Founder
decision requested in `DECISION-REGISTER.md` D-01.

---

## 5. Required lifecycle guarantees

### G1 — Cancellation
- `cancel(attemptId)` must terminate the OS process **and** its children, then transition to
  `CANCELLED` only after `exit` is observed.
- If `exit` is not observed within a bounded grace period, transition to `INTERRUPTED` and report
  honestly that the process may still be alive. Do **not** claim `CANCELLED`.
- Today: `TerminalSessionManager.stopSession()` writes `\x03` then `SIGKILL` after a hard-coded 3 s
  and resolves regardless of whether the process died. **Insufficient** (§L.3, T.1.12).

### G2 — Pause / resume
- Pause = suspend the process (`SIGSTOP`) or checkpoint-and-stop, per harness capability.
- Resume = continue the *same* attempt, or start a new attempt from the checkpoint, and say which.
- Today: pause is a state flag with no process effect. **Missing** (EXE-09).

### G3 — Timeout
- Deadline is a property of the attempt, enforced by the runtime, with a distinct `TIMED_OUT` state
  and a checkpoint taken before termination.

### G4 — Ownership
- Every attempt has `attemptId`, `missionId`, `taskId`, `harnessId`, `workspaceId`, `fencingToken`
  (distributed), `startedAt`, `heartbeatAt`.
- Stale results carry a superseded fence and are **rejected, not merged** (§I.5).

### G5 — Duplicate prevention
- Idempotency key on the attempt; the runtime refuses to create a second accepted result for the same
  `(missionId, taskId, attemptNumber)`.

### G6 — Result acceptance
- `COMPLETED` requires: (a) process exit 0 **and** (b) parser success **and** (c) the task's
  acceptance checks executed **and** (d) pass. Any of (a)-(d) missing ⇒ not `COMPLETED`.
- Agent text saying "done" is an observation, never a verdict (T.1.4, T.1.16).

### G7 — Shutdown
- On SIGINT/SIGTERM: stop accepting new attempts, checkpoint in-flight attempts, terminate or
  detach per policy, persist, then exit. No silent data loss; no orphaned processes.

### G8 — Recovery
- On start-up, reconcile: any attempt in `STARTING`/`RUNNING` whose process is not alive becomes
  `INTERRUPTED` → `RECOVERABLE`, with the gap recorded. Never silently mark it completed or dropped.

---

## 6. The verification (acceptance) boundary

```
harness result ──→ [observation] ──→ verifier ──→ [verdict] ──→ attempt state
                          │                            │
                    raw output,                tests / build / lint /
                    exit code,                 diff inspection / evidence
                    claimed files
```

`core/verification` exists but is **not wired** into the accept/reject decision (WKS-07). Until it is,
`requireValidation: true` in `MissionEngine` constraints is decorative.

This is the second-most important structural finding after the planner seam (F2), because a product
whose differentiating claim is *"evidence over assertion"* currently has an unanswered
assertion-to-evidence gap.

---

## 7. Event model

Three hash-chained logs already exist and are good:

| Log | Path | Provides |
|---|---|---|
| `LoopEventLog` | `.eamilos/loops/<id>.events.jsonl` | loop stages, decisions, approvals |
| `MissionEventStore` | `.eamilos/missions/<id>/events.jsonl` | mission state transitions, SHA-256 chain |
| `RuntimeEventLog` | `RuntimeStateStore` companion | runtime FSM transitions |

Plus `MissionEventReplicator` (sequence numbers, dedup, ACK, replay, gap detection, snapshot fallback)
for distributed.

**Gap:** a single *read model* across all three, so the UI and `history` can answer "what happened to
this task, in order, across harness switches?" without the caller knowing which log to read. Phase 02
work package.

---

## 8. Phase 02 work packages derived from this document

| WP | Description | Acceptance |
|---|---|---|
| 02-WP1 | Name the owners unambiguously (rename `MissionControl` ×3) | grep yields one meaning per name |
| 02-WP2 | Introduce the single `ExecutionRuntime`; adapt `HarnessAdapter` beneath it | one lifecycle owner in the code graph |
| 02-WP3 | Move process ownership into the runtime; `TerminalSessionManager` becomes a backend | runtime can cancel/pause a real process |
| 02-WP4 | Wire `core/verification` into the accept/reject gate | a lying harness cannot produce `COMPLETED` |
| 02-WP5 | Reconcile-on-startup | host-crash recovery demonstrated |
| 02-WP6 | Unified read model over the three event logs | `history` shows a cross-harness attempt timeline |
| 02-WP7 | Remove redundant paths **only after** parity tests | regression suite proves no capability lost |
| 02-WP8 | Deterministic planner so `mission run` produces a first task (§B7.2) | `mission run` executes ≥1 real attempt |

> WP8 is deliberately listed under Phase 02 although the seam is in `core/intelligence`. It is the
> gating dependency for Phases 05–09 and cannot wait.
