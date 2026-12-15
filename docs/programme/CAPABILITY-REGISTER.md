# CAPABILITY REGISTER

**Directive:** EAMILOS-MD-000 · Stage D (implementation status classification)
**Baseline commit:** `8abf4da9ff8189189223042e937564fc66f7ae62`
**Assessment date:** 2026-12-10
**Method:** source inspection + executed baseline checks (`PHASE-00-REPOSITORY-BASELINE.md` §B7)

---

## How to read this register

Classification vocabulary (Directive §D.4) — used **strictly**:

| Status | Meaning |
|---|---|
| `IMPLEMENTED_AND_VERIFIED` | Source exists **and** observed working behaviour in this environment |
| `IMPLEMENTED_PARTIALLY_VERIFIED` | Source exists, part of the behaviour observed working |
| `IMPLEMENTED_UNVERIFIED` | Source exists and is unit-tested, but **no real end-to-end observation** |
| `PARTIALLY_IMPLEMENTED` | Some layers present, essential layers absent |
| `DOCUMENTED_ONLY` | Described in docs, absent in code |
| `MISSING` | Neither code nor contract |
| `BROKEN` | Source exists, observed to fail its stated purpose |
| `CONFLICTING` | ≥2 implementations disagree about the same responsibility |
| `BLOCKED` | Cannot be assessed for a recorded reason |

**Evidence levels** (Directive §R.2): `L1` doc · `L2` source · `L3` unit test · `L4` mocked
integration · `L5` real subsystem · `L6` installed product · `L7` real-world workload.

**Source code presence is never sufficient for `VERIFIED`.** A passing mocked test is `L4` at best.

---

## §1. Foundation / build / packaging

| ID | Capability | Status | Evidence | Refs | Conf. | Phase |
|---|---|---|---|---|---|---|
| FND-01 | TypeScript strict compile (src) | `IMPLEMENTED_AND_VERIFIED` | `L2+L6` — `tsc -p tsconfig.json --noEmit` exit 0 | `packages/cli/tsconfig.json` | High | done |
| FND-02 | TypeScript compile incl. TUI project | `IMPLEMENTED_AND_VERIFIED` | `L2+L6` — `npm run typecheck` exit 0 | `tsconfig.ui.json` | High | done |
| FND-03 | Production build (tsc + esbuild TUI bundle) | `IMPLEMENTED_AND_VERIFIED` | `L2+L6` — exit 0, `dist` 8.9 MB, UI 424 kb | `packages/cli/package.json`, `src/tui/bundle.js` | High | done |
| FND-04 | Unit test suite | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3` — 113 files / 628 tests pass **on a clean tree only**; `ComposableRuntime.test.ts` is non-hermetic and fails on re-run (§B7.6, R-J09) | `src/**/*.test.ts` | High | 01 |
| FND-05 | **Clean install (`npm ci`)** | **`BROKEN`** | `L6` — `EBADPLATFORM` musl/glibc from `opencode-ai` postinstall, exit 1 | `package-lock.json`, `node_modules/opencode-ai/postinstall.mjs` | High | **01** |
| FND-06 | Native module build (`better-sqlite3`, `node-pty`) | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L6` — only via `npm rebuild` after `--ignore-scripts` | `packages/cli/package.json` | Med | 01 |
| FND-07 | npm publish of 1.9.0 | **`BROKEN`** | `L6` — registry has **1.8.3**; `README` installs older code | `README.md` §CLI | High | 10/12 |
| FND-08 | GitHub Releases | `MISSING` | `L6` — `/releases` = `[]` | — | High | 12 |
| FND-09 | Tags / versioned releases | `MISSING` | `L6` — `git tag` empty | — | High | 12 |
| FND-10 | CI matrix (3 OS × 2 Node) | `IMPLEMENTED_UNVERIFIED` | `L2` only; install step would fail on Linux/glibc; no run history accessible | `.github/workflows/ci.yml` | Med | **01** |
| FND-11 | Security gate in CI | `BROKEN` | `L2` — `npm audit … \|\| true` can never fail | `.github/workflows/ci.yml` | High | 11 |
| FND-12 | Dependency vulnerability posture | `BROKEN` | `L6` — 3 critical / 7 high / 6 moderate | `npm audit` | High | 11 |
| FND-13 | Installed-package smoke test | `MISSING` | no test packs + installs the tarball | — | High | 01 |
| FND-14 | Cross-platform runtime verification | `IMPLEMENTED_UNVERIFIED` | Linux x64 only in this environment | — | — | 11 |

