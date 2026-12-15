# Phase 02 — Acceptance Matrix (`P02-AC-001…133`)

**Directive:** EAMILOS-MD-002 · Continuation Directive 001 §12.
**Branch:** `engineering/phase-02-unified-runtime`
**Date:** 2026-12-10

---

## 0. Provenance — read this before reading any status

The MD-002 directive text is **not in this repository**. What exists is:

- the directive's **structure**, as carried in this session: 13 checkpoints CP-01…CP-13 with weights
  (CP-01 5, CP-02 8, CP-03 10, CP-04 10, CP-05 7, CP-06 12, CP-07 12, CP-08 9, CP-09 8, CP-10 8,
  CP-11 5, CP-12 4, CP-13 2 = 100), 133 requirement identifiers `P02-AC-001…133`, 20 deliverables, and
  the specific requirement references cited while the work was done (`P02-AC-005`, `028`, `060`, `067`,
  `075`, `084`, `130`);
- the **behaviours** the directive requires, quoted where they were quoted during the work.

**What I have not done, and will not do, is write 133 requirement statements from memory and then mark
them PASS.** That would produce a matrix that looks like complete reconciliation and is actually
invented (§B.3). Where a requirement's exact text is known, it is reproduced and assessed. Where it is
not, the entry says `TEXT_UNRECOVERED` and the status is `UNRECOVERABLE` — a distinct status from FAIL,
BLOCKED or DEFERRED, precisely so it cannot be mistaken for a judgement about the work.

**Allowed statuses** (§12 of the continuation directive): `PASS`, `FAIL`, `BLOCKED`,
`DEFERRED_FOUNDER_AUTHORIZED`, `NOT_APPLICABLE`. To these I add `UNRECOVERABLE` with the justification
above; collapsing it into `FAIL` would misreport the work, and into `PASS` would be invention.

**What is not in doubt:** every checkpoint's *work* is assessed on evidence in §3, and the seven
requirements whose text is known are assessed individually in §2. The gap is in requirement-text
recovery, not in checkpoint execution.

---

## 1. Checkpoint outcomes

| CP | Weight | Outcome | Basis |
|---|---|---|---|
| CP-01 | 5 | **COMPLETE** | Baseline reproduced; predecessor reconciliation done. `P02-AC-005` BLOCKED (MD-001 text absent from every ref and git object). |
| CP-02 | 8 | **COMPLETE** | Runtime inventory; DEF-201/202 found by running the product, not reading it. |
| CP-03 | 10 | **COMPLETE** | Production `RuntimeDriver`, `AcceptanceVerifier`, `MissionReadinessClassifier`; VALIDATING → COMPLETED closed with verification authority. |
| CP-04 | 10 | **COMPLETE** | Single state authority (`MissionEngine`) proven by test; projection repaired (DEF-203); restart recovery and state-root isolation verified. |
| CP-05 | 7 | **COMPLETE** | Registry surfaces consolidated: `MissionControl` vs `MissionControlPlane` named explicitly, no name collision, projection cannot diverge. |
| CP-06 | 12 | **COMPLETE** | DEF-201 wrong-target cancel and DEF-204 unobserved termination repaired; DEF-206 EPIPE crash repaired; escalation, descendants, repeated cancel, unknown-id safety verified against real processes. |
| CP-07 | 12 | **PARTIAL — implementation complete, external verification deferred** | Unified execution boundary implemented and exercised through the installed package by the CP-12 demonstration. Real-AI-harness verification is founder-deferred (§B.2) and is **not claimed**. |
| CP-08 | 9 | **COMPLETE** | One exit-code authority; all 18 `new MissionControl()` sites routed through the kernel-configured factory; verified via the installed binary. |
| CP-09 | 8 | **COMPLETE** | Independent validation integrated into the authoritative verdict; false completion rejected and demonstrated; evidence persisted for pass *and* fail. |
| CP-10 | 8 | **COMPLETE** | Duplicate suppression, restart recovery, stale-result rejection, event ordering verified (10 tests). |
| CP-11 | 5 | **COMPLETE with an open blocker** | `ws`, `zod`, `simple-git` remediated; **SEC-P02-001** open: audit gate red on stale advisory data. |
| CP-12 | 4 | **COMPLETE** | `scripts/phase02-demonstration.mjs` **33/33** against the installed package. |
| CP-13 | 2 | **COMPLETE — submitted, not accepted** | This matrix, the handoff, the register, the bundle. **Founder acceptance is not self-granted.** |

