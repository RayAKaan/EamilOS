# Phase 01 — Acceptance Matrix (working)

**Directive:** EAMILOS-MD-001 — 75 mandatory requirements `P01-AC-001 … P01-AC-075`, in 10 groups.
**Status vocabulary:** `PASS` · `FAIL` · `BLOCKED` · `DEFERRED` · `NOT_APPLICABLE` · `NOT_YET_ASSESSED`
(`DEFERRED` = founder-authorised deferral to real-environment validation; it is **not** a pass and
must never be reported as one.)
**Current phase position:** CP-06 complete (harness discovery). CP-07 onward not started.

---

## Status of this document

This matrix is **deliberately incomplete**, and the incompleteness is the point.

The numbered requirement text of MD-001 (`P01-AC-NNN`) is **not present in this workspace** — the
directive was issued outside the repository and only its group structure and weights are available
here. This document therefore records:

- **group-level** evidence that has actually been produced, with the command and the observed
  result for each claim;
- per-ID status **only** where the evidence is unambiguous;
- `NOT_YET_ASSESSED` everywhere else.

It does **not** map plausible-sounding requirement text onto evidence in order to look complete. A
fabricated `PASS` here would be worse than a blank, because CP-12 acceptance would then be built
on invented rows. Per-ID reconciliation must be done with the directive text in hand before CP-12.

**Governance update 2026-12-10.** Two founder decisions changed the framing of this matrix without
changing any technical evidence: Phase 00 is now `FOUNDER_ACCEPTED` (F-01, retrospective, not
backdated), and CP-07 is `DEFERRED` rather than `BLOCKED` (F-02). Q.6 remains **unverified** — the
new status records *whose responsibility* real-environment validation now is, not any new result.

---

## Group status overview

| Group | Covers | Weight-bearing checkpoints | Status | Basis |
|---|---|---|---|---|
| **Q.1** Repository and environment | 001–006 | CP-01 | **PARTIAL** | Baseline established and documented; environment inventoried. See §Q.1. |
| **Q.2** Install and build | 007–014 | CP-02, CP-03 | **PARTIAL — strongest group** | Clean `npm ci`, typecheck, build, pack and install all verified. See §Q.2. |
| **Q.3** Configuration | 015–020 | CP-04 | **PARTIAL** | `validate` exit codes and `doctor` diagnostics repaired and verified. See §Q.3. |
| **Q.4** CLI and TUI startup | 021–027 | CP-05 | **PARTIAL** | CLI startup and exit codes verified; TUI verified only under a pty. See §Q.4. |
| **Q.5** Harness discovery | 028–034 | CP-06 | **PASS (as far as verified)** | Discovery bounded, correct, and verified through the installed product. See §Q.5. |
| **Q.6** Real harness execution | 035–045 | CP-07 | **`DEFERRED`** | Founder-authorised deferral (F-02): no harness available here, founder validates personally after Phase 12. **Not passed. Never filled with a mock.** See §Q.6. |
| **Q.7** Workspace isolation and validation | 046–051 | CP-08 | **PARTIAL** | Containment repaired and verified end-to-end; validation gating verified. See §Q.7. |
| **Q.8** Lifecycle and diagnostics | 052–058 | CP-09 | **PARTIAL** | Shutdown repaired and verified with real processes. See §Q.8. |
| **Q.9** Regression and documentation | 059–068 | CP-10, CP-11 | **IN PROGRESS** | Regression tests are being added per defect; DEF-011 open. See §Q.9. |
| **Q.10** Governance | 069–075 | CP-12 | **IN PROGRESS** | Registers maintained; **Phase 00 acceptance still unrecorded**. See §Q.10. |

---

## §Q.1 Repository and environment (001–006) — PARTIAL

