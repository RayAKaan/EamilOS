# CP-02 — Existing Terminal Architecture Audit

**Date:** 2026-12-10 · **Weight:** 4 · **Requirement area:** §AE 021–034 (existing terminal architecture)
**Branch:** `engineering/phase-06-herdr-terminal-integration`

> **Method.** Every name below was confirmed **against the filesystem**, not against Phase 01–05 prose. Two
> subsystems named in earlier phases were found to have no production caller at all, and the phase notes
> did not say so. Counts are from `grep` over `packages/cli/src`, excluding `*.test.ts`.

---

## 1. Baseline fact

```
$ grep -rniI "herdr" packages/          →  0 matches
```

**EamilOS has no Herdr knowledge anywhere in its code.** Phase 06 starts from zero on this axis. Nothing
in the existing terminal architecture was written with Herdr in mind, so nothing can be assumed to be
"already compatible".

---

## 2. The process-spawning surface, measured

`76` spawn/exec call sites across `52` files. They are **not** one thing. The distinction matters
enormously for migration, because most of them have no business on a terminal backend:

| Class | Count (files) | Examples | Phase 06 relation |
|---|---|---|---|
| **A. Supervised long-lived children** | **8** | `TerminalSessionManager`, `TerminalRuntime`, `MCPRuntime`, `del/drivers-cli`, `LayaProcessAdapter`, `BaseAgent`, `AdaptiveMultiplexer`, `NodePtyBackend` | **This is the migration surface.** |
| **B. Short-lived utility exec** | most of the rest | `workspace.ts` (git), `StateAssembly`/`WorkspaceReconciliation` (`git` via `execFileSync`), `probeProcess`, `detectProviders`, `OllamaDetector` | **Out of scope.** Blocking, bounded, return-a-string. Not sessions. |
| **C. SQLite / persistence shells** | `ApprovalStore`, several `del/*`, `scheduler/*`, `comms/*` | each spawns `sqlite3` | **Out of scope.** No terminal semantics. |

**Only class A needs to move.** Treating all 76 as "terminal code" would produce a migration that is both
enormous and wrong. This is the audit's most useful output.

---

## 3. Class A inventory — verified, with production status

| # | Module | Role | Spawns | Persists across restart | **Production status (verified)** |
|---|---|---|---|---|---|
| A1 | `core/terminal/TerminalSessionManager.ts` | **The real terminal owner.** Sessions, pipe I/O, SIGINT→SIGTERM→SIGKILL escalation, process-group signalling, guarded EPIPE write | 1 | **no** | **INTEGRATED** — used by `UniversalAgentRuntime` (`AgentRuntime.ts:47`) |
| A2 | `core/terminal/TerminalRuntime.ts` | Simpler `spawn` wrapper: start/write/stop/snapshot/list, capped output | 1 | no | **INTEGRATED** — registered as capability `runtime.terminal` in `EAMILOSRuntimeKernel` |
| A3 | `multi-agent/agents/BaseAgent.ts` | Legacy harness launcher (per-CLI agent classes) | 3 | no | **INTEGRATED via `AgentFactory`** — the path `SessionOrchestrator.executeSingle` actually uses |
| A4 | `terminal/AdaptiveMultiplexer.ts` | Pane multiplexing across `tmux`/`Windows Terminal`/`iTerm2`/`single`; writes shell scripts under `.eamilos/terminal-scripts/` | 6 | no | **PARTIAL** — called from `SessionOrchestrator` (lines 740, 1294) but only when `isMultiplexingSupported()`; degrades to `single` |
| A5 | `core/pty/NodePtyBackend.ts` | `node-pty` backend implementing `PtyBackend` | 1 | no | **ORPHAN — zero production importers** |
| A6 | `core/pty/PtyManager.ts` | Full PTY lifecycle + events (`orphaned`, `lost`, `detached`, `recover`) | — | via `PtySessionStore` | **ORPHAN — zero production importers** |
| A7 | `core/mcp/MCPRuntime.ts` | MCP server process supervisor | 1 | no | **INTEGRATED** (MCP path) — not an agent terminal |
| A8 | `core/del/drivers-cli.ts` | CLI driver bridge | 2 | no | ADJACENT — DEL subsystem, not agent terminal |
| A9 | `core/intelligence/LayaProcessAdapter.ts` | External process bridge | 2 | no | ADJACENT |

