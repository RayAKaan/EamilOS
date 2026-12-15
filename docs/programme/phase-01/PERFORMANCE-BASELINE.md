# Phase 01 — Performance Baseline

**Directive:** EAMILOS-MD-001, CP-06 (harness discovery) and CP-12 evidence requirements.
**Measured on:** the **installed product** — `@eamilos/cli@1.9.0` packed as
`eamilos-cli-1.9.0.tgz`, installed into an isolated tree, run with an isolated `HOME` outside the
source checkout.

## Method and its limits (read this before using the numbers)

- All timings are **wall clock for the whole command**, measured around the binary invocation
  itself, with the binary's own exit status read directly (`cmd >/dev/null 2>&1; $?`), never
  through a pipe.
- **No `timeout`-ceiling figure appears in this baseline as if it were a duration.** Earlier in
  the phase, `2m0.000s` and `5m0.000s` values were recorded against `agents list` and
  `agents doctor`. Those are kills, not completions, and the true duration was unknown. They are
  historical observations of a defect, not performance data, and are excluded here.
- **Environment is a 2 vCPU / ~2 GB RAM container with a shared, network-backed filesystem.**
  Absolute numbers are not transferable to a developer laptop or CI runner. The useful signal is
  the shape of the distribution and the before/after ratio, not the milliseconds.
- Repeated runs are reported as min–max rather than a single sample, because single samples in
  this environment vary by tens of percent.

## 1. Cold process start

| Command | Runs | Range |
|---|---|---|
| `eamilos --version` | 3 | 360–393 ms |

Baseline for "how long before the CLI can do anything at all" — dominated by Node startup plus
ESM module graph load, not by product logic.

## 2. Harness discovery — the CP-06 path

### 2a. No harnesses installed (clean `PATH`)

| Command | Runs | Range | Exit |
|---|---|---|---|
| `eamilos agents list` | 3 | **420–446 ms** | 0 |
| `eamilos agents doctor` | 3 | **405–424 ms** | 0 |

With nothing to probe, fleet discovery costs roughly the same as process start. Every probe fails
fast on `ENOENT`, so no timeout is ever reached.

### 2b. Single agent

| Command | Range |
|---|---|
| `eamilos agents doctor claude-code` | 411 ms |

### 2c. Hostile `PATH` — one harness that blocks on `--version`

| Command | Before repair | After repair | Exit after |
|---|---|---|---|
| `eamilos agents list` | **never exits** (killed at 90 s, still running) | **3.40–3.53 s** | 0 |
| `eamilos agents doctor` | **never exits** (killed at 300 s, still running) | **3.36–3.49 s** | 0 |

The 3.4 s figure is exactly the expected cost of the design: **one** blocking fixture × the
bounded 3 s probe. It is a bound being paid once, not a fixed overhead. Consistent across three
runs to within ~130 ms.

**Scaling characteristic (derived, not measured fleet-wide):** probing is **sequential**, so cost
grows linearly with the number of *blocking* harnesses — n blocking harnesses ≈ n × 3 s. A fleet
of 35 healthy harnesses pays only their individual (fast) probe times. This is recorded as a
characteristic to improve, not as an accepted cost: see "Known headroom" below.

### 2d. `agents doctor --deep`

| Command | After repair |
|---|---|
| `agents doctor claude-code --deep` | 768 ms, exit 0 |

`--deep` ran the same latent hang before the repair, via `AgentDoctor.probe`; it now shares the
bounded probe.

## 3. Correctness was not traded for speed

Removing a hang is only worth recording if the answers stayed right. After the repair, with the
same fixtures on `PATH`:

| Agent | Result | Verdict |
|---|---|---|
| `opencode` | `spawn opencode ENOENT` | correct — absent |
| `claude-code` | `Native login is required; use the provided login command` | correct — installed, unauthenticated |
| `codex-cli` | `Native login is required; use the provided login command` | correct |
| `gemini-cli` | `timeout after 3000ms` | correct — probe bound reported honestly |
| `aider` | `aider: broken install` | correct — exits 127 |

Identical to the pre-repair results. A timeout is still reported *as* a timeout; no failure was
converted into a success, and no warning was suppressed.

## 4. Known headroom (identified, not fixed, out of CP-06 scope)

1. **Sequential probing.** Linearly additive across blocking harnesses; parallelising with a
   global bound would cap total cost. Not done: it changes concurrency semantics and needs its
   own tests.
2. **No caching.** Every invocation re-probes the full fleet. A short-TTL detection cache would
   make repeat invocations near-free. Not done: cache invalidation on install/uninstall needs the
   installer path to cooperate (DEF-005's fourth call site).
3. **Probe bound is 3 s per agent.** Reasonable for a `--version` call; a harness that legitimately
   needs longer to start will be reported as a timeout. Worth revisiting against real harness
   behaviour rather than guessed at now.

## 5. What this baseline does not cover

- No real harness executed, so **no execution latency, no first-token time, no session-start
  cost** is measured here. There are no harness binaries in this environment and CP-07 authorisation
  is unresolved (see ACCEPTANCE / the blocking question on which harness account may be used).
- TUI frame timing and session throughput were not measured in this phase.
- Memory profile of discovery was not measured (relevant: this container killed an `npm install`
  at ~2 GB RSS, which is an environment limit worth remembering when interpreting CI parallelism).
