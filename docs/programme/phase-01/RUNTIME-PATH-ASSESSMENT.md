# Phase 01 — Runtime Path Assessment

**Directive:** EAMILOS-MD-001 — CP-07 inputs, CP-09, and the Phase 02 handoff (runtime path map,
state-ownership map, duplicate execution paths, lifecycle defect register).
**Scope note:** this is an **inventory and a defect record**, not a consolidation. MD-001 forbids
creating or retiring execution paths in Phase 01 to shortcut the phase; every finding here is
addressed in Phase 02.

---

## 1. Why this document exists

CP-06 and CP-09 both surfaced the same structural fact from different directions: the same
responsibility is implemented more than once, and the copies **diverge in behaviour**. That is not
cosmetic duplication. In two of the three cases below, repairing one copy left a live defect in
another, or would have.

So this document records where execution and discovery authority actually lives, what differs
between the copies, and which defects each copy has. It deliberately stops at the boundary of
Phase 01.

---

## 2. Runtime path map

Two discovery/execution families exist. They are **not** equivalent, and neither is a wrapper
around the other.

### Family A — Universal agent platform (`core/agents/universal/`)

| Component | Responsibility | Reached from |
|---|---|---|
| `UniversalAgentRegistry` | 35-entry catalog, detection, health | `agents list`, `agents doctor`, `HarnessRegistry`, `UniversalHarnessAdapter`, `SessionOrchestrator` |
| `AgentDoctor` | deep health checks, version/help probes | `agents doctor --deep`, `UniversalAgentPlatform` |
| `AgentRuntime` | starts a session, delegates process control to `TerminalSessionManager` | `UniversalAgentPlatform`, `UniversalAgentScheduler` |
| `UniversalAgentScheduler` | queueing and `stop(executionId)` | platform entry points |
| `InstallationVerifier`, `AgentInstaller` | install + post-install verification | install flows |
| `UniversalHarnessAdapter` | `HarnessAdapter` seam into execution | `HarnessRegistry`, `ExecutionSupervisor` |

### Family B — Legacy agent registry (`core/agents/AgentRegistry.ts`)

| Component | Responsibility | Reached from |
|---|---|---|
| `AgentRegistry` | a *second* detection list with its own `npx --no-install` fallbacks | `AgentFactory`, `SessionOrchestrator` |
| `AgentFactory` | constructs agents from the legacy registry | `SessionOrchestrator` |

**Measured reachability (this phase).** Family B is **not reachable from the fleet commands**:
`agents list` / `agents doctor` use Family A exclusively. Family B remains reachable through
`SessionOrchestrator` → `AgentFactory`. Family B therefore cannot be judged dead, and it cannot be
silently edited either — both would be out of scope.

### Process control — the actual seam

Both families converge on **`TerminalSessionManager`** (`core/terminal/`), and that convergence is
where the lifecycle defects were. `AgentRuntime.stop()` and the failure path both call
`stopSession()`, so **every** universal-agent execution inherits that implementation.

There are also **direct** spawn sites outside that seam — `core/mcp/MCPRuntime.ts`,
`core/terminal/TerminalRuntime.ts`, `core/del/drivers-cli.ts`,
`core/intelligence/LayaProcessAdapter.ts`, `core/pty/NodePtyBackend.ts` — each doing its own process
management. These are not on the Phase 01 path and were not touched.

---

## 3. Duplicate execution paths (Phase 02 input)

| # | Concern | Implementations | Why it matters | Phase 01 action |
|---|---|---|---|---|
| D-1 | Harness **detection** | `UniversalAgentRegistry.detectOne`, `InstallationVerifier.probe`, `AgentDoctor.probe`, `AgentRegistry.runCommandCandidates` | Four probes, four behaviours. DEF-005 was live in **all four**; only three were reachable, and the fourth still holds `npx --no-install` fallbacks | Probes unified onto `probeProcess`; **no registry was merged** |
| D-2 | **Execution lifecycle authority** | `RuntimeController`, `HarnessScheduler`, `SessionOrchestrator`, `UniversalAgentScheduler` | Four components claim lifecycle authority (Phase 00 finding, unchanged) | Untouched — Phase 02 (D-01) |
| D-3 | **Process termination** | `TerminalSessionManager.stopSession`, `MCPRuntime`, `TerminalRuntime`, `LayaProcessAdapter`, `NodePtyBackend` | Only `TerminalSessionManager` was repaired; the others may carry DEF-013's shape | Only the Phase 01 path repaired. **Not audited, not claimed clean** |
| D-4 | **Workspace/staging** | `Workspace.writeArtifact`, `StagingWorkspace`, `ChangeCollector`/`DiffApplier` | `writeArtifact` validates paths; `StagingWorkspace` copies with `cpSync` and swallows errors | Containment fixed in `PathValidator`, which `writeArtifact` uses. **`StagingWorkspace` was not audited** |

