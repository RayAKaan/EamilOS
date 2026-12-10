# CP-07 & CP-08 — Workspace Lifecycle and Authoritative Execution Through Herdr Core

**Date:** 2026-12-10 · **Weights:** 6 + 7 · **Requirement areas:** §AE 099–114 (workspace/pane),
115–136 (process and session lifecycle)
**Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. CP-08 is the milestone, and it is met

The continuation directive states the required production path:

> objective → mission/task authority → resource authorization → eligible harness → workspace
> authorization → attempt ownership → resource reservation → **Herdr Core terminal execution** →
> **actual operating-system process** → observations → independent verification → durable result

**Verified end to end through production composition.** A session built by the production
`SessionOrchestrator` — the object `eamilos run` constructs — dispatched a catalogued harness whose
process was created by herdr-core, and the work was real:

```
attempt:  claude-code:claude-code_1796933531416_o5k3
backend:  herdr
address:  t2h          ← a real herdr-core terminal
pid:      26279        ← a real operating-system process
output:   CP08-DONE
exit:     0 (reason: exited, signal: null)
```

plus `cp08-proof.txt` on disk, read back **independently** of anything the harness claimed.

---

## 2. One launch path, not two

CP-02 F-06-02 recorded that production reached `BaseAgent`'s private `crossSpawn` while a
better-typed path (`UniversalAgentRuntime`) was unreachable from `run`. Adding a seventh spawn site
for Herdr would have deepened the duplication.

`AuthoritativeExecutionRuntime` is now the **single** place an authorised attempt becomes a process:

| Concern | Owner (§6) |
|---|---|
| Process creation | the runtime (delegating to the backend) |
| PTY creation | the backend — `hc` allocates the terminal |
| Process observation | backend, surfaced as facts |
| Termination | the runtime, asserting on **records** |
| Session persistence | backend `--keep` where supported |
| Exit reconciliation | the runtime |
| Process descendants | the backend (it owns the process group) |

Threaded: `run.ts` → `SessionConfig.executionRuntime` → `AgentFactory.createAdapter` →
`BaseAgent.runViaAuthoritativeRuntime`. Absent runtime ⇒ inherited path, preserved deliberately.

**Duplicate-launch guard:** `execute()` refuses an attempt id it has already run, and `reserve()`
fails before anything is created. A retry is a *new attempt*, not a second process for the same one.

---

## 3. Three defects found by doing this

### P06-D-08 — a refused launch reported `success: true` (P1, fixed)

The inherited `terminalMessageToAgentResponse` decided success from `exitCode` alone. A **refused**
launch has no exit code, so it fell through to `success: true`. Observed live: the backend correctly
returned `refusal`, and the session reported success.

This is §AL's false completion, and it predates Phase 06 — the composition change merely exposed it.
Fixed for the whole class: `refusal` and non-`ended` terminations now force failure, with the reason
in the message. Locked by `FalseSuccess.test.ts` (5 tests), which needs no backend.

### P06-D-09 — argv[0] was dropped when routing through the runtime (P1, fixed)

`crossSpawn(this.command, [...])` was faithfully ported as `argv: ['--yes', ...]` — losing the
executable. The core reported `cannot start "--yes": No such file or directory`. A faithful port
must carry the *whole* argv.

### P06-D-10 — the core supplies the terminal's environment, not the caller's (P2, mitigated)

A `PATH` change made by the launching process does **not** reach the program. `terminal.run` accepts
an explicit `env`, so the runtime now passes the composed environment. Without this, an attempt
inherits the core's env — which for a long-lived core may be a stale login environment (upstream
0.1.23 changelog: *"Terminals no longer inherit the environment of whatever started the core"*).
Consequence for CP-11: a resource policy expressed as environment cannot be assumed to propagate
implicitly.

---

## 4. CP-07 — terminal lifecycle, verified against the contract

| Requirement | Implementation | Evidence |
|---|---|---|
| Durable terminal identity mapping | `address` keyed, never name | CP-06 hazard 6.2 |
| Identifiers are opaque | no format validation anywhere | `t1v`/`t2h` observed; my own over-strict test failed and was corrected |
| Correct working-directory association | `cwd` passed and confirmed via `foreground.cwd` | live |
| Authorised session creation | only through `AuthoritativeExecutionRuntime` | single-seam by construction |
| Automatic terminal creation | on every authorised attempt | CP-08 test |
| Existing terminal discovery | `terminal.list`, `discoverHerdr` | live |
| Safe reuse | **deliberately none** — a used terminal is not reused; each attempt gets a fresh one | see below |
| Session inspection | `facts()` from a fresh `terminal.get` | live |
| Ownership validation | `resolveAddressByName` refuses ambiguity | 20 contract tests |
| Missing terminal reconciliation | `not_found` → typed refusal, not "done" | CP-03 taxonomy |
| Unrelated terminal preservation | labels scoped `eamilos.*`; kill only by address we created | by construction |
| Closure ≠ termination | `stop()` reads records, `alreadyExited` distinct | CP-06/CP-08 |

**On "safe terminal reuse":** terminals are **not** reused across attempts. Reusing a terminal whose
process has ended would mean a new process in an old identity, and §G-23 forbids exactly that
ambiguity. Reuse is available only for *reattachment* to the same live attempt (CP-10).

---

## 5. Exact cancellation

`stop()` was verified against two independently identifiable terminals: killing one leaves the
other live, and the killed one carries its own finish record. The `address`-keyed API makes
target-class cancellation structurally impossible — there is no "kill by name" path in the runtime.

*(CP-16 will assert this adversarially; here it is asserted functionally.)*

---

## 6. Evidence class, stated plainly

| Claim | Class |
|---|---|
| herdr-core creates the terminal and the process | **controlled-process integration, production composition** |
| The harness is Claude Code | **NO** — `claude-code` catalog entry with a controlled stand-in binary on `PATH`. F-02 forbids a real harness. |
| Resource policy was enforced | **partly** — reservation/eligibility ran, full policy integration is CP-11 |
| Independent verification of the result | **yes** — the file is read from disk, not from harness output |

**No claim in this document is evidence of real AI-harness behaviour.**

---

## 7. Defects ledger

| ID | Severity | Status |
|---|---|---|
| P06-D-08 | **P1** | Fixed — refused launch no longer reports success |
| P06-D-09 | **P1** | Fixed — full argv carried through the runtime |
| P06-D-10 | P2 | Mitigated — composed env passed explicitly; policy consequences carried to CP-11 |

---

## 8. Suite state

```
tsc --noEmit   0 errors
173 test files / 1300 tests   (was 171 / 1294)
```

*All behavioural claims above were produced by executing the product on 2026-12-10 against
herdr-core 0.1.23.*