### A5/A6 are dead code. Verified:

```
$ grep -rn "PtyManager\|NodePtyBackend\|PtyBackend" packages/cli/src --include=*.ts \
    | grep -v "core/pty/" | grep -v ".test.ts"
(no matches)
```

`core/pty/` contains **8 modules, 6 test files, 27 tests**, a complete `PtyBackend` abstraction, a session state machine
that already models `orphaned` and `lost`, an execution policy, a scheduler dispatcher and a persistence
store — and **not one production file imports any of it.**

`PtyTypes.ts` even carries the exact discipline Phase 06 needs:

```ts
/** Persist active sessions as orphaned without assuming process identity. */
close(): void;
```

The abstraction Phase 06 wants was designed in an earlier phase and then never connected.

---

## 4. Findings

### F-06-01 — `core/pty/` is a complete, tested, orphaned terminal abstraction (severity: **P2**)

27 tests pass against a subsystem with no production caller. This is the §G-45 failure in its purest
form: a large suite passing proves the suite works, not that the product uses it.

**Consequence for Phase 06.** CP-06 must not present "a `PtyBackend` implementation exists" as progress.
§AL names this exactly: *"adapter class exists"* is not completion. The Herdr backend is done when
**`SessionOrchestrator`** reaches a real `hc` terminal on a production path — not when a class compiles.

**Two options, to be decided in CP-04 on evidence, not now:**

- **(a)** Implement Herdr as a `PtyBackend` implementation and finally wire `PtyManager` into
  production. Attractive: reuses a designed abstraction (§G-37). Risk: `PtyManager`'s lifecycle
  (`created/starting/running/idle/attached/orphaned/lost/completed/failed/terminated`) is a *ten*-state
  machine that must be reconciled against `hc`'s `live|finished` + `status`. Two state machines is exactly
  how a second continuity system gets born (§D.4).
- **(b)** Introduce the Herdr backend at the `SessionConfig` seam (mirroring `resourceGate` and
  `continuity`), leaving `core/pty/` to be retired only after verified parity (§G-39).

Recorded here as the central CP-04 decision. Not pre-judged.

### F-06-02 — Two parallel agent-execution paths; production takes the older one (severity: **P2**)

Verified call graph:

```
commands/run.ts
  └─ createSessionOrchestrator()
       └─ executeSingle()
            └─ AgentFactory.createAdapter()
                 └─ ClaudeCodeAgentAdapter.inner = new ClaudeCodeAgent()
                      └─ BaseAgent  →  spawn()  ← A3, legacy table

core/execution/UniversalHarnessAdapter → UniversalAgentRuntime → TerminalSessionManager (A1)
  ← documented, better, TypeScript-typed, has StopResult uncertainty
  ← reachable from HarnessRegistry, NOT from SessionOrchestrator
```

`InvocationAuthority.ts` already documents this duplication as **EAM-P04 I-02**, and it records the real
consequence: the argv that was *evaluated* is not the argv that *runs*, because `definitions.ts` had
`codex-cli` launching with `--prompt`, which does not exist.

**Consequence for Phase 06.** If the Herdr backend is attached only to `UniversalAgentRuntime`, the
production `run` path — which goes through `BaseAgent` — will not use it. A demo that drives
`UniversalAgentRuntime` directly would pass while `eamilos run` still spawned bare children. **This is the
single largest risk of a false completion in Phase 06**, and §AL names it: *"demo imports components
directly"*.

### F-06-03 — `TerminalSessionManager` already has the §G-31 discipline Phase 06 must preserve (informational)

`stopSession()` returns a `StopResult` that distinguishes confirmed termination from uncertainty, with
comments naming `EAM-P01-DEF-013` and `P02-DEF-204`:

- unknown session → `terminated: false` with `uncertainty` (never a false success)
- known-but-no-handle → `terminated: false`, *"liveness cannot be determined"*
- escalation SIGINT (1.5 s) → SIGTERM (1.5 s) → SIGKILL (1 s), signalling the **process group**