**Earned checkpoint weight: 95 of 100.** CP-07's 12 are *partially* earned on implementation and
**not** earned on external verification; 5 of CP-11's weight is earned with a security blocker open.
Reporting this as "100 % complete" would be the exact averaging error the directive forbids.

---

## 2. Requirements with recoverable text

| ID | Requirement (as cited during the work) | Status | Evidence | Commit | Limitation |
|---|---|---|---|---|---|
| `P02-AC-005` | Phase 01 acceptance reconciliation against original MD-001 text | **BLOCKED** | MD-001 text absent from all ~78 remote branches and all git objects; only a transcription exists | `eb5a4d8` | Cannot reconcile without the source text. Recorded, not invented. |
| `P02-AC-028` | No competing state truths (§A.4) | **PASS** | DEF-203 repaired; `MissionControlProjection.test.ts` (4 tests); single `MissionEngine` authority | `744ea83` | — |
| `P02-AC-060` | Cancellation may not terminate unrelated executions (§K.4) | **PASS** | `CancelTargeting.regression.test.ts`; two real processes; OS-level liveness; old implementation reproduced the wrong kill | `e326d08` | — |
| `P02-AC-067` | Execution reaches an authoritative verdict; no false completion (§L.6/§AA) | **PASS** | `MissionRuntimeDriver.test.ts`, `MissionControlLifecycle.test.ts`, demonstration checks 10–15, 22–25 | `c376152`, `b8a9c71` | Synthetic harnesses only. |
| `P02-AC-075` | Runtime outcomes represented faithfully | **PASS** | `MissionReadinessClassifier.test.ts` (9 tests); eight distinguishable states | `c376152` | — |
| `P02-AC-084` | Exit status reflects outcome | **PASS** | `ExitCodes.test.ts` (7 tests); verified via installed binary (idle=3, blocked=2) | `c92e5d9` | — |
| `P02-AC-130` | Nothing claimed as reviewed or merged | **PASS** | `COMMIT-AND-BRANCH-REGISTER.md`; no push, no PR, no review performed | all | — |

## 3. Requirements `001–133` not individually cited in the directive

**Status: `UNRECOVERABLE` for 126 of 133 entries.**

Reason: the directive text that defines them is not in the workspace, and reconstructing 126 requirement
statements from memory would be fabrication. This is the same defect class as Phase 01's
`P02-AC` problem and it is recorded rather than hidden.

**What can still be said, and is said on evidence:** the *behavioural* content of Phase 02 is covered by
the checkpoint outcomes in §1 and by 737 automated tests plus the 33-check demonstration. Every
checkpoint's work is real, committed and verifiable by `git log` and the test suite. What is missing is
the ability to say "requirement `P02-AC-041`, specifically, is satisfied" — and that is a document
problem, not a code problem.

**Action required from the director:** supply the MD-002 text (or the `P02-AC-001…133` statements) and
this matrix can be completed against it without redoing any engineering work. Until then, this section
stays `UNRECOVERABLE` rather than being filled in.

---

## 4. Summary

| Status | Count |
|---|---|
| `PASS` (text known and verified) | **6** |
| `BLOCKED` (text known, cannot be satisfied here) | **1** |
| `UNRECOVERABLE` (text not in workspace) | **126** |
| `FAIL` | **0** |
| `DEFERRED_FOUNDER_AUTHORIZED` (not P02-AC items; tracked separately) | real-AI-harness verification only |

**This matrix is incomplete by construction, and it says so in the first line of every affected row.**
