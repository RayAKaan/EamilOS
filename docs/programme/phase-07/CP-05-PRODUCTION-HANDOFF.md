# CP-05 — Production Handoff / P07-AC-011 (FD-006 §5)

**Status:** implementation complete, production caller established, counterfactual demonstrated.
**P07-AC-011:** was `NOT MET` (normalised to `FAIL` under FD-006 §2). Now **MET at CP-05 level**, with one honest limit recorded in §6.
**Weight:** CP-05 weight is **not** self-released; allocation remains withheld pending founder allocation ruling (see `ALLOCATION-LEDGER.md`).

---

## 1. The gap, stated exactly

FD-006 §5 does not say the handoff was broken. It says:

> P07-AC-011 is an **inherited implementation gap, not an external verification limitation**.

`composeHandoff`, `assessHandoff` and `CheckpointStore` were all correct and all tested. What did
not exist was **a production caller**. Every invocation of the handoff in Phase 06 was:

| Phase 06 pattern | Why it was not production evidence |
|---|---|
| a hand-written checkpoint verifier | substituted the authority that was supposed to decide |
| a manually supplied reservation | supplied the fact the flow must establish |
| a replacement the test launched itself | performed the action under test |

§7 states the conclusion: *component existence ≠ product integration*. CP-05 was the wiring, not a
second implementation.

## 2. What was built

| File | Role |
|---|---|
| `src/core/continuity/ProductionHandoff.ts` | performs a handoff using the real store, real workspace capture, real ownership, real backend |
| `src/core/continuity/ProductionRecoveryHandoff.ts` | **the production caller.** Observes termination, asks the resource authority, delegates |
| `src/core/runtime/MissionRuntimeDriver.ts` | `recover()` now invokes the caller before re-queueing |

### The production path, traced end to end

```
RuntimeController.run
  └─ execute() returns status RECOVERABLE | QUOTA_EXHAUSTED | WORKER_LOST
       └─ transition('RECOVERING')                                    RuntimeController.ts:41
            └─ driver.recover(missionId, …)                           RuntimeController.ts:44
                 └─ MissionRuntimeDriver.recover                       MissionRuntimeDriver.ts:228
                      └─ recoverWithHandoff(taskId)
                           └─ attemptRecoveryHandoff                   ProductionRecoveryHandoff.ts
                                ├─ missionOwnership(workspaceRoot, missionId)   ← who holds it
                                ├─ backend.listOwned / facts                    ← termination, observed
                                ├─ ResourceGate.routing.route + reserve         ← eligibility, asked
                                └─ performProductionHandoff
                                     ├─ captureWorkspaceState                   ← workspace, as it is
                                     ├─ CheckpointStore.create + verify          ← checkpoint, verified
                                     ├─ composeHandoff / assessHandoff           ← admissibility
                                     ├─ claimMissionOwnership                    ← ownership transfer
                                     └─ backend.start                            ← replacement, real
                      └─ requeueToReady (only for tasks NOT handed off)
```

No step is skipped and no step is simulated. The replacement is a real terminal process; the
checkpoint is a real file whose integrity the store re-verifies; ownership is the same durable
record `run` and `mission run` consult.

### Authorities reused, not duplicated

| Decision | Authority | Where it lives |
|---|---|---|
| Is termination established? | `assessHandoff` / `terminationEstablished` | `HandoffCoordinator.ts` |
| Is the checkpoint usable? | `CheckpointStore.verify` | `ContinuityCheckpoint.ts` |
| Is the workspace reconciled? | `captureWorkspaceState` | `WorkspaceReconciliation.ts` |
| Is the replacement eligible? | `ResourceGate` → `ResourceRouter.route` | `resources/` |
| Does it hold the reservation? | `ResourceRouter.reserve` | `resources/Reservations.ts` |
| May ownership transfer? | `claimMissionOwnership` | `MissionIdentity.ts` |

One logical authority per operation (§7). The new files decide nothing.

## 3. Fifteen required behaviours (§5)

