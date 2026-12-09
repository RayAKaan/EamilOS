# PHASE 01 HANDOFF

**From:** Phase 00 (programme definition, governance, reconciliation)
**To:** Phase 01 — System recovery and functional foundation (weight 8 %)
**Baseline commit:** `8abf4da9ff8189189223042e937564fc66f7ae62`
**Issued:** 2026-12-10
**Phase 01 authorisation:** **NOT GRANTED** — requires explicit founder authorisation

> Do not begin work on the strength of this document alone. Phase 01 opens when the founder records
> `FOUNDER_ACCEPTED` for Phase 00 *and* authorises Phase 01.

---

## 1. Objective

Establish a **reproducibly functional engineering foundation**: the product installs, builds, starts,
discovers harnesses, and completes one real coding task that is independently verified.

Phase 01 does **not** consolidate the runtime, integrate resources, or build any new product pillar.
It makes the existing system honest and runnable.

---

## 2. Required reading, in order

| # | Document | Why |
|---|---|---|
| 1 | `AGENTS.md` | principles, precedence, baseline traps |
| 2 | `docs/programme/PROGRAMME-STATUS.md` | current state, blockers |
| 3 | `docs/programme/PHASE-00-REPOSITORY-BASELINE.md` | **§B5.1, §B7, §B8** — exactly what is broken |
| 4 | `docs/programme/CAPABILITY-REGISTER.md` | rows FND-*, INT-*, HARN-*, EXE-*, GRF-* |
| 5 | `docs/programme/MASTER-IMPLEMENTATION-ROADMAP.md` §3 Phase 01 | work packages |
| 6 | `docs/architecture/EXECUTION-LIFECYCLE-AND-STATE-OWNERSHIP.md` | why you must not create a new path |
| 7 | `docs/testing/MASTER-TEST-AND-VALIDATION-STRATEGY.md` §3, §7 | fixtures + what to add |
| 8 | `docs/programme/DECISION-REGISTER.md` | especially **D-06** (it changes your scope) |

---

## 3. Starting state — verified facts

```
commit   8abf4da9ff8189189223042e937564fc66f7ae62   branch main   tree clean
node     20.x required (>=20.0.0);  verified on v20.20.2
tests    113 files / 628 tests PASS
build    tsc + esbuild PASS (dist 8.9 MB)
install  npm ci FAILS on Linux/glibc
npm      1.8.3 published; repo is 1.9.0
```

**Working install recipe (until 01-2 is done):**
```bash
npm install --ignore-scripts
npm rebuild better-sqlite3 node-pty
npm run typecheck -w @eamilos/cli   # or: cd packages/cli && npm run typecheck
npm test                            # 628 tests
npm run build
```

---

## 4. Priority defects (do these first, in this order)

| P | Defect | Where | Work package |
|---|---|---|---|
| P0 | `npm ci` fails: `opencode-ai` resolves musl variant on glibc; postinstall aborts workspace install | `package-lock.json`, `node_modules/opencode-ai/postinstall.mjs` | 01-2 |
| P0 | No installed-package test — the artefact users get is never exercised | missing | 01-7 |
| P1 | `mission run` executes nothing (null planner seam) — **see D-06** | `core/intelligence/providers/FallbackLayaAdapter.ts`, `DecisionApplier.ts`, `control/AutonomousLoopFactory.ts` | 01-13 (if approved) |
| P1 | `doctor` reports Node builtins (`path`,`fs`,`os`,`crypto`) as missing | `commands/doctor.ts` | 01-5 |
| P1 | `validate` exits 0 when config is missing/invalid | `commands/validate.ts` | 01-5 |
| P2 | 3 critical CVEs; CI security gate is `\|\| true` | `.github/workflows/ci.yml`, deps | flag to 11; blocking gate now |
| P2 | No tests for `commands/`, `detection/`, `terminal/`, `core/session/` | — | 01-6, 01-10 |
| P3 | Un-awaited assertion warning in `FleetIntelligence.test.ts:28` | — | 01-10 |
| P2 | **Test suite not hermetic** — `ComposableRuntime.test.ts` writes to `.eamilos/test-session-events` and never cleans up; passes once, then fails | `src/__tests__/ComposableRuntime.test.ts:23` | 01-6, 01-10 |

---

## 5. Work packages and acceptance

