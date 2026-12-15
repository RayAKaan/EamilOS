# CP-16 — Backend Restart, and the Sessions That Outlived It

**Date:** 2026-12-10 · **Weight:** 4 · **§J.2–J.4, §G-23/24** · **Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. Probed first, then asserted

`hc server --help` distinguishes two operations that look the same from `hc ls`:

- `hc server restart` — *"Restart the core with its existing environment. **Running programs stay alive**"*
- `hc server stop` — no such promise.

Measured on herdr-core 0.1.23 in a dedicated `HC_SESSION`, before writing any assertion:

| Action | Core pid | Terminal | Process pid | Address |
|---|---|---|---|---|
| `server restart` | **41968 → 41994** | survives | **41975 → 41975, unchanged** | `t1`, unchanged |
| `server stop` | new core | **killed** (`reason: server_stop`, `signal: 1`) | dead | `t2`, still resolvable |

Three situations that read identically through `hc ls`: a restart that preserved the process, a stop
that killed it, and a process that died while the core was down. Guessing would have produced
assertions for a system that does not exist.

---

## 2. P06-D-19 (P1, fixed) — `HC_SESSION` produced a socket path that can never exist

`resolveSocketPath()` built `<state>/herdr-core/<session>/default.sock`. Observed layout on disk:

```
<state>/herdr-core/default/default.sock
<state>/herdr-core/cp16-manual/cp16-manual.sock
```

**The file inside the session directory is named after the session.** So the adapter was correct for
the default session — the one every existing test and every manual invocation used — and wrong for
**every named session**. `HC_SESSION=foo` yielded a path that could never exist, and discovery
reported `core_unreachable` for a core that was running perfectly.

Found only because CP-16 had to obey the manual: *"never restart the user's core; tests need their own
`HC_SESSION`."* The bug made the safe practice look broken, and the existing test asserted the bug —
`'/state/herdr-core/test-123/default.sock'` — so it had been green the whole time.

That test's expectation is corrected here with the on-disk evidence quoted beside it. **A test that
encodes a wrong observation is not a test; it is a memory of a mistake.**

---

## 3. Delivered — core identity is now observable

`coreStatus()` answers *"is the core I am talking to the same one as before?"*, which `capabilities()`
cannot: `capabilities()` answers "can I start a terminal". After a restart, addresses keep working and
every read succeeds, so without the core's `pid`/`uptime_ms` a restart is **invisible** — and in-memory
facts (native status reports, turn counters) may have been silently reset.

| Field | Why it matters |
|---|---|
| `pid` | the discriminator: a restarted core is a different process |
| `uptimeMs` | near-zero after a restart, so a change is detectable even without a prior reading |
| `liveTerminals` / `finishedTerminals` | what the core believes it holds, before we read individual terminals |
| `reachable: false` + `reason` | **unreachable is reported, never thrown as absence** (§G-23/24) |

The last row is the one that matters under the invariants: a core we cannot ask is not a core that said
"gone". Conflating them would permit a replacement to be started beside a live original.

---

## 4. What was proven

| Claim | Evidence |
|---|---|
| A restart is detectable and does **not** end the session | core pid changed, `uptime_ms < 60 s`, terminal pid **identical**, still `running` |
| A stopped core **does** end its managed terminals | terminal `ended`, `state: 'finished'`, **same pid recorded**, reason `server_stop` |
| A dead session is recorded, not vanished | the same address still resolves after the core returns |
| An unreachable core is UNKNOWN, not empty | `reachable: false`, `pid: null`, reason preserved |

The manual's *"exit, `hc kill`, pane close and server stop do not sweep detached processes"* refers to
**detached** processes. Managed terminals are SIGHUP'd. Both facts are now pinned rather than inferred.

---

## 5. The boundary this document does not cross

**OS reboot is DEFERRED (Decision C) and is not exercised, not simulated, and not claimed.** With no
init system in this sandbox, `hc server restart` restarts a *process*; it says nothing about a
*machine*. A final test asserts that no artefact in this path carries a reboot-survival claim, so the
distinction cannot erode as coverage grows.

| Item | Status |
|---|---|
| Backend (core) restart with live terminals | **TESTED** |
| Backend stop with managed terminals | **TESTED** (they end) |
| Missing session / unknown ownership | **TESTED** (reported, blocks replacement) |
| OS reboot | **DEFERRED — Decision C** |
| Cross-reboot `--keep` / OSC 7577 | **NOT EXERCISED** |
| Recovery of a *detached* process after core stop | **NOT EXERCISED** — needs a detached-process fixture; scheduled CP-17 |

---

## 6. Suite

```
tsc --noEmit                  0 errors
BackendRestart.test.ts        4 passed, 0 skipped (live, dedicated HC_SESSION)
HerdrDiscovery.test.ts        corrected expectation + 36 passed
full suite                  181 files / 1353 tests PASS   (baseline 173/1300)
```