| # | Behaviour | Status | Evidence |
|---|---|---|---|
| 1 | interruption detected from observation, not assumption | **MET** | `observeTermination` returns `unknown` when nothing carries the label |
| 2 | termination independently verified | **MET** | live-source test: a real `sleep 45` terminal ⇒ no transfer |
| 3 | checkpoint created durably | **MET** | `ckpt-0000-…` on disk under `.eamilos/checkpoints` |
| 4 | checkpoint integrity verified by the store | **MET** | `CheckpointStore.verify`; unusable store ⇒ `state_directory_unusable` |
| 5 | workspace captured before anything moves | **MET** | `captureWorkspaceState` + dirty-workspace test |
| 6 | replacement eligibility from the resource authority | **MET** | `ResourceRouter.route`; `no_eligible_resource` refuses |
| 7 | reservation held by the replacement | **MET** | `reservation_held_by_other` refuses (P06-D-16 preserved) |
| 8 | admissibility decided before any side effect | **MET** | `assessHandoff` is pure and runs first |
| 9 | ownership transferred through the unified record | **MET** | claim moves to replacement, generation 2 |
| 10 | superseded attempt closed | **MET** | `claimMissionOwnership` closes the prior record on supersede |
| 11 | replacement launched as a real process | **MET** | real terminal, `facts().termination.exitCode === 0` |
| 12 | continuation context delivered | **MET** | file in the 0700 state dir, >50 bytes, contents from the checkpoint |
| 13 | context is not executable content | **MET** | delivered by file path; never interpolated into argv (§V.6) |
| 14 | refusal leaves the source untouched | **MET** | refused handoff preserves claim, generation, live terminal |
| 15 | missing backend classified BLOCKED, not passed | **MET** | `no_terminal_backend` / `no_terminal_observer` |

## 4. The counterfactual

FD-006 §5: *"removing production handoff invocation must cause the continuation workload to fail."*

Expressed as **configuration**, not a code edit, so it cannot pass by accident:

```
driver WITH    recoveryHandoff → performed: true, replacement launched, ownership gen 2
driver WITHOUT recoveryHandoff → recoveryHandoffReport: null
                                 0 terminals carry eamilos.source-attempt=<source>
                                 ownership still names the dead source at generation 1
                                 task returns to READY (the pre-existing fallback)
```

Both runs start from the **same** condition: a real source process that really ran and really
ended. So the difference is attributable to the invocation alone.

## 5. Defects found and fixed while wiring this

### P07-D-05 — `recover()` claimed to re-queue tasks it never re-queued (P1, fixed)

The pre-existing recovery loop did:

```ts
for (const task of recoverable) {
  try { this.advance(missionId, task.id, 'READY'); } catch { /* swallowed */ }
}
return { recovered: true, message: `Returned ${recoverable.length} interrupted task(s) to READY.` };
```

`TaskGraph.TRANSITIONS.RUNNING` does **not** include `READY`. The legal path is
`RUNNING → RECOVERABLE → READY`. So for exactly the case recovery exists for — a task interrupted
mid-`RUNNING` — the single call always threw, the `catch` hid it, and the message reported a
re-queue that never happened. The task stayed `RUNNING` while the runtime believed it was `READY`.

This is a message asserting an outcome no code verified, and it was invisible because the failure
was caught. Fixed with `requeueToReady`, which walks the permitted path and **counts** what it did:

```
Returned 1 of 1 interrupted task(s) to READY. Handoff: …
```

with any straggler named: `; 1 could not be re-queued: task_x (still RUNNING)`.

### P07-D-06 — an unusable state directory crashed the handoff (P2, fixed)

`new CheckpointStore(stateDir)` creates the directory, so it throws *outside* the `try` that was
meant to turn a missing checkpoint into a refusal. An unwritable state dir produced
`EACCES … mkdir` from deep inside recovery instead of `state_directory_unusable`. A caller cannot
report what it cannot catch. Now refused with a code.

### P07-D-07 — absent termination was a `TypeError`, not a refusal (P2, fixed)

`assessHandoff` calls `terminationEstablished(environment.termination)`, which reads `.kind`. An
absent termination field made that `Cannot read properties of undefined` — a crash where the
`termination_not_established` refusal was required. The guard was never wrong; the caller never
reached it. An absent observation is now expressed as `kind: 'unknown'` with a reason.

### P07-D-08 — `buildContinuationContext` wrote every mission's context to shared `/tmp` (P2, fixed)

```ts
const dir = checkpoint === null ? '/tmp' : '/tmp';   // dead ternary
… require('node:fs') …                              // require() inside ESM
```

A ternaried-to-identical-branches expression that *looked* configurable and was constant. Every
mission's continuation context — which carries objectives and workspace paths (§V.3) — landed in the
system temp directory instead of the 0700 state dir. Fixed to write into `stateDir` via a top-level
import. The test that asserted the `/tmp` path was itself part of why this stayed invisible.

### P07-D-09 — ownership liveness was a hardcoded `'ended'` (P2, fixed)

