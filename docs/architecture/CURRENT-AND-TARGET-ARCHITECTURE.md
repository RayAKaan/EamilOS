# CURRENT AND TARGET ARCHITECTURE

**Directive:** EAMILOS-MD-000
**Status:** Phase 00 reconciliation
**Baseline commit:** `8abf4da9ff8189189223042e937564fc66f7ae62`
**Currency:** 2026-12-10

This document records **what the repository actually contains** (Current-State), traces the
**real execution flows** with source references, names the **responsibility conflicts**, and then
states the **target responsibility model** from Directive §E mapped onto the *existing* modules.

It is a reconciliation document, not a redesign. The directive is explicit (§E.1): one authoritative
architecture, reuse existing modules, do not create a package per layer.

---

## PART 1 — CURRENT STATE

### C1. Physical shape

```
packages/cli/
├── bin/eamilos                 # node dist/index.js
├── src/
│   ├── index.ts                # commander program
│   ├── commands/               # 31 files, 34 top-level commands
│   ├── detection/              # environment/provider detection
│   ├── core/                   # ~70 subsystems
│   ├── multi-agent/            # 7 adapters + orchestrator + graph
│   ├── terminal/               # 5 files — "AdaptiveMultiplexer" etc.
│   └── tui/                    # full-screen Elm-style UI, ~90 files
└── dist/                       # tsc output + eamilos-ui.js bundle
```

`core/` is the centre of gravity. The following directories each hold a *complete* subsystem:

`mission`, `mission-control`, `mission-interface`, `distributed`, `distributed-mission`,
`execution`, `agents` (+ `agents/universal`, `agents/adapters`), `loop`, `cognitive-graph`,
`intelligence` (+ `intelligence/providers`), `coordination`, `scheduler`, `swarm`,
`collaboration`, `pty`, `terminal`, `workspace`, `validation`, `verification`, `git`, `changes`,
`approvals`, `control`, `policy`, `security`, `sandbox`, `events`, `fabric`, `comms` (+ `a2a`,
`ground`), `del`, `runtime`, `session`, `model-router`, `providers`, `llm`, `learning`,
`memory`, `skills`, `plugins`, `sdk`, `acp`, `mcp`, `web`, `webhook`, `diagnostics`, `errors`,
`features`, `differentiation`, `identity`, `schemas`, `tools`, `utils`, `config`, `cli`, `agent`,
`planning`, `prompts`, `parser`, `parsers`, `models`, `reliability`.

**Observation.** There is more than one complete implementation of *at least six* architectural
concerns:

| Concern | Implementations present |
|---|---|
| Execution runtime | `core/runtime` (`RuntimeController`, `EamilOSRuntimeKernel`, `AutonomousRuntime`), `core/execution` (`HarnessScheduler`, `ParallelExecutor`, `ExecutionSupervisor`), `core/distributed-mission` (`DistributedMissionCoordinator`), `core/session` (`SessionOrchestrator`) |
| Agent registry | `core/agents/AgentRegistry`, `core/agents/universal/UniversalAgentRegistry`, `core/execution/HarnessRegistry`, `multi-agent/agents/*` |
| Mission authority | `core/mission` (`MissionEngine`), `core/mission-control` (`MissionControlPlane`), `core/mission-interface` (`MissionControl`), `core/distributed-mission` (`DistributedMissionAuthority`) |
| Scheduler | `core/scheduler`, `core/execution/HarnessScheduler`, `core/distributed-mission/DistributedTaskScheduler`, `core/agents/universal/UniversalAgentScheduler`, `core/coordination` |
| Terminal / PTY | `core/pty` (7 modules), `core/terminal`, `terminal/` (AdaptiveMultiplexer, multiplexer, TerminalSessionManager, ConstraintEnforcer), `tui/terminal` |
| Intelligence | `core/intelligence` (52 files), `core/llm`, `core/model-router`, `core/providers`, `core/learning` |

This is the "multiple potentially overlapping execution paths" concern from Directive §C.3.
**Verified present.** It is not cosmetic: `MissionControl` (the class the CLI actually calls) is a
*different class* from `MissionControlPlane` and from `MissionEngine`, and none of them is the
`RuntimeController`.

---

### C2. The class-name collision problem (must be fixed in Phase 02)

Three unrelated classes are named `MissionControl`:

