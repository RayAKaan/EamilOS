# Phase 01 — Acceptance Record

**Directive:** EAMILOS-MD-001 — Phase 01, "System Recovery, Functional Foundation and Verified
Execution" (weight 8 %).
**Branch:** `engineering/phase-01-functional-foundation` (from `0f1519a`), 12 commits.
**`main`:** untouched at `0f1519a`.
**Report date:** 2026-12-10.
**Acceptance status:** **`SUBMITTED_FOR_ACCEPTANCE`**
**Founder acceptance:** **NOT RECORDED** — only the founder may set `FOUNDER_ACCEPTED`.

---

## Y.1 The honest headline

**EamilOS now installs from a clean checkout, starts, configures, discovers harnesses correctly and
cannot be hung by a misbehaving harness — and it has still never run a real harness.**

Phase 01 repaired the foundation far enough that the product can be *trusted to report the truth about
itself*. It did not produce the end-to-end proof MD-001 was built around, because CP-07 is deferred
by founder decision (F-02) and no mock was permitted to stand in for it.

Two sentences, both true, and neither a substitute for the other:

- **Six defects are closed**, including the P0 that made clean installation impossible.
- **The central premise — real harness execution and independent verification — is unverified.**

## Y.2 Checkpoint status

| CP | Area | Weight | Status |
|---|---|---|---|
| CP-01 | Workspace and baseline isolation | 5 % | **COMPLETE** |
| CP-02 | Environment and dependencies | 10 % | **COMPLETE** — DEF-001 closed |
| CP-03 | Build and package | 10 % | **COMPLETE** — packed, installed, run outside tree |
| CP-04 | Configuration | 8 % | **COMPLETE** — DEF-002, DEF-003 closed |
| CP-05 | CLI and TUI startup | 8 % | **COMPLETE** — exit codes verified; TUI under pty |
| CP-06 | Harness discovery | 10 % | **COMPLETE** — DEF-005 closed |
| CP-07 | **Real harness execution** | **15 %** | **`DEFERRED`** — F-02, not passed |
| CP-08 | Workspace safety and validation | 10 % | **PARTIAL** — DEF-012 closed; independent verification not wired |
| CP-09 | Lifecycle and diagnostics | 7 % | **PARTIAL** — DEF-013 closed; shutdown not observable |
| CP-10 | Regression and installed product | 8 % | **COMPLETE** — DEF-011 closed; 117 files / 655 tests |
| CP-11 | Readiness and documentation | 5 % | **COMPLETE** — DEF-014 closed; 10 of 13 documents written |
| CP-12 | Review and acceptance | 4 % | **THIS DOCUMENT** |

**Weight earned: 89 % of Phase 01 cannot be claimed as complete.** CP-07 (15 %) is deferred, CP-08 and
CP-09 are partial. The arithmetic is not offered as a score — it is offered so that a later reader
does not find the words "Phase 01 complete" anywhere in this repository.

## Y.3 Defects

| ID | Sev | Defect | Status |
|---|---|---|---|
| EAM-P01-DEF-001 | **P0** | Clean `npm ci` failed (`EBADPLATFORM` on `opencode-ai`) | **CLOSED** |
| EAM-P01-DEF-002 | P2 | `doctor` reported Node built-ins missing (ESM `require` trap) | **CLOSED** |
| EAM-P01-DEF-003 | **P1** | `validate` always exited 0 | **CLOSED** |
| EAM-P01-DEF-004 | P2 | Non-hermetic `ComposableRuntime` test | **CLOSED** |
| EAM-P01-DEF-005 | **P1** | Discovery never exited when a harness blocked | **CLOSED** |
| EAM-P01-DEF-011 | P2 | Test suites wrote state into the repository | **CLOSED** |
| EAM-P01-DEF-012 | **P1** | Workspace containment was textual; symlink escaped | **CLOSED** |
| EAM-P01-DEF-013 | **P1** | Session stop slow, non-escalating, leaked grandchildren | **CLOSED** |
| EAM-P01-DEF-014 | **P1** | CI security gate could never fail | **CLOSED (gate) / OPEN (advisories)** |

