# Phase 08 — Authoritative Acceptance Ledger

## MD-018 · 2027-01-02

08B merged in PR #92 at `a024505`. [L3 real agent execution](L3-AGENT-EXECUTION.md) is submitted for review. Check the current PR matrix before closure. L4 remains queued.

## Prior record

## 2027-01-01 · 08B engineering submission

The [B01–B20 reconciliation](08B-ACCEPTANCE.md) supersedes older partial entries. PR #91 at `25fafdf` passed [all six jobs](https://github.com/RayAKaan/EamilOS/actions/runs/53151649958). PR #92 contains the shared fixes, the integrated B17 routes, and stronger B18 assertions. See [handoff](08B-HANDOFF.md) for test scope, candidate checks and limitations. This records engineering work only.

## Historical record

---

Maintained continuously per Directive 001 §19/§23. Updated as evidence is produced, not at the end.

**Branch:** `engineering/phase-08-graph-and-skill-engineering`
**Base (Phase 07 tip):** `364bb2e`
**Checkpoints:** 24, weights sum 100. **Programme points:** 9 pp. **Cumulative after Phase 07:** 69%.

## Evidence levels (MD-008 Revision 002)

| Level | Meaning |
|---|---|
| L0 | Documentation or design |
| L1 | Implementation exists |
| L2 | Component verification |
| L3 | Controlled integrated verification |
| L4 | Production composition verification |
| L5 | Installed controlled-product verification |
| L6 | Actual external environment verification |
| L7 | Independent validation |

Real browser interaction is tracked separately as `Browser: NOT RUN / PASS`, not implied by an evidence level.

## Authoritative checkpoint mapping (24 checkpoints, weights total 100)

| CP | Original checkpoint | Weight | Current disposition | Evidence currently established |
|---|---|---:|---|---|
| 01 | Predecessor recovery and dependency reconciliation | 5 | PARTIAL | predecessor reconciliation document; audit evidence only |
| 02 | Architecture and production-path audit | 4 | PARTIAL | architecture inventory; production caller coverage incomplete |
| 03 | Canonical graph and skill identities | 5 | PARTIAL | content-addressed revisions; idempotency key is now bound to normalized request fingerprint; cross-process atomicity open |
| 04 | Validation, types and safe skill import | 5 | PARTIAL | validators/import tests; source coverage and runtime package checks open |
| 05 | Node registry and personal skill library | 5 | PARTIAL | registry and local store exist; full search/management UX open |
| 06 | Graph compilation and runtime composition | 7 | PARTIAL | production bridge; Demo A still passes 15/15; deterministic runtime slice has targeted real execution test |
| 07 | Data flow, context and skill resolution | 4 | PARTIAL | mission-persisted inputs; restricted scalar transformation; verified harness results become downstream record values; artifact/context contract open |
| 08 | Conditional control and bounded execution | 5 | PARTIAL | persisted condition decision, selected-edge execution, SKIPPED branches, join modes and durable explicit wait/resume pass targeted runtime tests. Bounded fan-out now has verified GraphRuntime coverage for stable per-slot task identities (including duplicate values), persisted expansion/fingerprint, empty collections, declared maximum refusal, overlapping concurrency and maxConcurrency=1 restriction, completion aggregation, and restart recovery without duplicate mission tasks (`packages/cli/src/core/graph/execution/GraphRuntime.test.ts`, 22/22 passed 2026-12-10; `npx tsc -p tsconfig.json --noEmit` passed). Isolated worktree authority is wired and the fixture uses committed seed criteria; per-expanded-task scoped cancellation now uses MissionTaskDispatcher's exact task/attempt mapping and has a real controlled-process fan-out regression: the selected child is cancelled while its unrelated sibling completes. During authorized 08B execution, nested true/false branch routing was added to the controlled graph test; GraphRuntime is recreated before replay and the test verifies persisted branch decisions and task states/attempt counts are unchanged. Fan-out typed downstream collection was also exercised and exposed incoming-value mapping keyed to source rather than target port. GraphRuntime now maps values by target port (artifact admission included); focused conditional/fan-out/artifact/typed-data/join cases passed; the current GraphRuntime/GraphCompiler/MissionEngine/TaskGraph suites passed 56/56 and CLI typecheck passed. `control.wait` now persists a bounded first-observed delay deadline across restart and refuses early resume. Pinned subworkflows now support declared input/output mappings and parent execution/invocation lineage. These are interim 08B changes, not package acceptance. Full wait/resource composition, subworkflow cancellation/permission/resource bounds, integrated graph-control demonstration, and other package gaps remain open |
| 09 | Harness, resource and skill delivery | 6 | PARTIAL | node-scoped instruction delivery; complete resources/compatibility/distributed materialization open |
| 10 | Command execution, Git and workspace integration | 5 | PARTIAL | Graph `command.run` is permission-gated and routes through TerminalSessionManager with timeout/output caps and exact executable+argument fingerprint grants. Shells/interpreters (sh/bash/zsh/fish, cmd/PowerShell, Python/Node/Deno/Bun/Ruby/Perl/PHP/Lua/Rscript/Julia/Java/jshell) additionally require separately recorded `command.run:elevated:<executable>` consent; CLI exposes distinct `--allow-command` and `--allow-interpreter` flags. Regression verifies refusal without elevated consent and refusal when only elevated, not exact executable, consent is supplied; artifact producer tests use both explicit grants. `git.integrate` now resolves protected integration through the existing MissionRuntimeDriver/Git authority, requires approval evidence naming integration and the target branch by default, and requires explicit `git.integrate:<target>` permission to disable approval; no-approval refusal passes through GraphRuntime test. `git.integrate` refuses the advertised-but-unimplemented squash strategy rather than silently using merge; focused runtime regression exercises both the default-approval refusal and unsupported-strategy refusal. This is still a refusal-path test only; successful approved integration and post-merge verification remain unverified. `GraphRuntime.test.ts` 24/24 and CLI `tsc -p tsconfig.json --noEmit` passed before the final registry-port relaxation; rerun after it. Studio now exposes a separately labeled elevated shell/interpreter grant input and sends that distinct permission vector to the protected start API; Studio HTTP test covers acceptance of the separate grants. Studio suite 3/3, CLI typecheck, and production CLI/Studio asset build passed. Still open: broader executable classification/security review, real end-to-end protected Git integration and verification, resource reconciliation and integrated acceptance. |
| 11 | Parallel, competitive and distributed graphs | 5 | NOT_STARTED | graph-level parallel execution not established |
| 12 | Verification and human approvals | 5 | PARTIAL | AcceptanceVerifier bridge exists; dedicated graph verification/approval composition open |
| 13 | Artifacts, skill packages and subworkflows | 4 | PARTIAL | attributable artifact publish/verification now materializes opened, digest-checked bytes into a content-addressed 0400 store object via no-follow file descriptor and no-overwrite hardlink; verification checks the stored object and stages artifact-targeted acceptance criteria from the immutable object, so deleting the source worktree file after admission does not invalidate or alter the verified evidence. Regression proves source deletion followed by successful verification and separate object-level mutation/deletion independence (`ArtifactAdmission.test.ts` + `GraphRuntime.test.ts`; 40 tests passed). Portable skill packages have targeted evidence. `subworkflow.invoke` now requires a published immutable revision id, invokes it through the existing GraphRuntime/MissionEngine authorities with a stable idempotency key, passes upstream inputs, collects completed child `output.result` values, and enforces a 64-node child cap plus maximum nesting depth one; real runtime test covers parent/child completion and persisted child result (`GraphRuntime.test.ts`, focused test passed). Still open: retry/recovery at interruption boundaries, explicit subworkflow input/output mapping contracts, failure/cancellation and resource budget propagation coverage, broader acceptance. |
| 14 | Persistence, recovery and execution history | 6 | PARTIAL | durable identity and mission tasks; interruption recovery incomplete |
| 15 | Import, export, revisions and templates | 4 | PARTIAL | graph/skill revisions and integrity-checked portable graph bundle import/export exist; templates and skill package portability remain open |
| 16 | AI-assisted graph authoring | 3 | NOT_STARTED | no complete validated proposal interface established |
| 17 | Functional visual graph and skill editor | 6 | PARTIAL | React Flow authoring and production GraphRuntime start/run/inspection API exist; live node-state polling is wired; cancellation/recovery, auth/accessibility audit and actual browser acceptance open |
| 18 | CLI, TUI and headless integration | 3 | PARTIAL | workflow CLI group exists; full management/runtime controls open |
| 19 | Security and permission enforcement | 3 | PARTIAL | import/path protections exist; local session/execution security gates open |
| 20 | Performance and bounded resource consumption | 2 | PARTIAL | inherited benchmark suite; Phase 08 measures incomplete |
| 21 | Integrated production workloads | 3 | PARTIAL | Demo A controlled path only; B–H open |
| 22 | Installed-product verification | 2 | NOT_STARTED | no independent install evidence |
| 23 | Regression reconciliation and defect closure | 2 | PARTIAL | current graph suite 100/100; CLI production build and package tsconfig check pass; full suite revalidation and root-wide config scope remain |
| 24 | Governance, archive and Phase 09 handoff | 1 | IN_PROGRESS | ledger maintained; final bundle/handoff not prepared |

