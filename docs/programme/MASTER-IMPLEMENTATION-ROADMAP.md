# MASTER IMPLEMENTATION ROADMAP

**Directive:** EAMILOS-MD-000 · §P, §Q
**Reconciled against:** baseline `8abf4da` (2026-12-10)
**Phase 00 status:** complete; Phase 01 not authorised

Weights are planning allocations (Directive §P), **not** measured effort. Phase 00 carries no weight in
the twelve-phase total.

---

## 0. Progression rules (§Q)

- Mandatory order: `00 → 01 → 02 → … → 12`.
- Subordinate work packages may be reordered inside a phase; **phase boundaries may not**.
- A phase is accepted only when its acceptance criteria are evidenced; acceptance is the founder's.
- Cross-cutting quality (security, testing, docs, regression prevention, UX, performance, compatibility,
  state integrity, recovery, policy) applies **from Phase 01**, not from Phase 11 (§Q.2).
- Accepted work is not repeated; defects in accepted work go through controlled regression (§Q.3).

---

## 1. Roadmap at a glance

| Phase | Name | Weight | Cumulative | Gate character |
|---|---|---|---|---|
| **00** | Programme definition & repository reconciliation | — | — | **This phase** |
| **01** | System recovery and functional foundation | 8 % | 8 % | *Can it install and run at all?* |
| **02** | Unified execution runtime | 9 % | 17 % | *One state owner, real cancellation* |
| **03** | Universal harness integration | 9 % | 26 % | *Are the harnesses real?* |
| **04** | Free-tier intelligence and resource routing | 9 % | 35 % | *The differentiating engine* |
| **05** | Cross-harness continuity and recovery | 8 % | 43 % | *Does work survive a switch?* |
| **06** | Herdr integration and terminal migration | 8 % | 51 % | *Terminals delegated safely* |
| **07** | Parallel and distributed execution | 9 % | 60 % | *Real concurrency* |
| **08** | Graph engineering | 9 % | 69 % | *User workflows* |
| **09** | Loop engineering | 8 % | 77 % | *User iteration* |
| **10** | Complete product experience | 8 % | 85 % | *A stranger can use it* |
| **11** | Reliability, security and performance | 8 % | 93 % | *Release grade* |
| **12** | Real-world validation and release | 7 % | 100 % | *Proven on real work* |

### 1.1 Roadmap reconciliation against findings

The twelve-phase allocation is **sound and requires no re-weighting**. Mapping of Phase 00 findings:

| Finding | Phase | Note |
|---|---|---|
| `npm ci` broken (`opencode-ai` musl/glibc) | **01** | literal Phase 01 WP2 |
| `mission run` executes nothing (planner seam) | **01 → 02** | *the one cross-boundary item*; see §2 |
| TUI not connected to mission runtime | **02** | WP4 |
| Four execution owners | **02** | WP1–3, WP14 |
| Verification not wired to acceptance | **02** | WP13/05 |
| Resource engine absent | **04** | exactly as allocated |
| User-authored graphs absent | **08** | exactly as allocated |
| User-defined loops absent | **09** | exactly as allocated |
| Herdr absent | **06** | exactly as allocated |
| `doctor` false negatives, error UX | **01 / 10** | small, early |
| Dependency CVEs incl. 2 critical | **11** (criticals pulled forward if reachable) | §Q.2 quality is continuous |
| README/`1.9.0`-not-published | **10 / 12** | release truthfulness |

**No scope reduction is proposed and no founder approval is required for the phase allocation.**

---

## 2. The one cross-boundary item (flagged, not silently moved)

**Problem.** `mission run` produces no tasks because the default planner (`FallbackLayaAdapter`) returns
zero proposals. Phase 01's acceptance requires *"at least one real coding task completed and
independently validated"* — which is unreachable through the mission path without this fix.

**Options considered.**

| Option | Effect | Risk |
|---|---|---|
| A. Do it in Phase 01 as a *deterministic, policy-governed single-task planner* | Phase 01 acceptance achievable end-to-end via `mission run` | Tiny scope creep into Phase 02's area |
| B. Defer to Phase 02; Phase 01 validates via `agents run` | Strict boundary discipline | Phase 01 "real task" is proven outside the mission system, which is the system we're selling |
| C. Do nothing until Phase 04 | — | Blocks 05–09 |