**Nine defects found and closed; one partially closed.** All were found by running the product, not by
reading it. Full root causes, repairs and counterfactuals in `DEFECT-REGISTER.md`.

## Y.4 What was verified, and how

| Claim | Basis |
|---|---|
| Clean install works | `npm ci` exit 0 from empty `node_modules` |
| Build is green without weakening types | `tsc --noEmit` exit 0, no suppressions |
| Package installs and runs outside the tree | packed tgz, isolated `HOME`, isolated cwd |
| Discovery is bounded and truthful | hostile `PATH`: 3.4 s, exit 0, no survivors, results unchanged |
| Contains writes to the workspace, including symlink attacks | 8 tests, 4 fail pre-repair, end-to-end |
| Session stop is prompt, escalating, complete | 4 tests, 3 fail pre-repair, 4 real process scenarios |
| Tests are hermetic w.r.t. the checkout | 33 leaked files → **none** |
| Regression tests can actually fail | counterfactual runs against pre-repair code for DEF-005/012/013 |
| Security gate can fail | `npm audit --omit=dev --audit-level=high` → exit 1 |

## Y.5 What is NOT complete or NOT claimed

1. **No real harness execution.** CP-07 deferred. This is the most important line in the document.
2. **Independent verification is not wired to the verdict.** `core/verification/` contains scaffold
   code with hardcoded paths; it was recorded, not adopted.
3. **Shutdown is not observable.** No durable record distinguishes exited-0 from killed-after-
   escalation from kill-failed.
4. **No filesystem sandbox.** Path containment is not sandboxing; a harness can write where its OS
   permissions allow (L.3).
5. **4 process-spawn sites and `StagingWorkspace` were not audited.**
6. **3 of 13 required documents remain unwritten** — `BASELINE.md`, deriving `MASTER-DIRECTIVE-001.md`
   content that is not in this workspace, and `PHASE-02-HANDOFF.md` (written, see index).
7. **Vulnerabilities remain:** 2 critical and 2 high in production dependencies. CI is expected to be
   red on the security gate — correctly.
8. **One platform, one architecture, one Node version.**
9. **Windows tree termination unverified.**
10. **`UniversalHarnessAdapter.cancel()` suspected P1** — cancels an arbitrary running session when
    the id does not match. Read, not exercised.
11. **No readiness measure is claimed to improve** because of Phase 01's 8 % weight. The six measures
    are reported separately and are not averaged.

## Y.6 Process notes the founder should see

- **Phase 00 was accepted retrospectively.** Phase 01 began at `e9e9fde` before the acceptance
  existed. The sequence is recorded in `phase-00/ACCEPTANCE.md` and `PROGRAMME-STATUS.md` §1a, not
  backdated.
- **Two regression tests were wrong and were deleted.** They passed against the broken build. This is
  recorded rather than quietly replaced, because it is the failure mode most likely to recur.
- **One "fix" looked green and was not.** The first DEF-011 attempt left a store still writing into
  the checkout; a guard test caught it.
- **One attempt at the `ws` advisory was reverted** because it changed the dependency surface to fix a
  transitive dev advisory.
- **`npm audit fix` is broken on this workspace** (`Cannot read properties of null (edgesOut)`); any
  remediation plan assuming it works will mislead.

## Y.7 Acceptance requested

The founder is asked to record one of:

- **`FOUNDER_ACCEPTED`** — accepting Phase 01 as a foundation repair, explicitly **excluding CP-07**,
  which is deferred to the founder's real-environment validation; or
- **rejection with reasons** — stating what evidence is missing so it can be gathered rather than
  guessed.

If Phase 01 is accepted, the acceptance must not be read as validation that EamilOS can execute real
work. That claim remains open, and the `PHASE-02-HANDOFF.md` carries what is needed to close it.

**Do not accept Phase 01 on the implication of a favourable-looking report.** The same instruction
that governed Phase 00 applies here.