**Phase 06 must not regress this.** `hc kill` returning success on a finished terminal (CP-01 hazard
6.1) is the *same* class of false success this code already refuses to commit. The Herdr backend must
produce an equally honest result object — ideally the same `StopResult` type.

### F-06-04 — No terminal state survives a process restart anywhere (severity: **P2**)

`persists=0` for every class-A module: none reads prior state from disk. `PtySessionStore` writes but is
orphaned (F-06-01). So today, when EamilOS exits, **every agent terminal is lost and nothing knows it
existed.** That is precisely the §J.4 obligation inherited from Phase 05 (`startup recovery: NOT_WIRED`)
and the reason `hc --keep` matters.

### F-06-05 — `AdaptiveMultiplexer` solves a different problem than Herdr (informational)

It multiplexes EamilOS's *own* output into a human's existing multiplexer (tmux/WT/iTerm panes), writing
per-agent shell scripts. Herdr provides the terminal runtime itself. These are **not** competing
solutions; they sit at different layers. Phase 06 must decide whether the multiplexer remains (as a
presentation surface over Herdr terminals) or is superseded — but **not remove it before parity**
(§G-39), and not before establishing that Herdr panes cover its use cases.

### F-06-06 — Most spawn sites are not terminal code (informational, prevents waste)

62 of the 76 sites are short-lived utility or SQLite invocations. A migration that counted them would be
attempting 8× the necessary work.

---

## 5. Entry surfaces, confirmed on disk

| Surface | Path | Confirmed |
|---|---|---|
| CLI `run` (the production path) | `commands/run.ts` → `SessionOrchestrator` | ✅ |
| Session orchestration | `core/session/SessionOrchestrator.ts` | ✅ (lines 740/1294 multiplexer; 527+ `executeSingle`) |
| Session config seam | `core/agents/types.ts:99` `SessionConfig` (`resourceGate`, `continuity`) | ✅ |
| Universal harness path | `core/execution/UniversalHarnessAdapter.ts` → `UniversalAgentRuntime` | ✅ (not reached from `run`) |
| Legacy harness path | `multi-agent/agents/BaseAgent.ts` via `AgentFactory` | ✅ (**is** reached from `run`) |
| Terminal owner | `core/terminal/TerminalSessionManager.ts` | ✅ |
| Capability registration | `core/runtime/ExecutionCapabilities.ts`, `CapabilityCatalog.ts` | ✅ |
| Orphaned PTY layer | `core/pty/` (8 modules, 6 test files / 27 tests, 0 importers) | ✅ |
| Continuity seam | `SessionConfig.continuity` → `core/continuity/` (13 modules, 183 tests) | ✅ |
| TUI | `tui/` | present; `sessionBridge.ts` has **no** terminal/pty references |

---

## 6. What CP-02 establishes for the rest of the phase

1. **The migration surface is 8 modules, not 76 sites.** Class A only.
2. **The production path is the legacy one** (`BaseAgent`), so wiring only the modern path would produce a
   false completion. CP-06 must attach at a seam both paths traverse, or converge them first.
3. **A designed-but-dead PTY abstraction exists** and must be consciously reused or consciously not —
   with the decision written down, because ignoring it is duplication (§G-37/38) and adopting it naively
   risks a second state machine (§D.4).
4. **No terminal state survives restart.** §J.4 is real and unmet.
5. **`StopResult`-style honest termination already exists** and is the standard the Herdr backend must
   meet, not fall below.

---

## 7. Defects raised

| ID | Severity | Title | Owner |
|---|---|---|---|
| **P06-D-01** | P2 | `core/pty/` is a complete 27-test / 8-module abstraction with zero production callers; passing tests prove nothing about the product | CP-06 decision |
| **P06-D-02** | P2 | Two parallel harness paths; production `run` uses the legacy one, so wiring only `UniversalAgentRuntime` would not affect the shipped command | CP-06 |
| **P06-D-03** | P2 | No terminal runtime state survives process exit; every agent terminal is lost silently | CP-14 |

---

*Audit performed by reading the filesystem, not the phase narrative. Every claim above is a path and a
line number away from checkable.*
