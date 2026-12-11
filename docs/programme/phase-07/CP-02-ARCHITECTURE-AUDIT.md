# CP-02 — Existing Distributed and Scheduling Architecture Audit

**Date:** 2026-12-10
**Directive:** EAMILOS-MD-007 §E, §B.5, §D.1
**Requirements:** P07-AC-016 … P07-AC-030
**Commit at audit:** `6736814`

---

## 1. Why this audit comes before any scheduler code

§E is explicit: *"Do not establish a new distributed mission engine merely because the existing
implementation requires consolidation."* Phase 06's most expensive mistakes all had the same shape —
a correct component with no production caller, or a test that measured the gate and not the thing
behind it. Building a Phase 07 scheduler on top of an unaudited foundation would repeat that at a
larger scale.

The audit found a **production mission path that already exists and executes**. That finding changes
the plan: Phase 07 composes into it rather than replacing it.

---

## 2. Inventory — production callers vs test callers (P07-AC-016…023)

Method: for each subsystem, grep for references outside its own module and outside `*.test.ts`, then
trace whether the referrer is itself reachable from a real CLI command.

| Subsystem | File | External refs | Production caller | Classification |
|---|---|---|---|---|
| `MissionEngine` | `core/mission/MissionEngine.ts` | `commands/{mission,coordination,graph,intelligence}.ts` | **yes** — `eamilos mission` | **AUTHORITATIVE_AND_WIRED** |
| `MissionControl` (`MissionControlPlane`) | `core/mission-interface/MissionControl.ts` | `commands/mission.ts`, `core/index.ts` | **yes** — `mission run/start/status` | **AUTHORITATIVE_AND_WIRED** |
| `MissionRuntimeDriver` | `core/runtime/MissionRuntimeDriver.ts` | `MissionControl` only | **yes**, transitively | **AUTHORITATIVE_AND_WIRED** |
| `MissionTaskDispatcher` | `core/execution/MissionTaskDispatcher.ts` | `MissionRuntimeDriver`, `MissionControl` | **yes**, transitively | **AUTHORITATIVE_PARTIALLY_WIRED** |
| `HarnessScheduler` | `core/execution/HarnessScheduler.ts` | dispatcher, `ResourceGate`, `DecisionApplier` | **yes**, transitively | **AUTHORITATIVE_PARTIALLY_WIRED** |
| `AutonomousLoopEngine` | `core/loop/AutonomousLoopEngine.ts` | `commands/loop.ts`, dispatcher | **yes** — `eamilos loop` | **AUTHORITATIVE_AND_WIRED** |
| `ResourceRouter` | `core/resources/ResourceRouter.ts` | `ResourceAuthority` → `run.ts`, dispatcher | **yes** | **AUTHORITATIVE_AND_WIRED** |
| `ResourceGate` | `core/execution/ResourceGate.ts` | `ResourceAuthority`, `SessionOrchestrator` | **yes** | **AUTHORITATIVE_AND_WIRED** |
| `SessionOrchestrator` | `core/session/SessionOrchestrator.ts` | `commands/run.ts` | **yes** | **AUTHORITATIVE_AND_WIRED** |
| `AuthoritativeExecutionRuntime` | `core/execution/authoritative/` | `run.ts`, `BaseAgent` | **yes** | **AUTHORITATIVE_AND_WIRED** |
| `DurableAttemptRegistry` | `core/continuity/DurableAttemptRegistry.ts` | `run.ts`, `ProductionContinuity` | **yes** | **AUTHORITATIVE_AND_WIRED** |
| `RecoveryRegistry` | `core/continuity/RestartRecovery.ts` | `ProductionContinuity`, `run.ts` | **yes** | **AUTHORITATIVE_AND_WIRED** |
| `EngineeringMemory` | `core/continuity/EngineeringMemory.ts` | tests + handoff deps | **no direct CLI path** | **AUTHORITATIVE_PARTIALLY_WIRED** |
| `HandoffCoordinator` | `core/continuity/HandoffCoordinator.ts` | `ProductionContinuity` only | **none** | **IMPLEMENTED_NOT_WIRED** |
| `NativeSessionContinuation` | `core/continuity/NativeSessionContinuation.ts` | capability CLI only | **decision only** | **PARTIALLY_IMPLEMENTED** |
| `DistributedMissionAuthority` | `core/distributed-mission/DistributedMissionAuthority.ts` | **NONE** | **none** | **IMPLEMENTED_NOT_WIRED** |
| `DistributedTaskScheduler` | `core/distributed-mission/DistributedTaskScheduler.ts` | **NONE** | **none** | **IMPLEMENTED_NOT_WIRED** |
| `RuntimeController` | `core/runtime/RuntimeController.ts` | **NONE** | **none** | **IMPLEMENTED_NOT_WIRED** |

### The finding that changes the plan

`eamilos mission run "…"` executes a real mission through
`MissionControl.start()` → `MissionRuntimeDriver` → `MissionTaskDispatcher` → `HarnessScheduler` →
`ResourceGate`. Observed output on a real invocation:

```
Mission created: mission_d01c5b07-…
Mission finished with status: active
Blocked: 1 ready task(s) cannot run: no eligible harness is available.
  [0] EXECUTED_RECOVERABLE — attempt blocked-task_6915f51e-…
Readiness: BLOCKED_RESOURCES
Outcome: BLOCKED (exit 2 — blocked by a missing resource)
```