**Recommendation: Option A.** Justification: the change is a *planner adapter*, not a runtime
consolidation; it adds no new execution path; it is deterministic and bounded (one task from the goal,
subject to `maxTasksPerPlan`); and without it Phase 01 cannot demonstrate the product's own headline
workflow. It is recorded here rather than slipped in, and it requires founder acknowledgement
(`DECISION-REGISTER.md` D-06). If the founder prefers strict sequencing, **Option B** is safe and
Phase 01 acceptance will be defined against `agents run` + an explicit carry-over note.

---

## 3. Phase specifications

### Phase 01 — System recovery and functional foundation (8 %)

**Objective:** a reproducibly functional engineering foundation.
**Depends on:** accepted Phase 00.

| WP | Work | Baseline evidence it addresses |
|---|---|---|
| 01-1 | Reproduce runtime failures in writing, per failure | §B7 register |
| 01-2 | **Fix clean install** (`npm ci`) incl. `opencode-ai` platform resolution | FND-05 |
| 01-3 | Fix native build reliability (`better-sqlite3`, `node-pty`) incl. CI | FND-06 |
| 01-4 | Fix build/startup blockers | none found; keep green |
| 01-5 | Fix config initialisation (`validate` exit codes; `doctor` false negatives) | INT-07, INT-08 |
| 01-6 | Isolated test repositories + fixtures | untested CLI/TUI/session layers |
| 01-7 | **Installed-package smoke test** (pack → install → run) | FND-13 |
| 01-8 | Verify harness discovery correctness (installed vs not) | EXE-01 |
| 01-9 | **Verify ≥1 real harness execution end-to-end** | B7.3 (currently stub-only) |
| 01-10 | Regression tests for every defect fixed | — |
| 01-11 | Evidence-based readiness measurement framework | replaces the 45 % estimate |
| 01-12 | Reconcile the capability register | this document's register |
| 01-13 | *(if D-06 = A)* deterministic single-task planner so `mission run` executes | MIS-03, INTEL-04 |

**Acceptance:** reproducible install · successful build · CLI start · TUI start · correct config load ·
real harness discovery · ≥1 real coding task completed **and independently validated** · mandatory
baseline checks green · no unresolved startup blocker.

**Risk:** the only real harness available to the founder's machine is the test subject; if no provider
account is available, 01-9 is `BLOCKED` and must be declared, not faked.

---

### Phase 02 — Unified execution runtime (9 %)

**Objective:** one authoritative execution lifecycle.
**Depends on:** accepted Phase 01.

| WP | Work |
|---|---|
| 02-1 | Resolve the three `MissionControl` classes and four lifecycle owners (state-ownership doc §8) |
| 02-2 | Establish the single `ExecutionRuntime` over `HarnessAdapter` |
| 02-3 | Move process ownership into the runtime; terminal becomes a backend |
| 02-4 | Unify CLI and TUI execution (**implement a real `MissionRuntimeConnection`**) |
| 02-5 | Repair cancellation: process death verified, children included |
| 02-6 | Implement pause/resume (signal-level or checkpoint-restart, declared) |
| 02-7 | Timeout + retry consistent across paths |
| 02-8 | Consistent shutdown + startup reconciliation |
| 02-9 | Consolidate event handling behind one read model |
| 02-10 | Durable persistence of attempts |
| 02-11 | Duplicate-execution prevention |
| 02-12 | Policy enforcement at reservation time |
| 02-13 | **Wire `core/verification` into result acceptance** |
| 02-14 | Remove redundant paths **after** parity tests |

**Acceptance:** consistent execution across interfaces · **actual** cancellation verified · pause/resume
verified · restart recovery verified · no contradictory state · no duplicate accepted results ·
existing supported functionality preserved (regression suite).

---

### Phase 03 — Universal harness integration (9 %)

**Objective:** make the harness ecosystem genuinely usable.
**Depends on:** accepted Phase 02; reconciled catalog.