**Total weight: 100.** Checkpoint status is not a weighted earned score; no PASS is inferred from adjacent module tests. `Browser: NOT RUN` at this checkpoint.

## CP-06 — the decisive evidence

Command: `node vitest run src/core/graph/execution/` → **9/9 passed**.

The chain exercised, end to end, with no component stubbed:

1. `GraphStore.publish()` → immutable revision `grev_<sha256>`.
2. `validateGraph()` → refuses to compile an illegal graph; refusal names node + corrective.
3. `compileRevision()` → `plan_<sha256>`, deterministic task ids `gt_<graphId>_<nodeId>`.
4. `resolveSkills()` → a required, unresolved skill **blocks the start** (no mission created).
5. `MissionEngine.createMission` + `addTask` per node in dependency order.
6. `GraphExecutionStore.save()` → durable `gexec_<uuid>` **before** execution.
7. `MissionRuntimeDriver.execute` → `MissionTaskDispatcher.dispatchReadyTasks`
   → `HarnessScheduler.execute` → `UniversalHarnessAdapter` → **real shell process**.
8. `MissionRuntimeDriver.validate` → `AcceptanceVerifier` → COMPLETED only on real evidence.

**Observed artifacts (historical evidence from 0844799).** That initial run launched controlled harnesses for input, agent and output nodes; it established an end-to-end result but not deterministic execution semantics. The log and pid claims below are retained as historical artifacts only and are superseded by the Directive 003 test described later in this ledger.

## Two real defects found and fixed by this work

Both were found because the vertical slice was run rather than reasoned about.

**D-08-01 — unverifiable acceptance criteria.** `GraphCompiler.buildAcceptanceCriteria` emitted
`execution.completed`, `verification.required` and `skills.required_delivered`. `AcceptanceVerifier` only
understands `<check>:<argument>`. Every graph task therefore resolved *inconclusive*, escalated, and a graph whose
work had genuinely succeeded could never reach COMPLETED — the record contradicting reality. Criteria are now
restricted to the verifier's real grammar.

**D-08-02 — validation of work that never ran.** When no harness accepted a task, `execute()` left it READY; the
runtime then validated it against the mission workspace, where `dir_exists:.` passes trivially, and recorded
COMPLETED for a node that never executed. Execution failure now stops the pass before validation.

**D-08-03 — skill delivery silently dropped.** `UniversalHarnessAdapter` rebuilds the prompt from
`request.context`, so a skill section placed in `request.prompt` never reached the harness. Assigned skills now
travel in the request context (the same channel `engineeringMemory` already uses) and are emitted by both adapters.

## Regression — inherited baseline preserved

Historical Phase 08 run after CP-06 corrections: **244 files, 1,995 passed, 0 failed, 43 skipped**; `tsc --noEmit` exit 0 (as recorded at `0844799`).

Directive 002 revalidation on candidate `0844799`: full suite **244 files, 1,992 passed, 0 failed, 46 skipped**. Three tests that previously ran are skipped in that environment; total discovered remains 2,038. The root `tsc -p tsconfig.json --noEmit` invocation produced diagnostics because it applies root settings to the CLI and Studio sources together. The applicable CLI check is `tsc -p packages/cli/tsconfig.json --noEmit`; it passes on the current source, as does the production build. The 0844799 baseline discrepancy remains recorded; a fresh full-suite run on the current source is still outstanding. Baseline of 1,940 discovered Phase 07 tests remains exceeded, not replaced.

## Honest gaps

- **No browser interaction has been performed.** CP-17 remains PARTIAL (L4, not L6). Directive §2 and §15 apply.
- Studio is authoring/serving only. It does **not** start graph executions; the runtime bridge is a library and
  a CLI surface, deliberately not a second scheduler.
