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
| EAM-P02-DEF-206 | **P0** | A child exiting during cancel crashes the whole runtime (unhandled EPIPE) | **REPAIRED — regression test fails without the fix** |
| EAM-P02-DEF-201 | **P0** | `UniversalHarnessAdapter.cancel()` terminates unrelated running executions | **REPAIRED — regression test fails without the fix** |
| EAM-P02-DEF-202 | **P0** | Mission execution runs 10 iterations with `executions: 0` — no harness is ever invoked | **REPAIRED (execution path) — completion/verification still open** |
| EAM-P02-DEF-203 | P1 | `MissionControlPlane` projection can diverge from the engine, serving a cancelled mission as active | **REPAIRED — regression test fails without the fix** |
| EAM-P02-DEF-204 | P1 | `stopSession()`/`cancel()` return no observed termination outcome | **REPAIRED — regression test fails without the fix** |
| EAM-P02-DEF-205 | P2 | Commands reported success (exit 0) for blocked, idle and failed-verification runs | **REPAIRED — exit status truthful across all mission commands** |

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

---

## Repair records — 2026-12-10

Full discipline applied: `OBSERVE → REPRODUCE → DIAGNOSE → REPAIR → REGRESSION TEST → VERIFY → RECORD`.
Every claim below is backed by a test that was **observed to fail** with the repair removed (§P.4).

### EAM-P02-DEF-201 — repaired

**Cause (confirmed by reading and by a process-level reproduction).** The `|| item.status === 'running'`
clause in `cancel()` let a cancel request with no matching session terminate whichever session happened
to be running.

**Repair.** `UniversalHarnessAdapter.cancel()` now resolves *only* the requested execution: an exact
session id match, or the session id recorded for that execution. When neither resolves, it stops
nothing. Stopping an unrelated process is a wrong kill, not a best effort, so "no match" must be a no-op.

**Regression test.** `src/__tests__/CancelTargeting.regression.test.ts`
- Spawns **two real child processes** (`/bin/sh` fixtures that record their own pid and sleep).
- Asserts liveness at the **OS level** via `process.kill(pid, 0)` — not timers, latency or promise
  settlement, which cannot distinguish "killed" from "slow" (§Q.3).
- Case 1 (the defect): cancel an execution that matches no session → the unrelated child stays alive.
- Case 2 (the control): cancel the session that owns the execution → that child **does** die. This
  second case is what proves the fixture really spawns and stops processes, so Case 1 cannot pass by
  simply never spawning anything.
- **Verified to fail:** reverting `cancel()` to the original implementation makes Case 1 fail and
  Case 2 pass — exactly the defect signature. Restored afterwards.

**Not claimed.** These are fixture harnesses. Nothing here is real-harness verification, which is
founder-deferred (§B.2).

### EAM-P02-DEF-202 — execution path repaired, completion still open

**Cause (two parts, both confirmed by running the product).**
1. `AutonomousLoopEngine.execute` is reachable only for `EXECUTE | RETRY | REASSIGN`, which are
   produced by an intelligence-layer decision. With no provider, `plan` returns `planned: false`,
   the loop `continue`s before `execute`, and 10 iterations produce `executions: 0` — intelligence
   was silently gating all direct work.
2. Nothing dispatched READY tasks deterministically, and a mission created from a goal alone has
   `taskIds: []` — there was no work to dispatch in the first place.

**Repair (no second engine, no workaround).**
- **New** `core/execution/MissionTaskDispatcher.ts` — a thin seam that reuses `HarnessScheduler`,
  `HarnessRegistry` and `CoordinationEngine`. It contains no adapter logic, never transitions a task
  to `COMPLETED`, and reports `NO_ELIGIBLE_HARNESS` as a blocked condition instead of throwing into
  a loop.
- `MissionControl.start()` — dispatch-first branch (`executeThroughHarnesses`, default off; enabled by
  the runtime kernel unless `EAMILOS_MISSION_DISPATCH=off`). Mission orchestration still decides *what*
  work is; the runtime still owns *how*. `MissionEngine` is not coupled to any individual harness.
- **Blocked/idle classification.** `DispatchSummary` gained `idle`. A blocked mission returns an
  actionable reason and **does not run the autonomous loop**; an idle mission (no executable work)
  says so. Previously both fell through into the loop, which is how 10 meaningless iterations and an
  `ESCALATED` status were produced on an empty graph.
- Basic execution requires no intelligence provider (§L.5/§L.8): the dispatch path is provider-free.

**Regression tests.** `src/__tests__/MissionDispatch.regression.test.ts` (6) and
`src/__tests__/MissionControlBlocked.regression.test.ts` (3):
- a READY task reaches a harness with no provider configured, and the workspace actually changes;
- execution success is **not** completion — the task is parked at `VALIDATING`, never `COMPLETED`;
- no eligible harness → actionable blocked reason, **one** pass, no spinning;
- an `AUTH_REQUIRED` harness is not executed;
- a goal-only mission is reported **idle** with an explanation and the autonomous loop is **not run**
  (a counting stub asserts `loopRuns === 0`);