It dispatches tasks, consults resource eligibility, and refuses to launch when no harness is eligible.
Under F-02 no harness is authenticated, so this path is **permanently blocked at the eligibility step**
in this environment — but the plumbing is real and reaches a terminal-adjacent dispatch decision.

**Consequence:** Phase 07 does **not** build a scheduler. It extends this one with task graphs,
parallel readiness, worker identities, leases and distributed dispatch.

---

## 3. Duplicated responsibilities (P07-AC-024, -025)

| Responsibility | Implementations | Verdict |
|---|---|---|
| Task scheduling | `HarnessScheduler`, `DistributedTaskScheduler`, `MissionTaskDispatcher` (implicit) | **three** — `DistributedTaskScheduler` has no caller and must not be revived beside the wired one |
| Mission identity | `project.id` (per-invocation), `mission.id` (`mission run`), and now `MissionIdentity` | **three** — reconciled in CP-01 §B.4 for `run`; `mission run` still uses its own ids |
| Attempt ownership | `RecoveryRegistry` (memory), `DurableAttemptRegistry` (disk) | two, reconciled by `claimMissionAttempt` (CP-18) |
| Execution | `SessionOrchestrator`, `AuthoritativeExecutionRuntime`, `MissionTaskDispatcher` | the runtime is the single attempt→process boundary; the dispatcher predates it |

The mission-identity duplication is the one that matters for Phase 07 and is **not** fully closed:
`eamilos run` now has stable identity; `eamilos mission run` still mints `mission_<uuid>`. Both are
production paths. Unifying them is CP-03 work and is recorded as open rather than glossed.

---

## 4. Evidence levels (§AF) for existing coverage (P07-AC-027)

Applying §AF honestly to what exists:

| Subsystem | Highest evidence level | Why not higher |
|---|---|---|
| `AuthoritativeExecutionRuntime` | **4 — production composition** | real processes via `run.ts` |
| Herdr terminal backend | **4** | real `herdr-core` 0.1.23, real pids |
| `ResourceGate` / router | **3–4** | gate enforced in `run.ts`; no live exhaustion event under F-02 |
| `DurableAttemptRegistry` | **4** | refuses a real repeated invocation (verified, exit 1) |
| `MissionControl` / dispatcher | **4** for invocation, **2** for completion | executes and blocks correctly; never completes a task under F-02 |
| `HandoffCoordinator` | **3 — integrated controlled** | tests only; manual deps |
| `DistributedMissionAuthority` | **1–2 — implemented/component** | zero production callers |
| Distributed protocol / leases / fencing | **1 — documented** | not found as working code |

**Nothing in the distributed layer exceeds Level 2.** The distributed subsystem is the smallest part of
the work done so far and the largest part of what MD-007 asks for.

---

## 5. Security and reliability limitations found (P07-AC-026)

1. **`tasks.json` has no file lock.** Two concurrent CLIs can interleave read-then-write. Noted in
   CP-17/18 and still open; it is the sharpest correctness gap in the ownership path.
2. **`project.id` vs `mission.id`** — two identity schemes in production (above).
3. **`DistributedMissionAuthority` has no authentication surface** in use, so §V.2 has nothing to
   audit yet; it will need one before any worker registration is wired.
4. **Socket auth is unproven** for herdr-core (carried from Phase 06, CP-18 of that phase).
5. **No fencing token exists** anywhere in the codebase today.

---

## 6. Dispositions (P07-AC-028, -029)

| Subsystem | Disposition |
|---|---|
| `MissionControl` / `MissionRuntimeDriver` / dispatcher / `HarnessScheduler` | **EXTEND** — the Phase 07 scheduler composes here |
| `DistributedTaskScheduler` | **AUDIT, likely SUBORDINATE** — no caller; must not become a second authority |
| `DistributedMissionAuthority` | **INSPECT before reuse** — unknown provenance, zero callers |
| `RuntimeController` | **INSPECT** — zero callers |
| `HandoffCoordinator` | **WIRE** into production (P07-AC-011) |
| `MissionIdentity` | **EXTEND** to cover `mission run` (CP-03) |
| `ResourceGate` / router | **REUSE** unchanged |
| `AuthoritativeExecutionRuntime` | **REUSE** — single attempt→process boundary |

---

## 7. What this audit does not establish

- It does not establish that `DistributedMissionAuthority` is correct; it has no callers to observe.
- It does not verify `MissionTaskDispatcher` completes a task, only that it dispatches and blocks.
- It classifies by **code reachability**, not by runtime observation, except where a command was
  actually executed. The `mission run` invocation was executed; the rest were traced statically.
- P07-AC-030 requires the implementation plan to rest on repository evidence. The plan does, and this
  document is that evidence — but it is a static audit plus one live invocation, not a survey of every
  module.

---

## 8. Directive preservation (P07-AC-346)

The complete text of **EAMILOS-MD-007 Revision 001** (Sections A–AQ, 360 acceptance requirements,
24 checkpoints, 36 mandatory workloads) is preserved in the repository at
`docs/programme/phase-07/DIRECTIVE-MD-007-REV-001.md`, unaltered, with its provenance recorded in
`docs/programme/phase-07/DIRECTIVE-PROVENANCE.md`.

Unlike Phase 06's Decision B — where 340 requirement texts were declared supplied and were absent —
**MD-007 arrived complete in the directive body itself.** All 360 requirement texts are present and
are used verbatim. This difference is recorded deliberately: the Phase 06 blocker is administrative,
and it does not repeat here.