- Demos A–H, distributed packages, recovery/continuation, and the installed-product run are **not** done.
- **Founder acceptance: 0. Nothing pushed or merged.**


## Demonstration A — production-composition controlled harness (15/15; NOT installed-product evidence)

`HOME=/tmp/fh15 node scripts/phase08-demonstration-A.mjs`

The script exercises ordinary CLI commands and then invokes the production graph runtime in-process. Its controlled harness is an external shell executable, but this is not an independent clean installation: the script uses the source checkout and its compiled/development dependencies. The evidence establishes the controlled graph execution path and node-scoped instruction delivery only. It does **not** establish the originally required three-skill implementation/testing/review demonstration, supporting-resource accessibility, browser execution, or installed-package independence.

```
PASS  skill imported with a content-addressed revision
PASS  graph authored and stored
PASS  graph validates with zero errors                    0 error(s), 0 warning(s)
PASS  revision published and content-addressed            grev_9581a7a4…
PASS  compiled plan is fingerprinted with one task per node   3 tasks, plan_a97a4962…
PASS  recompiling the same revision yields an identical fingerprint     identical
PASS  republishing identical content does not create a second revision  same revision id
PASS  execution started with a durable identity           gexec_9e5845dc… → mission_f6047b58…
PASS  repeating the start returns the same execution      same graph execution id
PASS  the graph reached VERIFIED_COMPLETE                 after 3 passes
PASS  every node is COMPLETED                             COMPLETED, COMPLETED, COMPLETED
PASS  a real OS process performed the work                implemented by 320026
PASS  the assigned skill reached the harness prompt        SENTINEL-A-7731 delivered
PASS  skills the graph did not assign were not delivered
PASS  independent verification ran                        3 harness invocations, one per node
15/15 checks passed
```

**Node-scoped delivery, proved by process identity (latest controlled run).** After deterministic execution was added, the complete Demo A harness log contains one row: `with-skills`, for the agent node only. The process identity was `29115`; it wrote `IMPL.txt`, while deterministic input/output nodes did not invoke the harness. This demonstrates node-scoped delivery and no unnecessary input/output harness launch for this path. The distinct full three-skill workflow remains NOT demonstrated.

**Durable identity survives process exit.** `/tmp/demoA/state/graph-executions/gexec_9e5845dc….json` persists the
full pin chain (`graphId`, `revisionId`, `planFingerprint`, `missionId`, `nodeToTask`, `taskToNode`, `skillPins`)
with `state: VERIFIED_COMPLETE` — so recovery reads what was authored, not what the draft says now.

## Gap recorded by Demonstration A

`verification.check` declares an `artifact` subject and a `workspace` input. `harness.execute` emits a `record`.
`canConvert` permits number/boolean/artifact→text and identity only, and **the registry has no conversion node**, so
a graph cannot wire `harness.execute.result` into `verification.check.subject`. Demonstration A therefore declares
verification on the producing node (`verification: { required: true, checks: [...] }`), which compiles to
`command_succeeds:` criteria and is decided by `AcceptanceVerifier` in the attempt's own workspace.

This is a genuine authoring limitation, not a demo shortcut. It is recorded rather than worked around, and a
conversion node (or an `artifact` output on `harness.execute`) is required before a `verification.check` node can be
used in the position the node catalogue implies.

## Directive 003 implementation evidence — deterministic execution and request binding

**Current candidate:** source changes are uncommitted at this entry. Do not treat this section as a final gate closure.

`GraphRuntime` now branches on the canonical compiled `executionMode`: deterministic nodes execute via restricted in-process
runtime operations and the MissionEngine lifecycle, while agent nodes alone reach `MissionRuntimeDriver.execute` and the
existing dispatcher/scheduler/harness. The deterministic path currently covers `input.objective`, `data.transform`,
`control.condition`, `control.join`, and `output.result`. It reads completed predecessor outputs, checks required source
values, evaluates scalar mappings with the restricted expression parser, and persists results to MissionEngine task
outputs. This is an initial bounded implementation, not completion of control-flow, command, approval, artifact or retry
semantics.

The new deterministic integration test exercises `Input → Data transformation → Condition → Output`: caller variables
`amount=3` produce `{total:7}`, the condition evaluates true, the output persists the selected boolean, all four mission
tasks reach COMPLETED, and the workspace contains no controlled harness log. This is evidence that this test path did not
launch its harness process; it does not establish provider reservation accounting or every deterministic node type.

**Pinned skill resource integration test.** The controlled skill contains `references/unique-value.md` with
`RESOURCE-ONLY-ORANGE-7319`, absent from its instructions, plus `scripts/unauthorized.sh`. After import and content-addressed
publish, the original skill source folder is removed. Before agent dispatch, the resolver revalidates revision identity,
full manifest digest and every file digest; the attempt gets a fresh temp package containing entry and resources (0600
files, per-attempt 0700 root), preserving relative paths. Script objects are integrity-checked but intentionally omitted
from the execution-visible stage. The controlled harness receives the exact staged root, reads the reference with `cat`,
and writes the value to the mission workspace. Test asserts exact value, source absence, script absence, one harness process,
and verified graph completion. This is controlled-process evidence of actual supporting-resource access, not a sandbox
claim: the harness runs as the same local user, so untrusted harness filesystem isolation remains unestablished.

A graph agent node's validated structured result is now persisted on its MissionEngine task under `outputs.result`, so a
downstream runtime node can consume it. This does **not** solve the `record` versus `artifact` type incompatibility; no
artifact is inferred from a generic result.

Graph start now computes a canonical request fingerprint covering revision, normalized workspace paths, inputs, resource
policy, sorted permissions, execution constraints, pass bound and timeout. The durable record stores the fingerprint and
exact caller inputs. A repeated key with a different fingerprint refuses with `idempotency_conflict`; the targeted test
asserts that it points at the original execution and creates no second mission. A per-key exclusive lock is now acquired
before mission creation. A separate-process probe using two actual Node pids confirmed that the second process waited
117 ms for the first process to release the same identity lock, then acquired it. This verifies the lock primitive, not a
full two-process `GraphRuntime.start()` race. Crash reconciliation across mission creation/record publication and full
input-to-agent context binding remain open.

