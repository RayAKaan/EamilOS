# Phase 01 — Real Harness Execution Evidence

**Directive:** EAMILOS-MD-001 — CP-07.
**Status of this document: THERE IS NO REAL-HARNESS EXECUTION EVIDENCE.**

---

## 1. The headline, stated plainly

**No real harness was invoked. No real execution was observed. No real file changes were produced by
a harness. CP-07 is `DEFERRED — Founder-authorized, pending real-environment validation`.**

Phase 01's central premise — that a user can select a real harness, have it do real work, and
independently verify the result — **remains unverified**.

This document exists so that this fact is recorded in the place a reader would look for positive
evidence, rather than being discoverable only by noticing an absent file.

## 2. Why there is no evidence

| Reason | Detail |
|---|---|
| No harness binary in this environment | `claude`, `codex`, `gemini`, `opencode`, `aider`, `goose`, `crush`, `qwen`, `kimi`, `vibe` — all absent from `PATH` |
| Founder's harness installations are unreachable | Stated by the founder: this execution environment cannot reach their local harnesses |
| No authorised provider account | Billing-authorised usage was never established, and MD-001 forbids executing without it |
| Mocking is forbidden | MD-001 CP-07: a mocked harness may never satisfy the checkpoint, and an agent's "completed" is never verified success (K.7) |

## 3. What the founder decided (F-02, 2026-12-10)

- CP-07 is **`DEFERRED`**, not failed and not passed.
- The founder will personally perform real harness execution and end-to-end validation **after all 12
  development phases are complete**.
- Explicit constraints carried out here: **no additional harness installed, no external account used,
  no mock substituted, CP-07 not marked passed, no claim that real execution was verified.**
- The deferral must not block later phases; the same treatment applies to other environment-dependent
  checks.

## 4. What *was* verified — EamilOS's own plumbing, under fixtures

These are real subprocess runs and real filesystem effects, but they validate **our** mechanisms, not
a harness's behaviour. They are listed here to keep them from being mistaken for CP-07 evidence.

| Mechanism | Evidence | What it is not |
|---|---|---|
| Discovery probes are bounded and correct | Fixture harnesses on `PATH`: healthy, blocking, exit-127, login-required → 3.4 s, no survivors, truthful results | Not a real harness; no harness flags were exercised beyond `--version`/`--help` |
| A blocking harness cannot hang the CLI | A harness whose `--version` sleeps forever; `agents list`/`doctor` return in 3.4 s | Proves boundedness, not that a real harness responds |
| Session stop escalates over the process tree | Real shells that ignore SIGINT / INT+TERM, and one that spawns a grandchild | Real OS processes, but not a harness |
| Workspace writes cannot be redirected by symlink | Real directories and symlinks; end-to-end write attempt | Path containment only — **not** a sandbox |

## 5. The K.10 separation, held open

MD-001 requires these verdicts to remain **distinct** and never collapsed into "it worked". None can
be filled, because there was no execution:

| Verdict | Status |
|---|---|
| Process started | **NOT OBSERVED** — no harness process was ever started |
| Process exited | **NOT OBSERVED** |
| Exit code acceptable | **NOT OBSERVED** |
| Agent claimed completion | **NOT OBSERVED** |
| Files changed | **NOT OBSERVED** |
| Tests passed | **NOT OBSERVED** |
| Acceptance criteria satisfied | **NOT OBSERVED** |
| **Independently verified** | **NOT OBSERVED** |

Note the trap the directive guards against: even in a future real run, an agent printing "task
completed" satisfies only row 4. Row 8 requires independent verification, which is separate work.

## 6. Validation script for the founder's real-environment run

Offered as a starting point, not a substitute. Each step should be recorded with the command, the raw
output, and the exit status read directly (not through a pipe).

1. **Record the environment.** `eamilos --version`, harness name and `--version` output, OS, Node
   version. Do not assume a harness's flags — check `--help` rather than guessing.
2. **Confirm discovery sees the harness.** `eamilos agents list` and `eamilos agents doctor <id>`.
   Record the reported authentication state before attempting execution.
3. **Confirm no unauthorised billing.** Establish the account and its limits *before* invoking
   anything that can charge.
4. **Choose a reversible objective** in a throwaway git repository, so file changes are inspectable
   with `git status` and revertible with `git checkout`.
5. **Record baseline state** — `git status --porcelain`, file listing, and checksums of the files the
   task should touch.
6. **Invoke the harness** through the installed product, not internal modules.
7. **Capture separately:** process started (pid), exit code, wall time, stdout/stderr, and any
   provider-side usage/billing record.
8. **Inspect actual file changes** — diff the working tree; do not rely on the harness's description
   of what it did.
9. **Independently validate** — run the project's own tests or an independent check. Passing *the
   harness's* tests is not independent verification.
10. **Record the eight K.10 verdicts individually**, including the ones that failed.
11. **Verify shutdown** — confirm no harness process survives (`ps`), and that the session end was
    reported.

## 7. What must not be written here later

- A claim that CP-07 passed without a real harness invocation.
- Any screenshot, log or transcript of a fixture presented as a real execution.
- "Verified" used for anything except row 8 of §5.
- A readiness percentage that counts CP-07's 15 % as earned.
