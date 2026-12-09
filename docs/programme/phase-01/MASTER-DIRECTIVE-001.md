# EAMILOS-MD-001 — Phase 01 (workspace transcription)

**Status of this file: NOT the directive.** This is a transcription of the MD-001 requirements that
govern Phase 01 work, reconstructed from the directive as it was issued and from the work it drove. The
**authoritative MD-001 text lives with the director, not in this repository** — unlike MD-000, which is
committed at `docs/programme/EAMILOS-MASTER-DIRECTIVE-000.md`.

**Why this matters for acceptance.** The 75 mandatory requirements `P01-AC-001…075` are referenced by
ID throughout Phase 01's documents, but their **individual requirement text is not available here**.
`ACCEPTANCE-MATRIX.md` therefore reports group-level status only, and per-ID rows are left
`NOT_YET_ASSESSED` rather than reconstructed from context. Reconstructing requirement wording and then
marking it `PASS` would produce an acceptance record built on invented rows.

If the founder requires per-ID reconciliation, the directive text needs to be supplied. This file
should then be replaced by the verbatim directive.

---

## 1. Identity

| Field | Value |
|---|---|
| Directive | EAMILOS-MD-001 |
| Phase | 01 — System Recovery, Functional Foundation and Verified Execution |
| Weight | 8 % of the programme |
| Successor to | MD-002 (not issued) |
| Scope | **Phase 01 only** |
| Precondition stated | "subject to verified Phase 00 acceptance" |

## 2. Goal

A complete, reproducible path through the **installed product**:

> install → launch → configure → discover a real harness → readiness → select → isolated workspace →
> real objective → invoke the actual harness binary → observe real execution and output → inspect real
> file changes → independent validation → record outcome → safe shutdown → preserved evidence.

Every step must run through the installed product, **not** internal modules and **not** mocks.

## 3. Checkpoints and weights

| CP | Area | Weight |
|---|---|---|
| CP-01 | Workspace and baseline | 5 % |
| CP-02 | Environment and dependencies | 10 % |
| CP-03 | Build and package | 10 % |
| CP-04 | Configuration | 8 % |
| CP-05 | CLI and TUI startup | 8 % |
| CP-06 | Harness discovery | 10 % |
| CP-07 | **Real harness execution** | **15 %** |
| CP-08 | Workspace safety and validation | 10 % |
| CP-09 | Lifecycle and diagnostics | 7 % |
| CP-10 | Regression and installed product | 8 % |
| CP-11 | Readiness and documentation | 5 % |
| CP-12 | Review and acceptance | 4 % |

## 4. Acceptance requirements

75 mandatory requirements grouped in ten families:

| Group | Range | Family |
|---|---|---|
| Q.1 | 001–006 | Repository and environment |
| Q.2 | 007–014 | Install and build |
| Q.3 | 015–020 | Configuration |
| Q.4 | 021–027 | Startup |
| Q.5 | 028–034 | Discovery |
| Q.6 | 035–045 | Real execution |
| Q.7 | 046–051 | Workspace and validation |
| Q.8 | 052–058 | Lifecycle |
| Q.9 | 059–068 | Regression and documentation |
| Q.10 | 069–075 | Governance |

Statuses: `PASS` / `FAIL` / `BLOCKED` / `NOT_APPLICABLE`. The founder added a fifth during Phase 01:
**`DEFERRED`** (F-02), for environment-dependent requirements authorised for later real-environment
validation. `DEFERRED` is never a pass and is never folded into a pass count.

## 5. Required deliverables

All 13 live in `docs/programme/phase-01/`, reusing existing document locations rather than duplicating
them:

| # | Deliverable | Status |
|---|---|---|
| 1 | `MASTER-DIRECTIVE-001.md` | this transcription |
| 2 | `EXECUTION-PLAN.md` | written — **retrospective**, see its header |
| 3 | `BASELINE.md` | written |
| 4 | `DEFECT-REGISTER.md` | written — 9 defects, IDs `EAM-P01-DEF-NNN` |
| 5 | `INSTALLATION-AND-PACKAGE-VERIFICATION.md` | written |
| 6 | `REAL-HARNESS-EXECUTION-EVIDENCE.md` | written — **records that there is no such evidence** |
| 7 | `RUNTIME-PATH-ASSESSMENT.md` | written |
| 8 | `REGRESSION-REPORT.md` | written |
| 9 | `SECURITY-AND-LIMITATIONS.md` | written |
| 10 | `PERFORMANCE-BASELINE.md` | written |
| 11 | `ACCEPTANCE-MATRIX.md` | written — group-level, per-ID deliberately absent |
| 12 | `ACCEPTANCE.md` | written |
| 13 | `PHASE-02-HANDOFF.md` | written |

## 6. Workloads

| ID | Workload | Phase 01 outcome |
|---|---|---|
| A | Install and startup | **done** — DEF-001 was the blocker |
| B | Real feature implementation with acceptance tests written **before** execution | **not done** — requires a real harness |
| C | Real defect repair | **done** — 9 defects |
| D | Controlled failure fixtures | **done** — blocking, exit-127, login-required harnesses; signal-ignoring processes; symlink escapes |
| E | **False completion** | **partly done** — see `REGRESSION-REPORT.md` §4: two tests that passed against broken code were deleted, and a "green" DEF-011 fix was rejected by its own guard |
| F | Workspace preservation | **done** — DEF-012; symlink escape closed |
| G | Fresh-user | **partly done** — packed install into an isolated tree with isolated `HOME`; not a true separate machine |

## 7. Known gaps in this transcription

- **`EXECUTION-PLAN.md` is retrospective.** It was written from the commit history and defect register
  after the work, not drafted first. It says so in its own header, and it records the three points at
  which the intended approach was wrong. A plan written in advance would prove intent; this records
  what happened.
- **Per-ID requirement text unavailable**, hence `ACCEPTANCE-MATRIX.md`'s group-level scope.
- **Workload B could not be performed** in this environment.

## 8. Binding constraints carried into the work

Recorded because they changed decisions, not as boilerplate:

- Never fabricate evidence; never record a skipped external test as passing; a mock may never satisfy
  CP-07; an agent's "completed" is never verified success (K.7).
- No unauthorised paid usage (K.6). If billing behaviour cannot be established, do not execute.
- Do not claim filesystem sandboxing a harness does not enforce (L.3).
- Do not suppress warnings or edit tests to obtain a passing baseline; do not weaken type checking for
  a green build; do not relax the security gate to make CI green.
- Do not create another independent execution path as a workaround.
- Do not merge, remove, or rewrite execution paths without demonstrated parity.
- Never mark `FOUNDER_ACCEPTED` on the founder's behalf.
- Stop and report on mandatory stopping conditions rather than inventing outcomes.
- Stop after Phase 01; do not begin Phase 02.
