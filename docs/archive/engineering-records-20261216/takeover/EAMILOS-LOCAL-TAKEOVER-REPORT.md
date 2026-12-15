# EAMILOS — Local Takeover Report

**Date:** 2026-12-16  
**Host:** Windows 11 Pro (10.0.26200, 64-bit)  
**Restored workspace:** `H:\EamilOS-Takeover-20261216\workspace\eamilos`  
**Supplied archive:** `<USERPROFILE>\Downloads\workspace-01a27b48-f9a1-7e0e-b878-fd7e782a6548.zip`

**Overall verdict:** `RESTORED_AND_VERIFIED_WITH_ENVIRONMENT_LIMITATION`

- Preservation packages, checksums, workspace file identity, Git history and runtime-state restore are verified.
- The repository is at Phase 08 / subphase **08B OPEN**, and no founder acceptance exists or was self-granted.
- Local `npm ci`, `npm run typecheck` and `npm run build` pass. The full suite does **not** pass on this Windows host (`125 failed / 1909 passed / 46 skipped`); the failures are dominated by Windows/POSIX incompatibilities and must be re-run on Linux before B19 can close.
- No repository source or test was modified. Existing `H:\EamilOS` was not touched.

---

## 1. Executive Summary

1. The supplied snapshot was safely inspected and extracted to a fresh directory. It contains 9,634 entries, with no path traversal or symlinks in the ZIP.
2. All six preservation package hashes match `manifest.json` / `SHA256SUMS.txt`. Package A's 1,418 files are byte-identical to the restored `workspace\eamilos` tree. All package archives are clean.
3. Package B history is intact: branch `engineering/phase-08-graph-and-skill-engineering`, HEAD `9385dacdeba673d8075b154c7da0f70e6dd5197b`, 1,463 reachable commits, one bundle verification and one fresh bundle clone both pass.
4. Package D runtime state is a valid SQLite database (`integrity_check = ok`) plus 9 mission files, 7 execution files, 40 sessions and 40 session-event files. The records appear to be historical test/fixture state, not live work; no process ownership was restored.
5. The only locally installed general engineering tools are Node/npm/Git/Python and CLI harnesses. Herdr is absent, Copilot CLI is not actually installed, and the Ollama service is not running. No provider credentials were exercised.
6. `npm ci` succeeds (225 added packages; 10 dev-only advisories; **0 production vulnerabilities**). `npm run typecheck` and `npm run build` succeed. Native `better-sqlite3` and `node-pty` load.
7. `npm test` on Windows: **248 files — 206 passed, 42 failed; 2,080 tests — 1,909 passed, 125 failed, 46 skipped; 1 unhandled error.** Failure reasons are overwhelmingly Windows-specific: symlink `EPERM`, CRLF from system `core.autocrlf=true`, cmd.exe metacharacter refusal, POSIX paths, `/proc`-style liveness assumptions, `ls`/`npm` spawn issues, 5-second timeouts, and Windows cleanup `EPERM`.
8. The repository's recorded earlier Linux baseline is green at the predecessor candidate (248 files, 2,031 passed, 46 skipped, 0 failed), but it is **historical documentation, not a rerun on this host**.
9. Current authorised queue: **08B → 08C → 08D → 08E**. Do not begin 08F or Phase 09. 08B remains OPEN at B17/B18. The exact continuation point is recorded in section 20.

---

## 2. Scope, Precedence and Preservation Rules

**Scope performed**

- Verify archive authenticity/safety and extract without overwriting existing work.
- Verify all preservation checksums and package contents.
- Restore and verify Git history and runtime state.
- Inspect environment, harnesses, dependencies, build/typecheck/test results.
- Reconcile authoritative programme, acceptance, architecture and product documents.
- Produce this takeover report and exact continuation point.

**Rules honoured**

- Founder/master directives rank highest; product specification ranks next; repository guidance cannot override them.
- No architecture redesign, no new features, no history rewrite/reset, no branch deletion, no pushing local branches, no acceptance self-grant.
- No valid failing test deleted, skipped or weakened.
- `.harness-*` files preserved and never staged.
- Existing `H:\EamilOS` (dated October 2026) left untouched.
- No provider/model invocation or credential use.

**Precedence reminder from `AGENTS.md`**

1. Founder-approved decisions (`DECISION-REGISTER.md`, `FOUNDER_APPROVED` only)
2. Authoritative product/engineering specifications
3. Approved architecture decisions/contracts
4. Current phase directive
5. Repository implementation guidance
6. Historical documentation

---

## 3. Preservation Verification and Checksums

**Archive safety**