| WP | Work | Done when |
|---|---|---|
| **01-1** | Reproduce every defect in writing | each has a failing command + captured output |
| **01-2** | **Fix clean install** so `npm ci` succeeds on Linux/glibc (and ideally all CI matrix entries). Do not paper over with `--ignore-scripts` in CI. | `npm ci` exit 0; natives load; `CI` install step green |
| **01-3** | Native build reliability (`better-sqlite3`, `node-pty`) on the supported matrix | no manual `npm rebuild` needed |
| **01-4** | Build/startup stays green | `build`, `--help`, `tui` all pass |
| **01-5** | Config init: `validate` non-zero on failure with actionable message; `doctor` no false negatives; add positive+negative tests | both behaviours tested |
| **01-6** | Isolated test repositories + fixture harnesses (`docs/testing/…` §3.1); **fix non-hermetic tests** (per-test temp dirs, no writes outside tmpdir) | fixtures executable in CI, no network; **suite passes on repeated runs** |
| **01-7** | **Installed-package smoke test**: `npm pack` → install into temp prefix → `eamilos --help`, `agents list` | automated test in CI |
| **01-8** | Harness discovery: assert installed/not-installed/unauthenticated are distinguished | test with fixture binaries on `PATH` |
| **01-9** | **One real harness, one real task, independently verified** | task completed **and** its outcome verified by a check that is not the agent's own claim |
| **01-10** | Regression tests for every defect fixed | each P0/P1 defect has a test that fails before and passes after |
| **01-11** | Readiness measurement: implement M1–M6 computation | reproducible numbers, no adjectives |
| **01-12** | Reconcile `CAPABILITY-REGISTER.md` with what you actually changed | register reflects reality |
| **01-13** | *(only if D-06 = A)* deterministic, bounded, policy-governed single-task planner so `mission run` produces and executes a task | `mission run` shows executions ≥ 1 with a real attempt |

---

## 6. Acceptance criteria for Phase 01

All must hold, with evidence:

- [ ] Reproducible installation (`npm ci`) from a clean tree on the supported matrix
- [ ] Successful build
- [ ] Functional CLI startup (`--help`, `version`)
- [ ] Functional TUI startup (TTY; clean degradation without TTY)
- [ ] Correct configuration loading and validation
- [ ] Successful real harness discovery (installed vs not, distinguishable)
- [ ] **≥ 1 real coding task completed and independently validated**
- [ ] Mandatory baseline checks passing in CI (typecheck, tests, build, install, security gate blocking)
- [ ] Test suite is **hermetic**: passes on a clean tree *and* on repeated re-runs
- [ ] No unresolved fundamental startup blocker
- [ ] `CAPABILITY-REGISTER.md`, `PROGRAMME-STATUS.md` updated with evidence

**Explicitly *not* required in Phase 01:** unified runtime, resource routing, continuity, Herdr,
parallelism, graphs, loops, UI work.

---

## 7. Known blockers

| ID | Blocker | Needs |
|---|---|---|
| **B-01** | No provider account available for 01-9 | **Founder**: nominate an authorised account/harness. Without it, 01-9 is `BLOCKED` and must be declared — **not** substituted with a mocked success |
| **B-03** | Founder's working copy may differ from `8abf4da` | **Founder** confirmation |
| B-02 | `npm ci` (01-2) | engineering |
| D-06 | Scope of 01-13 | **Founder** decision |

If B-01 cannot be resolved, Phase 01 can still complete 01-1…01-8 and 01-10…01-12 with 01-9 marked
`BLOCKED`, but the phase **cannot** be `VERIFICATION_COMPLETE`, because its central claim — "a real
task completes and is independently validated" — would be unevidenced.

---

## 8. Prohibited in Phase 01

- Implementing any part of Phases 02–12 (unified runtime, resource engine, continuity, Herdr,
  parallelism, graphs, loops, product UI).
- Deleting, renaming or refactoring the existing subsystems (including the three `MissionControl`
  classes and the four terminal stacks). **Record them; do not touch them.** They are Phase 02/06 work.
- Creating a second execution path. If 01-13 is approved, it must be a *planner adapter* on the
  existing path.
- Relaxing the security gate to make CI green.
- Marking Phase 01 `FOUNDER_ACCEPTED`.
- Faking 01-9 with a stub and calling it "real".

---

## 9. Handoff back

When Phase 01 is `SUBMITTED_FOR_ACCEPTANCE`, produce `docs/programme/phase-01/ACCEPTANCE.md` containing:

current commit · accepted checkpoints · work packages completed · **verification evidence with L1–L8
levels** · defects fixed · defects deferred · blockers · readiness measures M1–M6 · required next actions
for Phase 02 · prohibited premature work.

Update `docs/programme/PROGRAMME-STATUS.md` and `DECISION-REGISTER.md` in the same commit.

---

## 10. One paragraph, if you read nothing else

EamilOS compiles, builds, renders, and passes 628 tests, but `mission run` executes nothing and nothing
that matters is verified. Your job is narrow: make installation reproducibly work, make the diagnostics
tell the truth, make the tests able to prove a harness did something, and get **one real task through a
real harness with an independently checked result**. Do not fix the architecture. Do not add features.
Leave the four execution paths and three `MissionControl` classes exactly where they are — labelled,
recorded, and waiting for Phase 02.
