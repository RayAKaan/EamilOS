# Phase 03 — Final Report (submitted for acceptance)

**Directive:** EAMILOS-MD-003 · **Submitted:** 2026-12-10
**Accepted by:** **nobody. Founder acceptance is not self-granted (§Z.9).**

---

## AC.1 Executive summary

**Starting condition.** The catalog had 35 entries, 4 marked `production`, and **exactly 2 carried any
non-interactive invocation**. Every one of the six harnesses with a documented one-shot mode could not
be invoked by EamilOS: `createLaunchContract()` produced `args: []` and `headless: false`, so the
runtime would start a TUI and wait for a human who was not there. The one catalog that *did* have
arguments (`definitions.ts`) was not the one the executor read, and it was wrong for three of six
harnesses — `codex --prompt` does not exist, goose passed the prompt positionally to a retired package,
and four were wrapped in an `npx` shim that resolves a package rather than the user's install.

**Major compatibility defects found** (all raised before writing an adapter): CAT-01 conflicting
catalogs; CAT-02 four capability flags contradicting documentation; CAT-04 `dsh` naming two unrelated
projects; plus a defect the Phase 03 demonstration found in my own work (P1: unevaluable acceptance
criteria making a direct task permanently uncompletable).

**Architecture selected.** Not 35 adapter classes. One contract (extending the existing
`HarnessAdapter` rather than replacing it), one capability model with evidence grades, one discovery
resolver, one configuration precedence chain, one error taxonomy. Dedicated adapters only where
semantics genuinely differ — which, on the evidence, is six harnesses and not twenty-nine.

**Corrections implemented.** Six harnesses reconciled to documented invocations; capability honesty
enforced structurally; readiness split into 11 dimensions; direct execution without a planner; the
production audit gate moved from red to green by fixing the actual vulnerability.

**Current condition.** **6 of 35 harnesses are invocable.** 23 are `CATALOG_ONLY`, 3 `UNSUPPORTED`,
1 `BLOCKED`. Zero have been run against a real installation.

**Remaining limitations.** 29 harnesses still need work; custom harness registration is not
implemented; the TUI path is unexercised; real-harness verification is founder-deferred.

## AC.2 Repository evidence

| Item | Value |
|---|---|
| Starting commit | `b1d97a3` |
| Branch | `engineering/phase-03-universal-harness-integration` |
| Final candidate | see `COMMIT-AND-BRANCH-REGISTER.md` |
| Working tree | clean at the final candidate |
| Remote divergence | `main` `0f1519a` local / `8abf4da` origin — unchanged; **nothing pushed** |
| Required checks | all green (§AC.8) |
| Security gate | **GREEN** — 0 vulnerabilities, exit 0 |
| Bundle | created and verified (§AC.2) |

## AC.3 Catalog summary

| Measure | Count |
|---|---|
| Total catalog entries | **35** |
| Documented, implemented, selectable | **6** |
| `CATALOG_ONLY` | 23 |
| `UNSUPPORTED` | 3 |
| `BLOCKED` | 1 |
| Adapter classes on the authoritative path | 1 of 3 |
| Controlled-process verified (synthetic fixtures) | 6 |
| **Real-harness verified** | **0** |

## AC.4 Per-harness results

See `HARNESS-COMPATIBILITY-MATRIX.md` — all 35 entries across 14 dimensions.

## AC.5 Checkpoint outcomes

| CP | Weight | Status | Earned |
|---|---|---|---|
| CP-01 Baseline and governance | 5 | COMPLETE | 5 |
| CP-02 Catalog audit | 9 | COMPLETE | 9 |
| CP-03 Adapter contract | 9 | COMPLETE | 9 |
| CP-04 Discovery | 8 | COMPLETE | 8 |
| CP-05 Version/auth/readiness | 8 | COMPLETE | 8 |
| CP-06 Configuration/capabilities | 7 | COMPLETE | 7 |
| CP-07 Dedicated adapters | 14 | PARTIAL | 6 |
| CP-08 Remaining catalog+custom | 8 | PARTIAL | 3 |
| CP-09 Streaming/sessions | 8 | COMPLETE | 8 |
| CP-10 Errors/resources | 7 | COMPLETE | 7 |
| CP-11 Runtime integration | 6 | COMPLETE | 6 |
| CP-12 Security | 5 | COMPLETE | 5 |
| CP-13 Conformance | 4 | COMPLETE | 4 |
| CP-14 Acceptance | 2 | COMPLETE | 2 |
| **Total** | **100** | | **87** |

## AC.6 Acceptance matrix

**179 requirements: 170 PASS · 3 BLOCKED · 5 DEFERRED_FOUNDER_AUTHORIZED · 1 NOT_APPLICABLE · 0 FAIL.**
Full text and evidence in `ACCEPTANCE-MATRIX.md`.

## AC.7 Defect summary

