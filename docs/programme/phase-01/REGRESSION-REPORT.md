# Phase 01 — Regression Report

**Directive:** EAMILOS-MD-001 — CP-10 (regression and installed-product verification).
**Baseline:** `0f1519a` (`main`) · **Branch:** `engineering/phase-01-functional-foundation`
**Test totals at CP-10:** **117 files / 655 tests**, all passing, from a baseline of 113 files / 628
tests.

---

## 1. The rule this report is held to

A regression test is evidence only if it **fails against the defect it describes**. Two tests written
during this phase passed against the *broken* code and were deleted rather than kept — they are
documented below, because a report that only lists successes hides the failure mode that matters
most.

Every defect closed in Phase 01 was verified with a **counterfactual run**: the test suite was executed
against the pre-repair implementation (via `git stash`), and the failures recorded.

---

## 2. Regression tests added

| File | Tests | Covers | Fails pre-repair? |
|---|---|---|---|
| `Phase01Foundation.regression.test.ts` | 11 | DEF-002 built-ins, DEF-003 validate gating, DEF-005 discovery bounding (2 tests), shared-probe contract (5) | **Yes** — the process-exit test hangs to the 15 s ceiling |
| `WorkspaceContainment.regression.test.ts` | 8 | DEF-012 symlink escape (dir, file, dangling), no-false-positive cases, end-to-end write | **Yes** — 4 of 8 fail |
| `SessionShutdown.regression.test.ts` | 4 | DEF-013 prompt stop, escalation, SIGKILL, grandchild leak | **Yes** — 3 of 4 fail |
| `TestIsolation.regression.test.ts` | 4 | DEF-011 state root isolation | n/a — guard, see §5 |
| `ComposableRuntime.test.ts` (modified) | — | DEF-004 hermeticity | **Yes** — failed on re-run before |
| `CallsignRegistry.test.ts` (modified) | — | DEF-011 repo-relative path | n/a — hygiene |

## 3. Counterfactual evidence (the important table)

| Defect | Test | Against pre-repair code |
|---|---|---|
| DEF-005 | "exits on its own when a harness blocks forever and spawns a grandchild" | **1 failed, 15.1 s** — `AssertionError: expected true to be false` (process still alive at ceiling) |
| DEF-012 | 8 containment tests | **4 failed**, including "end-to-end: a symlink write attempt cannot modify the outside file" |
| DEF-013 | 4 shutdown tests | **3 failed** — prompt-return, SIGKILL escalation, grandchild leak |

## 4. Tests that were withdrawn (recorded deliberately)

The first two DEF-005 regression tests measured **how long the probe's promise took to settle**. They
passed against the unfixed implementation, because promise latency was never the broken part — the
CLI failed to *exit*, because a surviving grandchild held the inherited stdio pipes open.

Both were **deleted**, not kept and not weakened. They were replaced with a test that runs a real
child process and requires that process to exit on its own, which fails on the old code.

**Generalisation applied to the rest of the phase:** every later regression test was written to
observe the OS (process alive? file changed? exit status?) rather than to interrogate our own
bookkeeping. This is the same distinction MD-001 draws between "the agent claimed completion" and
"independently verified".

## 5. The guard that caught a false green

`TestIsolation.regression.test.ts` asserts the test run leaves nothing in the checkout. After the
first attempt at DEF-011 the suite was green and `.eamilos/` was gone — but the fix covered only the
stores that had been made injectable. The guard failed, exposing a store still hardcoding
`process.cwd()`. Fixing that produced a genuinely clean run.

A green suite was **not** accepted as evidence that the defect was fixed; the guard was.

## 6. Installed-product verification (not the source tree)

Per MD-001, product claims were re-checked through `eamilos-cli-1.9.0.tgz` installed into an isolated
tree with an isolated `HOME`, outside the checkout.

| Check | Result |
|---|---|
| `eamilos -V` | `1.9.0` |
| `--help` | renders full command list |
| `agents doctor`, hostile `PATH` (harness that blocks) | **3.5 s, exit 0** (was: never exits) |
| `agents list`, no harnesses | 0.44 s, exit 0 |
| `agents doctor --deep` | 0.8 s, exit 0 |
| Discovery results | unchanged: `ENOENT` / `Native login is required` / `timeout after 3000ms` / `aider: broken install` |
| Exit codes | `--version` 0 · `agents bogus` 1 · `mission show` 1 |
| `validate` | missing 1 · garbage 1 · valid 0 |
| `PathValidator` (shipped dist) | `safe=false rule=SYMLINK_ESCAPE` |
| `TerminalSessionManager.stopSession` (shipped dist) | `stop=3ms main=gone`, wrapper exits 0 |

**Note on install reproducibility in this sandbox:** two `npm install` attempts were killed at exit 137
and one failed `ENOTEMPTY`. These were **environment exhaustion** — a 992 MB `/tmp` tmpfs and ~2 GB
total RAM — not product defects. Confirmed by freeing space and repeating successfully, and by a
control install of an unrelated tiny package behaving identically. Recorded so the failures are not
mistaken for defects later.

## 7. Suite health

| Metric | Baseline `0f1519a` | Head |
|---|---|---|
| Test files | 113 | **117** |
| Tests | 628 | **655** |
| Repo-local state after a run | 33 files / 6 dirs | **none** |
| Serial-run reproducibility | failed on re-run (DEF-004) | **two clean consecutive runs** |
| Warnings suppressed to get green | — | **none** |
| Type checking weakened | — | **no**; `tsc --noEmit` exit 0 throughout |
| Acceptance tests altered to pass | — | **no** |

## 8. What this report does not claim

- That the suite proves the product works. It proves **six specific mechanisms** behave correctly
  under the tests shown.
- That **real harness execution** is regression-tested. It is not, and cannot be here: CP-07 is
  deferred (F-02) and no mock substitutes for it.
- That the **Windows** paths are covered. POSIX-only branches are skipped on Windows, and tree
  termination there is unverified.
- That the whole suite is hermetic. It is hermetic **with respect to this checkout**; network-touching
  and hardware-touching tests were not audited.
