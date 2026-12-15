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
Obtain/reconcile the authoritative detailed B01–B20 directive/checklist against repository sources and tests; the current repository docs do not contain a standalone B01–B20 matrix. Continue from the first unmet requirement, prioritizing durable fan-out crash recovery and integrated B7/B8 control demo/negative matrix; add production-composition regression tests, rerun complete suites, then update queue and ledger with attributable evidence. Do not begin 08C while any 08B gate remains unverified.

## Package progression
1. 08B — graph control semantics; complete every B gate, integrated demonstration and negative verification, validate, ledger-update and commit before 08C.
2. 08C — typed artifacts, authorized commands, scoped approvals, protected Git integration and independent combined verification; complete C01–C20 and commit before 08D.
3. 08D — genuine parallel execution, execution groups, hierarchical concurrency, resource admission/shared-pool accounting, Free Only and reservation reconciliation; complete D01–D24 and commit before 08E.
4. 08E — competitive/collaborative composition, six demonstrations and all E01–E26; commit and hand off without starting 08F.