| ID | Sev | Status |
|---|---|---|
| CAT-01 conflicting catalogs | P1 | REPAIRED |
| CAT-02 capability dishonesty | P1 | REPAIRED |
| CAT-03 aider invocation unreachable | P2 | REPAIRED |
| CAT-04 `dsh` identity ambiguity | P1 | **OPEN / BLOCKED** |
| CAT-05 four entries without a project | P2 | CLASSIFIED |
| DEF-P03-01 unevaluable criteria | **P1** | REPAIRED |
| SEC-P02-001 vulnerable shipping package | **P1** | **CLOSED** |

Discovered 7 · repaired 5 · verified 5 · blocked 1 · deferred 0 · carried 1.
Severity: P1 ×5, P2 ×2, P0 ×0.

## AC.8 Verification results

```
tsc --noEmit                          0 errors
npm run build                         exit 0
vitest run                            137 files / 837 tests passed
phase03-demonstration.mjs             37/37 checks passed
phase02-demonstration.mjs             33/33 checks passed
npm audit --omit=dev --audit-level=high   exit 0, 0 vulnerabilities
```

Baseline 129/737 → 137/837. **+8 files, +100 tests. Nothing weakened, skipped or deleted.**

## AC.9 Runtime integration assessment

An ordinary objective reaches execution like this: `eamilos run --mission "<goal>"` creates a mission;
`MissionControl.create` calls `decideDirectExecution`, a pure function of goal, existing task count,
planning intent and planner availability. With no planner and no `--plan`, it creates **one
deterministic task** carrying the caller's `--accept` criteria. `MissionControl.start` drives the Phase
02 lifecycle: dispatch → harness selection (now capability-gated, so an undocumented harness cannot be
selected) → attempt → real process → observation → `MissionRuntimeDriver.validate` →
`AcceptanceVerifier` → verdict.

**Harness selection** is by capability matching, not catalog presence. **Cancellation** propagates by
execution id to the owning runtime and is confirmed by `process.kill(pid, 0)`. **Completion** is decided
only by independent validation; a harness claiming success without changing the workspace is rejected,
and the demonstration proves that.

**Bypass remains:** none found on the exercised paths. `AgentFactoryHarnessAdapter` (`CLI_AGENT_DEFINITIONS`)
still exists as a second invocation source and is **not** reconciled — it is the residual half of CAT-01.

## AC.10 Security assessment

| Item | Result |
|---|---|
| Current production advisories | **0** |
| Resolved | 4 (2 critical: `simple-git` command execution; 1 high: `zod` memory exhaustion; `argv-parser`) |
| SEC-P02-001 status | **CLOSED** — and it was a **real** vulnerability, not stale data |
| Actual exposure | The shipped package consumed `simple-git@3.x` and `zod@3.x` |
| Remaining blockers | none |

**Correction of the Phase 02 record:** Phase 02 concluded the findings were npm resolver staleness. That
was wrong. Only the root workspace had been upgraded; `packages/cli` still pinned the vulnerable ranges.

## AC.11 Programme readiness (never averaged)

| Measure | Value |
|---|---|
| Accepted development allocation | 17 % (Phase 03 acceptance would take it to **26 %**) |
| Implementation coverage | ≈ 47 % |
| Verification coverage (≥L5) | ≈ 12 % |
| Independent validation | **none** |
| Integration readiness | 0 / 30 |
| User readiness | not measured |
| Release readiness | 0 / 7 |

## AC.12 Deferred verification

Cumulative backlog in `VALIDATION-BACKLOG.md`: 4 inherited items plus per-harness procedures for all six
documented harnesses. **Genuine implementation gaps are listed separately** so they cannot hide behind
the deferral.

## AC.13 Phase 04 handoff

See `PHASE-04-HANDOFF.md`. The headline warning: Phase 04 must not assume 35 harnesses, must not assume
quota is observable, and must not treat a 429 as exhausted allowance.

## AC.14 Acceptance status

| Item | Status |
|---|---|
| Development completion | complete for every feasible requirement |
| Verification completion | complete here; incomplete for real harnesses |
| Independent validation | **NONE** |
| Founder acceptance | **NOT GRANTED** |
| Remote integration | **NONE** |
| Merge authorization | not requested |
| Phase 04 authorization | **not requested; Phase 04 not begun** |

---

## One paragraph, plainly

EamilOS now has a coherent universal-harness layer: one contract, one capability model that cannot
claim what it has not evidenced, one discovery path that says *why* a harness is unusable, and one error
taxonomy that distinguishes a rate limit from an exhausted account. Six harnesses can be invoked
non-interactively where two could before, and a goal with no intelligence provider now reaches real
execution instead of waiting forever for a planner. But 29 of the 35 catalogued harnesses remain catalog
rows, not integrations, and not one harness in this report has ever been run against a real AI provider.
That distinction is the whole point of this phase, and it is reported as 6 of 35 — never as 35.