| Evidence | Result |
|---|---|
| Branch isolation | `engineering/phase-01-functional-foundation` created from `0f1519a`; `main` untouched at `0f1519a` |
| Environment inventory | Debian 13 (trixie), x86_64, 2 vCPU, 1982 MB RAM, Node 20.20.2, npm 10.8.2, git 2.47.3, 20 GB disk |
| Harness binaries present | **none** — `claude`, `codex`, `gemini`, `opencode`, `aider`, `goose`, `crush`, `qwen`, `kimi`, `vibe` all absent |
| Version reconciliation | Repo root reports `1.9.0`; npm registry serves `1.8.3` |

Environment limits that affect evidence, recorded so later checkpoints do not misinterpret them:
a 992 MB `/tmp` tmpfs and ~2 GB total RAM caused an `npm install` to be `SIGKILL`ed (exit 137) and
an in-place upgrade to fail `ENOTEMPTY`. Both were **environment exhaustion, not product defects** —
confirmed by re-running the same operations successfully after freeing space, and by a control
install of an unrelated tiny package that behaved identically. Any "install failure" seen in this
sandbox under memory pressure must be re-tested before being recorded as a defect.

## §Q.2 Install and build (007–014) — PARTIAL, strongest evidence in the phase

| Requirement area | Status | Evidence |
|---|---|---|
| Clean install from lockfile | **PASS** | `rm -rf node_modules packages/cli/node_modules && npm ci` → exit 0 (was P0 DEF-001) |
| Type checking | **PASS** | `tsc -p tsconfig.json --noEmit` → exit 0, no suppression, no weakened config |
| Build | **PASS** | `npm run build` → exit 0; bundle `dist/eamilos-ui.js` |
| Native modules | **PASS** | `better-sqlite3` creates a table; `node-pty` exposes a spawn function |
| Packaging | **PASS** | `npm pack` → `eamilos-cli-1.9.0.tgz`, 866,446 bytes, 1180 files |
| Install from package | **PASS** | Installed into an isolated tree; binary runs **outside the source tree** |
| Install robustness | **PARTIAL** | Upstream `opencode-ai` musl packaging still fails standalone on glibc hosts; made non-fatal, not fixed (not ours to fix) |
| Suite executable | **PASS** | 114/114 files, 639/639 tests, serial runs |

## §Q.3 Configuration (015–020) — PARTIAL

| Case | Exit | Status |
|---|---|---|
| Missing config | 1 | **PASS** |
| Garbage YAML | 1 | **PASS** |
| Recognised-but-invalid config | 1 | **PASS** |
| Valid config | 0 | **PASS** |
| `doctor` core dependency report | `✅ Core dependencies` | **PASS** (was P2 false negative, DEF-002) |

Exit statuses measured on the installed binary, read directly rather than through a pipe.

## §Q.4 CLI and TUI startup (021–027) — PARTIAL

| Command | Exit | Status |
|---|---|---|
| `--version` | 0 | **PASS** |
| `--help` | 0 | **PASS** |
| `bogus` | 1 | **PASS** |
| `agents bogus` | 1 | **PASS** |
| `mission show` | 1 | **PASS** |
| `--bogusflag` | 1 | **PASS** |
| TUI | renders | **PARTIAL** — only valid evidence is under `script -qec` (a real pty); headless invocation is not a judgement of the TUI |

An earlier misreading of these exit codes was caused by measuring `tail`'s status in a pipeline
rather than the binary's; corrected and re-measured.

## §Q.5 Harness discovery (028–034) — PASS as far as verified

Verified through the **installed product**, with fixture harnesses and with a hostile `PATH`:

| Requirement area | Status | Evidence |
|---|---|---|
| Detects an installed, authenticated-capable harness | **PASS** | `claude-code`, `codex-cli` → `⚠ Native login is required; use the provided login command` |
| Detects absence | **PASS** | `opencode` → `spawn opencode ENOENT` |
| Detects a broken install | **PASS** | `aider` → `aider: broken install` (exits 127) |
| Bounds a blocking harness | **PASS** | `gemini-cli` → `timeout after 3000ms`; command returns in 3.4 s instead of hanging |
| Terminates and cleans up | **PASS** | no surviving probe processes after exit |
| Does not fabricate a result | **PASS** | a timeout is reported as a timeout; no failure converted to success |
| Performs within a usable bound | **PASS (bounded)** | 0.42 s empty `PATH`, 3.4 s with one blocking harness. Sequential by design; parallel/caching not claimed |
| Single-agent path parity | **PASS** | `agents doctor claude-code` 0.41 s, results consistent with fleet view |

The limit to carry forward: **no real harness was executed**, so discovery has been verified
against fixtures and `PATH` contents, not against a live provider-authenticated binary.

## §Q.6 Real harness execution (035–045) — **`DEFERRED`**

**Status:** `DEFERRED — Founder-authorized, pending real-environment validation` (decision F-02).

**Why deferred.** No real harness binary exists in this execution environment, and the founder's own
harness installations are **not reachable** from it. Under MD-001, CP-07 requires a real authorised
harness attempt and a mock may never satisfy it, so the checkpoint cannot be completed here.

**What the founder decided (2026-12-10).** CP-07 is deferred until after all 12 development phases
are complete, at which point the founder will perform real harness execution and end-to-end
validation personally. Explicit constraints: install no additional harnesses, use no external
accounts, substitute no mock, do not mark CP-07 passed, do not claim real harness execution has been
verified.

**This is not a pass.** It is not a partial pass, not "effectively complete", and no readiness
measure moves because of it. Any later summary of Phase 01 must state that its central premise —
invoking a real harness and observing real execution — remains **unverified**.

**What still proceeds without a harness.** Everything in CP-08…CP-12 that does not require a live
provider: workspace isolation, validation gating, failure handling, lifecycle and diagnostics,
regression, documentation, and independent verification machinery. Fixture harnesses may be used to
exercise process-lifecycle and failure paths — fixtures validate *our* plumbing, and are never
presented as evidence that real execution works.

**Inherited backlog.** When the founder performs real-environment validation, these must be
assessed against a genuine harness, with the K.10 verdicts kept separate: process started · process
exited · exit code acceptable · agent claimed completion · files changed · tests passed · acceptance
criteria satisfied · **independently verified**.

Per K.10, when this group is eventually assessed, these must stay **separate** verdicts and must not
be collapsed into "it worked": process started · process exited · exit code acceptable · agent
claimed completion · files changed · tests passed · acceptance criteria satisfied · **independently
verified**.

## §Q.7 Workspace isolation and validation (046–051) — PARTIAL

| Requirement area | Status | Evidence |
|---|---|---|
| Workspace containment resists traversal | **PASS** | `PATH_TRAVERSAL`, `ABSOLUTE_PATH`, `WORKSPACE_ESCAPE`, `DOT_SEGMENT` all rejected (8 new tests + pre-existing behaviour) |
| Containment resists symlink escape | **PASS** | Was **FAIL** (DEF-012): `link -> ../outside` was accepted and the write landed outside. Now `SYMLINK_ESCAPE`, decided on the real path. End-to-end test confirms the target file is untouched |
| Legitimate writes still work | **PASS** | Nested/new paths, and symlinks that stay inside the workspace, still allowed — verified explicitly as no-false-positive cases |
| Containment verified in the installed package | **PASS** | `safe=false rule=SYMLINK_ESCAPE` against the packed install |
| Isolated workspace per execution | **PARTIAL** | `Workspace.writeArtifact` confines to a project root; `StagingWorkspace` copies trees independently and **was not audited** |
| Harness cannot write outside workspace | **NOT CLAIMED** | Path containment is not a sandbox. A harness process can still write wherever its own permissions allow (MD-001 L.3) |
| Independent validation is wired to the verdict | **EXPLORED, NOT REPAIRED** | `core/verification/` contains `inline-verification.ts` and `re-verification.ts`, both of which construct `PathValidator` against **hardcoded paths** (`/home/user/workspace`, `/workspace`) and contain `console.log` scaffolding. Pre-existing, found while tracing `PathValidator` consumers. Recorded for CP-10, not silently adopted |

