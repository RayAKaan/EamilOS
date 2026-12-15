# Phase 06 — Herdr Upstream Assessment

**Programme:** EamilOS · **Phase:** 06 · **Checkpoint:** CP-01 (partial — upstream identification only)
**Date:** 2026-12-10 · **Branch:** `engineering/phase-06-herdr-terminal-integration`
**Base:** `e2af512` (branch `engineering/phase-05-cross-harness-continuity`)

> **Status: LICENCE-VERIFIED, INSTALL-VERIFIED, INTERFACE-VERIFIED.**
> Nothing in this document is inferred from the directive's name for the projects. Every claim below was
> established by fetching the upstream, or by executing the upstream in this environment, on 2026-12-10.
> Where something was **not** verified, it is written as not verified.

---

## 1. Why this document exists before any other Phase 06 work

The entire Phase 06 architecture (§E, §L) depends on what Herdr actually is. The programme held **no
verified knowledge** of either repository at the point Phase 06 was issued — no confirmation they
existed, no licence, no interface. Building an adapter against an imagined interface is the
`P05`-era failure mode D-05-05 records: *"don't build a fixture from an imagined schema."*

So the first act of Phase 06 is to establish facts. This document is those facts.

---

## 2. What exists

Three repositories share near-identical names. Only two are the subject of this phase.

| Repository | What it actually is | Licence | Language | Stars | Created | Default branch |
|---|---|---|---|---|---|---|
| **`herdrdev/herdr`** | "the runtime your coding agents live on" — a **TUI terminal multiplexer / workspace manager**. Ships prebuilt binaries. Stable `v0.9.5` (2026-10-14); `master` also publishes rolling `preview-*` builds (latest `preview-2026-12-05`). | **Apache-2.0** | Rust | 55,117 | 2026-03-27 | `master` |
| **`herdrdev/herdr-core`** | "terminals for coding agents" — a **headless terminal runtime**. Its binary is **`hc`**. "Core draws nothing. Use it from your shell, an agent, or your own app." Tags `v0.1.x` (latest `v0.1.23`, 2026-12-01). **No GitHub releases**; distributed via `releases.herdr.dev`. | **Apache-2.0** | Rust | 1,186 | 2026-10-16 | `master` |
| `herder-sh/herder` | **Unrelated project.** One letter different (`herder`, not `herdr`); a different vendor; a separate Rust daemon + TUI + Mac/iOS apps. | Apache-2.0 | Rust | 39 | 2026-10-02 | `main` |

**Name-collision warning, recorded deliberately.** `herdrdev/herdr` vs `herder-sh/herder` differ by a
single character. Any later phase, script or human that resolves "herdr" from a search result risks
importing the wrong project. All Phase 06 work resolves the upstream by **full repository path**
(`herdrdev/herdr`, `herdrdev/herdr-core`), never by bare name.

---

## 3. The architecture finding that decides §E and §L

**`herdr` and `herdr-core` are separate codebases. `herdr` does not depend on `herdr-core`.**

Verified from `herdr`'s `Cargo.toml` at `master` (v0.9.5): its dependency list contains `portable-pty`,
`ratatui`, `crossterm`, `interprocess` and its own vendored `ghostty-vt` crate. It contains **no**
`herdr-core` dependency, and `herdr-core` is not in its workspace members.

Both projects vendor or depend on **Ghostty's VT parser** (`crates/ghostty-vt`), and `hc` reports
`"identity": "ghostty 1.3.2-dev"` — so they share a terminal-emulation lineage. They do not share a
process model or an API.

### Therefore

| | `herdr` (TUI) | `herdr-core` (`hc`) |
|---|---|---|
| Draws a UI | **Yes** — ratatui, panes, keyboard/mouse | **No** — "core draws nothing" |
| Use from our own app | Awkward — it *is* the app | **Designed for it** — JSON-RPC 2.0 socket API |
| Machine-readable contract | `docs/next/api/herdr-api.schema.json` exists in-tree, **not yet inspected** | **`schema/hc.openrpc.json` — OpenRPC 1.3.2, 44 methods, inspected in full** |
| Survives a machine restart | **No.** README: *"the original processes do not survive"*; it restores saved layout and can resume supported agent sessions | **Yes, with `--keep`.** A program that emits an OSC 7577 resume command is brought back in its folder after reboot, crash or core stop |
| Headless / CI / platform target | Requires a terminal to drive | Headless by construction |

