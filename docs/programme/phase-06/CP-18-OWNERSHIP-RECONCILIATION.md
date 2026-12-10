# CP-18 — Two Ownership Records, One Defined Order

**Date:** 2026-12-10 · **Weight:** 3 · **§D.4, §G-24** · **Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. The gap CP-17 named

CP-17 closed duplicate execution across restarts and ended with a named gap rather than a satisfied
row:

> *"`RecoveryRegistry` (in-memory) replaced everywhere — **NOT DONE**. Two authorities exist
> momentarily and the reconciliation between them is CP-18."*

That is the precise shape §D.4 forbids: two records that can disagree about whether an attempt is
active, with no rule for which wins.

---

## 2. The rule

`claimMissionAttempt()` claims through both, in this order:

| Step | Record | Why this position |
|---|---|---|
| 1 | `RecoveryRegistry` (memory) | cheapest check; catches same-process duplicates instantly, including a race the durable read-then-write could miss (no file lock yet) |
| 2 | `DurableAttemptRegistry` (**authoritative**) | it is the one that survives the process |
| 3 | rollback on refusal | a refused claim must leave no residue |

**Why the durable record wins a disagreement.** Both failure modes are bad, but they are not equally
bad: trusting memory over disk yields **duplicate execution**; trusting disk over memory yields **a
refusal the user can read and act on**. The asymmetry decides it, and the outcome says so explicitly
rather than resolving silently — `decidedBy` reports `'memory'` or `'durable'`, and a genuine
disagreement is its own refusal code, `records_disagree`.

---

## 3. P06-D-21 (P1, fixed) — a refusal that leaves residue becomes a permanent block

Rolling back meant undoing an in-memory registration. `RecoveryRegistry` had no way to do that, and the
obvious shortcut is fatal: registering a **sentinel attempt** to stand for "nobody". A sentinel looks
like a live attempt to every reader — precisely the ownership ambiguity §G-24 forbids, manufactured by
the recovery code itself.

Added `RecoveryRegistry.releaseAttempt()`, deliberately narrow: it can only **clear**, never transfer.
Ownership transfer stays in the handoff path, where it is admissibility-checked.

Without it, a claim that succeeded in memory and was refused on disk would leave the mission
unclaimable **forever, by anyone, in that process** — a refusal that permanently blocks a mission
nobody owns. One test asserts exactly this: after a refusal, a legitimate attempt must still succeed.

---

## 4. Evidence

| Test | Assertion |
|---|---|
| both agree | accepted, `decidedBy: 'durable'` |
| in-memory duplicate | refused `duplicate_in_process`, **before** touching disk |
| prior attempt on disk only (a restart) | refused `ownership_unknown`, `heldBy` names the disk record |
| **residue** | after a refusal, a later claim with observed-ended **succeeds** |
| **poisoning** | after a refusal, a *different* attempt can still claim once the prior ended |
| observation pass-through | `livenessOf` receives the **actual** prior attempt id, not a fabricated one |
| live prior | `held_by_other_attempt`, detail says *"observed live"* |
| same owner re-claiming | idempotent; exactly **one** active record on disk |

---

## 5. `registerAttemptOwnership` had zero callers

The CP-12 helper it replaces was exported and never called by anything — the same disease as
`P05-D-07`. It is superseded by `claimMissionAttempt`, which is the one path with a rule and tests.

---

## 6. Honest limits

| Item | Status |
|---|---|
| A true simultaneous race between two CLIs | **NOT TESTED** — `tasks.json` has no file lock; the in-memory check narrows the window but does not close it. Recorded as open, **not** as mitigated. |
| `claimMissionAttempt` called from `commands/run.ts` | **NOT DONE** — the function is composed and tested; the CLI call site is CP-19's integration close-out |
| Duplicate prevention across OS reboot | **DEFERRED (Decision C)** |

---

## 7. Suite

```
tsc --noEmit                        0 errors
OwnershipReconciliation.test.ts     8 passed
full suite                        183 files / 1370 tests PASS   (baseline 173/1300)
```