## §2. Interfaces

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| INT-01 | CLI command surface (34 commands) | `IMPLEMENTED_AND_VERIFIED` | `L6` — `--help` lists all 34 | `src/index.ts`, `src/commands/*` | done |
| INT-02 | CLI version | `IMPLEMENTED_AND_VERIFIED` | `L6` — `1.9.0` | `commands/version.ts` | done |
| INT-03 | Full-screen TUI renders | `IMPLEMENTED_AND_VERIFIED` | `L6` — PTY run produced 652 KB frames; mission HUD, panes | `src/tui/*` | done |
| INT-04 | TUI degrades without TTY | `IMPLEMENTED_AND_VERIFIED` | `L6` — clean exit, line mode | `tui/terminal/capabilities.ts` | done |
| INT-05 | **TUI ↔ mission runtime** | **`PARTIALLY_IMPLEMENTED`** | `L2` — `StandaloneMissionRuntimeConnection.dispatch()` returns `'No production runtime adapter is attached'`; TUI uses `SessionOrchestrator`, not the mission runtime | `tui/runtime/standalone.ts`, `tui/services/sessionBridge.ts` | **02** |
| INT-06 | **CLI ↔ TUI behaviour parity** | `CONFLICTING` | `L2` — CLI `mission run` → `AutonomousLoopEngine`; TUI → `SessionOrchestrator`; no shared runtime | see A4 | **02** |
| INT-07 | `doctor` diagnostics | `BROKEN` | `L6` — reports Node builtins (`path`,`fs`,`os`,`crypto`) as "Missing"; 4 false failures | `commands/doctor.ts` | 01 |
| INT-08 | `validate` config | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L6` — detects missing config; exits 0 on failure (should be non-zero) | `commands/validate.ts` | 01 |
| INT-09 | Slash commands / palette | `IMPLEMENTED_UNVERIFIED` | `L2+L3` (no interaction test) | `tui/commands/*`, `tui/palette.ts` | 10 |
| INT-10 | Error message quality / actionable guidance | `PARTIALLY_IMPLEMENTED` | `L6` — `agents run` on unready agent throws a raw stack trace with `Node.js v20.20.2` footer | `commands/agents.ts` | 10 |

## §3. Mission / task / orchestration

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| MIS-01 | Mission create / list / show | `IMPLEMENTED_AND_VERIFIED` | `L6` — persisted + JSON output | `commands/mission.ts`, `mission/MissionEngine.ts` | done |
| MIS-02 | Task graph + dependency resolution | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3+L6` — `TaskGraph` + `readyTasks` used; only exercised with hand-made tasks | `mission/TaskGraph.ts` | 02 |
| MIS-03 | **Autonomous mission run end-to-end** | **`BROKEN`** | `L6` — `mission run` ⇒ `10 iterations, 0 executions`, `ESCALATED / Maximum planning budget reached` | `loop/AutonomousLoopFactory.ts`, `intelligence/DecisionApplier.ts`, `intelligence/providers/FallbackLayaAdapter.ts` | **01/02** |
| MIS-04 | Task decomposition (planning) | **`BROKEN` in default config** | `L6` — planner returns `0 authoritative proposal(s)` without a Laya provider | `intelligence/LayaPlanningEngine.ts` | **01** |
| MIS-05 | Deterministic strategic decisions | `IMPLEMENTED_AND_VERIFIED` | `L6` — correct `DECOMPOSE` decision observed in loop events | `DeterministicStrategicEngine.ts` | done |
| MIS-06 | Decision application | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L2` — `EXECUTE/VERIFY/DECOMPOSE` paths present; `DECOMPOSE` is inert without a planner | `DecisionApplier.ts` | 01 |
| MIS-07 | Mission pause / resume / cancel (state level) | `IMPLEMENTED_UNVERIFIED` | `L2+L3` | `mission-interface/MissionControl.ts` | 02 |
| MIS-08 | Mission pause / resume / **cancel with real process stop** | **`CONFLICTING`** | `L2` — `RuntimeController.stop()` is state-only; process stop lives in `TerminalSessionManager` | A5 | **02** |
| MIS-09 | Mission authority singularity | **`CONFLICTING`** | 4 authorities (A1) | — | **02** |
| MIS-10 | Approval gate | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3` — `ApprovalController.consume`, `ApprovalAudit`, `ApprovalContract` tests pass; `approval.granted` observed in loop log | `core/approvals/*` | 02 |
| MIS-11 | Mission report / history / why | `IMPLEMENTED_UNVERIFIED` | `L2` | `mission-interface/MissionReport.ts` | 02 |
| MIS-12 | Mission policy store | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L6` — `.eamilos/mission-policies/*.json` written | `MissionPolicyStore.ts` | 02 |

## §4. Execution runtime

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| EXE-01 | **Single harness execution (`agents run`)** | **`IMPLEMENTED_AND_VERIFIED`** | `L5` — real spawn, stdin prompt delivery, streamed output, `executions.json` `completed` | `agents/universal/AgentRuntime.ts`, `terminal/TerminalSessionManager.ts` | done |
| EXE-02 | Prompt delivery contracts (`argv` / `interactive-stdin` / `env`) | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L5` for `interactive-stdin`; `argv` path unexercised with a real harness | `AgentLaunchContract.ts` | 03 |
| EXE-03 | Execution persistence | `IMPLEMENTED_AND_VERIFIED` | `L5` — `.eamilos/executions.json` | `execution/ExecutionStore.ts`, `agents/universal/ExecutionStore.ts` | done |
| EXE-04 | Harness adapter contract | `IMPLEMENTED_UNVERIFIED` | `L2+L3` — `HarnessAdapter{detect,start,cancel,checkpoint,resume,health}` | `execution/HarnessAdapter.ts` | 03 |
| EXE-05 | Candidate selection / ranking | `IMPLEMENTED_UNVERIFIED` | `L3` — capability alias match + score; **no resource/quota/billing filter** | `execution/CandidateSelector.ts` | 04 |
| EXE-06 | Scheduler attempt loop + retry | `IMPLEMENTED_UNVERIFIED` | `L3` — `maxAttempts`, `excludedHarnesses`, `FailurePolicy` | `execution/HarnessScheduler.ts` | 02 |
| EXE-07 | Checkpoint / resume | `IMPLEMENTED_UNVERIFIED` | `L2+L3` — `checkpoint()`/`resume()` on adapter contract | `execution/types.ts` | 05 |
| EXE-08 | **Cancellation → process death** | **`PARTIALLY_IMPLEMENTED`** | `L2` — PTY/child path writes `\x03` then SIGKILL after hard-coded 3 s; state-only path cannot cancel | A5 | **02** |
| EXE-09 | Pause / resume of a live process | **`MISSING`** | no signal-level suspend path; "pause" is a state flag | `RuntimeController.ts` | **02** |
| EXE-10 | Timeout enforcement | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L2` — per-request `timeoutMs`; no system-wide policy | `AgentRuntime.ts` | 02 |
| EXE-11 | Execution runtime singularity | **`CONFLICTING`** | 4 paths (A2) | — | **02** |
| EXE-12 | Duplicate-execution prevention | `IMPLEMENTED_UNVERIFIED` | `L2` — `idempotencyKey` on proposals; not enforced at execution | `mission/types.ts` | 02 |
| EXE-13 | Result acceptance gate | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L2` — `requireValidation` flag; the loop validation stage exists but was never reached | `AutonomousLoopFactory.ts` | **02** |

## §5. Harness / agent layer

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| HARN-01 | 35-entry catalog | `IMPLEMENTED_AND_VERIFIED` | `L6` — `agents list` renders 35 | `agents/universal/catalog.ts` | done |
| HARN-02 | Executable presence discovery | `IMPLEMENTED_AND_VERIFIED` | `L6` — 35/35 `ENOENT` correctly reported | `UniversalAgentRegistry`, `AgentDoctor` | done |
| HARN-03 | Version detection | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L5` — stub returned `claude 9.9.9`; parsing unverified across providers | `versionArgs` | 03 |
| HARN-04 | **Authentication readiness** | **`PARTIALLY_IMPLEMENTED`** | `L5` — file-existence heuristic; blocks a ready harness, admits a stale config | `AuthenticationManager.ts` | **03** |
| HARN-05 | Capability representation | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L2` — rich `UniversalCapabilities`; declared, not probed | `agents/universal/types.ts` | 03 |
| HARN-06 | **Integration status truthfulness** | **`CONFLICTING`** | 7 `production` + N `supported` labels, **0 verified** (A8) | `catalog.ts` | **03** |
| HARN-07 | Dedicated adapters (7) | `IMPLEMENTED_UNVERIFIED` | `L2+L3` | `multi-agent/agents/*` | 03 |
| HARN-08 | Universal adapter for remaining 28 | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L2+L3` — PTY + prompt contract | `execution/UniversalHarnessAdapter.ts` | 03 |
| HARN-09 | Error normalisation | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L2` — `AgentErrorClassifier`, `diagnostics/ErrorClassifier`; two classifiers | `core/agents/AgentErrorClassifier.ts`, `diagnostics/ErrorClassifier.ts` | 03 |
| HARN-10 | Streaming / event bus | `IMPLEMENTED_AND_VERIFIED` | `L5` — output streamed to stdout | `agents/universal/AgentEventBus.ts` | done |
| HARN-11 | Conformance suites | `MISSING` | no per-harness real-execution suite | — | **03** |
| HARN-12 | Installation planning / verification | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3` — `InstallationPlanner`, `InstallationVerifier`, `GitHubReleaseInstaller` (SHA-256 capable) | `agents/universal/*` | 03 |
| HARN-13 | User enable/disable of harnesses | `PARTIALLY_IMPLEMENTED` | config `models: []` exists; no per-harness enablement used by routing | `eamilos.yaml` | 04 |
| HARN-14 | Custom harness registration | `MISSING` | no dry-run/file-based user adapter registration | — | 03 |

## §6. Resource intelligence & free-tier (the largest gap)

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| RES-01 | Resource identity (harness × provider × account × model) | **`MISSING`** | `HarnessAvailability.quotaAvailable?: boolean` is the entire model | `execution/types.ts:41` | **04** |
| RES-02 | Provider ↔ quota-pool relationship | **`MISSING`** | no shared-pool model; two harnesses on one provider treated as independent | — | **04** |
| RES-03 | Billing classification (free / subscription / metered / local / unknown) | **`MISSING`** | only USD arithmetic exists (`budget.ts`, `BudgetGuard`) with no classification | — | **04** |
| RES-04 | Usage observation | **`MISSING`** | no token/request accounting per resource | — | **04** |
| RES-05 | Quota / reset observation | **`MISSING`** | `grep resetAt\|resetWindow` → 1 unrelated hit | — | **04** |
| RES-06 | Rate-limit detection | `PARTIALLY_IMPLEMENTED` | `ExecutionFailure` has `RATE_LIMIT`; `AgentErrorClassifier` pattern-matches messages | `AgentErrorClassifier.ts:22` | 04 |
| RES-07 | Cooldown / availability states | `PARTIALLY_IMPLEMENTED` | `HarnessStatus` enum has `COOLDOWN`, `QUOTA_EXHAUSTED`; no transitions driven by evidence | `execution/types.ts:5` | 04 |
| RES-08 | **Free Only policy enforcement** | **`MISSING`** | no such policy, no config key, no gate | — | **04** |
| RES-09 | Budget-controlled mode | `PARTIALLY_IMPLEMENTED` | `control/ControlManager.limitCost`, `budget.max_cost_per_project_usd: 5` in `eamilos.yaml`; not enforced in execution path | `core/budget.ts` | 04 |
| RES-10 | Capability + resource ranking | **`MISSING`** | ranking ignores availability/cost/quota | `CandidateSelector` | **04** |
| RES-11 | Fallback on exhaustion | `PARTIALLY_IMPLEMENTED` | `FailurePolicy` maps `QUOTA_EXHAUSTED` → recovery decision; never triggered by real observation | `execution/FailurePolicy.ts` | 04 |
| RES-12 | Routing rationale recording | `PARTIALLY_IMPLEMENTED` | `ExecutionCandidate.reasons[]` computed; not persisted as evidence | `CandidateSelector.ts` | 04 |

## §7. Cross-harness continuity

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| CON-01 | Checkpoint primitives | `IMPLEMENTED_UNVERIFIED` | `L2+L3` — `ExecutionCheckpoint` | `execution/types.ts` | 05 |
| CON-02 | Portable execution context | **`PARTIALLY_IMPLEMENTED`** | checkpoint carries failure/context hint, not objective+changes+tests+decisions | — | **05** |
| CON-03 | Context provenance | **`MISSING`** | no distinction between user instruction / repo fact / agent claim / verified result | — | **05** |
| CON-04 | Cross-harness handoff (real) | **`MISSING`** | `core/differentiation` has a *bounded handoff planner*; no evidence of an actual second-harness continuation | `core/differentiation/*` | **05** |
| CON-05 | Crash recovery to verified state | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3` — `MissionRecovery`, hash-chain verification, `PhaseCPersistence.test` | `runtime/MissionRecovery.ts`, `MissionEventStore.ts` | 05 |

## §8. Parallel / distributed

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| PAR-01 | Parallel executor | `IMPLEMENTED_UNVERIFIED` | `L3` | `execution/ParallelExecutor.ts` | 07 |
| PAR-02 | Dependency-aware scheduling | `IMPLEMENTED_UNVERIFIED` | `L3` | `execution/DependencyGraph.ts` | 07 |
| PAR-03 | Worktree isolation | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3+L4` — `GitWorkspaceCoordinator` tests use real temp repos | `distributed-mission/GitWorkspaceCoordinator.ts` | 07 |
| PAR-04 | Integration + conflict detection | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3` — overlapping-file detection; **no semantic review** | same | 07 |
| PAR-05 | Distributed authority / ledger / fencing / leases | `IMPLEMENTED_UNVERIFIED` | `L3` — 5 test files (authority, ledger, replicator, state store, coordinator) | `core/distributed-mission/*`, `mission/LeaseManager.ts` | 07 |
| PAR-06 | Stale-result rejection | `IMPLEMENTED_UNVERIFIED` | `L3` — fencing token + assignment version asserted in unit tests | `DistributedMissionLedger.ts` | 07 |
| PAR-07 | Real concurrent multi-agent run | **`MISSING`** | never observed; blocked by MIS-03 | — | **07** |
| PAR-08 | Collaborative / competitive patterns | `PARTIALLY_IMPLEMENTED` | `core/swarm`, `core/collaboration`, `core/differentiation` (harness competition) present; no observed real run | — | 07 |

## §9. Graph engineering (user-authored workflows)

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| GRF-01 | Cognitive execution graph (mission history) | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3` + `.eamilos/cognitive-graph/<id>.json` written | `core/cognitive-graph/*` | done |
| GRF-02 | Graph validation / mutation / replay / diff | `IMPLEMENTED_UNVERIFIED` | `L2+L3` — 9 modules, 2 test files | same | 02 |
| GRF-03 | **User-authored workflow definition (schema)** | **`MISSING`** | `grep -rln "Workflow" src/` → **0** | — | **08** |
| GRF-04 | Node categories (input/agent/control/parallel/loop/git/verify/human/output) | **`MISSING`** | — | — | **08** |
| GRF-05 | Conditional / branching / fan-out execution | **`MISSING`** | — | — | **08** |
| GRF-06 | Workflow editor (visual) | **`MISSING`** | — | — | **08** |
| GRF-07 | Import / export / templates | **`MISSING`** | — | — | **08** |
| GRF-08 | AI-generated workflow + validation | **`MISSING`** | — | — | **08** |
| GRF-09 | `graph` CLI surface | **`BROKEN`** | `commands/graph.ts` registers **no subcommands**; help is empty | `commands/graph.ts` | 08 |

> **Directive §J ("Graph engineering", n8n-inspired) is 0 % implemented.** The existing
> `cognitive-graph` is a *mission introspection graph*, useful but a different artefact. The directive
> correctly anticipated this as a build (Phase 08, 9 % weight). Do not conflate the two.

## §10. Loop engineering

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| LOOP-01 | 7-stage autonomous loop engine | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3+L6` — engine runs, events hash-chained, state persisted; **never reaches execute** | `loop/AutonomousLoopEngine.ts` | 09 |
| LOOP-02 | Loop state / event log / verify | `IMPLEMENTED_AND_VERIFIED` | `L6` — `.eamilos/loops/<id>.json` + `.events.jsonl` produced | `LoopStateStore.ts`, `LoopEventLog.ts` | done |
| LOOP-03 | Stagnation detection | `IMPLEMENTED_AND_VERIFIED` | `L6` — `stagnantIterations: 10` → `ESCALATED` | same | done |
| LOOP-04 | Iteration / planning budgets | `IMPLEMENTED_AND_VERIFIED` | `L6` — terminated at budget | `IntelligenceEngine.defaultIntelligenceConfig` | done |
| LOOP-05 | **User-defined loop definitions (schema + config)** | **`MISSING`** | only a built-in policy object; no authorable loop | — | **09** |
| LOOP-06 | Retry / repeat-until / refine / adaptive | `PARTIALLY_IMPLEMENTED` | `loop.maxReplans`, adaptation hooks; not authorable | — | 09 |
| LOOP-07 | Evidence-based loop success | `PARTIALLY_IMPLEMENTED` | validation stage delegates to `applier.apply(VERIFY)`; not reachable today | `AutonomousLoopFactory.ts` | 09 |
| LOOP-08 | Loop ↔ graph composition | **`MISSING`** | blocked by GRF-03 | — | 09 |

## §11. Terminal / PTY

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| TERM-01 | Process spawn + stdio capture | `IMPLEMENTED_AND_VERIFIED` | `L5` | `terminal/TerminalSessionManager.ts` | done |
| TERM-02 | `node-pty` backend | `IMPLEMENTED_UNVERIFIED` | `L3` — `NodePtyBackend.test` | `core/pty/NodePtyBackend.ts` | 06 |
| TERM-03 | Multi-terminal projection | `IMPLEMENTED_UNVERIFIED` | `L3` — `MultiTerminalProjection.test` | `core/pty/*` | 06 |
| TERM-04 | Interactive input to running agent | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L2` — `write()` used for prompt; no user-interactive keystroke forwarding observed | — | **06** |
| TERM-05 | Session persistence / reattach | **`MISSING`** | in-memory only; `PtySessionStore` persists metadata, not processes | — | **06** |
| TERM-06 | Duplicated terminal infrastructure | **`CONFLICTING`** | 4 stacks (A7) | — | **06** |
| TERM-07 | Herdr integration | **`MISSING`** | `grep -ri herdr` → **0** | — | **06** |

## §12. Intelligence providers

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| INTEL-01 | Jev deterministic provider | `IMPLEMENTED_AND_VERIFIED` | `L6` — decisions produced with no API key | `DeterministicJevProvider.ts` | done |
| INTEL-02 | Jev HTTP provider | `IMPLEMENTED_UNVERIFIED` | `L2+L3` — `JevHttpProvider.test` | `JevHttpProvider.ts` | 04/09 |
| INTEL-03 | Laya process/HTTP adapters | `IMPLEMENTED_UNVERIFIED` | `L2+L3` | `LayaProcessAdapter.ts`, `LayaHttpDecisionAdapter.ts` | 09 |
| INTEL-04 | **Default planner produces tasks** | **`BROKEN`** | `L6` — `FallbackLayaAdapter` → 0 proposals | `providers/FallbackLayaAdapter.ts` | **01** |
| INTEL-05 | Fusion engine / calibration / validator | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3` — `FusionIntegration`, `DecisionValidator`, `LayaTypedDecisionProvider` tests | `core/intelligence/*` | 09 |
| INTEL-06 | Intelligence optionality (no Jev/Laya needed for direct execution) | `IMPLEMENTED_AND_VERIFIED` | `L5` — `agents run` needs no intelligence | — | done |
| INTEL-07 | Provider failure handling / retry / budget | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L2` — `maxRetries`, `maxCostUsd`, backoff | `JevHttpProvider.ts` | 09 |

## §13. Workspace / Git / verification

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| WKS-01 | Staging workspace + change collection | `IMPLEMENTED_UNVERIFIED` | `L2` | `workspace/StagingWorkspace.ts`, `changes/ChangeCollector.ts` | 07 |
| WKS-02 | Change validation pipeline | `IMPLEMENTED_UNVERIFIED` | `L2` | `validation/ChangeValidationPipeline.ts` | 07 |
| WKS-03 | Diff application | `IMPLEMENTED_UNVERIFIED` | `L2` | `changes/DiffApplier.ts` | 07 |
| WKS-04 | Git worktree allocation | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3+L4` real temp repos | `GitWorkspaceCoordinator.ts` | 07 |
| WKS-05 | Commit evidence / integration plan | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L3` | same | 07 |
| WKS-06 | Rollback | `IMPLEMENTED_UNVERIFIED` | `L2` | — | 07 |
| WKS-07 | Independent verification of outcomes | **`PARTIALLY_IMPLEMENTED`** | `core/verification` exists; **not** wired to accept/reject a harness result | — | **02/05** |
| WKS-08 | Evidence graph | `IMPLEMENTED_UNVERIFIED` | `L2` | `core/differentiation` | 05 |

## §14. Security

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| SEC-01 | Leak detector / path validation | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L6` — `doctor` reports ✅ for both | `core/security/*` | 11 |
| SEC-02 | Credential redaction | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L2` — auth inspection is secret-free by design | `AuthenticationManager.ts` | 11 |
| SEC-03 | Agent env sanitisation | `IMPLEMENTED_UNVERIFIED` | `L3` — `AgentEnv.test` | `security/AgentEnv.ts` | 11 |
| SEC-04 | Permissions / approval enforcement in execution | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L2` | `core/permissions.ts`, `core/approvals` | 11 |
| SEC-05 | Prompt-injection boundary | **`MISSING`** | no test, no boundary contract | — | **11** |
| SEC-06 | Sandbox | `PARTIALLY_IMPLEMENTED` | `core/sandbox` present, unverified | — | 11 |
| SEC-07 | Windows command-injection exposure | **`BROKEN`** | via `cross-spawn` advisory (B7.5) | — | **11** |

## §15. Product experience

| ID | Capability | Status | Evidence | Refs | Phase |
|---|---|---|---|---|---|
| UX-01 | First-run welcome / setup wizard | `IMPLEMENTED_PARTIALLY_VERIFIED` | `L6` — commands exist | `commands/{welcome,setup,init}.ts` | 10 |
| UX-02 | Harness selection UI | `PARTIALLY_IMPLEMENTED` | TUI agents view | `tui/services/agentDetection.ts` | 10 |
| UX-03 | Resource visibility | **`MISSING`** | nothing to show | — | 10 |
| UX-04 | Parallel execution visibility | `PARTIALLY_IMPLEMENTED` | TUI fleet/graph screens project data that the runtime never produces | `tui/state/fleet-projections.ts` | 10 |
| UX-05 | Graph editing | **`MISSING`** | — | — | 10 |
| UX-06 | Loop management | `PARTIALLY_IMPLEMENTED` | `loop status/events/verify` CLI; no authoring | `commands/loop.ts` | 10 |
| UX-07 | History / evidence views | `PARTIALLY_IMPLEMENTED` | `mission history`, `history`, `decisions`, `cost` | `commands/{history,decisions,cost}.ts` | 10 |
| UX-08 | Actionable errors | `PARTIALLY_IMPLEMENTED` | B7.4 raw stack trace | — | 10 |
| UX-09 | Documentation accuracy | **`BROKEN`** | README claims `npm install -g` yields this code (it yields 1.8.3); `EAMILOS_COMMAND_AUDIT.md` claims 27/27 working on a different OS/Node/version | `README.md` | 10 |

---

## Aggregate counts

| Status | Count |
|---|---|
`IMPLEMENTED_AND_VERIFIED` | 17
`IMPLEMENTED_PARTIALLY_VERIFIED` | 28
`IMPLEMENTED_UNVERIFIED` | 25
`PARTIALLY_IMPLEMENTED` | 18
`MISSING` | 19
`BROKEN` | 9
`CONFLICTING` | 6
`DOCUMENTED_ONLY` | 0
`BLOCKED` | 0

**The distribution is the finding.** EamilOS is overwhelmingly *written* and overwhelmingly
*unverified*. 25 `UNVERIFIED` + 18 `PARTIALLY_IMPLEMENTED` = 43 capabilities that exist as code and
have never been proven to work together. Only 17 are verified, and 9 are actively broken.

## The three findings that matter most

1. **MIS-03 / INTEL-04 — `mission run` executes nothing.** The flagship command reports success while
   performing zero work. Everything in Phases 05–09 depends on fixing this seam.
2. **RES-01…RES-11 — the free-tier resource engine does not exist.** Directive §G is the
   differentiating premise of the product and is currently 4 optional booleans and a USD counter.
3. **GRF-03…GRF-08 — user-authored graph engineering does not exist.** Directive §J is 0 % built.

None of these are reasons to rewrite. In each case the required *seam already exists in well-typed
code*; the work is to fill it, prove it, and then stop calling unproven things done.

---

## Phase 04 update (2026-12-10) — §G resource intelligence

**RES-01…RES-11, the free-tier resource engine, now exists in implementation.**

| Capability | Before Phase 04 | After Phase 04 | Verified against a real provider |
|---|---|---|---|
| Resource identity (harness/provider/account/model/pool) | absent | branded types + registry | n/a |
| Observation and quota model | 4 optional booleans + a USD counter | observation store with unknown as a first-class value | **no** |
| Availability state | one enum, 8 values | six orthogonal axes + transitions | **no** |
| Free Only | **did not exist** | implemented, rejects unknown billing | **no** |
| Subscription Included | absent | implemented | **no** |
| Local Only | absent | implemented | **no** |
| Budget Controlled | a USD counter | implemented with stated limitations | **no** |
| Best Available | implicit | implemented | **no** |
| Manual | absent | implemented, cannot bypass policy | **no** |
| Eligibility filtering | `CandidateSelector` only | three-stage filter with machine-readable reasons | **no** |
| Deterministic ranking | capability score only | lexicographic total order, no external model | **no** |
| Shared pools and reservations | absent | ledger with TTL and reconciliation | **no** |
| Safe fallback | retry-class table | §D.3 park rule + billing-class pinning | **no** |
| Reset-aware waiting | absent | probe-before-trust | **no** |
| User controls | absent | 4 CLI commands | **no** |

**Catalog position unchanged and must never be combined:** 35 catalog · 3 dedicated adapters ·
6 documentation-verified · 6 selectable · 23 `CATALOG_ONLY` · 3 `UNSUPPORTED` · 1 `BLOCKED` ·
6 controlled-process-verified (synthetic) · **0 real-harness-verified**.

**The resource layer is the first part of §G that exists in code rather than in a plan.** It has never
seen a real provider. That sentence belongs in the same paragraph as the achievement, not in a
footnote.