- ZIP: `workspace-01a27b48-f9a1-7e0e-b878-fd7e782a6548.zip`
- Size: 89,405,644 bytes
- SHA-256: `E9CF2083CFF2B151DC8BA4E226BF0387941B0506B0516DD30B0ED3922BAEA1D3`
- Duplicate `workspace-01a27b48-f9a1-7e0e-b878-fd7e782a6548 (1).zip` has the identical hash.
- 9,634 entries. No path traversal; no symlinks. Extracted to `H:\EamilOS-Takeover-20261216\workspace`.
- Package A workspace count: 1,418 files, all 1,418 byte-identical to extracted `workspace\eamilos`.

| Pkg | Role | Stored SHA-256 (matches manifest) | Entries/Files | Result |
|---|---|---|---:|---|
| A | Workspace | `334b8f5a…` | 1,418 files | Verified byte-identical |
| B | History bundle | `16610a95…` | 1 bundle | Verified and clone-checked |
| C | Evidence | `263844a6…` | 196 entries | Clean |
| D | Runtime state | `4fbe67ef…` | 135 files | SQLite integrity OK |
| E | Handoff | `d39e4531…` | 5 entries | Clean |
| F | Master docs | `19bbaba0…` | 6 entries | Clean |

**Documented preservation limitations**

- Preservation verdict was `READY_WITH_DOCUMENTED_EXTERNAL_DEPENDENCIES`.
- External harnesses/provider credentials were intentionally not bundled.
- Archive names use controlling date 2026-12-10; filesystem timestamps reported 2026-12-15. SHA-256 is authoritative.
- Historical npm advisories: 6 moderate / 4 high, all outside the shipped runtime dependency closure.
- Outer workspace root also contains non-repo materials preserved untouched: `.md08`, `.md013`, `.md014`, `.md015`, `cftest`, `p07installed`, `eamilos-archive`.
  - `.md013/BASELINE.md`: Phase 07 baseline `552db44`, candidate `6065783`; Phase 07 earned 0, accepted 0; "Do not begin Phase 08" was the then-current instruction.
  - `.md014/LEDGER.md`: Phase 07 candidate `27be174`; 222/360 ACs demonstrated, 138 not; acceptance withheld.
  - `.md015/LEDGER.md`: final `364bb2e`; 341/360 demonstrated, 19 GAP; accepted 0; production audit exposure zero.
  - These are prior-phase working evidence outside the Git repository and are superseded by the repository's Phase 08 records where they conflict.

---

## 4. Git History Integrity

| Field | Verified value |
|---|---|
| Current branch | `engineering/phase-08-graph-and-skill-engineering` |
| HEAD | `9385dacdeba673d8075b154c7da0f70e6dd5197b` |
| HEAD subject | `docs(phase08): record founder gate reconciliation` |
| Parent | `40d7e81 docs(phase08): establish 08B acceptance matrix` |
| Reachable commits | 1,463 |
| Local branches | 9 (8 phase branches + `main`) |
| Tags | 5 |
| Bundle refs | 17 |
| Bundle verification | Passed |
| Fresh clone from bundle | Passed (HEAD `9385dac`, 1,463 commits, 5 tags) |
| Upstream | No tracking branch shown by `git status -sb` |

**Recent history**

`9385dac` (docs gate reconciliation) → `40d7e81` (08B acceptance matrix) → `e31fe01` (scoped fan-out cancellation test) → `17e8846` (mismatched mapped child input) → `5b3e2b9` (subworkflow size bound) → `3d1c2b6` (implicit subworkflow input contract).

**Working tree status (67 entries, identical to preservation plus Windows mode effect)**

- Modified:
  - `packages/cli/.harness-log`
  - `packages/cli/.harness.pid`
  - `packages/cli/bin/eamilos` — executable mode changed `100755 → 100644` by Windows extraction; content unchanged.
- Untracked: 64 `packages/cli/.harness-prompt-*.txt` files.
- Additional prompt files exist and are tracked: 10 at workspace root and 96 under `packages/cli`; total on-disk prompt files in those locations is 170. Do not stage or alter any `.harness-*` files.
- `git diff --check` reports only line-ending warnings for the two `.harness` files and `bin/eamilos` (no whitespace errors printed).

No commits, branches, tags, resets or pushes were created during takeover.

---

## 5. Runtime State Verification

Extracted to `H:\EamilOS-Takeover-20261216\runtime-state-restore`.

**SQLite: `eamilos.db`**

- `PRAGMA integrity_check` = `ok`
- Row counts: `events=4`, `projects=2`, `tasks=2`, `agent_metrics=0`, `artifacts=0`, `memory=0`, `schema_version=0` (**8 total rows**).
- Content: two `"list files"` / `"Execute the goal: list files"` projects created 2026-12-10T19:49–19:50Z, each with one task still in `ready` state. No executed result.
- Events are only `project.created` and `task.created`.

**`.eamilos` directories**

- `missions/`: 9 files — tasks are `COMPLETED` (2 missions), `ESCALATED`+`BLOCKED` (4), `READY`+`PENDING` (1), `VALIDATING`+`PENDING` (1), `READY` (1). Task titles are fixture-like (`start: x`, `work: run it`) and task ids are `gt_graph_…_node_…`.
- `executions/`: 7 files, updated 2026-12-13T21:02–21:06Z.
- `sessions/`: 40 JSON files; sample prompt `"do the thing"`.
- `session-events/`: 40 JSONL files.