| File | Class | Role |
|---|---|---|
| `core/mission-interface/MissionControl.ts` | `MissionControl` | **What `eamilos mission *` uses.** Owns policy, approvals, loop, report. |
| `core/mission-control/MissionControl.ts` | `MissionControlPlane` | Admission control + SQLite/in-memory mission registry. |
| `core/mission/MissionEngine.ts` | `MissionEngine` | Mission + task-graph state; the closest thing to a state owner. |

Any agent or reader who greps `MissionControl` gets the wrong one two times in three. Renaming is a
cheap, high-value Phase 02 work package.

---

### C3. Actual execution flows (traced)

Each flow records: entry point → validation/policy → state owner → mechanism → persistence →
events → recovery → what the user sees.

#### F1. CLI invocation → harness execution (`agents run`)

| Step | Evidence |
|---|---|
| Entry | `src/commands/agents.ts:101` `command.command('run <agentId> <prompt...>')` |
| Registry | `getUniversalAgentPlatform()` → `UniversalAgentRegistry` (35 definitions) |
| Validation | `AuthenticationManager.inspect()` (env var / config-file existence) + install/version probe |
| Gate | `UniversalAgentScheduler.execute()` throws `Agent <id> is not ready: …` if `health.ready === false` |
| Mechanism | `UniversalAgentRegistry.createRuntime()` → `AgentRuntime` → `getTerminalSessionManager().createSession()` → `child_process.spawn(command, args, {stdio:['pipe','pipe','pipe']})` |
| Prompt delivery | `createLaunchContract()` → `argv` if `runArgs` defined, else `interactive-stdin` (`stdin.write(prompt+'\n')`) |
| Streaming | `onOutput` → `process.stdout.write` (CLI) / TUI event bus |
| State | `.eamilos/executions.json` via `ExecutionStore.upsert` |
| Result | `AgentResponse{success, content, fileChanges, rawOutput, error, errorType}` |
| **Verified** | **YES** — B7.3 |
| Gaps | Concurrency cap `maxPerAgent ?? 2`; recovery = `AgentRecoveryCoordinator` (bounded); **no mission, no task, no checkpoint, no validation, no Git** |

**This is the only verified working end-to-end execution path.**

#### F2. CLI invocation → mission execution (`mission run`) — **BROKEN**

| Step | Evidence |
|---|---|
| Entry | `src/commands/mission.ts:81` |
| State owner | `core/mission-interface/MissionControl` → `MissionEngine` (`.eamilos/missions/<id>.json`) |
| Policy | `MissionPolicyStore` (`.eamilos/mission-policies/<id>.json`), `ApprovalStore` |
| Loop | `createAutonomousLoopRuntime()` → `AutonomousLoopEngine` (`.eamilos/loops/<id>.json` + `.events.jsonl`) |
| Decision | `IntelligenceRuntime.evaluate()` → `DeterministicJevProvider` (no API key) |
| Apply | `DecisionApplier.apply()` → `plan()` → `LayaPlanningEngine` → `LayaModelAdapter` |
| **Break** | Default adapter is `FallbackLayaAdapter`, which emits **0 task proposals** |
| Effect | `DECOMPOSE` yields no tasks → `progress.totalTasks` stays 0 → stagnation counter hits 10 → `ESCALATED` |
| Executions | **0** |
| **Verified** | **YES, FAILING** — B7.2 |
| Downstream (unreachable in default config) | `HarnessScheduler.execute()` (`core/execution/HarnessScheduler.ts:47`) *is* wired to `HarnessRegistry` + `CandidateSelector` + `ExecutionStore` + `FailurePolicy`. The machinery exists; the input never arrives. |

> **This is the central architectural finding of Phase 00.** EamilOS has a working harness executor and
> a working mission state machine, and the *dependency-injection seam between them is occupied by a
> null planner*. The product is one seam away from doing real work.

#### F3. TUI prompt → execution

