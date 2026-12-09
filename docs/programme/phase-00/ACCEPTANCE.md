# PHASE 00 — ACCEPTANCE RECORD

**Directive:** EAMILOS-MD-000 · §X, §Y
**Phase:** 00 — Programme definition, engineering governance, repository reconciliation
**Baseline commit:** `8abf4da9ff8189189223042e937564fc66f7ae62`
**Report date:** 2026-12-10
**Acceptance status:** **`FOUNDER_ACCEPTED`**
**Founder acceptance:** **GRANTED 2026-12-10** — recorded here by the engineering agent on the
founder's explicit written instruction. The founder, not the agent, made this decision; the agent
only transcribed it.

> **Timeline, preserved as fact (not tidied):** Phase 01 engineering work **commenced before** this
> acceptance was recorded. Phase 01 began at commit `e9e9fde` under MD-001's "AUTHORIZED CURRENT
> SCOPE" header while this record still read `SUBMITTED_FOR_ACCEPTANCE`. The founder accepted
> Phase 00 retrospectively on 2026-12-10 and directed that the sequence be recorded rather than
> backdated. No Phase 00 work was repeated, and no approval date has been altered.
>
> **Acceptance is not technical validation.** This records that the *founder accepted the Phase 00
> deliverables as the basis for proceeding*. It does not upgrade any readiness measure, does not
> mark any `PASS` that the acceptance matrix reports as failing, and does not constitute independent
> technical verification of EamilOS.

---

## Y.1 Executive verdict

**EamilOS is a substantial, well-structured, largely unverified system whose headline workflow does not
yet function.**

Four distinct judgements, deliberately not merged:

| Dimension | Assessment | Basis |
|---|---|---|
| **Architecture** | Genuinely strong in the parts, incoherent at the seams. 94,551 lines of strict TypeScript across ~70 `core/` subsystems, a real Elm-style TUI, a 35-entry harness catalog, hash-chained event logs, distributed fencing/leases. But at least six architectural concerns have two or more complete implementations, and four components claim execution authority. | `CURRENT-AND-TARGET-ARCHITECTURE.md` |
| **Implementation** | Broad and shallow. ~39 % weighted coverage of required capability. Almost every pillar has a recognisable representative in source. | `CAPABILITY-REGISTER.md` |
| **Integration** | The weak point. `mission run` produces **0 executions**. The TUI is not connected to the mission runtime by construction. Verification never gates `COMPLETED`. | `PHASE-00-REPOSITORY-BASELINE.md` §B7.2 |
| **Verification** | **~5 %.** One path (single-harness `agents run`) is proven with a realistic stub. Everything else is unit-tested at best. **0 of 30 mandatory scenarios pass.** | `MASTER-ACCEPTANCE-MATRIX.md` |
| **Product readiness** | Not yet a product. The differentiating premise — free-tier resource orchestration — has no implementation at all. | `RESOURCE-ROUTING-AND-FREE-TIER-SPECIFICATION.md` |

**The single sentence for the founder:** *the repository contains the components of EamilOS; it does not
yet contain EamilOS.*

Importantly, this is **not** a rewrite situation. In every failing case the required seam already exists
in well-typed code and is unpopulated — a null planner where a planner belongs, a stub where a runtime
connection belongs, a verification module not wired to the verdict. That is repair work, not
reconstruction.

---

## Y.2 Repository baseline

| Field | Value |
|---|---|
| Repository | `https://github.com/RayAKaan/EamilOS.git` |
| Default / working branch | `main` |
| Initial commit assessed | `8abf4da9ff8189189223042e937564fc66f7ae62` |
| **Final commit after Phase 00** | `c549478607cdeae0ad661768e0e42408bb5f0d4e` — docs(phase-00): programme definition, baseline reconciliation and governance |
| Working tree at start | clean |
| Tags / releases / open PRs | none / none / 0 |
| Published npm version | **1.8.3** (repository is 1.9.0 — divergence recorded) |
| Required checks | No CI run history accessible from this environment |
| Full detail | `PHASE-00-REPOSITORY-BASELINE.md` |

---

## Y.3 Existing capabilities (summary of ~120 classified)