## §Q.8 Lifecycle and diagnostics (052–058) — PARTIAL

| Requirement area | Status | Evidence |
|---|---|---|
| Stop terminates the process | **PASS** | Was **FAIL** (DEF-013): grandchild survived. Now the whole process group is signalled |
| Stop is prompt | **PASS** | Was a flat ~3000 ms; now 1 ms for a compliant process |
| Stop escalates | **PASS** | SIGINT → SIGTERM → SIGKILL, budgeted 1.5 s / 1.5 s / 1 s; a process ignoring INT and TERM is killed |
| Diagnostics tell the truth | **PASS (CP-06 scope)** | `doctor` no longer reports built-ins missing (DEF-002); `validate` exit codes gate correctly (DEF-003); discovery reports timeouts as timeouts |
| Shutdown is observable / durable | **FAIL** | No stop emits a durable record distinguishing exited-0 from killed-after-escalation from kill-failed (U.4). Callers cannot tell a clean stop from a failed one (U.2) |
| Windows tree termination | **UNVERIFIED** | POSIX only; `taskkill /t /f` is not wired into `stopSession` |
| Other spawn sites are clean | **NOT CLAIMED** | Four other process-spawn sites were not audited |

## §Q.9 Regression and documentation (059–068) — IN PROGRESS

| Item | Status |
|---|---|
| Regression test per fixed defect | **PASS so far** — DEF-002, DEF-003, DEF-004, DEF-005 each covered; DEF-005's test proven to fail against the old code |
| Tests that cannot fail | **Corrected** — two DEF-005 tests passed against the broken build and were deleted rather than kept |
| Repo-local test state (DEF-011) | **OPEN** — suites still write `.eamilos/` into the repository |
| Documentation set (13 MD-001 deliverables) | **IN PROGRESS** — DEFECT-REGISTER, PERFORMANCE-BASELINE, RUNTIME-PATH-ASSESSMENT, ACCEPTANCE-MATRIX created; remaining documents not yet written |
| Security gate | **OPEN** — CI still runs `npm audit --audit-level=high || true`, i.e. a check that cannot fail |

## §Q.10 Governance (069–075) — IN PROGRESS

| Item | Status |
|---|---|
| Defect register maintained with IDs and evidence | **PASS** |
| Performance baseline from installed product | **PASS** |
| Decisions recorded rather than assumed | **PARTIAL** — B-01 (authorised harness/account), B-03 (founder's working copy), D-06 (planner scope) still open; D-01…D-09 remain `PROPOSED` |
| **Phase 00 acceptance recorded** | **PASS (closed 2026-12-10)** — was `FAIL`; founder granted `FOUNDER_ACCEPTED` on 2026-12-10 (F-01), recorded without backdating. The historical fact that Phase 01 began first is preserved in the Phase 00 record and PROGRAMME-STATUS §1a |
| Readiness reported honestly | **PASS** — six measures reported separately, never averaged; no percentage is claimed to follow from this phase's weight |

---

## Reconciliation rules for CP-12

1. Per-ID statuses are filled only from evidence produced by a command that was actually run, on
   the installed product where the requirement concerns the product.
2. `PASS` requires the check to be capable of failing. A test that passes on the broken build is
   withdrawn, not counted (DEF-005 precedent).
3. `BLOCKED` is a legitimate final state for Q.6 and is never upgraded by substitution.
4. No requirement may be marked `PASS` because a similar-sounding requirement passed.
4a. `DEFERRED` requirements are reported in a separate line in every summary. They are never folded
   into a percentage, a pass count, or the phrase "complete apart from…". CP-07 is the standing
   example: Phase 01's central premise remains unverified by design.
5. `FOUNDER_ACCEPTED` is set only by the founder.
