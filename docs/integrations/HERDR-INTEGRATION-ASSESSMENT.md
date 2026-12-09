# HERDR INTEGRATION ASSESSMENT

**Directive:** EAMILOS-MD-000 · §D.7, §E.9, §L
**Status:** Stage G investigation complete · upstream identity **resolved, pending founder confirmation**
**Assessment date:** 2026-12-10

---

## 1. Upstream identification — RESOLVED (with one caveat)

### 1.1 Evidence

| Candidate | Finding |
|---|---|
| **`github.com/herdrdev/herdr`** | **Exists. Clearly the intended project.** |
| `github.com/herder-sh/herder` | Distinct project; no relation to terminal-hosting described in the directive |

Verified facts from the GitHub API and upstream README (`api.github.com/repos/herdrdev/herdr`, `raw.githubusercontent.com/herdrdev/herdr/master/README.md`):

| Field | Value |
|---|---|
| Description | *"the runtime your coding agents live on"* |
| Homepage | `https://herdr.dev` |
| Language | **Rust** |
| License | **Apache-2.0** |
| Default branch | `master` |
| Created | 2026-03-27 |
| Last push | 2026-12-05 (active) |
| Latest release | **`v0.9.5`**, published 2026-10-14 |
| Stars / forks | 54,983 / 4,439 |
| Open issues | 576 |
| Topics | `agent-orchestration`, `terminal-multiplexer`, `tui`, `tmux`, `claude-code`, `codex` |

Release assets for `v0.9.5`, each carrying a published SHA-256 digest:

| Platform | Asset |
|---|---|
| Linux x86-64 | `herdr-linux-x86_64` (30.3 MB, digest `14d9e8bc…`) |
| Linux aarch64 | `herdr-linux-aarch64` (27.9 MB) |
| macOS arm64 | `herdr-macos-aarch64` (22.5 MB) |
| macOS x86-64 | `herdr-macos-x86_64` (24.4 MB) |
| **Windows x86-64** | `herdr-windows-x86_64.zip` (10.0 MB, `d2c6c9c9…`) |

### 1.2 Capability confirmation from upstream documentation

Directly relevant statements from the upstream README:

- *"detach without stopping work — herdr keeps terminals running in a background server when you close
  the client or lose your SSH connection."*
- *"after a server or machine restart, herdr restores the saved layout and can resume supported agent
  sessions; **the original processes do not survive**."*
- *"every pane is marked working, blocked, or idle."*
- *"agents drive herdr through the cli and **socket api**: they can spawn panes, prompt each other, and
  wait until another agent is genuinely blocked."*
- *"runs what you already run — claude code, codex, cursor, opencode, grok and the rest. **herdr doesn't
  wrap or replace them; it owns their terminals.**"*
- *"one rust binary, no electron"*
- Documented interfaces: **socket API**, **CLI**, **plugin panes**, **integrations**
  (`herdr integration install codex` appears in release notes).

**This maps almost exactly onto Directive §E.9 and §L.2.** Herdr owns terminals and session
persistence; EamilOS keeps objectives, scheduling, policy, records, verification and recovery.

### 1.3 The one caveat

The directive says "the founder's intended project must be confirmed before implementation". The
evidence above is strong but the project ID was supplied by the directive, not independently by the
founder in this session. **Confirmation requested: `DECISION-REGISTER.md` D-04.** No integration code
may be written until D-04 is closed. Nothing in Phase 00 depends on it.

---

## 2. Feasibility assessment