| Class | Count | Representative |
|---|---|---|
`IMPLEMENTED_AND_VERIFIED` | **17** | strict typecheck, build, 628 tests, CLI surface, TUI render, single-harness execution, deterministic decisions, loop stagnation, execution persistence, harness discovery |
`IMPLEMENTED_PARTIALLY_VERIFIED` | **28** | mission create/list, adapters, checkpoint primitives, git worktree coordination, auth inspection |
`IMPLEMENTED_UNVERIFIED` | **25** | distributed authority/ledger/fencing, parallel executor, PTY backend, Jev/Laya HTTP providers |
`PARTIALLY_IMPLEMENTED` | **18** | pause/resume, cross-harness continuity, verification wiring, product experience |
`MISSING` | **19** | **resource engine (all of it)**, **user-authored workflows**, **user-defined loops**, **Herdr**, custom harness registration, prompt-injection boundary |
`BROKEN` | **9** | `npm ci`, `mission run`, task decomposition, `doctor` diagnostics, CI security gate, docs accuracy, npm publication, dependency posture |
`CONFLICTING` | **6** | 4 execution owners, 4 mission authorities, 3 registries, 4 terminal stacks, CLI≠TUI, catalog status |

Detailed rows with source references: `CAPABILITY-REGISTER.md`.

---

## Y.4 Critical findings

| # | Finding | Evidence | Source paths |
|---|---|---|---|
| **1** | **`mission run` performs zero work.** 10 iterations, 0 executions, `ESCALATED / Maximum planning budget reached`. | executed | `core/intelligence/providers/FallbackLayaAdapter.ts`, `core/intelligence/DecisionApplier.ts`, `core/loop/AutonomousLoopFactory.ts` |
| **2** | **Verification never gates completion.** `requireValidation: true` is decorative; `core/verification` is unwired. | source | `core/mission/MissionEngine.ts`, `core/verification/`, `core/execution/HarnessScheduler.ts` |
| **3** | **The free-tier resource engine does not exist.** One optional boolean (`quotaAvailable?`) is the entire model. | source + grep | `core/execution/types.ts:41` |
| **4** | **Cancellation cannot guarantee process death.** `RuntimeController.stop()` is state-only; PTY path resolves without confirming exit. | source | `core/runtime/RuntimeController.ts`, `core/terminal/TerminalSessionManager.ts:69` |
| **5** | **CLI and TUI run different systems.** TUI uses `SessionOrchestrator`; CLI uses `AutonomousLoopEngine`; the TUI's runtime connection is a stub returning *"No production runtime adapter is attached"*. | source | `tui/services/sessionBridge.ts`, `tui/runtime/standalone.ts` |
| **6** | **Catalog ≠ integration.** 35 entries, 0 verified; auth readiness inferred from file existence, causing both false blocks and false readiness. | executed | `core/agents/universal/catalog.ts`, `AuthenticationManager.ts` |
| **7** | **Clean install is broken** on Linux/glibc (`opencode-ai` postinstall `EBADPLATFORM`). `ci.yml` cannot be green on `ubuntu-latest`. | executed | `package-lock.json`, `.github/workflows/ci.yml` |
| **8** | **Dependency posture: 3 critical, 7 high, 6 moderate** — including Windows command injection (`cross-spawn`) and a Git editor-detection flaw (`simple-git`). The CI gate is `|| true`, i.e. non-blocking. | executed | `npm audit`, `.github/workflows/ci.yml` |
| **9** | **Documentation and registry disagree with the repository.** README install instructions yield 1.8.3; `EAMILOS_COMMAND_AUDIT.md` asserts 27/27 working from a different OS/Node/version. | executed | `README.md`, `EAMILOS_COMMAND_AUDIT.md` |
| **10** | **628 passing tests, 0/30 scenarios.** A green suite has coexisted with a non-functional product; the interfaces, session orchestrator and workspace layer are effectively untested. | executed + measured | `src/**/*.test.ts` |
| **11** | **Test suite is not hermetic.** `ComposableRuntime.test.ts` writes to a fixed repo-relative path and never cleans up: the suite passes on a clean tree and fails on every subsequent run. The "628 tests pass" figure is conditional, and CI conceals the defect by always starting clean. | executed, reproduced 2× | `src/__tests__/ComposableRuntime.test.ts:23`, `.eamilos/test-session-events/` |

---

## Y.5 Baseline checks (actual, not asserted)