Work per `HARNESS-COMPATIBILITY-REGISTER.md` §H7 checklist, over the scope approved in §H9:
audit every entry · reconcile adapter interfaces · detection · version compatibility ·
**provider-authoritative auth probing (replace file-existence inference)** · capability representation ·
repair adapters · normalise streaming · normalise errors (merge the two classifiers) ·
verify cancellation + cleanup · native session behaviour where supported · **conformance suites** ·
user-controlled enablement · custom harness registration · **publish accurate compatibility classes**.

**Acceptance:** every catalog entry assessed · every advertised integration verified · unsupported
capabilities explicit · users choose what to install/enable · real execution evidence per supported
adapter · no mandatory single-provider dependency.

**Exit criterion (non-negotiable):** `integrationStatus` values in the catalog become **evidence-derived**
or the field is renamed to `declaredStatus`. A label nobody verified must not read as a fact.

---

### Phase 04 — Free-tier intelligence and resource routing (9 %)

**Objective:** policy-driven resource selection and legitimate free-resource use.
**Depends on:** accepted Phase 03; verified adapter capabilities; provider documentation.

Work: resource identities · provider/quota-pool relationships · classifications · usage observations ·
quota observations · rate-limit detection · exhaustion detection · reset observations · cooldown ·
**strict Free Only** · subscription-included · authorised budget · capability-based routing · ranking ·
fallback · waiting & resumption · routing evidence · provider-restriction verification.
Full specification: `RESOURCE-ROUTING-AND-FREE-TIER-SPECIFICATION.md`.

**Acceptance:** correct eligible-resource selection · unauthorised paid usage **blocked and proven** ·
unknown billing handled safely · shared pools represented · exhaustion ≠ rate limit · fallback verified ·
all-exhausted behaviour verified · **no fabricated quota or reset claims**.

---

### Phase 05 — Cross-harness continuity and recovery (8 %)

**Objective:** work survives harness changes and interruptions.
**Depends on:** accepted Phase 04.

Work: reconcile checkpoints · **portable execution context** (the §H.2 field set) · **context
provenance** · workspace state · decisions/constraints · validation evidence · **real cross-harness
handoff** · context minimisation · interruption recovery · quota-exhaustion continuation · native session
recovery where supported · prevent duplicate accepted work · checkpoint integrity · recovery diagnostics.

**Acceptance:** real work survives a harness change · partial changes preserved · a second harness
continues from **verified** context · crash recovery demonstrated · no lost committed checkpoint in
required tests · no unnecessary full restart.

---

### Phase 06 — Herdr integration and terminal migration (8 %)

**Objective:** delegate terminal management without surrendering orchestration authority.
**Depends on:** accepted Phase 05; **D-04 confirmed**; verified licensing/compatibility.
Work: `HERDR-INTEGRATION-ASSESSMENT.md` §5 (10 WPs).

**Acceptance:** active interactive agents appear in Herdr automatically · users can inspect and interact ·
runtime remains authoritative · **actual process termination verified** · Herdr failure does not corrupt
mission state · legacy terminal removal justified by evidence.

---

### Phase 07 — Parallel and distributed execution (9 %)

**Objective:** dependable, efficient multi-agent concurrency.
**Depends on:** accepted Phase 06.

Work: reconcile schedulers · dependency-aware · resource-aware · concurrency limits · sequential ·
independent parallel · collaborative · competitive · worktree isolation · branch/attempt provenance ·
integration · conflict handling · independent validation · reconcile distributed worker architecture ·
leases/fencing · stale-result rejection · worker recovery · **benchmark useful parallelism**.

**Acceptance:** multiple **real** agents complete concurrent tasks · real code changes integrate ·
conflicts detected and handled · worker failure does not corrupt accepted state · **local mode works
without distributed infrastructure** · parallelism shows measurable benefit in suitable workloads.

---

### Phase 08 — Graph engineering (9 %)

**Objective:** programmable, reusable agent workflows.
**Depends on:** accepted Phase 07. Specification: `GRAPH-AND-LOOP-ENGINEERING-SPECIFICATION.md` Part 1.