- **Verified to fail:** disabling the dispatch branch (`if (false && this.executeThroughHarnesses)`)
  makes both blocked-path tests fail. Restored afterwards.

**Verification snapshot (this sandbox).** `tsc --noEmit` 0 · `npm run build` 0 · **120 files / 666
tests green** (baseline was 117/655; the 11 new tests account for the delta and no existing test broke).
`run --mission "<goal>"` with no harness now reports `idle` with a reason and exits **2**, where it
previously reported `ESCALATED` with `executions: 0` and exited 0.

**Still open under DEF-202 — not claimed as done.**
- **Completion/verification.** Nothing promotes `VALIDATING` → `COMPLETED`. The runtime has no
  verification step, so a mission with real work runs but cannot finish. This belongs to CP-03
  (lifecycle contract) and the verification checkpoint.
- **No real-harness verification.** Every harness in this sandbox is absent or `AUTH_REQUIRED`
  (`claude-code`: installed, `AUTH_REQUIRED`). Installing or authenticating one is founder-deferred
  (§B.2) and was not attempted.
- **Goal→tasks decomposition.** A goal alone still creates no tasks. That is now reported honestly
  rather than hidden, but planned decomposition is not implemented in Phase 02.

### EAM-P02-DEF-205 — repaired

**Two distinct problems, both fixed.**

**1. Exit status was not an engineering statement.** Each command decided its own code. Verified
through the installed package before the repair:

```
eamilos run --mission "<goal>"      -> exit 0  (nothing executed)
eamilos mission run "<goal>"        -> exit 0  (created and started, could never execute)
eamilos mission start <blocked id>  -> exit 0  (printed BLOCKED_RESOURCES as JSON)
```

**Repair: `core/cli/ExitCodes.ts` is now the single authority.** One exhaustive map from outcome class
to exit code, so a caller can distinguish every case:

| Outcome | Code |
|---|---|
| VERIFIED_SUCCESS | 0 |
| BLOCKED (missing resource) | 2 |
| IDLE (no executable work) | 3 |
| EXECUTION_FAILED | 4 |
| VALIDATION_FAILED | 5 |
| CANCELLED | 6 |
| TIMED_OUT | 7 |
| INCOMPLETE (work remains) | 8 |
| INVALID_USAGE | 64 |
| RUNTIME_FAILURE | 70 |
| ACCEPTED_ASYNC | 75 |

**Only `VERIFIED_SUCCESS` may be 0.** A test asserts that every class maps to a distinct non-zero code
and that cancelled outranks `completed: true`, so a mission cancelled mid-flight can never exit 0.

**2. `mission` subcommands bypassed the authoritative runtime configuration.** Every subcommand did
`new MissionControl()`, leaving `executeThroughHarnesses` at its `false` default. The kernel enables the
execution lifecycle, so `mission run` created missions that could never execute while `run --mission`
could — same runtime, different behaviour depending on which command was typed. Found only by running
the installed package, not by reading. All 18 constructions now go through one `missionControl()` factory
configured identically to the kernel.

**Verified through the installed package after the repair:**

```
eamilos run --mission "<goal>"              -> exit 3, readiness AWAITING_PLANNING
eamilos mission run "<goal>"                -> exit 3, readiness AWAITING_PLANNING
eamilos mission start <mission with task>   -> exit 2, readiness BLOCKED_RESOURCES
```

**Still open (separate from DEF-205, tracked under CP-09):** `ErrorHumanizer` still collapses an
unexpected exception to "Something went wrong" unless `--debug` is passed. That is a legibility gap in
error presentation, not an exit-status gap, and it is recorded rather than quietly widened into this
defect's scope.

### DEF-203 — corrected diagnosis and repaired

**Correction to an earlier claim.** This register previously described DEF-203 as "two `MissionControl`
implementations with incompatible APIs". That was wrong, and the code disproved it: `mission-control/`
exports `MissionControlPlane`, not `MissionControl`. There is exactly **one** class called
`MissionControl` (in `mission-interface/`). The barrel file `core/index.ts` never had a name collision —
`MissionControl` resolved to the interface class whether or not `mission-control` was star-exported.

The wrong claim was caught by writing a regression test and observing that it **passed against the
defective configuration**. A gate that cannot fail is not proof (§P.4), and here it exposed the premise
as false. The test was then rewritten around the real defect.

**The actual defect (reproduced).** `MissionControlPlane` keeps a durable projection of mission records
in `MissionControlStore` so it can list and query across missions. That projection is legitimate.
What was not: `list()` filtered `store.list(query)` **by the query first**, so a record's *stored*
status decided whether it was returned. A mission cancelled through the operator surface
(`MissionControl`, which shares the same `MissionEngine`) was written to the engine but the plane's
stored record still said `active`, so:

```
mission cancelled via MissionControl
plane.list({status:'active'})  -> the cancelled mission was still returned
```

That is a competing truth: two surfaces answering differently about the same mission.

