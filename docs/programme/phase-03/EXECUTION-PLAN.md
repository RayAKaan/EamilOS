# Phase 03 — Execution Plan (prospective)

**Directive:** EAMILOS-MD-003 · **Written:** 2026-12-10, **before substantial implementation**
**Branch:** `engineering/phase-03-universal-harness-integration`
**Baseline:** `b1d97a3` (Phase 02 final candidate)

> This plan is written first and updated **prospectively** — remaining checkpoint dependencies are
> amended before the work they affect, strategy changes are recorded when they happen, and nothing is
> backdated. The Phase 02 deviation stays preserved in `docs/programme/phase-02/EXECUTION-PLAN.md`.

---

## 1. Starting condition (verified, not reported)

| Fact | Verified how |
|---|---|
| Branch base `b1d97a3`, Phase 02 final candidate | `git rev-parse`, ancestry check |
| Working tree clean at branch creation | `git status --short` → empty |
| 35 catalog entries | `grep -c "^  cli(" catalog.ts` → **35** |
| 129 files / 737 tests green | full `vitest run` on the base commit |
| tsc 0, build 0 | re-run on the base commit |
| Phase 02 demonstration 33/33 | re-run on the base commit |
| Existing dedicated adapters | `UniversalHarnessAdapter`, `AgentFactoryHarnessAdapter`, `OpenDotsHarnessAdapter` — **3**, not the 7 the directive hypothesises |

**The directive forecasts "approximately 35 harness catalog definitions, several dedicated adapters".
The catalog count is exactly 35. The dedicated-adapter count is 3, and only one of them
(`UniversalHarnessAdapter`) is on the authoritative execution path.** That gap between 35 catalog claims
and 3 adapters of which 1 is wired is the central problem Phase 03 must fix honestly.

## 2. Checkpoints and weights

| CP | Objective | Weight | Depends on |
|---|---|---|---|
| CP-01 | Predecessor reconciliation and baseline | 5 | — |
| CP-02 | Complete harness catalog and compatibility audit | 9 | CP-01 |
| CP-03 | Universal adapter contract | 9 | CP-02 |
| CP-04 | Discovery and executable resolution | 8 | CP-03 |
| CP-05 | Version, authentication and readiness | 8 | CP-04 |
| CP-06 | User configuration and capability model | 7 | CP-05 |
| CP-07 | Dedicated harness adapter implementation | 14 | CP-03, CP-06 |
| CP-08 | Remaining catalog integration and custom harnesses | 8 | CP-07 |
| CP-09 | Streaming, interaction and native sessions | 8 | CP-07 |
| CP-10 | Error normalization and resource observations | 7 | CP-09 |
| CP-11 | Runtime integration and basic goal execution | 6 | CP-07, CP-10 |
| CP-12 | Security and compatibility hardening | 5 | CP-08, CP-11 |
| CP-13 | Conformance and installed-package verification | 4 | CP-12 |
| CP-14 | Acceptance and Phase 04 handoff | 2 | CP-13 |

**Weights are planning allocations, not measured completion.** The final report states earned weight
separately and does not round a partial checkpoint up.

## 3. Scope boundary

**Authorised:** catalog recovery and reconciliation · official documentation research · adapter
architecture · canonical adapter contract · discovery · version/dependency detection · authentication
readiness representation · capability representation · harness-specific invocation · interactive and
non-interactive execution · output streaming · structured parsing · native session metadata · input
handling · cancellation integration · error normalization · resource observations · user configuration ·
custom harness registration · basic goal-to-execution · conformance testing · installed-package
verification · integration security · Phase 04 preparation.

**Not authorised:** quota intelligence · free-tier optimisation · reset prediction · account rotation ·
subscription management · cross-harness context transfer · Herdr · removing the terminal subsystem ·
advanced parallel scheduling · distributed expansion · visual graph editor · comprehensive loop
engineering · full interface redesign · production release.

**Minimal prerequisite corrections** are permitted where the Phase 03 execution boundary requires them.

## 4. Invariants that gate every commit (MD-003 §T)

T.1 registry authority · T.2 execution authority · T.3 identity separation · T.4 user ownership ·
T.5 no auto-install · T.6 installation ≠ authentication · T.7 capability honesty · T.8 compatibility
honesty · T.9 billing honesty · T.10 resource uncertainty · T.11 invocation safety · T.12 process
ownership · T.13 observed cancellation · T.14 session non-portability · T.15 agent claim ≠ completion ·
T.16 error evidence · T.17 credential safety · T.18 custom harness safety · T.19 adapters inform, never
route · T.20 fixture ≠ real harness.

