# Phase 08 Authorized Execution Queue

Current queue: **08B → 08C → 08D → 08E**. Do not begin 08F or Phase 09.

## Current checkpoint
- Package/workstream/gate: **08B / B6 pinned subworkflow contracts; B5 timed waits partially implemented**.
- Current HEAD: `c25e99d37632a74b2e240c6cfe61f8a3c9640bb7` (starting candidate unchanged; current implementation edits are uncommitted).
- Completed this continuation: conditional routing now has nested true/false execution, durable decisions across a recreated GraphRuntime, and assertions that task state/attempts are unchanged on restart. Fan-out now feeds a typed collection into a downstream output node. This exposed a port-mapping defect: GraphRuntime keyed incoming values by producer port rather than consumer port. It now keys by receiving port, including artifact source lookup. `control.wait` now persists a first-observed bounded delay deadline and refuses early resume after runtime restart. Pinned subworkflows support declared input-name to parent-field mappings, parent output-name to pinned output-node mappings, and persisted parent-execution/invocation-node lineage.
- Current verification: GraphRuntime, GraphCompiler, MissionEngine and TaskGraph suites passed (56/56); CLI typecheck and `git diff --check` passed. This is not package-level acceptance.
- Uncommitted changes: `GraphRuntime.ts`, `GraphRuntime.test.ts`, `NodeRegistry.ts`, this queue file. Preserve unrelated `.harness-*` artifacts.
- Outstanding 08B: nested route integrated evidence; full join matrix and durable restart; retry evidence/exhaustion; fan-out output mapping/recovery/negative cases; wait condition semantics; typed bounded subworkflow inputs/outputs, permissions, cancellation, recovery and limits; integrated B7 graph; B8 negative matrix; package suites/build/typecheck/commit.

## Exact next operation
Run the focused GraphRuntime cases for conditional routing, fan-out aggregation, typed transform/condition/output, and artifact admission. Correct any port-contract regressions. Then continue to the next B1/B2/B3… requirement in order; do not mark any gate complete on focused-only evidence.

## Package progression
1. 08B — graph control semantics; commit and handoff before 08C.
2. 08C — artifacts, commands, approvals and protected Git; commit before 08D.
3. 08D — parallel scheduling and resource enforcement; commit before 08E.
4. 08E — competitive and collaborative graph composition; commit and prepare 08F handoff.