**Conclusion for §E/§L: `herdr-core` (`hc`) is the integration target for EamilOS.**

Rationale, stated so it can be challenged:

1. EamilOS is a **headless TypeScript programme** whose TUI is one surface among several (§AC requires
   every workload to pass through production entry points including CLI and headless paths). A
   UI-drawing multiplexer cannot be the backend for a non-TUI path.
2. §G-37/38 say reuse native infrastructure and require documented justification for duplication.
   `hc` exposes the exact capability set Phase 06 must consume — terminals, pane I/O, lifecycle,
   events, recovery — over a versioned, discoverable contract. `herdr` exposes a human interface.
3. §G-19/20/21 and the Phase 05 continuity obligations (§D.4, no second continuity system) require
   authoritative process state and explicit loss semantics. `hc` reports `state`, `reason`, `signal`,
   `exit_code`, `finished_ms`, `screen: "exact"|"inexact"` and a `turn` counter — and its own manual
   states that an unchanged `turn` **cannot** prove completion after a core crash. That is the honesty
   the invariants demand.

`herdr` is **not** rejected as valueless; it is recorded as the optional **interactive surface** for a
human operator (and as the source of the OSC 7501/7577 conventions `hc` also speaks). It is not the
backend. Any later decision to consume `herdr`'s TUI must be recorded as a separate decision with its
own justification.

### Verified licence position (§E.5)

Both are **Apache-2.0**. Phase 06 therefore has:
- **No fork, no vendoring, no upstream modification** (§E.5 default) — all three are unnecessary.
- The right to run the unmodified upstream binary locally for controlled testing (§AH).
- No copyleft obligation that would encumber EamilOS's own distribution.

`herdr-core` ships `THIRD-PARTY-NOTICES` and a full `distribution/notices/` tree — a genuine notice
obligation to observe if EamilOS ever *redistributes* `hc`. **Phase 06 does not redistribute it**; it
*invokes an operator-installed binary*. That distinction is recorded in `SECURITY.md` below.

---

## 4. The `hc` interface — verified contract, not assumed

Source: `https://raw.githubusercontent.com/herdrdev/herdr-core/master/schema/hc.openrpc.json`,
OpenRPC `1.3.2`, `info.version: 0.1.23`. Downloaded and parsed; **44 methods**.

Transport (from the schema's own `info.description`):

> *"Terminal runtime for coding agents. JSON-RPC 2.0, one message per line on the hc socket (or framed
> after `hello`). Protocol generation 1. Errors carry a stable `data.kind`."*

### 4.1 Method inventory (all 44, verbatim names)

```
hello                 server.status         server.stop          server.restart
network.status        network.leave         network.invite.create network.invite.list
network.invite.cancel network.relays        terminal.run         templates.list
terminal.list         terminal.get          terminal.kill        terminal.rm
terminal.keep         terminal.label        terminal.read        terminal.attach
terminal.send         terminal.wait         terminal.keys        terminal.interrupt
terminal.put          terminal.put_begin    terminal.put_chunk   terminal.put_finish
terminal.put_abort    machine.exec          file.read            file.write
file.edit             doc.get               doc.set              events.subscribe
machine.add           machine.list          machine.connect      machine.rename
machine.rm            machine.access        machine.block        rpc.discover
```

### 4.2 Capability mapping to the Phase 06 requirement areas

