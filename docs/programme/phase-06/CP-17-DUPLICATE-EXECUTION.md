# CP-17 — Duplicate-Execution Prevention That Survives a Restart

**Date:** 2026-12-10 · **Weight:** 4 · **P05-AC-184, §G-23/24** · **Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. The hole

`RecoveryRegistry.registerAttempt()` enforces *"at most one active attempt per mission"* in a
`Map`. The map is in the process.

| Step | What happened | What the guard knew |
|---|---|---|
| 1 | process 1 claims mission M for attempt A, starts working | M → A |
| 2 | process 1 dies; **A may still be running** | *nothing — the map died with it* |
| 3 | process 2 starts, considers attempt B | "no conflict", claims, **launches a second process** |

Step 2 is not an edge case; it is any crash, any `Ctrl-C`, any restart. CP-12/14/16 proved that
*unknown ownership blocks replacement* **inside one process lifetime**. This closes the lifetime gap.

---

## 2. Why this is a composition, not a second authority (§D.4)

`TaskStore` already persists per-task state to `.eamilos/tasks.json`, including `status` and `attempts`.
A second durable store for ownership would be two records that can disagree about whether an attempt is
active, with no rule for which wins — exactly what §D.4 forbids.

`DurableAttemptRegistry` **wraps `TaskStore`** under a reserved task-id prefix (`eamilos.attempt.`) and
adds only:

1. a **mission-scoped** view (`TaskStore` models work, not ownership claims), and
2. the **reconciliation rule** below.

---

## 3. The three answers, which are not the same answer

| Observation of the prior attempt A | Claim by B | Why |
|---|---|---|
| **live** | refused `held_by_other_attempt` | two processes, one mission |
| **unobserved** | refused `ownership_unknown` | **unobserved is not ended (§G-24)** |
| **observed ended** | accepted | superseding a finished attempt is legitimate |
| none recorded | accepted | nothing to supersede |
| same attempt | accepted — **idempotent** | a retry is not a duplicate |

The middle row is the whole point. A system that answers *"probably fine"* there is the system that
runs the work twice.

**The API makes the wrong thing unexpressible.** `claim()` *requires* a `livenessOf` function. There is
no default and no `assumeEnded()`. A caller must state what it saw.

---

## 4. P06-D-20 (P1, fixed) — superseding created the ambiguity it refuses

`claim()` with observed-ended recorded the **new** attempt and left the old one `running`. The result
was two active records for one mission — the exact state the guard refuses elsewhere as
`ownership_unknown`. **The guard would have blocked the very next attempt, having itself created the
ambiguity.**

Caught by asserting the postcondition rather than only the return value: the claim returned
`accepted: true` correctly, and the durable state it left behind was wrong. Now the supersede branch
closes the prior record, which is not an assumption — the caller has just observed the end.

`markEnded()` exists only for a recorded observation. There is no `assumeEnded()`, and the comment on
that method says why: every route to duplicate execution passes through some version of *"it is
probably finished by now"*.

---

## 5. Evidence

The tests construct step 3 the way a restarted process does — **a second registry instance over the
same directory** — not by clearing a map inside one instance. Clearing a map would test the map; a new
instance tests the durability.

| Test | Assertion |
|---|---|
| live after restart | refused, `heldBy: attempt-A` |
| unobserved after restart | refused `ownership_unknown`; **the blocked attempt was not half-recorded** |
| observed ended | accepted, prior record retained *and closed* |
| recorded end | no observation needed afterwards |
| same attempt | idempotent, exactly one active record |
| two missions | independent, both active |
| pre-broken invariant | reported, not resolved by picking a winner |

---

## 6. Honest limits

| Item | Status |
|---|---|
| Duplicate prevention across a **real process crash** of the CLI | **TESTED at the store layer** — the registry is rebuilt from disk; the CLI binary is not killed mid-run here |
| Two CLIs racing for one mission **simultaneously** | **NOT TESTED** — `tasks.json` has no file lock; a true race needs advisory locking and is recorded as open |
| Duplicate prevention across OS reboot | **DEFERRED (Decision C)** |
| `RecoveryRegistry` (in-memory) replaced everywhere | **NOT DONE** — `registerAttemptOwnership` in CP-12 still uses it for in-process ordering; the durable registry is the cross-restart authority. Two authorities exist momentarily and the reconciliation between them is CP-18 |

That last row is a real, named gap rather than a satisfied one.

---

## 7. Suite

```
tsc --noEmit                        0 errors
DurableAttemptRegistry.test.ts      9 passed
full suite                        182 files / 1362 tests PASS   (baseline 173/1300)
```