| Step | Evidence |
|---|---|
| Entry | `tui/app.ts` → prompt queue → `runSession()` |
| Mechanism | `tui/services/sessionBridge.ts` → `core/session/SessionOrchestrator` |
| Agent layer | `core/agents/AgentRegistry` + `AgentFactory` (the **legacy** 7-agent layer, *not* `UniversalAgentRegistry`) |
| Routing | `core/routing/AgentRouter.routeTask()` with `single`/`single-fallback`/`fallback`/`swarm`/`manual` |
| Workspace | `StagingWorkspace`, `ChangeCollector`, `ChangeValidationPipeline`, `DiffApplier` |
| **Divergence** | TUI path uses `SessionOrchestrator`; CLI mission path uses `AutonomousLoopEngine`. **They share no runtime.** |
| Second divergence | `tui/runtime/standalone.ts` `StandaloneMissionRuntimeConnection.dispatch()` returns `{accepted:false, message:'No production runtime adapter is attached'}` |
| **Verified** | TUI renders (E-16). TUI→mission-runtime connection: **ABSENT** by construction. |

#### F4. Harness discovery → readiness

`UniversalAgentRegistry.list()` → per-agent `AgentDoctor`/`AuthenticationManager`/install probe →
`health()` → `not ready` gate. Verified E-08/E-09. Coarse inference problem documented in B7.4.

#### F5. Task creation → scheduling → process

Exists only inside `HarnessScheduler.execute(missionId, taskId)` and requires a task to already be
`READY`/`RECOVERABLE` in `MissionEngine`. Candidate selection: `CandidateSelector.rank()` →
capability alias match → `compatible` sort → score. **No resource, quota, cost or billing filter.**

#### F6. Cancellation → real process termination

Three answers exist:
- `HarnessScheduler` → `registry.get(id).cancel(executionId)` → adapter → `TerminalSessionManager.stopSession()` → `stdin.write('\x03')` then `SIGKILL` after **3 s hard-coded**.
- `tui/services/sessionBridge.ts` → `AbortController` shared module-level `activeController`.
- `RuntimeController.stop()` → state transition only; **does not touch any process**.

**Verified concern from §C.3 stands: cancellation can update interface state without terminating
execution**, because `RuntimeController.stop()` (the state machine that the "runtime status" view
would report) has no process handle. Phase 02 must make process ownership explicit and singular.

#### F7. Quota exhaustion → fallback

`HarnessExecutionResult.status` includes `QUOTA_EXHAUSTED`; `FailurePolicy.ts` maps failures to
retry/reassign decisions; `RuntimeController` transitions to `RECOVERING`. **But there is no quota
*observation*** anywhere: no usage accounting, no reset tracking, no free-tier classification.
`HarnessAvailability.quotaAvailable` is an optional boolean with no producer. See the harness register.

#### F8. Everything else (graph, loop, distributed, Herdr, graphs-as-workflows)

- **Loop**: real implementation (`AutonomousLoopEngine`, 7 stages, event hash chain, `LoopStateStore`), tested (2 test files). Blocked by F2's planner seam.
- **Cognitive graph**: real (`CognitiveGraph`, `GraphValidator`, `GraphMutationEngine`, `GraphReplay`, `SelfModifyingGraphEngine`, event log, diff). This is a **mission/history graph**, *not* a user-authored workflow engine.
- **User-authored workflow graphs** (Directive §J, "n8n for harnesses"): **MISSING.** `grep -rln "Workflow" src/` → 0 hits. `commands/graph.ts` exposes no subcommands. There is no workflow schema, no node/edge workflow contract, no editor, no import/export.
- **Distributed**: substantial (`DistributedMissionAuthority`, ledger, replicator, state store, coordinator, `GitWorkspaceCoordinator`, leases/fencing in `mission/LeaseManager`) with 5 test files. Wired into `commands/worker.ts` + `commands/connect.ts`.
- **Herdr**: **0 occurrences** of `herdr` in the entire repository. Not started.

---

### C4. Responsibility conflicts (the actual governance problem)