**Interpretation:** historical/test-generated state only. No active mission, live lease or process ownership was restored. The recorded `.harness.pid` value `81174` is not a running process on this host. This runtime state is evidence to preserve, not current production work.

---

## 6. Environment and Dependency Verification

| Item | Result |
|---|---|
| OS | Windows 11 Pro 10.0.26200, 64-bit |
| CPU | AMD Ryzen 3 3100, 4 cores / 8 logical processors |
| RAM | 15.93 GB |
| Disk | C: 2.67 GB free (low); H: 117.63 GB free |
| Node | v24.15.0 |
| npm | 11.12.1 |
| Git | 2.48.1.windows.1 |
| Python | 3.14.4 |
| Git EOL config | System `C:/Program Files/Git/etc/gitconfig`: `core.autocrlf=true` |
| npm registry | `https://registry.npmjs.org/` |
| Linux environments | `wsl.exe` present, but only distro is `docker-desktop`; no general Linux distro was used for verification |

**Dependency commands**

- `npm ci`: exit 0; `added 225 packages`; audited 229 packages.
- Full audit: 10 advisories (6 moderate, 4 high) — dev/build tooling (`vitest`, `vite`, `postcss`, `glob`, `minimatch`, `brace-expansion`, `rimraf`, etc.).
- `npm audit --omit=dev --audit-level=high`: **0 vulnerabilities of any severity**.
- Prior `MD-015` audit found the same: all advisories outside the shipped runtime closure, and `npm audit fix` fails internally on this lockfile.
- `npm run typecheck`: exit 0.
- `npm run build`: exit 0.
- Native modules: `better-sqlite3` OK; `node-pty` OK.
- No Go, C/C++ compiler, make/cmake or node-gyp on PATH.

---

## 7. Harness and Tool Availability

| Tool | Status on host |
|---|---|
| `eamilos` | Global shim present; version **1.8.3**; repository package version is **1.9.0** — known mismatch; global install is not acceptance evidence |
| `claude` | `2.1.193 (Claude Code)` |
| `codex` | `codex-cli 0.175.0` |
| `gemini` | `0.47.0` |
| `opencode` | `1.19.6` |
| `ollama` | Client `0.30.6`; service not running (connection warning) |
| `copilot` | Only VS Code shim; reports GitHub Copilot CLI not installed |
| `herdr` | Absent on PATH and not found in standard user locations checked |
| `goose`, `aider`, `cursor-agent`, `qwen`, `kimi`, `crush`, `amp`, `droid`, `llm` | Absent |
| Go / C / C++ / make / cmake / node-gyp | Absent |

No provider credentials were tested, no model calls were made, and no account or cost-bearing action was taken. Herdr-dependent skips remain skips, not passes.

---

## 8. Authoritative Sources Consulted

- `AGENTS.md`
- `docs/programme/START-HERE.md` / preservation `START-HERE.md`
- `EAMILOS-CURRENT-PROJECT-STATUS.md`
- `EAMILOS-MASTER-DIRECTIVE-000.md`
- `PROGRAMME-STATUS.md` (note: last updated 2026-12-10; stale relative to Phase 08 branch)
- `MASTER-IMPLEMENTATION-ROADMAP.md`, `MASTER-ACCEPTANCE-MATRIX.md`
- `docs/programme/phase-08/EXECUTION-QUEUE.md`
- `docs/programme/phase-08/08B-ACCEPTANCE.md`
- `docs/programme/phase-08/ACCEPTANCE-LEDGER.md`
- `CP-01-CP-02-RECONCILIATION-AND-AUDIT.md`
- `docs/architecture/CURRENT-AND-TARGET-ARCHITECTURE.md`
- `docs/product/PRODUCT-VISION-AND-REQUIREMENTS.md` (key sections)
- Preservation `manifest.json`, `SHA256SUMS.txt`, `EAMILOS-CURRENT-PROJECT-STATUS.md`, `DOWNLOADS.md`
- Root working notes `.md013/BASELINE.md`, `.md014/LEDGER.md`, `.md015/DEPENDENCY-AUDIT.md`, `.md015/LEDGER.md`, `p07installed/INSTALLED-EVIDENCE.md`, `eamilos-archive/BUNDLE-INVENTORY.md`

Note: `EAMILOS-MASTER-DIRECTIVE-000.md` is an index/governance record, not the verbatim initiating directive. The 08B requirements are the Founder Execution Order dated 2026-12-10 as operationalised in `08B-ACCEPTANCE.md`.

---

## 9. Product, Architecture and Functional Position

