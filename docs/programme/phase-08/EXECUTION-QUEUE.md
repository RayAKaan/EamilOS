# Phase 08 Authorized Execution Queue

Current queue: **08B → 08C → 08D → 08E**. Do not begin 08F or Phase 09.

## Current checkpoint
- Package/workstream/gate: **08B — graph control semantics; package remains OPEN**.
- Current HEAD: `17e8846` (`test(graph): reject mismatched mapped child input`); latest uncommitted fan-out regression now confirms exact process cancellation and sibling completion.
- Latest commits contain verified parent-to-child cancellation propagation on pinned invocation tasks, retry exhaustion with real process count, corrected GraphModel/Studio assertions, and tests for inherited permissions/resource policy plus refusal of nested invocation before child start.
- Latest verification: graph + mission + Studio + skill graph modules and recovery suites: **24 files / 279 passed / 5 skipped / 0 failed**. CLI+UI `npm run typecheck` passed. CLI `npm run build` passed. `git diff --check` passed. Five StartupRecovery tests were skipped and are not claimed as passes.
- Uncommitted owned files: `packages/cli/src/core/graph/execution/GraphRuntime.test.ts`, this queue and acceptance ledger. Source commits: `e0a16bb`, `c0e95b8`, `c3c7de6`, `4aca4d1`, `bd37799`, `ac7f260`, `3d1c2b6`, `5b3e2b9`, `17e8846`; latest ledger/queue update `8af6378`. Preserve `.harness-*` artifacts. Preserve unrelated `.harness-*` artifacts. Do not stage or alter `.harness-*` artifacts.
- Outstanding 08B audit: reconcile every B01–B20 against the governing detailed directive and observable evidence; specifically complete integrated conditional/join/retry/fan-out/wait/subworkflow control demonstration, subworkflow interruption/recovery boundaries and resource-limit enforcement beyond policy propagation, full join and cancellation negative matrix, and package gate closure. The fan-out test now positively observes termination for one exact expanded child while a sibling completes. The `required_subset` join has just been corrected to settle optional failed dependencies before applying required-success rules; test evidence is recorded in the ledger. Existing tests establish durable fan-out crash recovery/no-duplicate expansion, explicit wait/delay restart behavior, nesting refusal, and policy inheritance. The integrated conditional→join→durable wait/resume→pinned child flow now passes, but fan-out/retry remain demonstrated separately; continue with a single end-to-end control graph and the missing negative matrix. Do not infer PASS from tests that cover only a slice.

## Exact next operation
Founder supplied the explicit B01–B20 requirements on 2026-12-10; absence of a prior checklist is not a blocker. `08B-ACCEPTANCE.md` now records the initial evidence reconciliation and adjudications. Current checkpoint remains OPEN at B17/B18. Current branch `engineering/phase-08-graph-and-skill-engineering`, HEAD `e31fe0127af48b2f78b6f99de130414be839dd30`. Experimental integrated test was restored to committed baseline after diagnosis: first failure was a test-local `join` temporal-dead-zone collision; subsequent no-compatible-harness failure remains unresolved, and the recreated runtime omitted its custom harness registry before resumed child execution. Do not discard the integrated requirement. Next: reproduce the integrated path as an additional test with the custom harness registry preserved across restart; inspect candidate selection/required capabilities and workspace isolation to distinguish test setup from production defect; then add dedicated test for discovered cause. Current committed GraphRuntime focused suite: 31/31 passed. Preserve every unrelated `.harness-*` artifact; stage only owned files. Reconcile checklist after each verified gate. Do not begin 08C until all 08B gates are verified.

## Package progression
1. 08B — graph control semantics; complete every B gate, integrated demonstration and negative verification, validate, ledger-update and commit before 08C.
2. 08C — typed artifacts, authorized commands, scoped approvals, protected Git integration and independent combined verification; complete C01–C20 and commit before 08D.
3. 08D — genuine parallel execution, execution groups, hierarchical concurrency, resource admission/shared-pool accounting, Free Only and reservation reconciliation; complete D01–D24 and commit before 08E.
4. 08E — competitive/collaborative composition, six demonstrations and all E01–E26; commit and hand off without starting 08F.

## MD-017 continuation (2026-12-17)

- **Branch:** `engineering/phase-08b-control-semantics` (from MD-016 repair branch `deeeeab`).
- **Current checkpoint:** 08B B17/B18 implemented in `GraphRuntime.test.ts`; focused suite **53/53 passed**; `npm run typecheck` passes.
- **B19:** Windows full suite on the repair branch is green (248 files / 2030 passed / 50 skipped / 0 failed). Ubuntu CI is pending on PR #91 (`engineering/regression-repair-and-ci-stabilization`).
- **B20:** evidence recorded in `08B-ACCEPTANCE.md`, `ACCEPTANCE-LEDGER.md`, this queue; publish after CI.
- **Next executable operation:** wait for PR #91 CI, correct any Ubuntu/macOS failures, then commit and push this 08B branch; do not begin 08C until 08B gates are verified.

## MD-018 programme amendment (2026-12-20)

Founder instruction: MD-018 authorizes inserting launch milestones L3-L7 after verified 08B closure and before resuming the remaining nonessential advanced graph work (08C -> 08D -> 08E), then continuing the later phases. Source: founder message "EAMILOS - FOUNDER EXECUTION ORDER / MASTER DIRECTIVE MD-018" plus the inline launch plan text (the referenced EamilOS-MD-018-Launch-Plan.md was not present on disk in this checkout).

Recorded effects:
- L0-L2 map to existing MD-016/MD-017 work (repair, 08B, baseline).
- L3-L7 (real agent execution path, conversation switching, CLI usability, independent verification, sequential beta preparation) come after verified 08B closure.
- Remaining 08C/08D/08E and later phases resume after L3-L7; no phase is waived or retroactively accepted.
- No merge, package publication, release, spending, account access or public endpoint authority is granted by the plan.

Queue order after this amendment: complete 08B gates -> L3-L7 -> resume 08C -> 08D -> 08E -> later phases in order.