### The `npx` question, settled for this phase

`AgentRegistry` falls back to `npx --no-install opencode-ai ...` per agent. This was the prime
suspect for the CP-06 hang and it was **not** the cause — the hang reproduced with a plain fixture
shell script and no `npx` involved. It remains a real characteristic of Family B (network-dependent,
per-agent spawn) and is recorded for Phase 02 rather than removed. Removing a runtime path requires
demonstrated parity, which this phase did not establish.

---

## 4. State-ownership map (Phase 02 input)

| State | Owner today | Conflict |
|---|---|---|
| Session events | `EventSourcedSession` → `.eamilos/session-events` (**repo-local by default**) | Default root is `process.cwd()`; this is the root cause of DEF-004 and the mechanism behind DEF-011 |
| Terminal sessions | `TerminalSessionManager` (module-level singleton via `getTerminalSessionManager()`) | Global singleton; "stopped" state is per-instance and not persisted |
| Agent execution records | `ExecutionStore` | Parallel to mission store |
| Missions / checkpoints | `missionStore` | Written by `UniversalHarnessAdapter.checkpoint` |
| Workspace artifact writes | `Workspace` + `PathValidator` | `StagingWorkspace` copies independently |
| Approval state | approval sqlite files (observed written to `/tmp` during tests) | Not owned by any single component |

**The one to carry forward:** no component owns "where state lives". Several default to
`process.cwd()`, which is why the test suite writes into the repository (DEF-011) and why
`ComposableRuntime` was non-hermetic (DEF-004). Both are symptoms of the same missing decision.

---

## 5. Lifecycle defect register (U.1–U.5 inputs)

### U.1 — Every stop path invents its own semantics

`TerminalSessionManager.stopSession` now escalates SIGINT → SIGTERM → SIGKILL over the process
group. The other four spawn sites have their own `kill()` calls, none audited. **Unknown:** whether
they escalate, whether they signal the tree, whether they wait.

### U.2 — No component owns "the process is gone"

`AgentRuntime.stop()` marks `session.status = 'stopped'` after `stopSession()` returns, and
`stopSession` no longer throws — so a failed termination is indistinguishable from a clean one at
every layer above it. This is exactly the "agent claimed completion ≠ verified" problem (K.7) applied
to shutdown. **Not repaired**: fixing it means deciding what `stop` returns, which is a lifecycle
contract and therefore Phase 02.

### U.3 — Cancellation is fire-and-forget

`UniversalHarnessAdapter.cancel()` does
`find(session => item.id === executionId || item.status === 'running')` — the second clause makes it
cancel **an arbitrary running session** when the id does not match. **Observed by reading, not
exercised**; it is only reachable during a live execution, which CP-07's deferral prevents. Recorded
as a **suspected P1**, explicitly not confirmed.

### U.4 — Shutdown is not observable

No stop emits a durable record that distinguishes "exited 0", "killed after escalation" and
"kill failed". Evidence of a clean shutdown therefore cannot be produced from the system itself —
which is why §6 of this document is a manual observation rather than a log excerpt.

### U.5 — Grandchild processes were structurally possible

Any harness that wrappers itself (shell script, `npx`, a launcher) could leave a survivor holding the
pipelines. Fixed for `TerminalSessionManager` and the probes; **not** fixed for the four other spawn
sites, and not verifiable for real harnesses until CP-07's deferred validation runs.

---

## 6. What was actually proven in Phase 01

| Claim | Evidence | Limit |
|---|---|---|
| Discovery is bounded and leaves no process | `agents list`/`doctor` 3.4 s with a hostile `PATH`, no survivors; 4 regression tests | Sequential; bound is one 3 s probe per blocking harness |
| Workspace containment follows symlinks | 8 tests incl. end-to-end write; 4 fail pre-repair | Path containment only, **not** a sandbox |
| Session stop is prompt, escalating, complete | 4 tests; 3 fail pre-repair; A 1.5 s / B 1 ms / C 1 ms + grandchild gone / D 3.0 s via SIGKILL | POSIX only; Windows tree kill unverified |
| The above hold in the installed package | Re-verified against `eamilos-cli-1.9.0.tgz` installed outside the source tree | One platform, one architecture |

## 7. What Phase 01 explicitly does not claim

- That execution is safe in general. Only that three specific mechanisms on the Phase 01 path now
  behave correctly under the tests shown.
- That any harness's own sandboxing was verified. It was not — and no filesystem sandboxing is
  claimed that the system does not enforce (MD-001 L.3).
- That the other four process-spawn sites are clean. They were **not audited**.
- That a real harness survives, or is correctly terminated by, any of this. CP-07 is deferred; the
  founder's real-environment validation is what closes it.
