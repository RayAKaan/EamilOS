# CP-06 · CP-07 · CP-08 — Workspace Reconciliation, Context Reconstruction, Budgeting

**Weights:** 6 · 7 · 5 (18 points) · **Requirements:** P05-AC-078…094 · 095…110 · 111…124
**Date:** 2026-12-10 · **Tests:** 15 + 22 = 37

---

## CP-06 — workspace and Git reconciliation

Tested against **real git repositories** created in a temporary directory. A mock would let a wrong
porcelain parser pass, and `-083`/`-084`/`-085` are claims about the actual index, worktree and
untracked set — no stub can establish them.

### Three design decisions that came from failure modes, not taste

**`P05-AC-090` is structural.** The module exports no `reset`, `clean`, `stash`, `revert`,
`discard` or `forceCheckout`. A test asserts the exported symbol list exactly. A prohibition a future
caller cannot invoke is worth more than one documented in a comment.

**`git status --porcelain=v1 -z`, not the line format.** Paths may contain newlines. A
line-splitting parser silently corrupts the change list for any repository holding such a file —
turning one change into two and inventing a path that does not exist. Tested with a file literally
named `weird\nname.txt`.

**Unknown is not clean.** A workspace that is not a repository reports `cleanliness: 'unknown'`,
never `'clean'`. A capture that guesses "probably clean" propagates the guess into a checkpoint a
replacement harness will trust.

### Two unknowns that had to be separated

CP-07 initially treated `cleanliness === 'unknown'` as always blocking. That made **every non-git
workspace unable to continue**, contradicting `P05-AC-091`. The distinction that matters:

| Condition | Blocking? | Why |
|---|---|---|
| Not a repository | **No** | no tracked state exists to be wrong about |
| Repository, status unreadable | **Yes** | there may be changes nobody can see |

---

## CP-07 — context reconstruction

`P05-AC-095` is a property of the **input type**: `ReconstructInput` has no field that could carry a
conversation, a transcript or a previous harness's account of itself. Continuation cannot depend on
one because one cannot be supplied.

### Authority precedence, applied

An unmet acceptance criterion is `mandatory`; a met one is `authoritative`. A lower-authority
decision that supersedes a higher-authority one is **reported as a contradiction** — newer is not
stronger, so the higher authority stays in force and both positions remain visible. Deleting the
loser would produce a contradiction nobody can audit.

---

## CP-08 — budgeting

### A measured number and a guess are different fields

`ContextUsage` carries `measuredTokens`, `estimatedTokens` and an explicit `basis`. A struct holding
either in one field would make `P05-AC-113` unenforceable the moment someone reported "context at 61%".

### The defect worth recording

The first implementation reserved mandatory items against the budget and then charged them **again**
in the fill loop. The doubled cost no longer fit, so mandatory constraints were **excluded from the
result** — the exact silent drop `P05-AC-119` forbids, reached by arithmetic rather than intent. Fixed
by reserving the mandatory floor once and marking those items as already-accepted. A refusal path
(`violation`) exists and is tested: if mandatory context cannot fit, preparation returns no text and
says to reduce the task scope.

### Summarisation without external intelligence

`P05-AC-124` / §X.37. No summariser is called unless the caller injects one; when absent or when
policy disallows it (`-121`), the item is dropped with a recorded reason. When it *is* used, the
original is preserved by artifact reference (`-122`) — a summary must never be the only copy.

---

## Requirements

| CP | Requirements | Status |
|---|---|---|
| CP-06 | 078–094 (17) | **17 PASS** |
| CP-07 | 095–110 (16) | **16 PASS** |
| CP-08 | 111–124 (14) | **14 PASS** |

## Gates

tsc **0** · build **0** · **161 files / 1173 tests** · P04/P03/P02/CP-01 demos **0**.

**Running total: 55 of 100** (CP-01 7 · 02 5 · 03 7 · 04 7 · 05 8 · 06 6 · 07 7 · 08 5).