**Product identity:** EamilOS Community — MIT, free/open core, zero inference-token markup, no mandatory account/telemetry, no feature paywalls. It is a universal orchestration/execution harness for user-installed AI CLI coding agents, not a model provider. No feature paywall, billing, Cloud, Teams or Enterprise work is authorised. Universal Inference Gateway remains future required Community work, not completed.

**Current architecture**

- TypeScript/Node monorepo; main CLI package under `packages/cli`; React Flow Studio UI; SQLite persistence; graph/skill content-addressed stores.
- Authoritative state owners per `AGENTS.md`: `MissionEngine` (missions/tasks), execution runtime (attempt/process), event stores (audit), `ApprovalStore`, resource engine, `GitWorkspaceCoordinator`; UI is display-only.
- Current implementation is a partial realization of the target architecture; duplicate/competing authority risks are tracked in the architecture and decision registers and must not be resolved by adding a second runtime.

**Implemented / evidenced slices (per source ledger and 08B checklist)**

- Mission lifecycle, task graph, scheduler, harness adapters, terminal sessions, resource engine, SQLite approvals, event logs.
- Graph authoring/store/validation/compiler and `GraphRuntime` execution through `MissionEngine`/`MissionRuntimeDriver`.
- Deterministic nodes: input, data transform, condition, join, output; persisted branch decisions and `SKIPPED` branches; fan-out with stable identities; bounded retry with independent `AcceptanceVerifier`; durable wait/resume; pinned subworkflow invocation with typed inputs/outputs, limits and cancellation propagation.
- Skills: validated import, content-addressed revisions, integrity revalidation, per-attempt staged resources, portable export/import, adopt/delete with reference checks.
- `command.run` with explicit permission and elevated-interpreter consent, timeout/output caps and exact executable+argument fingerprint pins.
- `artifact.publish` with content-addressed admission and verification binding; approval-gated operations; `git.integrate` refusal paths for missing approval/unsupported strategy.
- Studio API/UI with CSRF protection, execution start/poll/cancel/resume; CLI `workflow` commands; portable graph/skill bundles and two built-in templates.
- Demonstration A controlled harness path: recorded 15/15 historical checks.

**Ledger dispositions (Phase 08, 24 checkpoints, weight 100)**

- CP-01 to CP-10: PARTIAL
- CP-11: NOT_STARTED in the ledger table, although later ledger entries describe bounded parallel graph execution and real-process overlap tests — documentation drift to reconcile
- CP-12 to CP-15: PARTIAL
- CP-16: NOT_STARTED
- CP-17: PARTIAL (no real browser interaction; `Browser: NOT RUN`)
- CP-18 to CP-21: PARTIAL
- CP-22: NOT_STARTED (no installed-product verification)
- CP-23: PARTIAL
- CP-24: IN_PROGRESS

No checkpoint is founder-accepted. The ledger records cumulative after Phase 07 as 69%, Programme 9 pp for Phase 08.

---

## 10. Current Development Position and Phase State

| Field | Value |
|---|---|
| Phase | **08 — Graph and skill engineering** |
| Active subphase/package | **08B — graph control semantics; OPEN** |
| Branch | `engineering/phase-08-graph-and-skill-engineering` |
| HEAD | `9385dac` |
| Authorised queue | **08B → 08C → 08D → 08E** |
| Forbidden premature work | 08F, Phase 09, new features outside current package |
| 08B gates | B01–B20: component passes for B02, B07, B12, B13, B14; remaining PARTIAL or OPEN |
| Open blockers | **B17 integrated production-path control flow** and **B18 twenty-case negative/counterfactual matrix**; B19/B20 pending current rerun and closure |
| Founder acceptance | **0** |
| Browser | NOT RUN |
| Installed product | NOT verified on this host |

**08B gate summary**

- B01 baseline/requirements/evidence reconciliation — PARTIAL.
- B02 true/false routing — PASS for isolated cases.
- B03 persisted branch decisions through restart/recovery — PARTIAL; committed baseline needs retained restart regression.
- B04 joins (`required_success`, `all_settled`, selected branch) — PARTIAL; full matrix/rerun outstanding.
- B05 typed aggregation of branch/child outputs — PARTIAL.
- B06 retry failure/verification/distinct attempts/success/exhaustion — PARTIAL; integrated retry graph composition proof required.
- B07 finite collections/empty/ceiling — PASS for component boundaries.
- B08 stable child identity/no duplicate child — PARTIAL.
- B09 durable fan-out expansion/recovery without rerunning completed children — PARTIAL.
- B10 scoped cancellation/authoritative termination/unknown-status refusal — PARTIAL; unknown-termination negative case outstanding.
- B11 actual time/external/dependency/human/resource waits — PARTIAL.
- B12 durable wait/resume across restart — PASS for tested explicit/time waits; broader classes PARTIAL.
- B13 immutable pinned workflow execution — PASS for pinned execution; draft/recovery matrix PARTIAL.
- B14 typed child input/output/parent association — PASS for covered contracts; full invalid-output matrix PARTIAL.
- B15 nesting/recursion/total expansion limits — PARTIAL; recursion and aggregate-expansion bounds need explicit cases.
- B16 inherited permissions/resource limits/approval boundaries — PARTIAL; escalation negatives needed.
- B17 integrated production-path control flow — **OPEN**.
- B18 twenty negative/counterfactual cases — **OPEN**.
- B19 suites/typecheck/build/integrity/broader regression — **OPEN pending current rerun**.
- B20 evidence adjudication/docs/commit/verified 08C handoff — **OPEN**.