| ID | Conflict | Consequence |
|---|---|---|
| **A1** | Four mission authorities (`MissionEngine`, `MissionControl`, `MissionControlPlane`, `DistributedMissionAuthority`) | No single answer to "what is mission state?" |
| **A2** | Four execution paths (universal agent runtime, `HarnessScheduler`, `SessionOrchestrator`, `RuntimeController`) | Different cancellation, retry, persistence and validation semantics per path |
| **A3** | Three agent registries + 7 legacy adapters + 35 universal definitions | Catalog ≠ integration; readiness and capability answers differ per layer |
| **A4** | CLI and TUI consume different runtimes | §C.3 "CLI and TUI behaviour divergence" — **verified** |
| **A5** | `RuntimeController` owns state, not processes | Cancellation cannot be guaranteed from the authoritative state machine |
| **A6** | `SessionOrchestrator` embeds a hard-coded system prompt (`[EamilOS 1.6.0 — Unified Autonomous Agent Kernel]`) requiring JSON `{summary, files}` output | Provider-agnostic *and* version-stale: a Claude Code or Gemini session is instructed to answer in EamilOS's own JSON dialect. Real harnesses with their own TUI/edit tools will not comply. |
| **A7** | Two `TerminalSessionManager` classes (`core/terminal`, `terminal/`) + `core/pty` + `terminal/AdaptiveMultiplexer` | §C.3 "duplicated terminal infrastructure" — **verified** |
| **A8** | Catalog `integrationStatus` (`production`/`supported`/`experimental`) is *declared*, never *verified* | §C.3 "catalog definitions mistaken for verified integrations" — **verified**. 35 entries; 0 verified. |

---

## PART 2 — TARGET STATE

Directive §E requires one logical architecture with the layers below. Here is each layer mapped to
**existing modules to reuse** and the **gap to close**.

```
User interfaces (CLI, TUI)
        ↓
Application / orchestration interfaces
        ↓
Mission · Graph · Loop · Parallel orchestration
        ↓
AUTHORITATIVE EXECUTION RUNTIME          ← the single missing keystone
        ↓
Resource intelligence & execution services   ← largely MISSING
        ↓
Universal harness interface
        ↓
User-installed AI CLI harnesses
   (+ Herdr for interactive sessions)
```

### T1. Interface layer

- **Reuse:** `commands/*` (commander), `tui/*` (Elm-style `update`/`view`).
- **Target:** both consume the *same* runtime facade. The TUI's `MissionRuntimeConnection` interface
  (`tui/architecture/contracts.ts`) is a good contract — it is currently satisfied by a stub. Implement
  a real `MissionRuntimeConnection` backed by the runtime below; delete `standalone.ts`
  *after* parity (Directive T.1.1: preserve before replacing).
- **Delete nothing in Phase 00.**

### T2. Orchestration layer

- **Reuse:** `MissionEngine` + `TaskGraph` + `CoordinationEngine` + `AutonomousLoopEngine` + `HarnessScheduler` + `ParallelExecutor` + `CognitiveGraph` (as history) + `DistributedMissionAuthority` (as optional scale-out).
- **Consolidate:** `mission-interface/MissionControl` becomes the *only* public orchestration facade;
  `mission-control/MissionControlPlane` is folded into `MissionEngine` admission control. Record in
  the decision register.

### T3. Authoritative execution runtime (the keystone)

Today: four partial owners, none authoritative. Target: **one** execution lifecycle owner that:

- owns process handles (and thus *can* cancel, pause, resume, timeout),
- owns attempt identity and state transitions,
- owns persistence boundary (events + checkpoints),
- accepts results only through validation,
- is the *only* thing allowed to say a task completed.

- **Reuse:** `core/execution/{ExecutionStore,ExecutionSupervisor,ExecutionStore,FailurePolicy}`,
  `core/runtime/{RuntimeStateStore,RuntimeEventLog,MissionEventStore,RuntimeController}`,
  `core/execution/HarnessAdapter` contract.
- **Decision needed (founder):** whether `RuntimeController`'s state machine absorbs
  `HarnessScheduler`'s attempt loop, or `HarnessScheduler` absorbs `RuntimeController`'s state
  machine. Phase 00 recommends the former (the state machine is already `EVENT → EXECUTING →
  VALIDATING → COMPLETED` and matches §E.4) but does not decide it.

### T4. Resource intelligence & free-tier engine — **largely MISSING**

Present today: `HarnessAvailability.quotaAvailable?: boolean`, `HarnessStatus` enum containing
`QUOTA_EXHAUSTED`/`COOLDOWN`, `FailurePolicy` recovery mapping, `BudgetGuard`/`budget.ts` (USD
arithmetic), `control/ControlManager.limitCost`.

**Absent:** resource identity, provider↔quota-pool graph, billing classification (`free` /
`subscription-included` / `metered` / `local` / `unknown`), usage observation, reset observation,
Free-Only policy enforcement, capability+resource ranking, recorded routing rationale.

