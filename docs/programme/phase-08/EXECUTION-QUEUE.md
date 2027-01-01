# Phase 08 Authorized Execution Queue

## MD-018 · 2027-01-02

08B merged in PR #92 at `a024505`. [L3 real agent execution](L3-AGENT-EXECUTION.md) is submitted for review. Check the current PR matrix before closure. L4 remains queued.

## Prior record

Current order under MD-018 is **08B review → L3–L7 → 08C → 08D → 08E**.

## Current checkpoint · 2027-01-01

08B is submitted for engineering review on [#92](https://github.com/RayAKaan/EamilOS/pull/92). See the [gate register](08B-ACCEPTANCE.md) and [handoff](08B-HANDOFF.md). Require green checks on the exact candidate before closure. A failed check takes precedence over this submission. No later work has started under this order.

## Historical queue before MD-018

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