**Verification on working source:** graph suite `5 files / 100 passed / 0 failed`; production CLI build
`tsc -p packages/cli/tsconfig.build.json` exit 0; package typecheck `tsc -p packages/cli/tsconfig.json --noEmit` exit 0;
Demo A rerun 15/15 after the production build (one real controlled harness invocation; input/output ran deterministically).
The full inherited suite was rerun after these changes: **244 files, 1,994 passed, 0 failed, 46 skipped, 2,040 discovered**.
The earlier 2,038-discovered/1,992-passed report is historical; the two additional discovered tests are the new conflict and
deterministic execution tests. All 46 skips are conditional Herdr integration cases, grouped as: ProductionHandoff 3,
RecoveryHandoff 4, StartupRecovery 5, HandoffEndToEnd 3, BackendRestart 3, Observation 10, ProductionIntegration 1,
MultiSession 5, HerdrTerminalBackend integration 9, ResourceGateIntegration 3. The Herdr binary is installed, but the
Herdr core reports no systemd user manager and has no live core/terminal; these tests skip with `herdr-core unavailable`
rather than count as passing evidence. This is an external-environment limitation, not a waiver for missing Phase 08
implementation. A separate root `tsc -p tsconfig.json --noEmit` is not the product typecheck: it includes Studio TSX
without JSX/browser compiler options and inherited unused-declaration checks. Browser interaction remains **NOT RUN**;
installed-product verification remains **NOT RUN**.

## Directive 004 — conditional route slice (current uncommitted source at this entry)

Added a canonical `SKIPPED` mission task state and `TASK_SKIPPED` event, with SKIPPED dependencies considered settled for
readiness. `GraphRuntime` reads the persisted condition result, marks non-selected direct branches skipped, propagates
skip through ordinary descendants (but not join nodes), and executes the selected route. `GraphExecutionStore` persists
an append-only branch decision containing condition node/task, expression, selected output port, source task ids, digest
of evaluated scope and evaluation time. The deterministic join ignores skipped branch outputs and requires selected
successful predecessors according to its configured mode. Graph execution reaches `VERIFIED_COMPLETE` when remaining
tasks are COMPLETED or explicitly SKIPPED.

Targeted graph suite: **5 files / 101 passed / 0 failed**. `tsc -p packages/cli/tsconfig.build.json` and
`tsc -p packages/cli/tsconfig.json --noEmit` both exit 0. Conditional routing test executes both true and false inputs
against the same immutable revision: only the selected branch completes, the other is SKIPPED, durable decision selects
the expected edge, join and final output complete. This test uses deterministic branch outputs, not an actual failed test
and agent remediation. Bounded retry, failure branch correction, fan-out, wait/resume and subworkflows remain open.

## Directive 005 — graph-owned independent verification adapter (incremental)

Composed the existing `AcceptanceVerifier` into `GraphRuntime` for `verification.check`. This is a dedicated graph task,
not a harness claim: it accepts only a non-empty list of existing verifier grammar criteria, requires the caller to pass
an explicit `workingDir` (no silent cwd fallback), persists criterion outcomes, and only transitions to COMPLETED when
every criterion passes. Failed or inconclusive results block the graph. This is component-composition evidence only;
artifact-subject binding, independent verifier process identity, and integrated installed-product/browser execution are
not established. Command, approval, Git, retry, fan-out, wait/resume and subworkflow execution remain outstanding.

Initial validation: graph suite **5 files / 101 passed / 0 failed**; CLI build and package typecheck both exit 0. The focused integration test was then added and passed. Current graph suite: **5 files / 102 passed / 0 failed**; production build and package typecheck both exit 0; `git diff --check` clean. This remains component-composition evidence only, not independent-process, installed-product or browser evidence.

Verification adapter integration test now exercises actual `GraphRuntime.start()` / `run()` with a pinned single-node
verification workflow: an existing file criterion completes and its result is persisted; a missing-file criterion leaves
the task and graph BLOCKED. Targeted result: **1 passed, 12 skipped** (one selected test from this file; skips are not
passes). The verifier is the existing in-process AcceptanceVerifier, not evidence of an independent process or installed
product.

## Directive 006 — bounded retry primitive (implementation increment)

Added `MissionEngine.retryTask`: only RECOVERABLE/FAILED tasks can requeue, the persisted `attempt`/`maxAttempts`
budget is enforced, transient output/error state is cleared, and a TASK_READY event records the retry ordinal. GraphRuntime
now requeues a failed/inconclusive harness verification only when the MissionEngine permits a retry; it resets the
no-progress guard and moves to the next bounded pass. Exhaustion remains blocked with the failed criteria disclosed.
This does not yet provide an agent remediation prompt, backoff policy, or end-to-end proving repair-and-retry with a
changing harness result.

Verification: MissionEngine + GraphRuntime tests **2 files / 21 passed / 0 failed**; production build and package
typecheck passed; `git diff --check` clean. Retry is a component-lifecycle increment, not completion of CP-08.

**Continuation point at 914dd9c:** retry implementation has unit/lifecycle evidence but lacks end-to-end retry proof. Next executable action: add a controlled harness integration fixture whose first invocation intentionally fails one declared criterion and whose second invocation repairs it, then assert the persisted attempt count, retry event, verified completion, and exactly two real process invocations. Do not mark CP-08 complete from the current unit evidence. After that, continue required bounded fan-out/wait/subworkflow and the other open mandatory requirements; browser automation/independent install tooling availability must be verified when those gates are reached.

**Order 006 continuation attempt (not passed):** attempted to add a real custom-executable graph retry fixture. Graph start succeeded, but `GraphRuntime.run()` remained blocked inside `MissionRuntimeDriver.execute()` until the Vitest timeout (30–60 seconds); no retry assertion was reached. The registered custom script was invoked by harness detection/probing in the CLI working directory (temporary `.retry-count`, `.retry-processes`, `REMEDIATED.txt` were observed there), showing the fixture is being executed as a probe before actual work; artifacts were removed. The attempted test code was reverted, and the existing branch remains clean. Next action: instrument/fix the harness registration/detection/dispatch path or use the existing controlled harness with a deterministic test-controlled first-attempt failure mechanism, then run the end-to-end retry test. Do not claim retry/remediation demonstration complete.

## Order 007 — retry timeout resolved and end-to-end demonstration passed

Trace through GraphRuntime → MissionRuntimeDriver → MissionTaskDispatcher → HarnessScheduler → UniversalHarnessAdapter →
UniversalAgentRuntime → TerminalSessionManager found the core timeout: TerminalSessionManager spawns before returning;
a fast executable can exit before UniversalAgentRuntime attaches its `session:exited` listener. EventEmitter does not
replay events, so the execute promise waited for the 10-second timeout despite a real process exit. Fixed by registering
listeners, then reconciling the authoritative retained terminal-session state before awaiting completion. No fake exit,
process result or scheduler bypass.