**Net:** Phase 04 is a build, not a repair. The **types it must extend already exist** and are the
right seam: `HarnessAvailability`, `HarnessStatus`, `HarnessDescriptor.limits`.

### T5. Universal harness layer

- **Reuse (verified working):** `UniversalAgentRegistry` (35 defs), `AgentRuntime`,
  `AgentLaunchContract`, `TerminalSessionManager` (spawn), `AuthenticationManager`, `AgentDoctor`,
  `ExecutionStore`, `AgentRecoveryCoordinator`, `HarnessAdapter`/`UniversalHarnessAdapter`,
  `OpenDotsHarnessAdapter` (remote), 7 legacy adapters.
- **Fix:** replace inferred auth with provider-authoritative probes (B7.4); make
  `integrationStatus` evidence-derived (A8); add conformance suites (Directive §F.5).
- **Fix:** retire the hard-coded JSON system prompt in `SessionOrchestrator` (A6) in favour of
  per-harness prompt contracts.

### T6. Workspace & verification

- **Reuse:** `core/workspace/StagingWorkspace`, `core/changes/{ChangeCollector,DiffApplier}`,
  `core/validation/ChangeValidationPipeline`, `core/git/`, `distributed-mission/GitWorkspaceCoordinator`,
  `core/verification/`, `core/changesets`.
- **Gap:** these are wired into `SessionOrchestrator` (TUI path) but **not** into `HarnessScheduler`
  (mission path). Unifying the runtime unifies them by construction.

### T7. Intelligence providers

Present: 52-file `core/intelligence`, Jev (HTTP + deterministic + mock), Laya (process, HTTP, fallback,
mock, typed), fusion engine, calibration, 12 deterministic engines.
**Evidence:** no API key configured → deterministic providers → works except the planner seam (F2).

**Target (Directive §E.8):** optional. Basic direct-harness execution must never need Jev or Laya.
**Phase 01 recommendation:** ship a `DeterministicPlanner` that emits a bounded single-task plan from
the mission goal when no Laya is available. This is the smallest change that makes `mission run`
produce a real task and therefore enables every later phase. It must be a *deterministic, policy-
governed* planner — not a fake "AI" that fabricates work.

### T8. Herdr

Not integrated. Defined in `HERDR-INTEGRATION-ASSESSMENT.md`. Herdr supplies terminals; it must never
become mission-state authority. Headless execution must remain possible.

---

## PART 3 — STATE OWNERSHIP MAP (target)

| State | Sole owner | Storage | Consumers |
|---|---|---|---|
| Mission + task graph | `MissionEngine` | `.eamilos/missions/<id>.json` | control facade, TUI, CLI |
| Execution attempt + process | **Execution runtime (T3)** | `.eamilos/executions.json` + event log | scheduler, TUI, approvals |
| Runtime/lifecycle snapshot | `RuntimeStateStore` | `.eamilos/runtime/<id>` | TUI, `runtime status` |
| Events (tamper-evident) | `MissionEventStore` / `LoopEventLog` / `RuntimeEventLog` | `.jsonl` hash chains | replay, recovery, audit |
| Checkpoint | execution runtime | `.eamilos/checkpoints/` | cross-harness continuation |
| Resource/quota observations | **Resource engine (T4)** | new `.eamilos/resources/` | router, UI |
| Harness readiness | `UniversalAgentRegistry.health()` | derived, cached | router, UI |
| Approvals | `ApprovalStore` | `.eamilos/approvals/` | runtime gate |
| Git workspace | `GitWorkspaceCoordinator` | worktrees + refs | integration |
| Terminal session (interactive) | Herdr (Phase 06) / PTY (today) | external | runtime observes only |

**Rule to enforce from Phase 02:** a UI component may *display* only states it read from these owners.
`tui/update.ts` may never fabricate `completed`.

---

## PART 4 — WHAT PHASE 00 DELIBERATELY DID NOT DO

- Did not delete, rename, merge or refactor any module.
- Did not change `SessionOrchestrator`'s prompt, the `MissionControl` naming, or the Laya seam —
  each is a recorded finding with an owning phase.
- Did not attempt Herdr integration.
- Did not add a dependency, a package, or a layer.
- Did not touch the founder's working copy, branches, or remote.

Every conflict above is now a named, located, phase-assigned item instead of an unknown.