`claimMissionOwnership` was called with `livenessOf: () => 'ended'`, justified by "the coordinator
only admits established termination". True premise, invalid inference: it made the ownership guard
unable to disagree with the coordinator, so the two authorities were one authority. Now derived from
the same evidence — `terminationEstablished(termination) ? 'ended' : 'unknown'` — so a change in
admissibility cannot silently transfer ownership.

## 6. Honest limits

1. **Invocation boundary is `MissionRuntimeDriver.recover`, not a startup scan.** A process that
   dies *without* the runtime reaching `RECOVERING` (e.g. SIGKILL of the whole CLI before any
   `RECOVERABLE` result is recorded) is not yet detected on next start. That is the **startup
   recovery** item, explicitly scheduled next by FD-006 §6, and it is why CP-05 is not being claimed
   as full P07-AC-011 satisfaction.
2. **`attemptRecoveryHandoff` supplies discovery facts for the controlled harness.** In the test the
   harness is a declared fixture with `provider_documented` evidence; the product path obtains the
   same facts from `UniversalAgentRegistry.health()`. No real harness was installed or authenticated
   (F-02).
3. **The replacement's command is a real but trivial `sh -c`.** It proves process launch, labels,
   and context delivery; it does not prove a *harness* resumed the work. Harness resumption remains
   `NativeSessionContinuation`'s decision-only territory.
4. **Reservations are in-memory in `ReservationLedger`.** A reservation held by a handoff does not
   survive a restart of the process that took it. Not exercised by CP-05, and not claimed.
5. **`skippedReason` strings are part of the observable surface.** They are asserted in tests, so
   editing them changes test outcomes; this is deliberate (a silent rename of "no handoff happened"
   should be a test failure, not a quiet log change).

## 6a. An honest BLOCKED finding from the end-to-end binary run

Driving the built binary (`dist/index.js mission run --dir …`) over a real crashed workspace, with
startup recovery live, produced:

```
Startup recovery: Scanned 9 mission(s). 1 interrupted: 0 task(s) continued in a replacement,
                  1 returned to the queue.
  m-crash00005: 1 interrupted, 0 continued, 1 re-queued
    - replacement_ineligible: the resource authority selected no harness for a replacement
      (no_eligible_resource); an ineligible replacement is not replaced
```

The cause is not a defect. `collectDiscoverySignals()` in the real environment reports:

```
opencode: installed=false   claude-code: installed=false   gemini-cli: installed=false
… 35 harnesses, all installed=false
```

**No AI harness is installed, and F-02 forbids installing one or supplying provider credentials.**
The resource authority therefore has no eligible resource, and refuses the replacement. The system
does the correct thing: it re-queues the task cold and *says exactly why* it could not continue it.

Consequences, stated plainly:

| Claim | Status |
|---|---|
| startup recovery finds and re-queues interrupted missions, in the real binary | **MET** — observed |
| the re-queue uses the legal `RUNNING → RECOVERABLE → READY` path | **MET** — task verified at `READY` |
| refusal reasons reach the user instead of being swallowed | **MET** — printed verbatim |
| a **full handoff with a real, installed harness** in the real binary | **BLOCKED under F-02** |
| a full handoff demonstrated with declared discovery facts (fixture authority) | **MET** — `RecoveryHandoff.test.ts` |

The last two rows are the important distinction and must not be merged. The suite proves the handoff
mechanism works when a resource authority says a resource is eligible; that authority's facts are
supplied through `loadResourceAuthority`'s documented `discovery` parameter, which is the product's
own supported wiring. What has **not** been demonstrated — and cannot be under F-02 — is a
replacement running on an actual installed coding agent. That is a **BLOCKED** requirement, not a
pass, and not a founder-deferred verification: the implementation is present and exercised; the
environment it needs is prohibited.

This belongs to the same class as `P07-AC-009` (installed-package smoke test, retry at CP-23).

## 7. Test evidence

| Suite | Result |
|---|---|
`ProductionHandoff.test.ts` | 6 passed — real repo, real backend, real replacement, dirty-workspace survival, three refusal paths
`RecoveryHandoff.test.ts` | 5 passed — production caller via `recover()`, **counterfactual**, live-source non-transfer, BLOCKED-without-backend, ownership preservation on refusal
`src/core/runtime/` | 8 passed
`src/core/continuity/` | all passed
**full suite** | **188 files / 1413 tests passed, 0 skipped, 0 failed**
`tsc --noEmit` | clean
`npm run build` | clean

Environment: `HOME=/tmp/fakehome2`, real `herdr-core` via `hc server start`. A run without the core
**skips** the live cases with a reason and does not report them as passing (§10).
