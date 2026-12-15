# CP-13 — Multiple Sessions, Exact Cancellation, Isolation

**Date:** 2026-12-10 · **Weight:** 4 · **§11, §7** · **Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. What was asked

Distinct session and attempt identity · correct resource and workspace attribution · isolation of input,
output, cancellation, observation and recovery · **exact cancellation using at least two independently
identifiable processes** · exclusion preserved (concurrency is not permission for unsafe concurrent
writes).

**Not asked, and not done:** a scheduler or a fleet. §11/§23 forbid beginning Phase 07. This proves
the primitives such a scheduler would consume.

---

## 2. Two defects found by writing the test honestly

### P06-D-13 (P1, fixed) — `execute()` could not express an interactive session

`execute()` settles before it returns. That is correct for a one-shot attempt and *impossible* for
"two sessions alive at once": the multi-session test blocked for the process's whole lifetime.

Added `openSession()` — opens a terminal, returns `{attemptId, address, pid}` without waiting. The
`address` is the same identity used by cancellation, observation and reattachment, so there is one
key rather than a session-id-to-address mapping that could drift.

### P06-D-14 (P1, fixed) — the duplicate-launch guard had a hole

Found because the duplicate-launch test **passed time** instead of passing: `openSession()` reserved
an attempt id in `reserved`, but `execute()` consulted only `executions`, which `openSession()`
never wrote. So `execute(attemptId)` after `openSession(attemptId)` **launched a second process for
the same attempt**.

A reservation that one entry point honours and another ignores is not a guard. `openSessions` is now
consulted by both entry points, and the refusal is immediate (9 ms rather than a timeout).

This is the §G-23 family: the way to get two processes under one identity is not always "reattach" —
it can be "launch again through the other door."

---

## 3. Evidence

### Distinctness — one live run, two sessions

| Property | Session A | Session B |
|---|---|---|
| attempt id | `attempt-A-…` | `attempt-B-…` |
| address | distinct | distinct |
| pid | distinct | distinct |
| output | contains `AAA`, **not** `BBB` | contains `BBB`, **not** `AAA` |
| cwd (read back from a file the process itself wrote) | its own workspace | its own workspace |

Workspace attribution is checked by reading `pwd` output the *process* wrote, not by trusting the
request we sent.

### Exact cancellation

Two `sleep 60` terminals, both `running`, distinct pids. Stopping the first:

- target → `ended`;
- **survivor → still `running`, same pid as before.**

That last line is what makes the cancellation *exact* rather than class-wide. A repeated stop of the
same terminal returns `alreadyExited: true` with an **identical** finish record — it did not kill a
second time.

### Recovery isolation

Reconciling an unknown attempt returns `known: false` and leaves a *different* live attempt untouched
(`running`, same pid).

---

## 4. Side finding — the core enforces a name grammar

`bad name "cp13-AAA-1796934020332": use 1-32 of a-z 0-9 - _ . starting with a letter or digit`

Two constraints I had not accounted for: **uppercase is rejected**, and **32 characters is a hard
budget** — a 13-digit millisecond timestamp overflows it. The backend surfaced this as a typed
`launch_rejected` refusal with a normative message rather than a crash, which is the correct
behaviour, but it is a real constraint on any label scheme EamilOS generates (including the
`eamilos.*` label scoping used for ownership). Recorded as **P06-D-15 (P2, open)**; label generation
must derive short, lowercase, unique suffixes from attempt ids rather than embedding timestamps.

---

## 5. What is still not claimed

| Item | Status |
|---|---|
| Full A→B handoff triggered by a real exhaustion event | **Not done** — scheduled CP-14; needs two eligible harnesses |
| Shared-pool exhaustion across harness switching | **Not done** — needs a resource registry and two harnesses; F-02 blocks harness auth |
| Concurrent writes to one workspace by two sessions | **Guarded, not proven** — exclusion is the orchestrator's resource authority; a negative test at session level is CP-14 |
| Cross-session recovery after backend restart | **Not done** — CP-15 |

---

## 6. Suite

```
tsc --noEmit                     0 errors
MultiSession.test.ts             5 passed (live herdr-core)
full suite                     177 files / 1329 tests PASS   (baseline 173/1300)
```