| Requirement (§L.2) | Herdr support | Confidence |
|---|---|---|
| Detect installation | CLI binary present; `--version` expected | High |
| Detect compatible version | `v0.9.x`; version string assertion needed | Med — must test actual `--version` output |
| Installation guidance | Official installer (`curl … install.sh`), brew, mise, winget-style PowerShell, raw binaries with SHA-256 | High |
| Connect to control interface | **Socket API** (documented) + CLI | High |
| Create workspace | Yes (concept: workspaces) | High |
| Create terminal sessions | Yes (panes; server) | High |
| Launch selected harness | Yes — `herdr` launches whatever you run | High |
| Associate session ↔ EamilOS attempt | **Must be built by EamilOS** — mark via env var / naming | Med |
| Attach / detach | Yes, first-class | High |
| Inspect session status | Yes: *working / blocked / idle* per pane | High |
| Authorised interaction | Yes — send input, prompt agents | High |
| Sync lifecycle observations | Yes, but **mapping "blocked" → EamilOS semantics must be designed** | Med |
| Handle session termination | Observable via CLI/socket | Med |
| Recover after disconnection | Yes — background server, reattach | High |
| Clean up abandoned sessions | Must be built by EamilOS | Med |
| **Headless execution preserved** | Yes — Herdr is optional; direct spawn continues to work | High |
| **Windows** | Beta (release notes reference "Windows beta", endpoint-protected Windows docs) | **Low — must be treated as beta** |

### 2.1 Risks specific to Herdr

| ID | Risk | Mitigation |
|---|---|---|
| HR-1 | **`v0.9.5` is pre-1.0** — socket/CLI contracts may change between minors | Pin a supported range; capability-probe at runtime; never assume |
| HR-2 | Upstream states *"the original processes do not survive"* a server/machine restart | **EamilOS must never infer task state from session survival.** Already the §L.3 rule. |
| HR-3 | 576 open issues on a fast-moving project | Pin version, test upgrade path, allow EamilOS to run without Herdr |
| HR-4 | Windows support is beta | Do not advertise Windows+Herdr as verified until tested |
| HR-5 | EamilOS is Node/TS; Herdr is Rust binary + socket | Adds an external runtime dependency for interactive use only — must remain **optional** |
| HR-6 | Session ownership ambiguity: who kills what on EamilOS exit? | Explicit ownership contract in Phase 06 |
| HR-7 | "blocked" ≠ "waiting for approval" ≠ "failed"; naive mapping will mislead users | Define a mapping table with tests (§3.2) |

### 2.2 License

**Apache-2.0** — permissive, compatible with EamilOS's MIT, requires attribution and NOTICE
preservation. No copyleft contamination of EamilOS. Bundling the binary would require including the
license and NOTICE; **recommended: do not bundle** — detect, guide, connect.

---

## 3. Responsibility boundary (normative)

### 3.1 Split

| Concern | Owner |
|---|---|
| Objective, task graph, scheduling | **EamilOS** |
| Agent/harness selection | **EamilOS** |
| Policy, approvals, authorisation | **EamilOS** |
| Execution records, attempts, checkpoints | **EamilOS** |
| Verification, evidence, Git integration | **EamilOS** |
| Recovery of mission state | **EamilOS** |
| Terminal panes, layout, persistence of *terminals* | **Herdr** |
| Interactive keystrokes to a live agent | **Herdr** |
| Attach/detach, navigation | **Herdr** |
| Pane status (working/blocked/idle) | **Herdr → EamilOS as an observation** |

> **Herdr is never the mission-state authority** (§E.9, §L.1). This is the single rule that prevents
> the integration from becoming a second runtime.

### 3.2 Status mapping (must be explicit and tested)

| Herdr pane status | EamilOS interpretation | EamilOS authority |
|---|---|---|
| `working` | attempt likely `RUNNING` | confirm via runtime heartbeat |
| `blocked` | agent is **waiting for input** — *not* failed, *not* awaiting EamilOS approval | attempt `RUNNING`, surface as "needs attention" |
| `idle` | no active agent in pane | attempt unchanged; may be `COMPLETED`/`CANCELLED`/dead — **runtime decides** |
| pane gone | session ended | **never** implies cancelled or succeeded (§L.3) |

### 3.3 Failure handling (§L.3) — required behaviours

| Condition | Required behaviour |
|---|---|
| Herdr not installed | interactive features disabled; **headless execution still works**; clear guidance |
| Unsupported platform | same |
| Incompatible version | refuse integration, explain, allow opt-out |
| Socket connection failure | retry with backoff; degrade to headless; **never** fail the mission |
| Session creation failure | fall back to direct spawn; record why |
| Unexpected session termination | mark session dead, reconcile attempt via runtime, do not change verdict |
| Herdr restart | reconnect; re-associate by attempt id where possible; do not resurrect state |
| EamilOS restart | reattach to surviving sessions; reconcile attempts |
| Agent process exit | observe exit, hand verdict to runtime |
| Session ownership ambiguity | EamilOS keeps its own attempt record; terminal is disposable |

