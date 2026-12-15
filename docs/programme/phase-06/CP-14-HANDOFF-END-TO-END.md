# CP-14 — Handoff Triggered by a Real Failure, Proven End-to-End

**Date:** 2026-12-10 · **Weight:** 6 · **§AE:** continuity under resource failure · §D.3, §D.4, §G-19/20/21/23/24
**Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. The gap CP-12 left

CP-12 gave the continuity engine a production caller and proved startup reconciliation runs. It did
**not** prove a handoff, and said so: *"the handoff trigger … is CP-13's work"*. Nothing in the product
converted a resource failure into a handoff request, so `composeHandoff` was callable and untriggered.

CP-14 closes that with `triggerHandoff()`, which converts an observed failure into a *request* or
refuses to — and with a test that runs both terminals for real.

---

## 2. Three defects, all found by making the test honest

### P06-D-16 (P1, fixed) — `{} as never` was hiding a crash on the only path that mattered

`composeHandoff` passed `{} as never` as `HandoffDependencies`. It type-checked. The CP-12 suite was
green because the one admissible-path test asserted `admissibility.admissible === true` and returned —
`coordinateHandoff` never executed, so `deps.memory.ingest(...)` never ran.

The green test was measuring the *gate*, not the *handoff*. `deps` is now a required parameter, so the
compiler refuses the hole, and the CP-12 test now asserts `outcome !== null` — it runs the coordinator.

**This is the "a check that reads the artifact it produces is not a check" family, in its purest form:
an assertion that stops one line before the code under test.**

### P06-D-17 (P1, fixed) — two termination vocabularies, and no translator

| Layer | Says |
|---|---|
| terminal backend | `{kind:'ended', reason:'exited'\|'killed', exitCode, signal, finishedMs}` |
| continuity | `process_exited` \| `signal_observed` \| `no_process` |

Fed directly, the coordinator refused with `termination_not_established (ended): exited` — a plainly
ended process treated as unproven. **The refusal was correct**: an unrecognised shape is not evidence.

The dangerous fix is to loosen `terminationEstablished` to accept `ended`. That guard is the one thing
standing between a *timeout* and *"the process is dead"*. Instead `terminationEvidenceFrom()` translates:

| Input | Output | Why |
|---|---|---|
| `ended` + normal exit | `process_exited` with the real exit code | — |
| `ended` + `killed`/signal | `signal_observed` | signal is stronger evidence than the exit code |
| `running` | **`undefined`** | a live process has no termination |
| `unknown` | **`undefined`** | *"I could not see it"* is not *"it is gone"* (§G-23/24) |

The translator invents no exit code, signal or timestamp the observation did not carry.

### P06-D-18 (P2, fixed in test) — a vacuous counterfactual

My "no replacement process exists" check searched for terminals labelled `cp14-repl-<short>` — but the
terminals carried no labels at all, so the search returned `[]` because it was **broken**, not because
nothing existed. It would have passed with a replacement running.

Now the check searches by **attempt identity** and, in the same test, proves the search itself works by
finding the source's label. A negative assertion that cannot distinguish "absent" from "not looking" is
not evidence.

---

## 3. Evidence

### Refusal case — live source, timeout evidence, nothing started

Source terminal running (`sleep 40`), termination evidence `timeout_unknown`:

- `admissible: false`, `outcome: null`
- refusal `termination_not_established`, detail: *"a timeout is not a termination — observe the exit or
  do not hand off"*
- **no terminal claims the replacement attempt identity** (`listOwned` → `[]`)
- the source is **untouched**: still `running`, **same pid**

### Admitted case — source genuinely ended, replacement runs

`echo SOURCE-DONE` observed as `ended` → translated to `process_exited` → admitted:

- `admissible: true`, `outcome.record` present
- replacement started in the **same workspace**; the file it wrote (`cp14-replacement-<id>.txt`) was
  read back independently and contains both its marker **and its own `pwd`**
- replacement `pid` ≠ source `pid` — different attempt *and* different process

### Trigger refusals

| Input | Outcome |
|---|---|
| exhaustion + same harness as "replacement" | refused: *"that is a retry, not a handoff"* |
| replacement reusing the source attempt id | refused |
| manual switch + same harness | **permitted** — a manual switch is not a retry |

---

## 4. Honest limits

| Item | Status |
|---|---|
| Handoff triggered by a **real provider exhaustion event** | **Not done** — needs a real 429/allowance signal; F-02 forbids provider usage. The trigger is exercised against *constructed* failure evidence, and the document says so. |
| Two different **harnesses** (claude-code → codex) in one handoff | **Not done** — both attempts here are controlled processes under the same harness identity. Harness-level switching is CP-15. |
| Continuation package contents | Present in the outcome record; its *use* by a replacement harness is native-resume work (**CP-15/16**). |
| `NativeSessionContinuation` production caller | **Still `NOT_WIRED`.** No installed harness offers a resume contract this can call. |

**Not claimed:** that a user's exhausted Claude session automatically continued on Codex. That requires
two authenticated harnesses and a real exhaustion event, neither of which exists under F-02.

---

## 5. Suite

```
tsc --noEmit                     0 errors
HandoffEndToEnd.test.ts         10 passed (live herdr-core, real processes)
ProductionContinuity.test.ts    11 passed (now runs coordinateHandoff)
full suite                     178 files / 1339 tests PASS   (baseline 173/1300)
```