**Repair.** `list()` now treats the engine as the authority and the store as a projection: it iterates
stored records, re-reads each from the engine, filters on the **engine's current status**, honours
`status: []`, `projectId` and `limit`, and **drops** records the engine no longer knows about instead of
serving ghosts.

**Regression test.** `src/__tests__/MissionControlProjection.test.ts` (4 tests) drives both surfaces
over one engine and asserts the projection follows the authority: cancel, start/pause, completion
reached outside the plane, and disappearance of unknown missions.
**Verified to fail:** before the repair, "does not report a cancelled mission as active" failed with
the cancelled mission still listed.

**What was deliberately *not* done.** The two surfaces were not merged. They serve different layers —
per-mission operator control (`MissionControl`) versus cross-mission coordination with durable
aggregate queries (`MissionControlPlane`) — and merging them would either bloat the operator surface or
lose the durable aggregate. Authority is now single (the `MissionEngine`) while the two interfaces
remain; that is the §A.4 requirement, satisfied without a forced merge.

### DEF-204 — repaired

**Defect.** `TerminalSessionManager.stopSession()` returned `void` and
`UniversalHarnessAdapter.cancel()` returned `void`. Both performed the right *actions* — escalating
SIGINT → SIGTERM → SIGKILL across the process group — but neither **observed** the result. A caller
therefore could not distinguish:

- the process is confirmed gone
- the process was asked to stop and may still be alive
- the id was unknown and nothing was attempted

Reporting an execution CANCELLED on that evidence is cosmetic cancellation.

**Repair.**
- `StopResult` now carries `terminated`, `alreadyExited`, `escalatedTo` and an explicit `uncertainty`.
- `stopSession()` verifies liveness with `process.kill(pid, 0)` after the escalation ladder and
  reports `terminated: false` with an explanation if the process survived SIGKILL.
- `AgentRuntime.stop()` only marks a session `stopped` when termination is confirmed; otherwise the
  session records `failed`, so state cannot claim a dead process.
- `UniversalHarnessAdapter.cancelObserved()` returns the same observation. `cancel()` keeps its `void`
  signature for the existing `HarnessAdapter` contract and delegates to it.
- `stopAll()` returns one observed result per session.

**A bug introduced and caught during this repair.** The first version treated "no process handle
found" as `alreadyExited: true, terminated: true`. A probe showed an unknown session id reporting
success. That is the same false success the defect is about, moved one level up. Corrected: an unknown
id is `terminated: false` with `uncertainty`; a known-but-handleless session that was never observed to
exit is explicitly **unknown**, not dead.

**Regression test.** `src/__tests__/ProcessTermination.test.ts` (7 tests), every liveness assertion made
at OS level with `process.kill(pid, 0)`:
- normal termination confirms the process is gone;
- a child that traps and ignores SIGINT/SIGTERM is escalated to **SIGKILL** and dies (real escalation,
  ~3s);
- a grandchild is terminated too, not just the leader;
- a naturally-exited process reports `alreadyExited` and `escalatedTo: 'none'`;
- repeated cancellation is safe and idempotent;
- an unknown session id signals nothing and reports uncertainty while a bystander stays alive;
- `stopAll` terminates every session with one observed result each.

**Not claimed.** `/bin/sh` fixtures verify process supervision only. No AI harness was cancelled
because none could be authenticated in this environment (founder-deferred, §B.2).


---

## EAM-P02-DEF-206 — unhandled EPIPE on cancel crashes the runtime (P0) — REPAIRED

**Found by:** the CP-12 integrated demonstration, not by reading code. The first execution that
finished *just* before its cancellation was attempted killed the whole Node process:

```
Error: write EPIPE
    at TerminalSessionManager.stopSession (TerminalSessionManager.js:111)
Emitted 'error' event on Socket instance
Node.js v20.20.2     <- process terminated
```

**Cause.** `stopSession()` writes Ctrl-C (`\x03`) to the child's stdin as its first, polite escalation
step. If the child has already exited, that write raises `EPIPE`. The write was wrapped in a synchronous
`try/catch`, which **cannot** catch it: Node surfaces the failure asynchronously as an `'error'` event on
the socket, and an unhandled `'error'` event terminates the process. So a harness that finished slightly
too fast crashed the entire runtime — including every other execution it was supervising.

**Repair.** The stdin write is now guarded on `stdin.writable && !stdin.destroyed` with an `'error'`
listener attached, and the spawn-time pipes (`stdin`, `stdout`, `stderr`) each carry an `'error'`
handler. Only the peer-gone case is swallowed; cancellation liveness is still decided by
`process.kill(pid, 0)`, not by the write succeeding.

**Regression test.** `src/__tests__/ProcessTermination.test.ts` — two cases that stop an already-exited
process, once and three times. Without the guard these crash the test worker rather than failing an
assertion, which is exactly the observable behaviour of the defect.

**Why this matters more than its size.** The failure mode was not "cancellation is unreliable"; it was
"cancellation of a *finished* execution takes down every concurrent execution". In a multi-mission
deployment that is a denial of service triggered by good news.