Node v20.20.2 · npm 10.8.2 · Linux x64 (glibc)

| Check | Command | Exit | Outcome |
|---|---|---|---|
| Clean install | `npm ci` | **1** | **FAIL** — `EBADPLATFORM` musl/glibc (`opencode-ai`) |
| Install (workaround) | `npm install --ignore-scripts && npm rebuild better-sqlite3 node-pty` | 0 | 200 packages, natives rebuilt |
| Typecheck | `npx tsc -p tsconfig.json --noEmit` | 0 | PASS (14.3 s) |
| Typecheck (all) | `npm run typecheck` | 0 | PASS (18.0 s) |
| Build | `npm run build` | 0 | PASS — `dist` 8.9 MB, UI bundle 424 kb |
| Tests | `npx vitest run` | 0 | **113 files / 628 tests PASS** (36.1 s) — **clean tree only**; see finding 11 |
| Security | `npm audit --audit-level=high` | 0 | **16 vulns: 3 critical / 7 high / 6 moderate** |
| CLI help | `node bin/eamilos --help` | 0 | PASS — 34 commands |
| Harness list | `node bin/eamilos agents list` | 0 | PASS — 35 entries |
| Harness doctor | `node bin/eamilos agents doctor` | 0 | PASS — 35 `ENOENT` (none installed) |
| `doctor` | `node bin/eamilos doctor` | 0 | 5 pass / 2 warn / **4 false failures** |
| Mission create/list | `mission create`, `mission list` | 0 | PASS |
| **Mission run** | `mission run "<goal>"` | 0 | **FAIL — 10 iterations, 0 executions** |
| **Harness execution** | `agents run claude-code "say hello"` | 0 | **PASS** with a realistic blocking stub — output streamed, `completed` persisted |
| TUI start (TTY) | `script -qec "node bin/eamilos tui"` | 124 | PASS — renders (killed at 12 s) |
| TUI start (no TTY) | `node bin/eamilos ui < /dev/null` | 0 | PASS — clean line-mode degradation |

**Nothing above is fabricated.** Two corrections were made during the session and are recorded rather
than quietly fixed: (a) an initial `agents run` probe with an instant-exit fixture produced a false
negative that was re-probed and corrected (`DECISION-REGISTER.md` E-03); (b) a suspected `node-pty` /
native-module blocker was resolved by explicit rebuild and downgraded from blocker to note.

---

## Y.6 Documents created

19 documents, all under `docs/`, plus `AGENTS.md` at root. No existing document was overwritten.

| Document | Responsibility |
|---|---|
| `AGENTS.md` | Concise engineering instructions + precedence + baseline traps |
| `docs/README.md` | Authoritative documentation index, tiers, reading orders |
| `docs/programme/EAMILOS-MASTER-DIRECTIVE-000.md` | Directive index + normative extract (not verbatim) |
| `docs/programme/PROGRAMME-STATUS.md` | Live status: phase, 6 readiness measures, blockers, next actions |
| `docs/programme/PHASE-00-REPOSITORY-BASELINE.md` | Verified baseline and every command outcome |
| `docs/programme/CAPABILITY-REGISTER.md` | ~120 capabilities, evidence-based status |
| `docs/programme/MASTER-IMPLEMENTATION-ROADMAP.md` | 12 phases, work packages, dependencies, acceptance |
| `docs/programme/MASTER-ACCEPTANCE-MATRIX.md` | 6 readiness measures, 30 scenarios, 8 release gates, benchmarks |
| `docs/programme/RISK-REGISTER.md` | 60+ risks across 10 categories, append-only |
| `docs/programme/DECISION-REGISTER.md` | 9 founder decisions, 7 engineering decisions, precedent, question list |
| `docs/programme/phase-00/ACCEPTANCE.md` | This record |
| `docs/programme/phase-00/PHASE-01-HANDOFF.md` | Exact starting point for the next agent |
| `docs/product/PRODUCT-VISION-AND-REQUIREMENTS.md` | Product identity, 9 operating modes, requirements R1–R11 |
| `docs/architecture/CURRENT-AND-TARGET-ARCHITECTURE.md` | 8 traced flows, 8 conflicts, target model mapped to existing modules |
| `docs/architecture/EXECUTION-LIFECYCLE-AND-STATE-OWNERSHIP.md` | Normative lifecycle, state owners, 8 guarantees, Phase 02 WPs |
| `docs/architecture/RESOURCE-ROUTING-AND-FREE-TIER-SPECIFICATION.md` | Resource identity, 7 billing classes, 14-step routing, Free-Only contract |
| `docs/architecture/GRAPH-AND-LOOP-ENGINEERING-SPECIFICATION.md` | Workflow & loop contracts, node taxonomy, validation, composition |
| `docs/harnesses/HARNESS-COMPATIBILITY-REGISTER.md` | All 35 entries, provider/quota analysis, 18-field conformance checklist, scope proposal |
| `docs/integrations/HERDR-INTEGRATION-ASSESSMENT.md` | Upstream verification (Apache-2.0, v0.9.5), feasibility, boundary, migration gate |
| `docs/testing/MASTER-TEST-AND-VALIDATION-STRATEGY.md` | 3 test tiers, 15 fixture harnesses, adversarial suites, benchmark method |

