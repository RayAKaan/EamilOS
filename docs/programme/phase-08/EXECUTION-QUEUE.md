# Phase 08 Authorized Execution Queue

Current queue: **08B → 08C → 08D → 08E**. Do not begin 08F or Phase 09.

## Current checkpoint
- Package/workstream/gate: **08B — graph control semantics; package remains OPEN**.
- Current HEAD: `6288157758ff7bfd2fb0bfa789b734202c8ecd24` (`feat(graph): persist bounded waits and map pinned subworkflow data`).
- Verified uncommitted work: parent-to-child cancellation propagation on pinned invocation tasks and retry exhaustion with real process count; stale GraphModel and Studio test assertions corrected to current implemented node/port semantics.
- Latest verification: graph + mission + Studio + skill graph modules and recovery suites: **24 files / 279 passed / 5 skipped / 0 failed**. CLI+UI `npm run typecheck` passed. CLI `npm run build` passed. `git diff --check` passed. Five StartupRecovery tests were skipped and are not claimed as passes.
- Uncommitted owned files: `packages/cli/src/core/graph/execution/GraphRuntime.ts`, `GraphRuntime.test.ts`, `GraphModel.test.ts`, `graph/studio/StudioServer.test.ts`, plus this queue and acceptance ledger. Do not stage or alter `.harness-*` artifacts.
- Outstanding 08B audit: reconcile every B01–B20 against the governing detailed directive and observable evidence; specifically complete integrated conditional/join/retry/fan-out/wait/subworkflow control demonstration, crash-recovery/no-duplicate-expansion proof, subworkflow nesting/recursion and inherited permission/resource limits, wait condition semantics, full join and cancellation negative matrix, and package gate closure. Do not infer PASS from tests that cover only a slice.

## Exact next operation
Inspect the authoritative detailed B01–B20 directive/checklist in the repository/session materials and map each requirement to code plus tests. Continue implementing the first unmet requirement, prioritizing durable fan-out recovery and subworkflow safety/policy inheritance; add production-composition regression tests, rerun relevant complete suites, then update this queue and ledger with attributable evidence. Do not begin 08C while any 08B gate remains unverified.

## Package progression
1. 08B — graph control semantics; complete every B gate, integrated demonstration and negative verification, validate, ledger-update and commit before 08C.
2. 08C — typed artifacts, authorized commands, scoped approvals, protected Git integration and independent combined verification; complete C01–C20 and commit before 08D.
3. 08D — genuine parallel execution, execution groups, hierarchical concurrency, resource admission/shared-pool accounting, Free Only and reservation reconciliation; complete D01–D24 and commit before 08E.
4. 08E — competitive/collaborative composition, six demonstrations and all E01–E26; commit and hand off without starting 08F.