**Documentation reconciliation findings**

- `EXECUTION-QUEUE.md` says current HEAD `17e8846` and lists uncommitted owned files; actual HEAD is `9385dac`, and the owned source tree is clean. The queue checkpoint is stale.
- `PROGRAMME-STATUS.md` was last updated 2026-12-10 and still describes current phase 05 awaiting acceptance. It is not the current phase pointer; Phase 08 branch evidence and `08B-ACCEPTANCE.md` are newer.
- `ACCEPTANCE-LEDGER.md` CP-11 says `NOT_STARTED` while later ledger text records bounded parallel graph execution with real-process overlap tests. The ledger needs a single reconciled disposition.
- Global `eamilos` 1.8.3 versus repository 1.9.0 is a known docs/artefact mismatch recorded in `AGENTS.md`.

---

## 11. Verification Commands and Results

| Check | Result |
|---|---|
| ZIP safety/entry inspection | 9,634 entries; no traversal/symlink |
| Package A–F hash verification | All match manifest/SHA256SUMS |
| Package A byte comparison | 1,418/1,418 identical |
| Package B `git bundle verify` | Passed |
| Package B fresh clone | Passed; HEAD `9385dac`, 1,463 commits, 5 tags |
| Runtime SQLite integrity | `ok` |
| `npm ci` | exit 0; 225 packages added |
| `npm run typecheck` | exit 0 |
| `npm run build` | exit 0 |
| `npm audit --omit=dev --audit-level=high` | 0 vulnerabilities |
| `git diff --check` | Only LF→CRLF warnings; no whitespace errors printed |
| `npm test` | **FAILED**; see section 12 |
| Real browser | Not run |
| Installed-product/bundle run | Not run |
| Provider/harness real API calls | Not run (no credentials; not authorised) |

**Full-suite result (`H:\EamilOS-Takeover-20261216\test-full.log`)**

```
Test Files  42 failed | 206 passed (248)
Tests       125 failed | 1909 passed | 46 skipped (2080)
Errors      1 unhandled error
Duration    585.64s
```

The log is UTF-16; it records `vitest run` in `packages/cli`. The repository's historical record for the last Linux run in the ledger is 248 files / 2,031 passed / 46 skipped / 0 failed (2,077 discovered), and predates the final docs/acceptance commits. Historical results are not presented as current reruns.

---

## 12. Test Failure Classification (Windows Host)

**No test or source was changed to suppress these failures.** Every failure is listed in the log; the classes below cover them.