---

## Y.7 Decisions

### Founder decisions requested (9) — `DECISION-REGISTER.md` Part 1

| ID | Subject | Blocks |
|---|---|---|
| D-01 | Which component becomes the single execution runtime | Phase 02 |
| D-02 | Lifecycle state vocabulary changes | Phase 02 |
| D-03 | Graph editor interface technology | Phase 08 UI |
| D-04 | **Confirm Herdr upstream** | Phase 06 |
| D-05 | Harness verification scope for Phase 03 | Phase 03 |
| D-06 | **Is the `mission run` planner fix Phase 01 or 02?** | Phase 01 acceptance |
| D-07 | Supported platforms for first release | Phase 11 |
| D-08 | Retained role of Jev / Laya | Phase 04, 09 |
| D-09 | Product statement + claim discipline | Phase 10 |

None is marked approved. All are `PROPOSED` or `BLOCKED_PENDING_FOUNDER`.

### Engineering decisions taken (7) — within agent authority, reversible

Documentation structure · **no source code modified in Phase 00** · evidence-over-inference when a probe
is ambiguous · historical artefacts classified non-authoritative · six readiness measures not one number ·
short `AGENTS.md` · the 19-document deliverable set.

### Provisional assumptions (recorded, reversible)

- The founder's working copy matches `8abf4da`.
- npm publication of 1.9.0 is intended but not yet performed.
- Linux x64 is sufficient to establish a baseline; platform claims remain unverified.

### Resolved specification conflicts (5)
README vs catalog status · command-audit vs baseline · README vs npm registry · directive "graph" vs
`cognitive-graph` · directive's *potential* concerns vs verified findings. Details:
`DECISION-REGISTER.md` Part 3.

---

## Y.8 Readiness assessment

Per §U.1, six separate measures. **They are not averaged and must not be reported as one number.**

| # | Measure | Value |
|---|---|---|
| M1 | Programme progress | **0 %** (no accepted implementation phase) |
| M2 | Implementation coverage | **≈ 39 %** (capability-weighted, weights declared before calculation) |
| M3 | Verification coverage | **≈ 5 %** |
| M4 | Integration readiness | **0 / 30 scenarios** |
| M5 | User readiness | **not measured** |
| M6 | Release readiness | **0 / 8 gates** |

**Limitations of these numbers.** The weights are declared judgements, not measurements. The capability
count depends on the granularity chosen in the register. M2 counts code that compiles and is
plausibly functional but has never been exercised at L5+. The gap between M2 (~39 %) and M3 (~5 %) —
not either number alone — is the programme's actual work.

**The previous informal "overall ≈ 45 %" is superseded.** It was not a measurement and was not adjusted
to agree with this one (§C.4).

**Correction to the directive's preliminary estimates:** the directive suggested *feature implementation
≈ 60 %*. The evidence supports **~39 % weighted coverage**, and much of the difference is capability
that exists as declarations rather than as working integrations. The directive's *functional
integration ≈ 40 %* is not supported in either direction: integration is closer to the M3 figure once
"working" is defined as L5+. This is recorded as a correction, not a contradiction, and no attempt was
made to preserve the earlier numbers.

---

## Y.9 Phase 01 handoff

Summarised here; full version in `phase-00/PHASE-01-HANDOFF.md`.

