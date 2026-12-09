# Phase 02 — Defect Register

**Directive:** EAMILOS-MD-002 · §Y.1 (severity), §Y.2 (closure records).
**IDs:** `EAM-P02-DEF-NNN`
**Discipline:** `OBSERVE → REPRODUCE → DIAGNOSE → REPAIR → REGRESSION TEST → VERIFY → RECORD`
**Baseline:** `0b0176f` (Phase 01 final), branch `engineering/phase-02-unified-runtime`.

Severity (§Y.1): **P0** critical system/security/data-integrity blocker · **P1** fundamental execution
correctness · **P2** significant reliability/maintainability · **P3** improvement/future phase.

---

## Summary

| ID | Sev | Title | Status |
|---|---|---|---|
| EAM-P02-DEF-201 | **P0** | `UniversalHarnessAdapter.cancel()` terminates unrelated running executions | **OPEN — reproduced** |
| EAM-P02-DEF-202 | **P0** | Mission execution runs 10 iterations with `executions: 0` — no harness is ever invoked | **OPEN — reproduced** |
| EAM-P02-DEF-203 | P1 | Two `MissionControl` implementations with incompatible APIs | **OPEN — confirmed** |
| EAM-P02-DEF-204 | P1 | `cancel()` reports success while the process may still be alive | **OPEN — confirmed by reading** |
| EAM-P02-DEF-205 | P2 | `run --mission` failure surfaces no error detail | **OPEN — reproduced** |

Both P0s were **found by running the product**, not by reading it. Neither was known before Phase 02,
and DEF-202 in particular contradicts what the Phase 01 handoff implied about mission execution.

---

## EAM-P02-DEF-201 — `cancel()` terminates unrelated executions (P0) — OPEN, REPRODUCED

**Directive reference:** MD-002 §K.4, `P02-AC-060`. This is the defect Phase 01's
`RUNTIME-PATH-ASSESSMENT.md` §5 (U.3) flagged as a *suspected* P1 it could only read. **It is real, and
worse than suspected.**

**Source.** `core/execution/UniversalHarnessAdapter.ts:155`

```ts
async cancel(executionId: string): Promise<void> {
  const session = this.runtime?.getSessions().find(
    (item) => item.id === executionId || item.status === 'running'
  );
  if (session && this.runtime) {
    await this.runtime.stop(session.id);
    return;
  }
  ...
}
```

**The defect.** `find()` returns the **first** session matching either the requested id **or** merely
being `running`. When the requested id does not match, the `|| item.status === 'running'` clause picks
**whatever running session comes first** and stops it.

**Reproduced** with two unrelated running sessions and a cancel request for an id that exists nowhere:

```
requested cancel of : exec-DOES-NOT-EXIST
sessions stopped    : ["exec-unrelated-A"]
>>> DEF-201 REPRODUCED: unrelated running session terminated
```

**Impact.** Any caller cancelling a stale, mistyped, or already-finished execution id silently
terminates a *different, live* execution. In a multi-execution or parallel run this destroys unrelated
work. It also violates invariant S.7 (explicit process ownership) and S.8 (cancellation semantics):
the cancelled execution is not the one requested, and no evidence records the substitution.

**Note on why Phase 01 missed it:** the defect is only reachable while a session is running. Phase 01
had no real harness and CP-07 was deferred, so it recorded the finding as unexercised rather than
guessing. That judgement was correct — and it means this P0 survived to Phase 02 unproven.

**Status:** OPEN. Repair is CP-06 work.

---

## EAM-P02-DEF-202 — Mission execution never invokes a harness (P0) — OPEN, REPRODUCED

**Directive reference:** §L.6, §AA, `P02-AC-067`. This is the defect that decides whether Phase 02 is
about consolidation or about *creating the missing link*.

**Observed.** Through the runtime's own mission control, on the built product:

```
created: mission_08b71cab… | status: created
started: {"started":true, "status":"active",
          "loop":{"status":"ESCALATED","iterations":10,"decisions":10,"plans":10,
                  "executions":0,"validations":0,"recoveries":0,"replans":0,
                  "stagnantIterations":10}}
```

**The mission ran ten loop iterations, produced ten decisions and ten plans, executed nothing, made no
validation calls, and escalated.**

**Diagnosis (source-grounded).**

- `MissionControl.start()` (`core/mission-interface/MissionControl.ts:87`) **does** reach an autonomous
  loop: `const loopResult = await this.runtimeFor(policy).run(missionId, 'USER_REQUESTED')`.