The first retry integration attempt then exposed two lifecycle defects. (1) GraphRuntime marked a retry as `stopThisPass`
and broke the outer bounded pass loop, so the retry was queued but never dispatched. It now distinguishes retry-queued from
hard stop and continues the bounded loop. (2) `LeaseManager.acquire()` owns `TaskNode.attempt` and increments it on claim;
`MissionEngine.retryTask()` also pre-incremented it, exhausting `maxAttempts=2` before retry dispatch. Retry now checks the
persisted lease-owned attempt count and does not pre-increment. Regression coverage verifies the exhausted budget after two
actual claims.

Production composition demonstration uses a controlled local executable through the registered Universal harness,
actual scheduler and mission authority. Attempt one exits successfully as a process but fails the independent declared
criterion; graph runtime persists/requeues the same task. Attempt two is a separate real process, creates the required
file, and independent AcceptanceVerifier passes. Assertions: two invocation records, stable task id, `attempt=2`,
`maxAttempts=2`, VERIFIED_COMPLETE, retry path and task completion. Targeted test passed. Graph + mission regression:
**6 files / 111 passed / 0 failed**. Production build and CLI typecheck passed. No active resource gate was configured in
this fixture, so shared-pool reservation reconciliation is not established by this demonstration.

Order 007 resolution verification: end-to-end retry test passes after correcting both exit-event reconciliation and the
outer-loop retry continuation. Task attempt count is 2 after two actual lease claims under `maxAttempts=2`; first
independent command criterion failed, second passed; process log showed two invocations and the graph completed. Full
inherited CLI suite after this fix: **244 test files, 2,044 discovered, 1,998 passed, 0 failed, 46 skipped** (skips remain
skips, conditional Herdr unavailable). Current type checks passed: production `tsc -p tsconfig.build.json`, CLI
`tsc -p tsconfig.json --noEmit`, and UI `tsc -p tsconfig.ui.json --noEmit`. This establishes the integrated retry slice
and full regression at this candidate; it does not close remaining CPs or any missing browser/installed/distributed gates.

## Active continuation — 2026-12-10 (Asia/Calcutta)

- **Branch:** `engineering/phase-08-graph-and-skill-engineering`
- **HEAD:** `b4734c0 feat(phase08): transfer integrity-pinned graph artifacts`
- **Working tree:** clean at `b4734c0`; no controlled processes intentionally left running.
- **Active batch/checkpoint:** Batch 1, CP-10 command/workspace and CP-12/13 protected operations/artifacts.
- **Completed in this continuation:** real TerminalSessionManager timeout regression with an actual parent + descendant process, awaited stop outcome and PID disappearance; command timeout configuration bound; 64 KiB per-stream capture with truncation evidence; persisted per-node executable + argument-vector fingerprint grants. Relevant paths: `core/terminal/TerminalSessionManager.ts` and `.test.ts`, `core/graph/execution/GraphRuntime.ts` and `.test.ts`, `core/graph/execution/GraphExecutionStore.ts`, `core/graph/NodeRegistry.ts`.
- **Latest successful verification:** `vitest run src/core/graph/execution/GraphRuntime.test.ts src/core/terminal/TerminalSessionManager.test.ts` (20 passed), `tsc -p tsconfig.json --noEmit`, `tsc -p tsconfig.build.json`; commits after prior reported `cf37bb2`: `dd72fab`, `4b43fd7`, `ea11ae6`.
- **Approval integration committed at `48459ae`:** GraphRuntime composes existing SQLite ApprovalStore + ApprovalController (injectable for tests), creates a stable task-scoped request bound to revision/action/scope fingerprints, reports WAITING, consumes matching approval and emits typed result. Rejection blocks; mismatched revision is refused; consumed requests are idempotently accepted after consume-before-task-completion interruption. Studio API/UI and ordinary CLI approval listing/approve/reject use this same authority. SQLite pending-request restart test and Studio HTTP stale-revision/decision/continuation test passed.
- **Typed artifact integration committed at `b4734c0`:** registered deterministic `artifact.publish`; requires completed source-record edge, relative path, regular file ≤10 MiB and lexical/realpath containment; delegates provenance/digest to existing `ArtifactAdmission`; persists typed ref + artifact id in MissionEngine outputs/artifacts; verification checks same-execution graph/revision/producer task+attempt/workspace and current SHA-256 before calling `AcceptanceVerifier`. Actual Node process produced file; end-to-end artifact→verification succeeded; a wait point then tamper modification caused resumed verification to block. Targeted graph+Studio tests **24 passed** after artifact flow and MissionEngine artifact indexing; CLI/UI typechecks, production CLI and Studio builds also passed on that combined source.
- **Outstanding Batch 1:** Studio/UI elevated interpreter-consent surface; protected Git integration; retry resource reconciliation; subworkflow interruption/failure/resource/cancellation coverage and explicit mapping contracts; resource/time wait recovery; scoped cancellation; integrated targeted verification.
- **Next executable action:** continue protected Git integration through existing Git/workspace authorities, then retry resource reconciliation and Batch 1 wait/recovery, scoped cancellation and integrated verification gates before ordered Batch 2. Preserve protected-branch and no-bypass guarantees; do not create competing persistence, scheduler, artifact, or Git authorities.
- **Blockers:** no known tool/test blocker. Live Herdr and actual distributed/installed/browser gates remain unverified and are not to be counted as passes.

## Order 007 — bounded parallel graph execution increment

`GraphRuntime.run` now accepts an explicit `maxConcurrency` (default 1, capped at 64). When an entire ready wave consists
of harness-backed nodes, it pre-dispatches independent tasks in bounded waves through the same `MissionRuntimeDriver`,
`MissionTaskDispatcher`, `HarnessScheduler`, resource and lease authorities. Results are then independently verified and
persisted task-by-task. Runtime/deterministic mixed waves remain serial to avoid prelaunching agents before deterministic
refusals. The loop reconciles other already-launched siblings even when one outcome fails.

Real-process test: two independent agent nodes use one custom controlled harness, record nanosecond process start/end
values, and both actually overlap with `maxConcurrency=2`; workflow reaches VERIFIED_COMPLETE. Targeted graph+mission
regression **6 files / 112 passed / 0 failed**; production build, CLI and UI typechecks pass. This proves one local parallel
composition only; competitive/collaborative and distributed graph execution and the complete concurrency matrix remain
open.