- **Objective:** a reproducibly functional engineering foundation.
- **Starting commit:** `8abf4da` (or the founder's confirmed equivalent).
- **Required reading:** 7 documents, listed in order in the handoff.
- **Priority defects:** `npm ci`; `mission run` planner seam; verification gate; `doctor` false
  negatives; `validate` exit codes; installed-package test; dependency CVEs.
- **13 work packages** with acceptance criteria.
- **Blockers:** real provider account (B-01); founder's baseline confirmation (B-03).
- **Prohibited:** any Phase 02+ implementation.

---

## Y.10 Acceptance status

| Item | State |
|---|---|
| Development complete | **YES** — all 19 deliverables produced |
| Verification complete | **YES (self-verified)** — every numeric claim traced to a command in §Y.5; every capability row carries a source reference |
| Submitted for acceptance | **YES** — 2026-12-10 |
| Founder accepted | **NO** |
| Release authorised | **NO** — and not requested |

Per §X, acceptance is **not** claimed on the basis that the directive was copied into the repository. It
is submitted on the basis of the investigation recorded in §Y.5, §Y.4 and the 19 documents.

---

## Y.11 Evidence integrity statement

- No source file was modified in Phase 00. `git status` after documentation work should show only added
  documentation plus `AGENTS.md` — verifiable by the founder.
- No branch, tag, worktree or remote ref was created, deleted or modified. No force-push, no reset.
- No provider was invoked; no credential was used; no charge could have been incurred.
- Two probe errors were found and corrected during the session rather than reported as findings
  (§Y.5). Both corrections are recorded in the decision register.
- A post-commit re-run of the suite failed, and rather than dismissing it as flaky the cause was
  isolated and reproduced deterministically: the suite is not hermetic (finding 11, baseline §B7.6).
  The workspace was returned to a clean state so that the recorded 628-pass figure remains valid for a
  clean tree, and the figure is now stated with that qualification everywhere it appears.
- One file outside documentation was changed: `.gitignore`. The change only adds un-ignore rules and a
  comment; it alters no build, test or runtime behaviour. It was necessary because the existing bare
  `*.md` rule made `AGENTS.md` and every governance document untrackable (risk R-H07, decision E-08).
- Where a claim could not be verified, it is marked `UNVERIFIED` or `BLOCKED` with the reason. The
  count of such items is recorded honestly rather than minimised: CI history, macOS/Windows behaviour,
  real-harness provider compatibility, quota behaviour for every provider, and the provenance of
  `artifacts/`.

**Limitations of this assessment.** One engineer-analogue, one platform (Linux x64 glibc), one
four-hour window, no provider accounts, no CI access, shallow clone. It is a thorough baseline, not an
exhaustive audit. Its most valuable property is that it is *falsifiable*: every claim names the command,
file or line that produced it.

---

## Acceptance decision (recorded 2026-12-10)

The founder was asked to record one of `FOUNDER_ACCEPTED` or rejection with reasons, and to
authorise Phase 01 explicitly.

**Decision:** `FOUNDER_ACCEPTED`. Phase 00 accepted; Phase 01 authorised to continue.

Recorded verbatim from the founder's instruction, because the exact wording carries consequences:

> "I hereby formally grant founder acceptance of Phase 00 and authorize Phase 01 to continue. Update
> the Phase 00 acceptance record from SUBMITTED_FOR_ACCEPTANCE to FOUNDER_ACCEPTED. Record this
> explicit approval in the authoritative decision register, programme status and relevant acceptance
> records. Preserve the historical fact that Phase 01 commenced before formal Phase 00 acceptance was
> recorded. Do not backdate the approval or repeat completed work. Continue Phase 01 from the current
> checkpoint without interruption. Preserve all outstanding verification requirements, including the
> previously authorized CP-07 deferral. Do not confuse founder acceptance with independent technical
> validation."

What this decision does **not** do:

- It does not backdate the approval. Phase 01 commenced before it — see the header note.
- It does not repeat or reopen any Phase 00 deliverable.
- It does not constitute independent technical validation, and it changes no readiness measure.
- It does not resolve the open decisions D-01…D-09, which remain `PROPOSED`. Acceptance of Phase 00
  as a programme-definition phase is not approval of architectural directions it proposed.