Work: reconcile existing graph schemas (note: cognitive graph ≠ workflow graph) · **versioned workflow
contract** · node categories · dependency validation · conditions · branching · parallel execution ·
aggregation · error handling · human approval nodes · verification nodes · reusable workflows ·
import/export · **AI-generated workflow validation** · execution history · node-level inspection ·
visual editor · graph recovery.

**Acceptance:** users create and execute custom workflows · saved and reused · conditional and parallel
branches work · invalid workflows rejected · **AI-generated workflows cannot bypass policy** · node-level
failure and recovery · graphs execute through the authoritative runtime.

---

### Phase 09 — Loop engineering (8 %)

**Objective:** configurable iterative and adaptive execution.
**Depends on:** accepted Phase 08. Specification: `…SPECIFICATION.md` Part 2.

Work: reconcile `AutonomousLoopEngine` as executor · versioned loop definitions · configurable stages ·
retry · repeat-until · refinement · adaptive replanning · termination conditions · iteration budgets ·
resource budgets · stagnation · human intervention · loop recovery · graph↔loop integration · parallel
integration · intelligence optionality · independent acceptance checks.

**Acceptance:** users define and execute custom loops · graphs and loops compose · harness changes don't
lose loop state · stagnant execution stops or escalates · termination enforced · **validation is
evidence-based** · all iteration history recoverable.

---

### Phase 10 — Complete product experience (8 %)

**Objective:** a coherent, approachable product.
**Depends on:** accepted Phase 09.

Work: simplify install · simplify first launch · coherent harness management · primary execution
workspace · expose Free Only · expose routing decisions · expose resource availability · integrate Herdr
access · parallel visibility · graph editing · loop management · execution history · approvals ·
**working pause/resume/cancel controls** · diagnostics · error recovery · accessibility · reusable
templates · formative usability testing.

**Acceptance:** an unfamiliar developer installs and uses EamilOS · basic tasks need no advanced config ·
Free Only is understandable · active execution accurately represented · advanced workflows accessible ·
errors actionable · **all user-facing controls operate correctly**. Documentation must match the
published artefact (fixes UX-09).

---

### Phase 11 — Reliability, security and performance (8 %)

**Objective:** release-grade confidence.
**Depends on:** accepted Phase 10.

Work: security review · credential handling · permission enforcement · command execution security ·
**prompt-injection boundary testing** · workspace isolation · distributed security · crash recovery ·
network failure · quota failure · concurrency · DB integrity · migrations · dependency security
(**close the 3 critical / 7 high CVEs; make the CI gate blocking**) · cross-platform · startup ·
memory · context efficiency · scheduler performance · long-duration stability · regression.

**Release gates (§P.11):** zero known critical unresolved security vulns · zero unauthorised paid
executions in required tests · zero unauthorised destructive operations · zero lost committed checkpoints ·
all mandatory acceptance tests passing · all advertised integrations passing conformance ·
24–72 h controlled stability · no release-blocking defects.

---

### Phase 12 — Real-world validation and release (7 %)

**Objective:** prove the product on actual engineering workloads.
**Depends on:** accepted Phase 11.

Work: representative real projects · substantial tasks · direct · routing · Free Only · real quota
continuation · parallel · distributed where advertised · custom graphs · custom loops · independent
usability testing · comparison vs standalone harnesses · useful-work-per-resource · human intervention ·
recovery · time-to-accepted-completion · regressions · resolve blockers · docs · packaging ·
release procedures · **independent validation · founder acceptance · separate release authorisation**.

**Acceptance:** real workloads completed · advantages evidenced · advertised features verified ·
install/docs verified · independent review · founder acceptance recorded · **release authorised
explicitly**.

---

## 4. Critical path

```
01 install/run ─→ 02 one runtime ─→ 03 real harnesses ─→ 04 resources ─→ 05 continuity
                                                                              │
                            08 graphs ←─ 07 parallel ←─ 06 terminals ←────────┘
                                 │
                                 ▼
                            09 loops ─→ 10 product ─→ 11 reliability ─→ 12 release
```

**Binding constraint:** Phase 02's verification gate (02-13). Without it, every later phase builds on
the ability to declare success falsely, and Free Only, continuity and release gates all become
unprovable.