| Class | Evidence examples | Representative files | Assessment |
|---|---|---|---|
| Symlink creation `EPERM` | `EPERM: operation not permitted, symlink …` | `DiscoveryResolver.test.ts`, `SkillImport.test.ts`, `GitWorkspaceIsolator.test.ts`, `StudioServer.test.ts`, `Phase20Boundaries.test.ts` | Windows privilege/Developer Mode limitation |
| CRLF mismatch (`core.autocrlf=true`) | `'content-prereq\r\n'` vs `'content-prereq'`; `integrated-content\r\n`; `shared content\r\n` | `IntegratedDemonstration.test.ts` (5), `GitWorkspaceIsolator.test.ts` | Git system config line-ending conversion |
| cmd.exe metacharacter refusal | `Refused: the command would be re-interpreted by the platform shell…` | `GraphRuntime.test.ts` (6), `TerminalSessionManager.test.ts` (2, including unhandled rejection) | Windows command-line safety guard |
| POSIX paths/separators | `H:\state\herdr-core\…` vs `/state/…`; worktrees containing `.eamilos/worktrees`; path equality with `/` vs `\` | `HerdrDiscovery.test.ts`, `WorkspaceIsolationWiring.test.ts`, `WorkspaceReconciliation.test.ts` | Windows path semantics |
| POSIX liveness/permissions | `pid_only` instead of `pid_start_time`; `active` instead of `mismatch`; mode `54` instead of `0` for private key | `ProcessLiveness.test.ts`, `ProductionLivenessWiring.test.ts`, `WorkerIdentity.test.ts` | `/proc` and Unix permission-mode assumptions |
| Unix commands missing | `spawnSync npm ENOENT`, `spawnSync ls ENOENT` | `ContinuitySecurity.test.ts` | Windows requires `.cmd`/shell or Unix tools |
| Process/pid fixture failures | `child pid file never appeared`, `child pid file was never written` | `ProcessTermination.test.ts` (7), `CancelTargeting.regression.test.ts` (2), `TerminalSessionManager.test.ts` | Child shell/process launch assumptions on Windows |
| Timeouts / timing thresholds | `Test timed out in 5000ms`; `24190 < 1600`; `expected 2 >= 200` | `CompetitiveExecution.test.ts` (9), `ChangesetIntegration.test.ts` (6 timeouts), `LocalParallelExecution.test.ts`, `WorkerDaemon.test.ts` | Slow Windows process/Git startup and tight POSIX timing assumptions |
| Windows filesystem cleanup `EPERM` | `rmSync(root, …)` in `afterAll` fails | 3 **Failed Suites**: `HandoffEndToEnd.test.ts`, `ProductionContinuity.test.ts`, `ProductionHandoff.test.ts`; `EngineeringMemory.test.ts`; `CollaborativeMemoryContext.test.ts`; `ChangesetIntegration.test.ts` | Read-only/locked Windows temp directories |
| Workflow outcome assertions | `'RECOVERABLE'` vs `'COMPLETED'`; `'FAILED'` vs `'COMPLETED'`; `expected 6 to be 2`; `expected 1 to be 127` | `IntegrationWiring.test.ts`, `CollaborativeWorkload.test.ts`, `CrossHarnessContinuation.test.ts`, `DistributedContinuation.test.ts`, `WorkerDaemon.test.ts`, `Phase01Foundation.regression.test.ts` | Likely downstream of the platform failures above, but **not individually proven platform-only**; must be reconfirmed by a Linux rerun |

**Unhandled error**

- `TerminalSessionManager.waitForExit` rejected with `Refused: the command would be re-interpreted by the platform shell. argument 1/2: contains cmd.exe metacharacters…` originating from `TerminalSessionManager.test.ts` (`waits for the real process-tree stop…`). Same cmd.exe platform cause.

**Conclusion:** the Windows result is not accepted as a product pass, nor is it evidence of 125 genuine cross-platform regressions. The pattern strongly indicates the preserved Linux environment is required for B19; all outcome assertions that look like functional differences should be re-run on Linux before disposition.

---

## 13. Known Defects, Limitations and Drift

**Environment limitations**

- Host is Windows 11 x64, not the Linux x64 environment in which preservation tests passed.
- System `core.autocrlf=true` causes CRLF in git-based tests.
- Symlink creation fails without Windows privilege/Developer Mode.
- WSL exists but only has `docker-desktop`; no general Linux distro was available for this run.
- Herdr absent; 46 environment-dependent tests remain skipped (same count as recorded baseline).
- Copilot CLI not installed (only VS Code shim); Ollama service down.
- No provider credentials or accounts exercised.
- C: has only ~2.67 GB free; low disk could affect large installs/builds. H: has ~117.6 GB free and was used for restored workspace/temp tests.
- No browser interaction performed; no independent installed-product run performed.

**Programme/acceptance gaps**

- 08B remains OPEN at B17/B18; B19 current rerun blocked by Windows environment; B20 closure not done.
- Multiple Phase 08 CPs remain PARTIAL; CP-11/16/22 NOT_STARTED per ledger table.
- No founder acceptance; cumulative programme progress 69% after Phase 07; Phase 08 points not accepted.
- Full wait classes, integrated retry graph, full negative matrix, protected Git success path, browser, installed product, distributed/real-harness acceptance remain open.

**Documentation drift to reconcile**

- Queue stale HEAD `17e8846` and stale uncommitted-file note versus actual `9385dac` clean owned tree.
- `PROGRAMME-STATUS.md` stale at phase 05 while repository is in Phase 08.
- CP-11 ledger inconsistency with later parallel execution evidence.
- Global CLI 1.8.3 vs repository 1.9.0.
- Preservation archive date labels differ from filesystem timestamps; SHA-256 remains authoritative.

**Preserved artifacts (not defects, do not touch)**

- `.harness-log`, `.harness.pid`, `bin/eamilos` mode entry and 64 untracked `.harness-prompt-*` files are the expected snapshot state on Windows. They are unrelated to owned work and must never be staged.

---

## 14. Governance and Acceptance Status

- Only the founder sets `FOUNDER_ACCEPTED` and authorises release. Agents may reach `SUBMITTED_FOR_ACCEPTANCE` and must stop there.
- 08B checklist states explicitly: **OPEN — no founder acceptance claimed**.
- `AGENTS.md` states the evidence level of every claim must be declared; mocked tests are not harness compatibility evidence; unknown mandatory conditions block rather than permit; AI output is not state; completion requires validation.
- This takeover report makes no acceptance claim and changes no phase state.
- No remote push/merge occurred. Branch has no upstream shown.
- Historical `.md013` statement "Do not begin Phase 08" belonged to the Phase 07 checkpoint and is superseded; the repository is already on the authorised Phase 08 branch with queue `08B → 08C → 08D → 08E`.

---

## 15. Remaining Mandatory Requirements

**Immediate 08B closure requirements**

1. **B17 integrated production-path control flow**: re-introduce the integrated test that combines routing, joins, durable wait/resume, pinned child fan-out/retry as a single end-to-end production composition. Preserve the custom `HarnessRegistry` across `GraphRuntime` recreation; investigate the prior "no compatible harness" failure and custom capability schema rejection (`execution`/`sandboxing` are not valid registration keys). Do not weaken selection/authorities to force green.
2. **B18 20-case negative/counterfactual matrix**: add explicit evidence with side-effect assertions for each case. Open/partial cases include invalid resume, missing subworkflow revision, recursive invocation, permission escalation, resource-policy escalation, invalid lifecycle transition, unknown termination, stale execution ownership, and recovery repeating completed work.
3. **Remaining B gate adjudications**: B01 full reconciliation; B03 committed restart-route regression; B04 complete join matrix; B05 typed aggregation evidence; B06 integrated retry composition; B08/B09 recovery proof; B10 unknown-termination negative; B11 resource-availability integration; B15 recursion/aggregate-expansion bounds; B16 escalation negatives.
4. **B19**: rerun applicable suites, CLI typecheck, production build, integrity checks and broader regression on a Linux environment matching preserved baseline; `npm test` must be green (or failures individually dispositioned with direct evidence). Current Windows run cannot close this gate.
5. **B20**: update `08B-ACCEPTANCE.md`, ledger and queue; commit only owned files; write verified 08C handoff; preserve `.harness-*`; do not start 08C before closure.

**Subsequent authorised packages (from queue)**

- **08C**: typed artifacts, authorised commands, scoped approvals, protected Git integration and independent combined verification — complete C01–C20 and commit before 08D.
- **08D**: genuine parallel execution, execution groups, hierarchical concurrency, resource admission/shared-pool accounting, Free Only and reservation reconciliation — complete D01–D24 and commit before 08E.
- **08E**: competitive/collaborative composition, six demonstrations, E01–E26 — commit and hand off without starting 08F.
- **Do not begin 08F or Phase 09.**

**Later programme requirements (not current work)**

- Real browser acceptance, Studio authentication/accessibility audit, installed-product acceptance, distributed/multi-machine verification, full AI-assisted authoring and complete CLI/TUI/headless controls remain open per ledger/architecture and must stay deferred to their authorised phases.

---

## 16. Risks and Failure Modes for Continuation

- **False interpretation of test results:** treating the 125 Windows failures as a product regression (wrong) or as a pass (also wrong). Re-run on Linux before closure.
- **Stale docs:** trusting `EXECUTION-QUEUE.md` HEAD or `PROGRAMME-STATUS.md` phase 05 instead of actual Git state and 08B docs.
- **Artifact contamination:** staging `.harness-*` files, `bin/eamilos` mode change, or generated dist/node_modules.
- **Self-acceptance:** marking 08B or any phase accepted without founder authority.
- **Unsafe platform workaround:** weakening command safety, bypassing symlink/containment checks, or changing tests to make Windows green without an authorised platform decision. Supported platforms remain an open decision (D-07 in older status record); if Windows compatibility becomes required, raise it explicitly rather than ad hoc.
- **Provider/cost risk:** no provider credentials exist; do not invoke chargeable providers or Free Only spend.
- **Wrong working copy:** modifying original `H:\EamilOS` or treating global `eamilos` 1.8.3 as the repository build.
- **Disk pressure:** C: free space ~2.67 GB; prefer H: for builds/extraction and monitor space.

---

## 17. Evidence Index

| Path | Purpose |
|---|---|
| `<USERPROFILE>\Downloads\workspace-01a27b48-f9a1-7e0e-b878-fd7e782a6548.zip` | Supplied snapshot |
| `H:\EamilOS-Takeover-20261216\workspace\eamilos` | Restored repository (working copy) |
| `H:\EamilOS-Takeover-20261216\workspace\eamilos-preservation-20261210\` | Packages A–F, manifest, checksums, handoff |
| `H:\EamilOS-Takeover-20261216\packageA-check` | Extracted Package A for byte comparison |
| `H:\EamilOS-Takeover-20261216\runtime-state-restore\` | Restored SQLite DB + `.eamilos`, `RESTORE-NOTES.txt` |
| `H:\EamilOS-Takeover-20261216\bundle-clone-check` | Fresh clone proving bundle |
| `H:\EamilOS-Takeover-20261216\npm-ci.log` | Install log |
| `H:\EamilOS-Takeover-20261216\typecheck.log` | Typecheck log |
| `H:\EamilOS-Takeover-20261216\build.log` | Build log |
| `H:\EamilOS-Takeover-20261216\npm-audit.json` | Audit output |
| `H:\EamilOS-Takeover-20261216\test-full.log` | Full Windows suite output (UTF-16) |
| `H:\EamilOS-Takeover-20261216\workspace\eamilos\docs\programme\phase-08\08B-ACCEPTANCE.md` | B01–B20 matrix and negative-case table |
| `...\docs\programme\phase-08\EXECUTION-QUEUE.md` | Authorised queue and stale checkpoint |
| `...\docs\programme\phase-08\ACCEPTANCE-LEDGER.md` | 24 CPs, evidence levels, historical runs and active continuation |
| `...\docs\programme\PROGRAMME-STATUS.md` | Older programme status snapshot (stale) |
| `...\docs\programme\EAMILOS-MASTER-DIRECTIVE-000.md` | Governance index |
| `...\docs\architecture\CURRENT-AND-TARGET-ARCHITECTURE.md` | Architecture/authority model |
| `...\docs\product\PRODUCT-VISION-AND-REQUIREMENTS.md` | Product restrictions and vision |
| `H:\EamilOS-Takeover-20261216\EAMILOS-LOCAL-TAKEOVER-REPORT.md` | This report |

---

## 18. No-Mutation and Preservation Statement

- Existing `H:\EamilOS` was not modified.
- No repository source, test, docs, config, branch or commit was changed by takeover.
- No `.harness-*` file was staged or altered.
- The working tree remains at the preservation state: 3 modified entries (two `.harness` files plus `bin/eamilos` mode change from Windows extraction) and 64 untracked `.harness-prompt-*` files.
- `node_modules`, build output, and temp test directories are generated/ignored artifacts only.
- No provider, external service, account, or cost-bearing action was used.
- No acceptance decision, merge, push or release action was taken.

---

## 19. Go / No-Go for Engineering Continuation

**Go for Phase 08 / 08B continuation on the restored branch**, subject to:

1. Using `H:\EamilOS-Takeover-20261216\workspace\eamilos` (or a verified clone), never the old `H:\EamilOS`.
2. Preserving `.harness-*` and never staging them.
3. Not beginning 08C until all 08B gates are directly evidenced and verified.
4. Using a Linux x64 verification environment for B19 and final closure evidence; the current Windows host is not sufficient to close the test gate.
5. Recording every claim with its evidence level and keeping founder acceptance at 0 until the founder decides.

**No-go for:** 08F, Phase 09, architecture redesign, new feature work outside authorised packages, history rewrite, pushing local branches, or claiming full-suite pass from the Windows run.

---

## 20. Exact Continuation Point and Next Authorised Operation

**Exact position**

- Branch: `engineering/phase-08-graph-and-skill-engineering`
- HEAD: `9385dacdeba673d8075b154c7da0f70e6dd5197b`
- Phase/package: **Phase 08 / 08B — OPEN**
- Current gate: **B17 integrated production-path control flow + B18 twenty-case negative matrix**, with **B19 current Linux verification rerun** as the immediate environment blocker.
- Queue: **08B → 08C → 08D → 08E**; no 08F/Phase 09; no 08C until verified 08B closure.

**Next executable engineering operation**

1. Establish a Linux x64 verification environment matching the preserved baseline (native Linux, WSL2 distro, or container with Node >= 20; only `docker-desktop` WSL distro exists now). Copy a verified clone of the restored repo and run:
   - `npm ci`
   - `npm run typecheck`
   - `npm run build`
   - `npm test`
   - `git diff --check`
   Record whether the 125 Windows failures disappear and preserve the log as B19 evidence. Do not commit or merge generated artifacts.
2. On branch `engineering/phase-08-graph-and-skill-engineering`, continue 08B at **B17**:
   - Reintroduce the integrated production-path test in `packages/cli/src/core/graph/execution/GraphRuntime.test.ts` (or a new owned test file) as an additional regression.
   - Preserve the custom `HarnessRegistry` across `GraphRuntime` recreation before resumed child execution.
   - Inspect candidate selection/required capabilities and workspace isolation to distinguish test setup from production defect.
   - Do not add schema-invalid capability fields (`execution`, `sandboxing`) or weaken production selection/authorities.
3. Complete **B18** by adding the explicit 20-case negative/counterfactual matrix with side-effect assertions, especially open cases: recursive invocation, permission escalation, resource-policy escalation, unknown termination status, stale ownership, invalid lifecycle transition and recovery duplication.
4. Re-run targeted and broad suites on Linux, update `08B-ACCEPTANCE.md` / `ACCEPTANCE-LEDGER.md` / `EXECUTION-QUEUE.md` to a single consistent checkpoint (including reconciling the stale HEAD and CP-11 drift), commit only owned files (never `.harness-*`), and verify the 08C handoff. Stop there until the founder acts.

**Founder gates still required:** founder acceptance of 08B/Phase 08 and every subsequent phase; no agent may set `FOUNDER_ACCEPTED`.