Join semantics hardening: `all_succeeded` now requires every selected (non-SKIPPED) predecessor to be COMPLETED, not
merely one success; `all_settled` refuses to produce output until every predecessor is terminal and reports pending node
states. Existing true/false route test proves selected-success plus skipped-route handling. Graph suite remains **112/112**;
production and package typechecks pass. The TaskGraph now carries an explicit opt-in `dependencyPolicy: all_settled` for graph joins: readiness waits until every dependency is terminal, then allows failed/blocked/cancelled outcomes to be inspected by the join; default tasks retain fail-fast dependency behavior. GraphRuntime omits unavailable failed predecessor outputs and exposes a `settledStatuses` map to the deterministic join result. TaskGraph regression verifies the policy and default behavior; a MissionEngine test reloads persisted mission state through a fresh engine and confirms the `all_settled` policy still makes the join ready while a strict dependent remains fail-fast. A GraphRuntime regression injects a deterministic predecessor failure, confirms that it is persisted as BLOCKED, then verifies the all-settled join executes with explicit terminal-status data while the overall graph remains BLOCKED. Targeted mission/graph suite: 3 files / 26 passed; CLI typecheck passed. This establishes durable mission-task policy and same-process runtime settlement, but not process-crash recovery of a partially executed graph or settlement from real failed harness dispatch.

**Portable graph revision bundle increment.** `GraphStore.exportPortable` emits a versioned `eamilos.workflow` bundle containing only the immutable authored document and its content-addressed revision id; it excludes mutable drafts and mission/execution state. `importPortable` enforces a 10 MiB size ceiling, format version, recomputed revision identity, and the canonical graph validator before publishing. Round-trip, tamper rejection, unsupported-format rejection, and size-limit tests pass (GraphCompiler/Store suite: 21 tests). `workflow export <revisionId> <file>` and portable-bundle-aware `workflow import <file>` expose this path; export refuses overwrite of an existing destination. CLI package typecheck and production build pass. `workflow skills --search <query>` now queries the existing local metadata index and `workflow skill <skillId>` inspects the record and its immutable revision manifests; neither triggers model/provider activity. Targeted skill-import and graph-store suites pass (50 tests) and CLI package typecheck passes. Portable skill revision transfer now complements graph bundles: `SkillStore` exports one pinned revision plus byte payloads and strips machine-specific source paths; import rechecks path traversal/case collision, file/count/byte limits, every file digest, manifest digest, and content-derived revision id before publishing into the existing content-addressed store. Regression verifies exact entry/resource/script transfer and refuses byte tampering and traversal; skill-import suite 31/31 and CLI package typecheck pass. CLI exposes `workflow skill-export` and `workflow skill-import`. `workflow skill-adopt` updates only the selected skill's default immutable revision; the store now rejects cross-skill revision adoption and file reads, with regression coverage. `workflow skill-delete <id> --yes` computes all pinned-graph references through GraphStore before deletion and only then sweeps content objects no revision references. AI-assisted authoring and complete CLI/TUI/headless controls remain open.

**Validated workflow template and management command increment.** Two built-in draft templates (`agent-work`, `conditional-route`) are instantiated with fresh graph/node identities, validated by the production GraphValidator, and exposed through `workflow templates` / `workflow template <id> [--name]`. Tests validate both templates and reject unknown ids. Template/graph tests pass (23 tests); CLI package typecheck passes. This is a narrow initial library, not the full template catalogue, editor management experience or AI-assisted authoring acceptance.

**Studio production execution composition increment.** Studio now owns one `GraphRuntime` composed with the same `MissionEngine` authority and persistent graph/skill stores. Its protected API accepts explicit pinned start requests, starts execution through GraphRuntime, and serves execution records plus authoritative mission task state; the React UI adds an explicit workspace field, Run workflow action and live polling/inspection. A server integration test uses actual HTTP requests to publish, start, run, poll and inspect a deterministic workflow; all tasks and structured outputs are confirmed in MissionEngine. Studio test passes; CLI and UI TypeScript checks pass. This is API/UI composition evidence, not actual browser interaction. Mutations now require a random per-server CSRF token available only to same-origin UI scripts; tests refuse a static forged token and a hostile Origin. Static asset resolution now canonicalizes decoded paths and checks real paths to reject encoded traversal and symlink escapes; dedicated regression covers both. This remains CSRF protection, not authenticated identity or authorization. Studio now exposes CSRF-protected scoped cancellation at `/api/executions/:id/cancel`; test covers cancelling one exact READY node and observing MissionEngine `CANCELLED`, and the canvas offers Cancel selected for active/waiting executions. Live selected expanded-task cancellation is covered at GraphRuntime level. Recovery defect evidence: a killed real child process left MissionEngine work active while GraphRuntime's next `run()` did not call `MissionRuntimeDriver.recover`; moreover the GraphRuntime result guard omitted `RECOVERABLE`, so the runtime proceeded into mandatory validation and attempted the invalid `RECOVERABLE → COMPLETED` transition. GraphRuntime now reconciles persisted in-flight MissionEngine attempts through its existing driver before scheduling, refuses recovery errors, and treats `RECOVERABLE`/interrupted/timed-out outcomes as non-validatable. Fan-out restart regression asserts one persisted expanded identity, one recoverable and one completion event, completed child identity/state, bounded attempt count and no duplicate expansion. Additional 08A hardening: `MissionRuntimeDriver.recover()` now refuses to requeue any interrupted task that retains a persisted owner or lease, explicitly stating lease expiry is not termination evidence; a regression confirms refusal preserves task state, owner, lease and event history. Cancellation adapters must provide `cancelObserved` for a confirmed cancellation; adapters without it receive a cancellation request but produce `termination: unknown`, leave the task uncancelled, and block replacement. Universal adapter uses its terminal-session termination observation. Real controlled child tests cover positive confirmed cancellation with sibling completion and unknown termination where original work continues once, is not reported cancelled, and is not duplicated. `DistributedDispatch`/`FencedOwnership` and worker transport tests cover stale-generation holder mutation/cancellation, attempt fencing, duplicate event delivery and terminal replay refusal. 08A negative-case evidence added: `MissionRuntimeDriver.test.ts` persists a RUNNING→RECOVERABLE task with a live owner/lease and verifies recovery refuses without mutating state or events (lease expiration is explicitly not accepted as death evidence). `WorkerTransport.test.ts` delivers an old generation's terminal COMPLETED message after a replacement generation is RUNNING and verifies a stale-generation refusal while the new assignment remains authoritative. `IntegratedDemonstration.test.ts` uses real controlled child processes for confirmed cancellation and unknown termination; unknown remains uncancelled, does not authorize replacement, and the original process completes once. GraphRuntime test covers safe Studio-facing scoped refusal shape for unknown termination and unaffected sibling. `FencedOwnership`, `DistributedDispatch`, `DistributedRecovery`, and `ReplicationRecovery` suites provide attributable stale-generation/replay evidence. Broader browser acceptance, Studio auth/accessibility, and installed-product acceptance remain open and are outside 08A.