| Phase 06 area (§AE range) | `hc` surface |
|---|---|
| Backend contracts / authority (053–068) | `hello` (`generation`, `features`, `methods`, `version`), `rpc.discover`, `server.status` |
| Adapter / transport (083–098) | JSON-RPC 2.0 line-delimited on a socket; `HC_SOCKET`; framed mode after `hello` |
| Workspace / pane (099–114) | `terminal.run` (`cwd`, `cols`, `rows`, `labels`, `name`, `title`), `terminal.list` (`labels` filter), `terminal.label` |
| Process / session lifecycle (115–136) | `terminal.run` → `address` (`t7`, stable "forever on this core"), `terminal.get`, `terminal.kill`, `terminal.rm`, `terminal.keep` |
| Input / output / steering (137–156) | `terminal.read` (`--lines`, `--lines 0` = visible screen), `terminal.send` (`force`), `terminal.keys`, `terminal.interrupt`, `terminal.put*` (chunked paste) |
| Attach / detach / reconnect (157–170) | `terminal.attach` (`cols`, `rows`, `display`), detach is client-side; `events.subscribe` for reattach signalling |
| Continuity / recovery (187–204) | `--keep`, OSC 7577 resume command, `restore_screen`, `screen: exact|inexact`, `reason`, `terminal.wait` |
| Multi-session (205–214) | `machine.*` (multi-host), `parent`/`children_of`, `--outlive-parent` |
| Events / native observation (317–330) | `events.subscribe`: `created, lost, restarted, keep, finished, removed, status, turn, title, labels, size, doc`, `heartbeat` every 15 s, `missed` + fresh snapshot |
| Security (241–256) | `docs/security.md`, OSC 7501/7577 self-report (advisory), `blocked` status semantics |

### 4.3 The observation model — `Status` (OSC 7501)

```jsonc
{ "state": "idle|working|done|blocked|error",   // required
  "kind": "permission|question|auth",           // blocked only, when the program said
  "msg": "...", "title": "...", "app": "...",
  "progress": 0..255 }                          // when the program said
```

Schema note, verbatim: *"One 7501 record. Words are the program's own; nothing is translated."*
Manual note, verbatim:

> *"State is `live` or `finished`. Status comes from the program's OSC 7501 reports: `idle`, `working`,
> `done`, `blocked`, `error`; plain programs report none. **Do not guess status from screen text.**"*

**This is the single most important constraint on Phase 06.** Native agent observation must come from
the 7501 channel, never from scraping the screen. A plain program (our controlled processes, e.g. `sh`,
`sleep`) reports **no** status — `status: null`. Absence of status is **not** termination, and presence
of `done` is **not** completion of a task (§G-19/20/21).

### 4.4 The event model — `events.subscribe`

Result: `{ channel, seq, terminals }`. Then, per the schema description verbatim:

> *"Snapshot of matching terminals, then every matching fact change in order (created, lost, restarted,
> keep, finished, removed, status, turn, title, labels, size, doc) as `event` notifications, `heartbeat`
> every 15 s, and `missed` + fresh snapshot for a subscriber that fell behind."*

Two properties matter and are recorded now:
- **`seq` continuity is offered** — a consumer can detect its own gap.
- **`missed` is a first-class outcome**, not an error. A Phase 06 event consumer must handle
  "I fell behind" as a *possible state loss*, re-synchronising from the fresh snapshot rather than
  assuming an unbroken stream. Treating a gap as continuity is exactly the §G-23 failure.

### 4.5 Error taxonomy — stable `data.kind`

**27 distinct kinds** in the schema:
`already_added, blocked, cancelled, config, conflict, denied, edit_failed, finished, hc_missing,
incompatible, internal, invalid_params, invalid_template, io, live, machine_unknown, name_taken,
needs_framed, needs_target, needs_update, not_found, not_text, spawn_failed, status_mismatch,
unavailable, unreachable, unsupported_generation`

CLI exit codes (manual, verbatim): *"Errors are `{error: {kind, message, hint}}` on stderr. Exit codes
include 3 not_found, 7 needs_target, 9 blocked, 10 status_mismatch, 11 finished."*

`finished` and `live` as **error kinds** are directly relevant to the invariants: they let an adapter
distinguish "this terminal is already over" from "this operation failed".

---

## 5. Executed verification (not documentation — experiments)

`hc` **0.1.23** was installed into this sandbox via the upstream `install.sh` and exercised. Executable
record: `scripts/phase06-cp01-upstream-probe.mjs`. Results as observed:

| # | Probe | Observed | Significance |
|---|---|---|---|
| 1 | `hc --version` | `hc 0.1.23` | Binary runs; version matches the inspected schema revision exactly. |
| 2 | `hc server status` | `{"core":{"id":…,"name":"e2b"},"live":0,"finished":0,"pid":2308,"version":"0.1.23",…}` | Core starts and returns the documented `StatusResult` shape. |
| 3 | `hc run --bg --name probe sh -c 'echo hello-from-hc; sleep 60'` | `{"address":"t1",…,"state":"live"}` | Real terminal, real process, stable address. |
| 4 | `hc read probe --lines 5` | `hello-from-hc` | Real screen content read back. |
| 5 | `hc get probe` after exit | `state:"finished"`, `exit_code:0`, `reason:"exited"`, `signal:null`, `screen:"exact"`, `turn:0` | Full lifecycle record with **distinguishable** exit-vs-signal. |
| 6 | `hc kill live1` **while live** | `state:"finished"`, `signal:1`, `reason:"killed"`, `exit_code:null` | Kill is observable and differs from exit. |
| 7 | **`hc kill live1` again, already dead** | **Succeeds**, returns the same finished record | **HAZARD** — see §6.1. |
| 8 | `hc get nope-xyz` | `{"error":{"kind":"not_found","hint":"see \`hc ls --all\`"}}` | Unknown targets fail loudly with a typed kind. |
| 9 | `hc rm live1` while live | `{"error":{"kind":"live",…"t3 is still running"}}` | Removal refuses on live processes. |
| 10 | **Duplicate `--name live1`** | **Accepted**; new `t3` created; later `hc get live1` resolved to the **newest** | **HAZARD** — see §6.2. |
| 11 | `hc send io1 'ping\n'` → `hc read` | `READY` / `ping` / `GOT:ping` | Real input delivery to a real blocking program. |
| 12 | `hc wait io1` | `{"ended":true,"exit_code":0,"reason":"exit","turn":0}` | Waits report an *outcome*, not a "still running" guess. |
| 13 | `hc get` on a terminal that never emitted 7501 | `status:null`, `turn:0`, `reported:false` | **Absence of status ≠ termination.** |
| 14 | `hc run --bg --keep` | `keep:true`, `state:"live"` | Recovery opt-in is per-terminal and inspectable. |
| 15 | `hc events` (raw subscribe) | `{"channel":null,"seq":11,"terminals":[…]}` | Event stream live, with sequence number. |

**Environment note (§AH, disclosed not hidden):** this sandbox has no systemd user manager
(`hc: no systemd user manager here: the core ends with whatever started it`) and `~/.config` is a
non-writable regular file, so probes run under a scratch `HOME`. Consequently **cross-reboot recovery
(`--keep` + OSC 7577 resume) was NOT executed** — it was verified as *present in the contract and the
manual*, not as *working here*. It is recorded as `DESIGNED_NOT_EXERCISED` and must be exercised in a
later CP in an environment with a real init or by an explicit core-restart experiment.

---

## 6. Hazards found — carried into the adapter requirements

These are the reason this document precedes implementation. Each is a way a naive adapter gives a
**false success**, which §AG forbids.

### 6.1 `kill` on a finished terminal returns success (probe 7)

`hc kill` on an already-finished terminal returns exit 0 and the finished record. An adapter that maps
"the kill call returned ok" → "termination established" **violates §G-31** (*"a successful IPC response
does not prove termination"*). Phase 06 must assert on the **record** (`state === 'finished'` **and** a
`finished_ms`), never on call success.

### 6.2 Duplicate names are permitted and resolution is ambiguous (probe 10)

Two live terminals were both named `live1`. `hc get live1` resolved to the newer one. "Terminal name" is
**not** an identity. `address` (`t1`, `t7`) is the stable identity — the schema says so: *"`t7`: this
terminal forever on this core."* Phase 06 must key on `address`, and must treat our own name collisions
as a defect we prevent, not one we rely on `hc` to prevent. §G-24 (unknown ownership) applies: a name
that resolves to an unexpected address is **unknown ownership**, and blocks unsafe replacement.

### 6.3 `status: null` is the normal case for plain programs (probe 13)

Most Phase 06 controlled workloads (AC.1–AC.30) run plain processes with no 7501 reporting. The adapter
must have a first-class notion of **"no native observation available"** rather than synthesising an idle
or done state. §G-41/42: real-harness evidence ≠ controlled-process evidence ≠ protocol-fixture evidence;
status must say which it is.

### 6.4 `screen: "inexact"` after a core crash

The schema is explicit that a screen may be marked inexact. Any Phase 06 continuity or recovery claim
that reads screen content must propagate that marker. A reconstruction built on an `inexact` screen is
not authoritative.

### 6.5 Terminal death ≠ process death (§G-19/20/21, confirmed by upstream)