**Enforcement:** T.7, T.8, T.11, T.14, T.15 and T.20 get executable tests, not prose. A claim in a
document that a test does not assert is not a deliverable.

## 5. The central design decision (made now, recorded before implementation)

**Do not write 35 adapter classes.**

The catalog is 35 entries of which at most a handful have genuinely different execution semantics. The
plan is:

1. **One contract** (`HarnessAdapter`) expressing detect / version / readiness / capabilities / prepare /
   start / observe / input / session / cancel / classify / release — with every operation able to report
   `unsupported` explicitly (CP-03).
2. **One declarative adapter** driven by a *validated definition* (executable, args template, prompt
   delivery, capabilities, error patterns) covering entries whose documented invocation is a plain
   non-interactive command (CP-08).
3. **Dedicated adapters only where semantics genuinely differ** — Claude Code, Codex, Gemini, Aider,
   Goose, OpenCode, DeepSeek — and only for behaviour the declarative path cannot express (CP-07).
4. **Catalog-only** for entries with no verified invocation or no identifiable project. Classified as
   such, never presented as operational.

This satisfies §M.6 ("do not create 35 nearly identical adapter classes") and §AB ("a catalog is not the
product").

## 6. Execution order (MD-003 §AD, mapped)

| Steps | Work | CP |
|---|---|---|
| 1–14 | Repository, founder decisions, directive recovery, plan, baseline, defect register | CP-01 |
| 15–26 | Catalog inventory, official identity, docs, versions, auth, modes, capabilities, adapter mapping, classification | CP-02 |
| 27–30 | Contract recovery, contract establishment, runtime boundary, contract tests | CP-03 |
| 31–34 | Discovery consolidation, overrides, timeouts, descendant cleanup | CP-04 |
| 35–37 | Version compatibility, authentication readiness, derived readiness | CP-05 |
| 38–41 | Enablement, configuration precedence, capability model, mandatory matching | CP-06 |
| 42–51 | Per-harness adapter reconciliation (Claude, Codex, Gemini, OpenCode, Aider, Goose, DeepSeek, others), documented invocation, conformance | CP-07 |
| 52–54 | Remaining catalog, declarative integration, custom harness registration | CP-08 |
| 55–60 | Streaming, structured output, input, native sessions, continuation, cancellation | CP-09 |
| 61–63 | Error categories, resource observations, actionable diagnostics | CP-10 |
| 64–69 | Goal execution, planning boundaries, CLI/TUI/mission/graph/loop integration | CP-11 |
| 70–72 | Security exposure, SEC-P02-001, gate preservation | CP-12 |
| 73–80 | Conformance, controlled processes, Phase 02 + Phase 03 demonstrations, regression, build, package, installed verification, performance | CP-13 |
| 81–93 | Registers, 179-requirement reconciliation, architecture review, bundle, acceptance, Phase 04 handoff | CP-14 |

## 7. Definition of completion (§AB)

Development completion requires the controlled demonstration: *an installed EamilOS package discovers
user-configured harnesses, represents readiness and capabilities accurately, accepts a valid engineering
objective, resolves an eligible controlled harness, constructs the invocation, starts a real supervised
process, observes output, records actual workspace changes, independently validates, persists evidence
and returns an authoritative outcome* — plus missing-harness, disabled-harness, unsupported-capability,
version-incompatibility, authentication-readiness, custom-harness, structured-output, error-normalization,
cancellation, recovery and Phase 02 authority preservation.

**Every catalog entry gets an evidence-backed classification. Every existing dedicated adapter is
reconciled. External AI harness verification stays founder-deferred. Unresolved defects are not
deferred. Unresolved security blockers stay blockers.**

## 8. Risk register for this phase

| Risk | Mitigation |
|---|---|
| Documentation research produces invented flags (§Z.4) | Every flag cited to an official source with URL + version + access date, or the invocation is `CATALOG_ONLY` |
| 35 adapters become 35 fragile shells | Declarative-first strategy (§5); dedicated only on semantic difference |
| Coverage inflated by counting catalog rows (§AC.3) | Report composes counts by *evidence class*, never "supported harnesses" |
| Fixture tests presented as harness verification | T.20 enforced; every report labels the evidence class |
| SEC-P02-001 quietly forgotten | CP-12 must produce a real investigation, not a restatement |
| Phase 02 authority regresses | Phase 02 demonstration must still be 33/33 at every conformance run |