Two prohibited behaviours, restated because they are the ones that break products:

1. **Do not report a task as cancelled because its terminal disappeared.**
2. **Do not report a task as successful because its terminal exited.**

---

## 4. Migration requirements before touching existing terminal code (§L.4)

The repository currently has **four** terminal stacks (see `CURRENT-AND-TARGET-ARCHITECTURE.md` A7):

| Stack | Path | Consumers |
|---|---|---|
| `core/terminal` | `TerminalSessionManager`, `TerminalRuntime` | `AgentRuntime` (the verified execution path) |
| `core/pty` | `PtyManager`, `NodePtyBackend`, `PtySessionStore`, `SchedulerPtyDispatcher`, `MultiTerminalProjection`, `PtyExecutionPolicy` | scheduler, TUI projection |
| `terminal/` | `AdaptiveMultiplexer`, `multiplexer`, `TerminalSessionManager` (second one), `ConstraintEnforcer` | `SessionOrchestrator` |
| `tui/terminal` | `surface`, `input`, `capabilities` | TUI rendering |

Migration gate — **all** must hold before any deletion:

- [ ] Inventory every consumer of every stack (Phase 06 WP1).
- [ ] Required functionality enumerated, per platform.
- [ ] Equivalent-or-approved replacement demonstrated for: input, output, resize, cancellation,
      interactive keystrokes, session inspection, headless mode.
- [ ] Actual process termination verified.
- [ ] Session recovery verified.
- [ ] **Headless execution verified with Herdr absent.**
- [ ] Supported-platform behaviour verified (at minimum Linux + macOS; Windows explicitly labelled).
- [ ] Migration and rollback procedure written and rehearsed.
- [ ] Obsolete dependencies proven unused before removal (`node-pty` in particular).

> `node-pty` is a **native** dependency that already causes install pain (baseline §B5/B6). If Herdr
> removes the need for it *and* headless execution can use plain `child_process`, dropping it would
> improve install reliability substantially. That is a real, measurable benefit — but only after the
> gate above.

---

## 5. Phase 06 work packages (derived)

| WP | Work | Acceptance |
|---|---|---|
| 06-WP1 | Consumer inventory of all four terminal stacks | complete matrix, no unknowns |
| 06-WP2 | Confirm D-04 upstream; pin supported version range | documented range |
| 06-WP3 | `HerdrAdapter`: detect install, version, connect | reports accurately when absent/old/present |
| 06-WP4 | `TerminalBackend` interface (Herdr + local spawn) | one interface, two implementations |
| 06-WP5 | Workspace + session creation, attempt association | session carries attemptId |
| 06-WP6 | Attach/detach + interactive input | keystrokes reach the live agent |
| 06-WP7 | Status observation feed → runtime (observations only) | mapping table §3.2 tested |
| 06-WP8 | Cancellation through Herdr **and** direct; verify process death | no orphaned agents |
| 06-WP9 | Reconnection + EamilOS restart reconciliation | attempts reconciled, no false verdicts |
| 06-WP10 | Remove obsolete multiplexer code after gate | regression suite green; no capability lost |

---

## 6. Verdict

**Feasible, well-aligned, and correctly scoped as terminal infrastructure.**

Herdr does not merely duplicate the existing PTY code — it provides things EamilOS does not have and
would otherwise have to build: a persistent background server, detach/reattach, pane-level agent status,
and cross-machine sessions. That is a genuine capability gain, not a lateral move.

The two material cautions are that the contract is **pre-1.0** and that the *responsibility boundary*
is where this integration will succeed or fail. Herdr must be a replaceable backend that EamilOS can
run without, and the runtime must never derive a task verdict from a terminal.

Recommended: proceed to Phase 06 only after Phases 01–05 make single-harness execution, resource
routing and continuity real. Integrating a terminal manager before the runtime can honestly report
state would add surface area without adding truth.
