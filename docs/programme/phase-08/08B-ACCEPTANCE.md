# 08B — Graph control semantics acceptance reconciliation

## Engineering submission · 2027-01-01

**SUBMITTED_FOR_ACCEPTANCE** on [PR #92](https://github.com/RayAKaan/EamilOS/pull/92). This review supersedes the historical tables below. The submission is valid only with six passing [checks on the current head](https://github.com/RayAKaan/EamilOS/pull/92/checks). Any failure reopens B19. No founder acceptance, merge, release or live provider qualification is claimed.

### Evidence register

Paths below are relative to `packages/cli/src`. Graph cases are in `core/graph/execution/GraphRuntime.test.ts` unless indicated. L3 covers deterministic unit tests, L4 controlled gate decisions and L5 real subsystem runs using isolated Node processes, Git worktrees, temporary stores and local HTTP. These levels do not establish live third-party compatibility.

| Gate | Engineering evidence |
|---|---|
| B01 | Reconciled checkpoint `633651e`, repairs on #91 and changes on #92 against all twenty requirements. See [handoff](08B-HANDOFF.md). |
| B02 | Both truth values execute only the selected branch. Assertions check completed and skipped nodes separately. |
| B03 | B17 reopens the execution store before resume. Persisted routing and pre-wait task state survive the restart. |
| B04 | Selected all-succeeded, all-settled with a blocked predecessor, and required-subset joins include the case where a required member failed. |
| B05 | Typed collection results flow through an output record. Mapped child values, parent identity and digest-bound artifact transfer are checked independently. |
| B06 | Real process verification fails once, then succeeds on attempt two. Exhaustion remains terminal. Recovery respects the persisted budget. |
| B07 | Empty, repeated and oversized collections exercise the finite expansion limits. Explicit dispatch and inherited limits constrain concurrency. |
| B08 | Duplicate values retain separate indexed instances. The interrupted instance keeps its persisted task ID. |
| B09 | The launch journal shows original termination before replacement. Exactly two launches, one completion and no third launch after a second recovery. |
| B10 | Scoped cancellation preserves the sibling. Active and expired leases cannot establish worker termination. Same-tick terminal IDs are covered by `__tests__/ProcessTermination.test.ts`. |
| B11 | Time, explicit external resume, dependencies, human approval and resource admission use distinct authorities. A controlled gate refuses twice across restart without consuming an attempt. Re-entry through run checks the gate again. |
| B12 | A resume before reaching the wait or before its deadline fails. The persisted deadline and approval survive runtime reconstruction. |
| B13 | A replacement revision is published before invoking the original. The exact original revision and mapped value are asserted. |
| B14 | Required and typed child inputs are checked. A mapping to a non-output node is refused before child creation. Valid output includes the parent, invocation and child IDs. |
| B15 | A same-graph earlier revision, nested invocation, 65 static nodes and 2 static plus 63 dynamic nodes hit separate refusal paths. The 64-node limit applies per invocation. |
| B16 | Children inherit permissions and resource policy. An inexact elevated grant fails. A zero cap fails before mission creation. B17 requests four workers with a node cap of two and an inherited cap of one. |
| B17 | Both routes now combine finite fan-out, collection-to-record aggregation, independent verification retry, branch selection, join, durable wait, restart, resume, pinned child, artifact admission and verified output. No conversion node or schema change was needed. |
| B18 | All 20 negative/control cases are cross-checked against the stronger runtime tests below. |
| B19 | See [verification record](08B-HANDOFF.md) and the required per-head CI matrix. |
| B20 | Programme status, ledger, queue, checkpoint and handoff reconciled on the review branch. The next milestone stays gated on verified closure. |

### Negative evidence cross-check

- 1–5 cover malformed conditions, joins, output contracts and oversized collections. The bounded fan-out suite also drives the actual oversize path.
- 6–8 cover child identity, replay and exhaustion. The interruption journal and real retry process counts supply evidence beyond duplicate-start checks.
- 9–13 cover invalid resume, missing pins, input binding, depth and recursion. The same-graph revision case exercises recursion independently of malformed IDs.
- 14–16 cover exact grants, resource escalation and premature transitions. The cap and pre-wait tests check refusal before side effects.
- 17–18 use real claimed RUNNING tasks, with and without lease expiry. The absence of termination evidence leaves ownership unchanged. A normal command exit and an idempotent start alone would be insufficient.
- 19–20 check request identity and recovery without repeated work. The second recovery also checks the child launch count.

---

## Historical reconciliation at the original baseline

Original status was OPEN. This checklist operationalizes the Founder Execution Order dated 2026-12-10 and supplements, but does not replace, Phase 08 parent acceptance. Evidence references are repository paths and commands; historical results are explicitly identified as historical. Reconcile against current HEAD before closure.

## Baseline

- Branch: `engineering/phase-08-graph-and-skill-engineering`.
- Current baseline at checklist creation: `e31fe0127af48b2f78b6f99de130414be839dd30`.
- The runtime test file is at committed HEAD; the experimental combined graph was restored after failing. Current focused GraphRuntime suite: `npx vitest run src/core/graph/execution/GraphRuntime.test.ts` — **1 file, 31 passed, 0 failed** (2026-12-10).
- Preserve unrelated `packages/cli/.harness-*` files. Never stage them.
- Ledger: `ACCEPTANCE-LEDGER.md`; execution sequence: `EXECUTION-QUEUE.md`.

Adjudication vocabulary: **PASS** = direct evidence meets the gate; **PARTIAL** = a slice is proven but required scope remains; **OPEN** = no sufficient evidence; **FAIL** = a known defect. Historical results are not presented as current reruns.

| ID | Mandatory requirement | Evidence / implementation references | Verification command and recorded result | Adjudication |
|---|---|---|---|---|
| B01 | Reconcile baseline, inherited implementation, requirements and evidence | This checklist; `ACCEPTANCE-LEDGER.md`; `EXECUTION-QUEUE.md`; `CP-01-CP-02-RECONCILIATION-AND-AUDIT.md`; branch/HEAD/status recorded above | `git branch --show-current; git rev-parse HEAD; git status --short`; current GraphRuntime test run below | PARTIAL — baseline captured, full gate-by-gate reconciliation remains |
| B02 | True and false conditional routing | `packages/cli/src/core/graph/execution/GraphRuntime.test.ts`, `conditional workflow routing` | `cd packages/cli && npx vitest run src/core/graph/execution/GraphRuntime.test.ts` — 31 passed | PASS for isolated true/false route cases; integrated path remains B17 |
| B03 | Persist branch decisions and suppression through restart/recovery | Conditional runtime tests; ledger section “08B integrated conditional/join/wait/subworkflow slice” describes restart replay evidence, but was developed in uncommitted work and is not in current HEAD | Current focused suite above; inspect/reconcile exact current test before relying on historical ledger | PARTIAL — committed baseline needs a retained restart-route regression |
| B04 | Required-success, all-settled, selected-branch joins | `GraphRuntime.test.ts` required-subset tests; ledger “Join policy correction: required_subset failure settlement” | Historical `npx vitest run src/core/graph ...` — 24 files, 284 passed, 5 skipped; current GraphRuntime suite — 31 passed | PARTIAL — semantics evidenced; complete join/negative matrix and current broad rerun outstanding |
| B05 | Typed aggregation of actual branch and child outputs | GraphRuntime typed downstream/fan-out artifact cases; subworkflow output mapping tests | Historical 24-file result above; rerun and record exact control graph evidence required | PARTIAL |
| B06 | Retry failure, independent verification, authorized distinct attempts, success and exhaustion | Ledger records controlled-process retries and exhaustion (`maxAttempts=2`, blocked graph, recoverable mission task); source test in `GraphRuntime.test.ts` | Historical relevant suite: 24 files, 284 passed, 5 skipped; rerun required for final close | PARTIAL — integrated retry graph failed in experiment and needs valid composition proof |
| B07 | Finite collections, empty collection and expansion ceiling | `bounded finite fan-out` tests in `GraphRuntime.test.ts`; empty/oversize coverage described in ledger | Current focused GraphRuntime suite — 31 passed; historical broad suite as above | PASS for component boundaries; integrated route still required |
| B08 | Stable child identity and no duplicate child creation | Fan-out persisted item-instance tests and recovery coverage in `GraphRuntime.test.ts` | Current focused suite — 31 passed; recovery proof must be included in broad rerun | PARTIAL |
| B09 | Durable fan-out expansion/recovery without rerunning completed children | Existing fan-out restart recovery tests described in ledger | Current focused suite includes fan-out tests; broad command and exact child-attempt evidence required | PARTIAL |
| B10 | Scoped cancellation, authoritative termination and safe unknown-status refusal | Committed `e31fe01` controlled-process test waits on marker; selected expanded task CANCELLED and sibling COMPLETED | Focused cancellation test passed; historical relevant suite 24/284/5; rerun final suite | PARTIAL — unknown termination negative case outstanding |
| B11 | Actual time/external/dependency/human/resource waits and authorized resumption | Durable `control.wait`, approval store, dependency/mission authorities; ledger documents bounded time wait and approval tests | Existing graph/mission/continuity suites; exact current broad verification needed | PARTIAL — resource availability integration boundary requires explicit adjudication |
| B12 | Durable wait/resume across process restart | Wait-node and bounded time-gate restart tests in GraphRuntime/continuity suites | Historical applicable suites; rerun required | PASS for tested explicit/time waits; broader wait classes PARTIAL |
| B13 | Execute immutable pinned workflow revision | Published child revision invoked through GraphRuntime, with child identity recorded | GraphRuntime subworkflow tests; historical 24-file run | PASS for pinned execution; draft-edit immutability/recovery matrix PARTIAL |
| B14 | Typed child input/output and parent-child association | `GraphRuntime.ts` contract validation; tests for missing required implicit input, mapped type mismatch, output mapping and lineage | Commits `3d1c2b6`, `17e8846`; historical broad suite 24/284/5 | PASS for covered contracts; full invalid-output matrix PARTIAL |
| B15 | Nesting, recursion and total expansion limits | Depth/nesting refusal and 65-node negative test (64-node ceiling) in GraphRuntime tests | Commits `5b3e2b9`; historical 24/284/5 suite | PARTIAL — explicit recursion and aggregate expansion-bound cases remain to verify |
| B16 | Inherit permissions, resource limits and approval boundaries | Existing child execution policy inheritance tests and runtime authorities; ledger evidence | Historical GraphRuntime/mission suite; need escalation negatives and end-to-end proof | PARTIAL |
| B17 | Integrated production-path control flow | Experimental replacement of conditional test attempted routing → joins → durable wait → pinned child fan-out/retry. Failures: TDZ collision (`join` local shadowed imported helper), then no compatible child harness; capability schema rejected attempted `execution`/`sandboxing` fields. This experiment was restored, not discarded as acceptance coverage. Root cause analysis remains open. | Failed experiment is not acceptance evidence. Current committed baseline focused suite passes 31/31 | OPEN |
| B18 | Twenty negative/counterfactual cases and no prohibited side effects | Existing tests cover several (typed input mismatch, missing required input, size bound, nesting, retries, cancellation). Full mandated 20-case matrix is not yet present | See B14–B16 and source tests; create explicit matrix and assert side effects | OPEN |
| B19 | Applicable suites, CLI typecheck, production build, integrity checks and broader regression | Historical CLI full suite: 248 files, 2,031 passed, 46 skipped; historical `npm run typecheck`, `npm run build`, `git diff --check` passed; predates latest commits | Rerun applicable GraphRuntime/compiler/persistence/mission/ownership/resource/terminal/Studio suites, `npm run typecheck`, `npm run build`, `git diff --check`, then broader `npm test` | OPEN pending current rerun |
| B20 | Evidence adjudication, docs, commit and verified 08C handoff | This checklist is initial reconciliation only; ledger and queue must be updated at closure | Final commit and clean owned-file status required; preserve harness artifacts | OPEN |

## Integrated-test failure investigation

The experimental graph was trying to prove real runtime composition, not merely exercise a synthetic graph. The first failure was a JavaScript temporal-dead-zone bug caused by naming a node variable `join`, shadowing the imported `join()` path utility; renaming it allowed execution to progress. The next failure was genuine test-composition incompatibility: the child fan-out task was not matched to a harness; attempts to advertise `execution` and `sandboxing` were refused because these are not accepted custom-harness registration capability keys. The no-compatible-harness report occurred only after the explicit wait was resumed: the test recreated GraphRuntime without reattaching the custom harness registry before the post-wait child execution. This is the identified cause of that specific failure (test setup, not yet evidence of a production selection defect). The earlier attempts to add `execution` and `sandboxing` were unnecessary and schema-invalid; remove them from the recreated test. Preserve the custom registry across both runtime instances and rerun. Do not weaken production selection or bypass authorities to force it green.

## Required negative matrix (status tracked individually)

| # | Case | Existing evidence | Status |
|---|---|---|---|
| 1 | Invalid condition input | conditional validation tests | PARTIAL — ensure side effects absent |
| 2 | Invalid join configuration | compiler validation tests | PARTIAL |
| 3 | Missing required outputs | typed output tests | PARTIAL |
| 4 | Incompatible output types | subworkflow mapping mismatch test | PARTIAL |
| 5 | Oversized fan-out | max expansion refusal test | PASS component evidence |
| 6 | Invalid child identities | stable identity/recovery coverage | PARTIAL |
| 7 | Duplicate expansion after restart | fan-out recovery test | PARTIAL |
| 8 | Exhausted retry limit | controlled retry exhaustion test | PASS component evidence |
| 9 | Invalid resume request | wait API tests | PARTIAL |
| 10 | Missing subworkflow revision | GraphRuntime refusal path | PARTIAL |
| 11 | Invalid subworkflow inputs | commits `3d1c2b6`, `17e8846` | PASS covered inputs |
| 12 | Excessive nesting | nesting refusal test | PASS depth boundary only |
| 13 | Recursive invocation | no explicit recursive cycle evidence identified | OPEN |
| 14 | Permission escalation | child policy inheritance evidence | OPEN negative escalation |
| 15 | Resource policy escalation | policy inheritance evidence | OPEN negative escalation |
| 16 | Invalid lifecycle transition | mission lifecycle suite | PARTIAL |
| 17 | Unknown termination status | scoped cancellation positive evidence | OPEN |
| 18 | Stale execution ownership | fencing/ownership suites | OPEN pending current attributable evidence |
| 19 | Duplicate execution request | idempotency tests | PASS component evidence |
| 20 | Recovery repeating completed work | durable fan-out recovery tests | PARTIAL |

## Continuation

Continue at B17/B18. Keep 08B open until all gates have direct current evidence and all verification commands pass. Do not begin 08C before verified 08B closure; do not begin 08F or Phase 09.

## MD-017 reconciliation (2026-12-17)

Branch: `engineering/phase-08b-control-semantics`, based on the MD-016 repair branch `deeeeab` (`engineering/regression-repair-and-ci-stabilization`).

### B17 integrated production-path demonstration
`packages/cli/src/core/graph/execution/GraphRuntime.test.ts` → `B17 — integrated production-path control-flow demonstration` (2 tests, pass):
- **true branch:** typed input → conditional routing → selected branch → `all_succeeded` join (unselected branch SKIPPED and suppressed) → durable wait → runtime restart (branch decisions and task states preserved) → authorized resume → pinned subworkflow revision → typed artifact admission → independent verification → typed final output.
- **false branch:** the opposite condition selects the other branch; the unselected branch and its descendants are SKIPPED; output completes and the graph reaches VERIFIED_COMPLETE.
- Evidence level: **L3 controlled integrated verification** (real controlled harness process, real Git worktrees, real durable graph/mission stores).
- Limitation (recorded, not hidden): `parallel.fanout` emits `collection` while `control.join` consumes `record`, and the node registry has no conversion node, so fan-out and bounded retry cannot be wired into this same record-typed chain. They remain verified by dedicated suites (`bounded retry through production graph dispatch` = B06, `bounded finite fan-out` = B07).

### B18 negative matrix
`GraphRuntime.test.ts` → `B18 — mandatory negative matrix` (20 tests, pass). Each case asserts the refusal/failure, the authoritative resulting state, and the absence of prohibited side effects (no mission created for compile-time refusals; no COMPLETED task for runtime refusals). Covered: invalid condition, invalid join, missing output, incompatible type, oversized fan-out, invalid child identity, duplicate expansion, retry exhaustion, invalid resume, missing pinned revision, invalid child input, excessive nesting, recursive invocation, permission escalation, resource-policy escalation, invalid lifecycle transition, unknown termination, stale ownership, duplicate execution, recovery not repeating work.

### Current adjudication summary
| ID | Current adjudication | Basis |
|---|---|---|
| B17 | PASS (documented composition limitation) | Integrated conditional/join/wait/restart/resume/pinned-child/artifact/verification chain, both outcomes |
| B18 | PASS | 20 explicitly enumerated negative cases with state and side-effect assertions |
| B19 | PARTIAL | Windows full suite green (248 files, 2030 passed, 50 skipped); Ubuntu CI pending on PR #91 |
| B20 | PARTIAL | Evidence recorded in this file, ACCEPTANCE-LEDGER.md and EXECUTION-QUEUE.md; publication pending |

B01–B16 remain as recorded historically above; their component suites pass in the current Windows full run.