**Durable wait/resume increment.** Added available `control.wait` with a required stable `resumeKey`. An unresumed wait remains READY while the execution durably enters WAITING and reports its node id; explicit `GraphRuntime.resume(executionId, nodeId)` validates the pinned wait-node identity, appends an idempotent resume decision to GraphExecutionStore, then continues through the same mission lifecycle. CLI `workflow resume` and Studio `/api/executions/:id/resume` expose the action; Studio polls mission-owned task states and presents an accessible resume control for the waiting node. GraphRuntime test proves WAITING, persisted decision and VERIFIED_COMPLETE continuation. Studio HTTP test now covers publish → start → WAITING → explicit resume → inspect final authoritative task/output state. Runtime/Studio tests: 18 passed; CLI/UI typechecks and Studio build passed. This does not cover abrupt crash between signal persistence and task completion, or general cancellation/recovery.

**Explicitly granted local command execution increment.** `command.run` now executes the configured executable and argument vector through the existing `TerminalSessionManager` process-session authority. Graph execution records the caller's sorted, deduplicated permission grants as part of its request record; a command node refuses without the exact `command.run:<executable>` grant, validates configuration, waits with a bounded timeout, captures capped stdout/stderr and exit status, and blocks the graph on unexpected exit or process failure. CLI exposes repeatable `workflow run --allow-command <executable>`. Studio presents a separate executable grant field and sends exact grants in its execution-start request; this is explicit caller consent, not a sandbox or identity boundary. Targeted `GraphRuntime` + `StudioServer` tests: **20 passed**; CLI and UI typechecks passed after the Studio/API wiring. On timeout, `waitForExit` now awaits TerminalSessionManager's tree-stop result and reports uncertainty instead of claiming termination when it cannot confirm it; the existing terminal stop authority still governs escalation/reaping. Dedicated real subprocess regression now starts a Node parent and child in the managed process group, waits past a 250 ms bound, asserts the stop result is awaited and the retained session exits, then verifies both PIDs disappear. `src/core/terminal/TerminalSessionManager.test.ts` passes 1/1; graph runtime suite remains 18/18. This covers the local timeout/descendant-cleanup path only. `command.run` now has a validated per-node timeout bound (1–300000 ms), and its terminal session retains at most 64 KiB per output stream with explicit truncation flags; the shared terminal authority supports a bounded retention limit and has a real-process stdout/stderr cap test. Focused runtime + terminal tests: **20 passed**; CLI typecheck and production build pass. The durable execution record now resolves executable consent into immutable per-node grants containing exact node identity, executable and SHA-256 fingerprint of the argument vector; runtime checks this tuple before process creation. The regression asserts a persisted exact invocation pin and refusal without one. This binds arguments to the published revision, but executable-level consent still authorizes every matching command node in that revision; broad interpreter/shell risk needs distinct elevated consent and remains open. CPU/memory limits, approval workflow, Git integration and broader security properties also remain open. CP-10 remains PARTIAL.

## Active continuation — 2026-12-10: graph retry exhaustion and scoped subworkflow cancellation

Current HEAD remains `6288157` (`feat(graph): persist bounded waits and map pinned subworkflow data`). This record documents
verified uncommitted 08B changes only; it does **not** close 08B or any package gate.

- Parent-to-child cancellation propagation for pinned subworkflow invocations now stores the child execution/mission/revision
  reference on the parent invocation task before awaiting the child. Scoped cancellation recursively invokes the existing
  GraphRuntime/mission cancellation authority for unfinished child tasks and only then cancels the parent task. Regression
  verifies exact pinned child identity, child mission task cancellation, parent task cancellation, and child execution state.
- Bounded retry regression now additionally exercises exhaustion: a real controlled process runs twice for the successful
  remediation case and twice for the exhausted case; `maxAttempts=2` is respected, graph summary is `BLOCKED`, and the
  exhausted mission task is `RECOVERABLE` (the existing mission lifecycle state; no state was falsified to BLOCKED).
- Test suite run: `npx vitest run src/core/graph src/core/mission src/__tests__/RecoveryAndConcurrency.test.ts src/core/continuity/RestartRecovery.test.ts src/core/continuity/StartupRecovery.test.ts` — **24 files passed, 279 passed, 5 skipped, 0 failed**. StartupRecovery's five skips remain skips, not passes.
- Initial broader run exposed stale assertions: `GraphModel.test.ts` treated now-implemented `parallel.fanout` as unavailable; changed its negative case to registered-but-unimplemented `intelligence.plan`. Studio wait output assertion expected the producer port name although the result is wrapped under its receiving `value` port; corrected to actual consumer-port contract. Rerun passed.
- `npm run typecheck` (CLI + UI), `npm run build` (production CLI), and `git diff --check` passed after those corrections.
- Uncommitted owned files: `GraphRuntime.ts`, `GraphRuntime.test.ts`, `GraphModel.test.ts`, `StudioServer.test.ts`; unrelated `.harness-*` artifacts are preserved and must not be staged. 08B remains open; join/recovery matrix, policies/limits, integrated demonstration and negative matrix still require audit/evidence.

### Additional 08B negative/policy evidence — still an open package

The pinned-child production regression now also asserts exact inherited permission grants and resource-policy data on the
child execution. A new negative case publishes a child containing a pinned invocation, then verifies a parent invocation
blocks before creating any child execution (depth-one nesting restriction). Focused tests passed. After these additions,
the complete graph/mission/Studio/recovery command passed **24 files, 280 passed, 5 skipped, 0 failed**; CLI+UI typecheck,
production build and `git diff --check` passed. These demonstrate explicit subworkflow policy propagation and the present
nesting limit, but do not establish every B gate, all failure/restart races, or integrated B7/B8 acceptance.

### 08B integrated conditional/join/wait/subworkflow slice

Extended the controlled nested conditional-routing graph so the selected route and skipped alternative settle through an
`all_succeeded` join, then enter an explicit durable wait. After GraphRuntime recreation, branch decisions and all task
states/attempt counts remain unchanged while still waiting; explicit resume continues into the pinned child revision
and final output. The opposite branch also waits and requires explicit resume before completing. This is attributable
production-composition evidence across routing, joins, durable wait/resume, pinned subworkflow and output mapping, but it
does not yet combine fan-out/retry in the same graph or satisfy the full B7/B8/package acceptance.

