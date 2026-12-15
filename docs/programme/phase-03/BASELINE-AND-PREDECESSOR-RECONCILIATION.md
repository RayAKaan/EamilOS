# Phase 03 — Baseline and Predecessor Reconciliation

**Directive:** EAMILOS-MD-003 §B, §F.
**Recorded:** 2026-12-10 · **Baseline commit:** `b1d97a3`

---

## 1. Founder decisions, recorded as they were actually made

The directive (§B.1) authorizes progression into Phase 03 with **qualified acceptance of the Phase 02
development handoff**. This is recorded here **as of the date the directive was issued (2026-12-10)**,
not backdated to when Phase 02 work was completed.

| Date | Decision | Effect |
|---|---|---|
| Phase 00 close | Phase 00 **explicitly accepted** by the founder | Phase 00 carries no weight in the allocation |
| 2026-12-09 | Progression from Phase 01 to Phase 02 **authorized with qualified acceptance**; external verification deferred | Phase 01 development accepted; verification incomplete |
| 2026-12-10 | Progression into Phase 03 **authorized with qualified acceptance of the Phase 02 development handoff** (§B.1) | Phase 02 development accepted; verification incomplete |

**What qualified acceptance explicitly does NOT establish** (§B.1, quoted): full Phase 02 technical
verification · independent review · real AI harness compatibility · remote CI verification · merge
approval · production readiness · resolution of every acceptance requirement · **resolution of
SEC-P02-001**.

**Therefore:** the Phase 02 report's statement that programme progress was 0 % is now superseded —
development allocation through Phase 02 (**17 %**) is founder-accepted. That is a different measure from
product completeness, and §5 keeps them apart.

## 2. Baseline verification (reproduced, not taken from the report)

Run against `b1d97a3` in this environment:

| Check | Result |
|---|---|
| Branch | `engineering/phase-03-universal-harness-integration`, created from `b1d97a3` |
| Working tree at branch creation | clean |
| Ancestry to Phase 01 head `0b0176f` | verified in latest bundle |
| `tsc --noEmit` | 0 errors |
| `npm run build` | exit 0 |
| Test suite | **129 files / 737 tests passed** |
| Phase 02 demonstration | **33/33**, "all demonstrated properties held" |
| Catalog entries | **35** (`grep -c "^  cli(" core/agents/universal/catalog.ts`) |
| Dedicated adapters | **3** (`UniversalHarnessAdapter`, `AgentFactoryHarnessAdapter`, `OpenDotsHarnessAdapter`) |
| Production audit gate | **exits 1** — SEC-P02-001, unchanged and still open |

**§B.6 instructed that the engineering report not be treated as independently reproduced evidence.**
It was re-run. The reported figures reproduce exactly. That is a stronger statement than "the report
says so", and it is still not independent review — no third party has examined anything.

## 3. Missing directives (§B.4) — status

| Directive | Status |
|---|---|
| EAMILOS-MD-000 | **PRESENT** — `docs/programme/EAMILOS-MASTER-DIRECTIVE-000.md` |
| EAMILOS-MD-001 | **ABSENT** — only a transcription at `docs/programme/phase-01/MASTER-DIRECTIVE-001.md`; the file itself says it is not the directive |
| EAMILOS-MD-002 | **ABSENT** — never written into the repository |
| MD-002 Continuation Directive 001 | **ABSENT** |
| EAMILOS-MD-003 | **RECOVERED THIS PHASE** — §U's 179 requirement texts preserved verbatim in `ACCEPTANCE-REQUIREMENTS-MD003-SECTION-U.md`, before implementation began |

**EAMILOS-MD-003 is preserved with all 179 requirement texts verbatim.** That closes the specific defect
that left 126 Phase 02 requirements `UNRECOVERABLE`.

**MD-001 and MD-002 remain unavailable.** I cannot recover text that does not exist in the workspace, the
repository, any branch, or any git object, and I will not reconstruct it from memory and file it as
authoritative. Consequence, unchanged from Phase 02:

- `P01-AC-001…075` — the 75 requirement statements are unavailable; Phase 01 evidence exists and is not
  being regenerated.
- `P02-AC-001…133` — 7 texts recovered during Phase 02, 126 `UNRECOVERABLE`.

**§B.4 says: "If any earlier directive remains unavailable, explicitly identify it and continue
independent safe work."** That is what is happening. This is a founder action item, not an engineering
one — see `PHASE-04-HANDOFF.md`.

## 4. Preserved Phase 02 repairs (§B.5)

All six defects and their regression tests are intact at `b1d97a3` and are re-run at every conformance
checkpoint:

| Defect | Guarantee | Regression test |
|---|---|---|
| DEF-201 | Exact cancellation targeting | `CancelTargeting.regression.test.ts` |
| DEF-202 | Mission execution and completion | `MissionControlLifecycle.test.ts`, `MissionRuntimeDriver.test.ts` |
| DEF-203 | Projection cannot diverge from engine | `MissionControlProjection.test.ts` |
| DEF-204 | Observed termination, not intent | `ProcessTermination.test.ts` |
| DEF-205 | Exit status reflects outcome | `ExitCodes.test.ts` |
| DEF-206 | EPIPE cannot kill the runtime | `ProcessTermination.test.ts` (2 tests) |

## 5. Programme progress — reconciled, not averaged (§B.3)

| Measure | Value | Meaning |
|---|---|---|
| **Accepted development allocation** | **17 %** (Phase 00 + 01 + 02) | Founder-accepted phases' weights. Rises to 26 % only on Phase 03 acceptance. |
| Implementation coverage | ≈44 % | Estimated capability-register coverage; not re-audited this checkpoint |
| Verification coverage (≥L5) | ≈9 % | Controlled-subsystem evidence only |
| Independent validation | **none** | No reviewer, no CI, no third party |
| Integration readiness | 0 / 30 | No §R.3 release scenario run |
| User readiness | not measured | No usability testing |
| Release readiness | 0 / 7 | No §P.11 gate satisfied |

**Accepted allocation is not product completion.** 17 % means "three phases of work have been signed off
as delivered", not "the product is 17 % good".

## 6. Deferred external verification (§C.1, preserved)

Founder decision F-02 stands: no additional AI harnesses installed, no external accounts authenticated,
no provider credentials requested, no external AI usage incurred. Real-harness verification is
founder-executed after Phase 12. This deferral covers **external verification only** — implementation,
controlled process testing, conformance and installed-package verification are mandatory this phase.