- The loop it starts is the null-planner chain identified in Phase 00 (`AutonomousLoopFactory`), whose
  planner produces plans that are never dispatched to a harness.
- `MissionEngine` (`core/mission/MissionEngine.ts`, 347 lines) has **no execution capability at all** —
  no `spawn`, no adapter reference, no runtime call. It manages mission and task *state* only:
  `createMission`, `transitionTask`, `acquireLease`, `recordEvidence`, `evaluateCompletion`.
- The component that *can* execute — `HarnessScheduler` (`core/execution/HarnessScheduler.ts`) — **is
  reachable only from `IntelligenceFactory` and `AutonomousLoopFactory`**, not from `MissionControl`,
  not from any CLI command, and not from the TUI.
- Nothing transitions a `READY` task into a harness attempt. `readyTasks()` returns them and no caller
  dispatches.

So there are **two disjoint half-runtimes**: one that owns mission state and a looping planner that
executes nothing (reachable from the CLI), and one that can execute harnesses but is only wired into
the intelligence/loop factories (reachable from `intelligence` and `loop` commands). **Neither is the
authoritative execution path the directive requires**, because the path a user actually reaches
(`run --mission`) cannot execute.

**Impact.** This is the "headline workflow does not function" finding of Phase 00, now localised to a
specific missing seam rather than described in general terms. It also means:
- CP-07's deferral is not the *only* reason execution is unproven: the mission path could not have
  executed even with a perfect harness installed.
- `stagnantIterations: 10` is the loop correctly detecting that it made no progress — the loop is
  honest; the wiring below it is missing.

**Status:** OPEN. The primary work of CP-07.

---

## EAM-P02-DEF-203 — Two `MissionControl` implementations (P1) — OPEN

**Source.** `core/mission-control/MissionControl.ts` (`MissionControlPlane`, 34 lines) and
`core/mission-interface/MissionControl.ts` (`MissionControl`, 406 lines).

`EamilOSRuntimeKernel` imports the **406-line** one. The 34-line `MissionControlPlane` is a thin
registry/projection layer with a **different API** — `create`/`register`/`get`/`list`/`readyTasks`/
`snapshot`/`start`/`pause`/`resume`/`cancel`/`refresh`/`reconcile`, all synchronous — while the
406-line one is async and owns policy, approvals, reports, history, verification and the loop.

The two are not interchangeable: `start()` in one returns `Mission`, in the other
`Promise<MissionStartResult>`. `snapshot()` exists only on the smaller one.

**Impact.** This is a genuine duplicate-authority hazard (invariant S.1). A future consumer can import
the wrong one and get a synchronous state projection that *looks* like mission control but never runs a
loop and never consults policy. Confirmed by construction in CP-02 while probing: my first probe called
`control.snapshot(...)` and hit `TypeError: control.snapshot is not a function` — the runtime's
MissionControl does not have it.

**Status:** OPEN. CP-05 / CP-08 consolidation.

---

## EAM-P02-DEF-204 — `cancel()` reports success without observing termination (P1) — OPEN

`UniversalHarnessAdapter.cancel()` returns `Promise<void>` and resolves after
`runtime.stop(sessionId)`. `AgentRuntime.stop()` then sets `session.status = 'stopped'`
**unconditionally** after awaiting `TerminalSessionManager.stopSession()`, which — since Phase 01
DEF-013 — does not throw on failure.

So: **no caller can distinguish "the process is gone" from "we asked it to stop."** This is
independently a violation of §H.8 and `P02-AC-028`, and it is the lifecycle contract defect Phase 01's
U.2/U.4 recorded without repairing.

**Status:** OPEN. CP-03 (contract) + CP-06 (observation).

---

## EAM-P02-DEF-205 — `run --mission` hides the failure (P2) — OPEN, REPRODUCED

Running `eamilos run --mission "…"` on the built CLI prints only:

```
Something went wrong
An unexpected error occurred.
Recovery: Try again. If the problem persists, run "eamilos doctor".
```

No mission id, no loop status, no reason. The error is swallowed by the `ErrorHumanizer`, and there is
no debug flag that reveals the cause (`EAMILOS_DEBUG=1` produced the same output). The user cannot tell
that a harness was never invoked, which is precisely the failure DEF-202 describes.

**Impact.** A user-facing symptom of DEF-202 that actively obstructs diagnosis. Recorded now because
`P02-AC-084` (exit status reflects outcome) and `P02-AC-075` (runtime outcomes represented
consistently) depend on it.

**Status:** OPEN. CP-08.