Manual, verbatim: *"On Unix, exit, `hc kill`, pane close and server stop do not sweep detached
processes… deliberately detached programs can survive."* And: *"after a server or machine restart, herdr
restores the saved layout… the original processes do not survive"* (`herdr` README). Upstream therefore
**agrees** with the invariant: a closed terminal is not proof a process ended, and a restored terminal is
not proof the original process still exists. Phase 06 must never equate either.

### 6.6 `blocked` must not be bypassed

Manual, verbatim: *"`blocked` means a person is needed… `send` refuses unless `--force`; don't use it to
bypass a permission decision."* Phase 06 must never use `--force` to make progress past a blocked agent.
That is a security constraint (§C.4: AI output cannot grant permission), not a convenience flag.

---

## 7. Security and trust position (§241–256 input)

- `hc` runs on Linux/macOS/Windows; Linux builds are **static**. It is invoked as an
  **operator-installed binary**, not redistributed by EamilOS. Version mismatch is detectable via
  `hello` (`version`, `generation`, `features`, `methods`) and `unsupported_generation`,
  `incompatible`, `needs_update` error kinds exist for it.
- The socket is the trust boundary. `docs/security.md` exists upstream and is **not yet read in full** —
  recorded as outstanding.
- OSC 7501 status is **program self-report**: advisory only. Under §C.4 it cannot mark anything
  verified, approve a destructive operation, or grant permission. The adapter must label every status it
  surfaces as self-reported.

---

## 8. What is now established, and what is not

| Claim | Status |
|---|---|
| Both repositories exist, are public, Apache-2.0, Rust | **VERIFIED** (API) |
| `herdr-core` is the correct backend for a headless programme | **VERIFIED by inspection + successful execution** |
| `herdr` and `herdr-core` are independent codebases | **VERIFIED** (`herdr` `Cargo.toml`, no cross-dependency) |
| `hc` 0.1.23 installs, runs, and speaks the documented JSON shapes | **VERIFIED** (15 probes) |
| The 44-method OpenRPC contract | **VERIFIED** (schema fetched and parsed) |
| Error kinds and CLI exit codes | **VERIFIED** (schema + manual) |
| Dual-hazard `kill`/name-collision behaviour | **VERIFIED by experiment** |
| OSC 7501 status channel **accepted by `hc` from a live program** | **VERIFIED in CP-03** — encoding taken from `crates/herdr-core/src/status.rs` and confirmed by execution (`state`, `progress`, base64 `title`/`msg`, `:` separators, ST terminator). Probe P13 now passes. |
| Cross-reboot `--keep` recovery | **DESIGNED_NOT_EXERCISED** (no init here) |
| `hc` socket protocol details | **PARTIALLY VERIFIED in CP-03** — socket path, JSON-RPC line mode and `hello` negotiated by hand; framed mode and socket auth still open |
| `docs/security.md`, `SKILL.md`, `hc.server` internals | **NOT YET READ** |
| `herdr`'s `herdr-api.schema.json` | **NOT INSPECTED** — out of scope unless the TUI is adopted |

### The one failed probe, stated plainly

Probe for the 7501 status channel emitted `ESC ] 7501 ; state=working ; title=… BEL` from `sh` and `hc`
did not record a status. **I do not know the exact wire syntax and did not guess it.** The channel is
documented and the field model is known; the encoding is not. CP-03 must determine it from upstream
source (`crates/ghostty-vt` / `status.rs`) or by observing a real agent that reports. Until then, **no
Phase 06 requirement may claim native-status verification** on the strength of my synthetic probe.

---

## 9. Consequence for the phase plan

CP-01's upstream question is answered, and it changed the shape of Phase 06:

1. The integration target is **`herdr-core` (`hc`)**, reached over JSON-RPC, not the `herdr` TUI.
2. Requirement areas 029–052 (§AE, "Herdr upstream assessment") are satisfiable on **verified** evidence,
   not assumption.
3. Six hazards (§6) are now **mandatory adapter requirements** rather than later discoveries.
4. Two sub-areas remain genuinely open (§8): the 7501 wire encoding, and cross-reboot recovery.
   Both are scheduled, not deferred indefinitely, and neither is claimed as done.

---

*Prepared by engineering, 2026-12-10. Every factual claim above is traceable to a fetched upstream file
or an executed command. No claim rests on the directive's naming of the projects.*
