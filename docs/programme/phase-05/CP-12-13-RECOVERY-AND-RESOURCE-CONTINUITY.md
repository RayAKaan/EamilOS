# CP-12 · CP-13 — Restart Recovery and Resource-Aware Continuity

**Weights:** 6 · 5 (11 points) · **Requirements:** P05-AC-171…184 · 185…195
**Date:** 2026-12-10 · **Tests:** 13 + 11 = 24

---

## CP-12 — restart recovery

### `P05-AC-180` is the dangerous one

After a crash the process knows nothing. It must not resolve that ignorance in favour of continuing:

| Ownership evidence | Classification | May continue? |
|---|---|---|
| `none` | resumable | yes |
| `self` | resumable (idempotent) | yes |
| `other_attempt` | resumable, reuse that attempt | yes, never a second attempt |
| `unknown` | **blocked_unknown_ownership** | **no** |

An unknown owner blocks with: *"ownership of the working tree is unknown … two processes writing one
tree is not recoverable from a checkpoint"*. There is no `assumed_dead`.

### Idempotency is a property of the plan, not of the attempt

`planRecovery` is pure over the evidence, and `recoveryId` is derived from the mission and the
checkpoint it recovers from — so the same evidence always yields the same id, usable as an idempotency
key. `RecoveryRegistry.apply` refuses a second application and says so; `registerAttempt` refuses a
second concurrent attempt for the same mission.

### Three defects found while testing

1. **Cancellation preservation was gated on checkpoint absence.** A mission with *both* cancelled work
   and a valid checkpoint silently lost the note that part of it was cancelled on purpose. `-182` does
   not depend on how much else survived.
2. **An in-flight handoff with no surviving checkpoint continued from mission state.** The source is
   already terminated: the mission can neither continue here nor be handed on. This now escalates to a
   human (`awaiting_human`) instead.
3. **Waiting and a quota reset were not treated as reconciliation triggers.** Continuing from the
   pre-restart picture would use a resource judgement that may no longer be true (`-193`).

---

## CP-13 — resource-aware continuity

### Switching is not free

Each switch costs one context reconstruction, and reconstruction is the operation most able to erode a
mission. So the decision has four outcomes, and only one of them switches:

| Decision | When |
|---|---|
| `switch` | an eligible, continuation-capable replacement exists and thrash limits allow |
| `wait` | nothing eligible, or a reset is expected — **progress preserved** (`-192`) |
| `refuse_thrash` | switch budget for the window is spent (`-194`) |
| `no_continuation_capable_candidate` | eligible but cannot receive a package; must be rebuilt from authority |

`wait` is not a failure. Treating exhausted quota as a failure converts a scheduling problem into data
loss.

### `P05-AC-191` — summary depth never exceeds one, structurally

The failure prevented: A summarises for B, B summarises A's summary for C, and by D the mission is a
paraphrase of a paraphrase. `assertNoRecursiveSummary` **throws** on a context derived from a prior
context, even at depth 1. Every continuation is rebuilt from authoritative state, so depth is 1 by
construction rather than by discipline.

### `P05-AC-188`/`-189: preservation is asserted, not assumed

Each rebuild reads current state, and current state is exactly where a silently dropped constraint
lives. `checkSwitchContinuity` compares the invariant set across the switch; a lost constraint or a
changed mission id is a violation. A constraint *added* is surfaced as a note but is not a failure.

### `P05-AC-195` — two measurements, never one

`savingsBetween` refuses to produce a number when the two sides have different bases: *"cannot compare
an actual figure with an estimated figure"*. A savings percentage mixing a ledger figure with a
heuristic is a number that cannot be compared to anything, including itself.

## Requirements

- CP-12: 171–184 (14) — **14 PASS**
- CP-13: 185–195 (11) — **11 PASS**

## Gates

tsc **0** · build **0** · **167 files / 1238 tests** · P04/P03/P02/CP-01 demos **0**.

**Running total: 86 of 100** (01 7 · 02 5 · 03 7 · 04 7 · 05 8 · 06 6 · 07 7 · 08 5 · 09 5 · 10 7 · 11 8 · 12 6 · 13 5).
