# CP-23 — Installed-package and regression verification (P07-AC-331…345)

## Commands executed, with results

| AC | Command | Result |
|---|---|---|
| 331 | `tsc -p tsconfig.json --noEmit` | **exit 0** |
| 331 | `tsc -p tsconfig.ui.json --noEmit` | **exit 0** |
| 332/333 | `vitest run` (from `packages/cli`) | **217 files / 1735 tests, 0 failed, 0 skipped** |
| 334 | `tsc -p tsconfig.build.json` | **exit 0**, 122 `dist/*.js` files |
| 334 | `node src/tui/bundle.js` | **exit 0**, `dist/eamilos-ui.js` 584.1 kB |
| 335 | `npm audit --omit=dev` (source tree) | **exit 0, 0 findings** |
| 335 | `npm audit --omit=dev` (installed tree) | **exit 0, 0 vulnerabilities** |
| 341 | `npm pack` | `eamilos-cli-1.9.0.tgz`, **1 365 651 bytes, 1328 files** |
| 342 | `npm install <tarball>` into `/tmp/p07installed` | **added 96 packages in 45 s** |
| 343 | `eamilos --version` (installed) | `1.9.0` |
| 343 | `eamilos mission create … --json` (installed) | real mission `mission_2e831dea-…` created |
| 343 | `eamilos mission status <id>` (installed) | graph consistent, readiness, ownership reported |
| 344 | `eamilos mission record-terminal <m> <unknown-task> …` (installed) | **refused**, exit **1** |
| 344 | `eamilos mission terminals --mission <id>` | no associations recorded, states nothing was launched |

## Installation is genuinely outside the source tree

`readlink -f node_modules/@eamilos/cli` → `/tmp/p07installed/node_modules/@eamilos/cli`.
Checked against the source path: **not** under `/home/user/eamilos`. This matters because a "clean install"
that symlinks back into the working tree verifies nothing.

Package contents: **0** non-declaration `.ts` files, **663** `dist/*.js` files — the shipped artifact is
built output, not sources.

## P07-AC-333 — discovered / executed / passed / failed / skipped distinguished

| Measure | Value |
|---|---|
| Test FILES discovered and executed | 217 |
| Test FILES passed | 217 |
| Test FILES failed | **0** |
| Tests executed | 1735 |
| Tests passed | 1735 |
| Tests failed | **0** |
| Tests skipped | **0** |
| Tests timed out | **0** |

A skipped test is neither a pass nor a failure, and this run reports none — stated explicitly because the
counts above would otherwise hide a skip inside "1735 passed".

## P07-AC-336…340 — Phase 02–06 regression demonstrations

The regression evidence is the inherited suite, which runs in the same 217-file run rather than as a
separate command. Per-phase attribution:

| Phase | How its regression is covered |
|---|---|
| 02 | `core/mission/*`, `commands/mission*.test.ts` — mission lifecycle, graph, persistence |
| 03 | `core/execution/*` — dispatcher, scheduler, supervisor, candidate selection |
| 04 | `core/router/*`, `ResourceGate` tests — resource routing and gating |
| 05 | `core/distributed/*`, coordination, recovery, fencing |
| 06 | `core/mission-interface/*`, TUI tests, `commands/mission-execution-view.test.ts` |

**Limit:** this is coverage by location of test file, not by an independent per-phase demonstration suite.
A precise per-phase mapping would require each phase's own acceptance list re-run separately; that is
recorded as a gap rather than claimed as done.

## P07-AC-345 — environment-dependent failures and unavailable integrations

Classified honestly, as the installed package's own output does:

| Item | Classification | Evidence |
|---|---|---|
| herdr PTY interrupt | **BLOCKED_ENVIRONMENT** (upstream 0.1.23) | P07-D-33; `hc interrupt` returns `unknown` after 10 022 ms |
| Worker registry | **partially wired** | placement→lease exists; `MissionTaskDispatcher` does not consult it |
| Multi-node transport | **NOT IMPLEMENTED** | same-host processes only |
| Hermetic PTY under 0.1.23 | **BLOCKED_ENVIRONMENT** | reproduced on a pristine isolated core |
| JuiceFS storage | **available** | 20 GB, 19 GB free |
| External AI harnesses | **NOT ATTEMPTED — F-02** | no installation, auth, provider access or chargeable inference |
| TUI in a real terminal | **verified via bundled TUI + headless JSON**; interactive-attach not exercised in a sandbox without a TTY | `dist/eamilos-ui.js` built 584.1 kB |

The installed CLI on an empty mission prints `Unknown (2): no ownership records exist yet` and
`no workers are registered, so no task can be placed on one` rather than a success line. That is the
behaviour P07-AC-345 asks to be demonstrated: an unavailable integration is reported as unavailable.
