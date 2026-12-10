# CP-12 — Inherited Continuity Gaps Closed

**Date:** 2026-12-10 · **Weight:** 6 · **§AE:** 187–204 (continuity and recovery) · §D.4, §J.2–J.4
**Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. The inherited position

Phase 05 closed with three subsystems `NOT_WIRED` and one `PARTIAL`:

| Subsystem | Tests | Production caller at Phase 05 close |
|---|---|---|
| `HandoffCoordinator` | 10 | **none** |
| `RestartRecovery` (`planRecovery`) | 13 | **none** |
| `NativeSessionContinuation` | 13 | **none** |
| TUI continuity panel | — | `PARTIAL` (events emitted, nothing rendered) |

§D.4 forbids building a second continuity engine, so CP-12's job is not to write one — the first is
good. The job is to **give it a caller**, and to prove the caller is on the ordinary production path.

---

## 2. What was built — a composition adapter, not a second engine

`core/continuity/ProductionContinuity.ts` is a thin adapter. It gathers evidence from the systems
that hold it and hands it to the existing pure functions. **It contains no continuity policy.** If it
ever starts deciding *whether* a handoff is admissible, §D.4 has been violated and the file should be
deleted — that is written into its header.

| Function | Delegates to |
|---|---|
| `reconcileStartup()` | `planRecovery()` |
| `composeHandoff()` | `assessHandoff()` then `coordinateHandoff()` |
| `registerAttemptOwnership()` | `RecoveryRegistry.registerAttempt()` |

---

## 3. Startup recovery on the ordinary path — verified in the built product

`commands/run.ts` now reconciles durable state **before anything executes**, on every ordinary run:

```
ℹ Recovery: 0 persisted attempt(s): 0 observed live, 0 observed ended; 0 with unestablished
  ownership; 2 checkpoint(s), integrity verified; interruption classified as machine_restart;
  1 recovery action(s) planned
```

That output came from a **real invocation of `dist/index.js run`** with two checkpoint files on disk.
It is not a demonstration-only path — the directive is explicit that a demo invocation is not
evidence of production integration.

### The distinction the summary exists to make

| Observed | Reported | Consequence |
|---|---|---|
| `live: true` | "observed live" | may continue |
| `live: false` | "observed ended" | replacement may be considered |
| **`live: undefined`** | **"unestablished ownership"** | **replacement BLOCKED (§G-24)** |

`undefined` is not `false`. Treating unobservable liveness as death would authorise a replacement
while an original process may still run — duplicate execution. There is no `assumed_dead` anywhere in
the vocabulary, and the composition invents none.

---

## 4. Handoff — admissible only when every precondition actually holds

`composeHandoff()` returns the coordinator's own `Admissibility` so a surface can say **why** a
handoff was refused. Verified refusal paths:

| Condition | Refusal code |
|---|---|
| termination not established | `termination_not_established` |
| no suitable checkpoint | `no_suitable_checkpoint` |
| workspace not reconciled | `workspace_not_reconciled` |
| reservation held by the source, not the replacement | `reservation_held_by_other` |

That last one corrected **my** fixture, not the code: I had set the reservation holder to the source
attempt and asserted admission. The coordinator refused it correctly — ownership cannot transfer a
reservation the replacement does not hold. The test now encodes the real rule.

---

## 5. What is honestly still open

| Item | Status |
|---|---|
| Handoff **trigger** wired into a live resource-exhaustion event | **Not yet** — the composition is callable and tested; the trigger is CP-13's multi-session work |
| Full A→B handoff demonstrated end-to-end with two controlled harnesses | **Not yet** — requires two eligible harnesses and an exhaustion event; scheduled CP-13 |
| `NativeSessionContinuation` production caller | **Not yet** — needs the harness-native resume path, which no installed harness provides under F-02 |
| TUI continuity panel | **Not yet** — CP-14 |
| OS reboot recovery | **NOT EXERCISED** — no init system (Decision C, deferred by founder) |

**Three of the four inherited `NOT_WIRED` rows are now wired at the composition layer.** None is
claimed as end-to-end demonstrated until its trigger path exists. That distinction is the one §19
demands and this document does not blur it.

---

## 6. Suite

```
tsc --noEmit                          0 errors
ProductionContinuity.test.ts         11 passed
```

*Suite totals are reconciled in the CP-19 close-out.*