Full targeted graph/mission/Studio/recovery run after the integration change: **24 files, 280 passed, 5 skipped, 0 failed**.
CLI+UI typecheck, production build, and `git diff --check` passed.

### Child failure propagation negative case

Added a production-composition negative case in which the pinned child fails a deterministic transformation. The parent
invocation remains BLOCKED, the persisted invocation reference points to the exact child execution, and the child remains
BLOCKED under the same parent lineage; neither is reported complete. Focused test passed; latest complete relevant suite:
**24 files / 281 passed / 5 skipped / 0 failed**. CLI+UI typecheck, production build, and `git diff --check` passed.

### Join policy correction: `required_subset` failure settlement

The runtime audit found that `required_subset` validated required-success nodes only after readiness, while Mission TaskGraph
still applied default fail-fast readiness to *all* dependencies. Thus a failed optional predecessor prevented the join from
evaluating its required subset. Corrected the compiled join task to use the existing durable `all_settled` dependency policy
for readiness, and allowed the runtime join to inspect terminal failed/cancelled optional predecessors while still
requiring every configured node id to be COMPLETED. Regression covers a completed required predecessor plus a BLOCKED
optional predecessor: the join completes with explicit settled-status evidence, while the overall graph remains BLOCKED.
Complete relevant suite: **24 files / 281 passed / 5 skipped / 0 failed**; CLI+UI typecheck, production build, and diff
check passed.

Required-subset negative check: an otherwise identical graph requiring the blocked transform now confirms the join itself
blocks with a named failed required node; the optional-failure success case and required-failure refusal both pass.
Latest 24-suite result remains **281 passed / 5 skipped / 0 failed**. No skipped case is counted as pass.

### Full inherited CLI suite after 08B join corrections

`npm test` in `packages/cli`: **248 test files passed; 2,031 passed; 46 skipped; 0 failed** (2,077 discovered).
Skips remain skips (including unavailable Herdr/environment-dependent cases). This full suite is regression evidence only and
does not substitute for the outstanding 08B integrated fan-out/retry control demonstration, B-gate reconciliation, or any
package acceptance decision.

### Implicit typed subworkflow input contract

Closed an uncovered unsafe path: when `inputMapping` was omitted, runtime previously copied every parent field to the child
without checking child-declared inputs or required ports. It now passes only matching declared input names, validates each
runtime value against its declared primitive/record/collection port type, and refuses a missing required child input
before creating the child execution. A negative regression confirms parent BLOCKED and no child execution. Mapped inputs
continue to use explicit name mapping and the same type checks. Relevant complete suites: **24 files / 282 passed / 5
skipped / 0 failed**; CLI+UI typecheck, production build and diff check passed.

Subworkflow bound negative coverage: a published 65-node child revision is refused at the 64-node invocation ceiling
before any child execution is created. Complete relevant suites: **24 files / 283 passed / 5 skipped / 0 failed**;
CLI+UI typecheck, production build and diff check passed.

Typed subworkflow negative matrix additionally verifies that an explicit mapping of string data into a declared numeric
child input is refused before child execution creation. Complete relevant suites now **24 files / 284 passed / 5 skipped /
0 failed**; CLI+UI typecheck, production build and diff check passed.

### Confirmed scoped fan-out cancellation

Hardened the fan-out regression to wait for an explicit controlled-harness marker from the selected `cancel` item before
requesting cancellation, eliminating the prior race where a RUNNING task was observed before its OS process had actually
started. `GraphRuntime.cancel` now has a positive regression proving confirmed termination of the exact expanded task,
`CANCELLED` state for that identity, and unaffected sibling completion. The full fan-out test (including isolated worktrees,
expansion persistence/recovery and retry) passed; complete relevant suite **24 files / 284 passed / 5 skipped / 0 failed**.
`git diff --check` passed; CLI+UI typecheck and production build were run in the same test batch and passed.

### Founder B01–B20 acceptance reconciliation (2026-12-10)

Created `docs/programme/phase-08/08B-ACCEPTANCE.md` at documentation commit `40d7e81`. The checklist records all twenty Founder-defined gates and distinguishes direct evidence from historical suite results and open acceptance. Baseline is branch `engineering/phase-08-graph-and-skill-engineering`, HEAD `e31fe0127af48b2f78b6f99de130414be839dd30`; committed `GraphRuntime.test.ts` focused suite passed **31/31** after restoring the experimental integrated test.

Integrated-test diagnosis: a local node variable named `join` shadowed the imported path utility and triggered a temporal-dead-zone failure. After renaming, resumed pinned child fan-out failed because the test recreated `GraphRuntime` after waiting but omitted the custom `HarnessRegistry`; inject the same registry into the recreated runtime. Attempts to advertise `execution` or `sandboxing` in custom registration were invalid because those keys are not part of its input schema; do not retain these test edits or alter selection policy to bypass the contract. The integrated production-path requirement remains open and should be reintroduced as an additional regression while preserving current conditional acceptance coverage.

The focused suite does not close 08B. Remaining evidence and adjudications are in `08B-ACCEPTANCE.md`; queue continues at B17/B18. Unrelated `.harness-*` files remain unstaged and untouched.

### MD-017 continuation (2026-12-17) — B17/B18 landed

Branch `engineering/phase-08b-control-semantics`, based on MD-016 repair branch `deeeeab`. `GraphRuntime.test.ts` now contains:

- `B17 — integrated production-path control-flow demonstration` (2 tests): typed input → conditional routing → selected branch → all_succeeded join with branch suppression → durable wait → runtime restart with preserved branch decisions/task states → authorized resume → pinned subworkflow revision → typed artifact admission → independent verification → typed output. Both conditional outcomes are exercised. Limitation recorded: fan-out (`collection`) and join (`record`) cannot compose without a conversion node, so fan-out/retry stay covered by B06/B07 dedicated tests.
- `B18 — mandatory negative matrix` (20 tests): each of the twenty mandated refusal/failure cases asserts the observed refusal, the authoritative state, and absence of prohibited side effects.

Targeted result: `GraphRuntime.test.ts` **53 passed / 53**. `npm run typecheck` passes. Windows full suite on the repair branch: **248 files / 2030 passed / 50 skipped / 0 failed**. Ubuntu CI is pending on PR #91. 08B adjudication summary is in `08B-ACCEPTANCE.md`; B19/B20 remain PARTIAL pending CI and publication.
