# PHASE 00 — VERIFIED REPOSITORY BASELINE

**Directive:** EAMILOS-MD-000
**Status:** Recorded at Phase 00
**Assessment date:** 2026-12-10 (Asia/Calcutta)
**Assessor:** Principal engineering agent, Phase 00

Every value in this document was produced by running a command in a fresh clone.
Where a value could not be verified, it is marked **UNVERIFIED** and the reason is stated.
Nothing here is carried over from previous conversations or from the directive's own estimates.

---

## B1. Repository identity

| Property | Verified value |
|---|---|
| Remote (fetch/push) | `https://github.com/RayAKaan/EamilOS.git` |
| Default branch | `main` (`refs/remotes/origin/HEAD -> origin/main`) |
| Local branches | `main` only |
| Working tree at baseline | **clean** (`git status --porcelain` empty) |
| Tags | **none** |
| Published GitHub releases | **none** (`/releases` returned `[]`) |
| Open pull requests at baseline | **0** |
| Commit count on `main` | **386** |

Commands used:

```bash
git clone --depth 50 https://github.com/RayAKaan/EamilOS.git eamilos
git remote -v ; git branch -a ; git rev-parse HEAD ; git status --porcelain=v1 ; git tag
curl -s https://api.github.com/repos/RayAKaan/EamilOS/releases
curl -s "https://api.github.com/repos/RayAKaan/EamilOS/pulls?state=open"
```

> The clone used `--depth 50`, so the full history depth was not walked. Commit **count** (386)
> came from `git rev-list --count HEAD` and is therefore a lower bound for a shallow clone of
> this depth; it should be re-measured with a full clone before it is used in any report.

## B2. Baseline commit

| Field | Value |
|---|---|
| **Baseline commit (HEAD at Phase 00)** | `8abf4da9ff8189189223042e937564fc66f7ae62` |
| Commit subject | `Merge pull request #89 from RayAKaan/docs/readme-current-product` |
| Author date | 2026-10-04 00:28:51 +0530 |
| Earliest commit date in history | 2026-10-01 |
| Last code commit before HEAD | `57bc556` `feat(phase7e): complete distributed mission integration` (2026-10-04) |

**The repository has been dormant since 2026-10-04.** No commits, releases or tags exist after the
baseline commit. Any statement elsewhere that features were added after that date is unsubstantiated.

## B3. Existing worktrees and branches

- Worktrees: **none** (`git worktree list` shows only the primary tree).
- Remote branches: only `origin/main`. No feature, release or hotfix branches are retained on the remote.
- No stashes.

Nothing was deleted, reset, force-pushed or pruned. The baseline is a read-only clone; the founder's
working copy was never touched.

## B4. Repository-specific engineering instructions

**No `AGENTS.md` exists.** No `CLAUDE.md`, `.cursorrules`, `CONTRIBUTING.md`, or `.github/CODEOWNERS`.

The only repository-level guidance is:

| File | Role |
|---|---|
| `README.md` | Primary product description. Rewritten in `1f5f8c0` (2026-10-04) around the "mission" architecture. |
| `EAMILOS_COMMAND_AUDIT.md` | Dated audit of CLI commands, **v1.8.0, Windows 10, Node 24.15.0, 2026-07-02**. Self-declared "27/27 fully working". |
| `DEPRECATION.md` | npm package consolidation record (`@eamilos/core`, `@eamilos/cli-ui` → `@eamilos/cli`), v1.7.0. |
| `packages/cli/ADAPTIVE_TERMINAL_MULTIPLEXING.md` | Terminal subsystem notes. |
| `docs/architecture/phase-{a,c,d,e,f}-*.md`, `docs/architecture/universal-agent-platform.md` | Six short architecture notes covering *past* internal phases. |
| `artifacts/*.md`, `artifacts/*.json` | Historical validation/stress-test outputs. **Provenance and date unverified**; see §B8. |

> **Gap:** The repository contains no instructions file that constrains an AI engineering agent.
> `AGENTS.md` is created by this phase (see root `AGENTS.md`).

## B5. Package management and runtime requirements

| Property | Value |
|---|---|
| Monorepo | npm workspaces — `workspaces: ["packages/cli"]` (single workspace) |
| Package manager | npm; `package-lock.json` present (130,958 bytes), lockfileVersion 3 |
| Root manifest | `eamilos` **v1.9.0**, `"private": true`, `"type": "module"` |
| Publishable package | `@eamilos/cli` **v1.9.0**, `publishConfig.access: public` |
| Declared engine | `node >= 20.0.0` |
| Toolchain used in Phase 00 | **Node v20.20.2, npm 10.8.2, Linux x64 (glibc)** |
| Runtime dependencies | 13 direct (`acorn`, `better-sqlite3`, `chalk`, `commander`, `execa`, `nanoid`, `opencode-ai`, `ora`, `simple-git`, `ws`, `yaml`, `zod`, `node-pty`) |
| Dev dependencies | 8 direct (`@types/*`, `esbuild`, `rimraf`, `typescript`, `vitest`, `@vitest/coverage-v8`) |
| Native modules | `better-sqlite3`, `node-pty` (both require compilation or prebuilds) |

### B5.1 CRITICAL: clean install is broken

```
$ npm ci
npm error code 1
npm error path .../node_modules/opencode-ai
npm error command sh -c node ./postinstall.mjs
npm error notsup Unsupported platform for opencode-linux-x64-musl@1.17.13:
        wanted {"os":"linux","cpu":"x64","libc":"musl"} (current: ... "libc":"glibc")
npm error It seems your package manager failed to install the right opencode CLI package.
```

- **Defect:** `opencode-ai@^1.17.13` resolves its musl variant on a glibc host, and its
  `postinstall` script aborts the whole workspace install.
- **Impact:** `npm ci` — the command the repository's own CI workflow runs — **fails on Linux/glibc**.
  This is a Phase 01 blocker for "Reproducible installation".
- **Workaround used to obtain the rest of this baseline (recording only, NOT a fix):**
  ```bash
  npm install --ignore-scripts
  npm rebuild better-sqlite3 node-pty
  ```
  This produced a usable tree: `added 200 packages`.
- **Not yet investigated:** why the wrong libc variant is selected (lockfile content vs. npm's
  `libc` field resolution) and whether the same failure occurs on macOS/Windows. CI matrix claims
  three OSes × two Node versions; the install step would fail at least on Linux/glibc runners.

## B6. CI configuration

`.github/workflows/`:

| Workflow | Trigger | Content |
|---|---|---|
| `ci.yml` | push/PR to `main` | Matrix `ubuntu-latest`, `macos-latest`, `windows-latest` × Node `20`, `22`. Steps: `npm ci` → `typecheck` → `npm test` → `npm audit --audit-level=high \|\| true` → `npm run build`. |
| `release-prepare.yml` | `workflow_dispatch` | Version validation, tests, build, `npm pack --dry-run`, optional version bump + tag. |
| `release.yml` | (present) | Release publishing. |

Observations:

1. `npm ci` fails on Linux/glibc (B5.1) — so `ci.yml` **cannot be green on ubuntu-latest** as written.
2. `npm audit --audit-level=high || true` — the vulnerability gate **can never fail the build**.
   Directive N.6 explicitly forbids treating non-blocking vulnerability checks as proof of security.
3. CI status history is **UNVERIFIED**: the sandbox has no GitHub Actions credentials, and no
   branch-protection or check-run data was queried. Do not claim "CI passes" until observed.

## B7. Baseline checks — commands and outcomes

All commands run from `packages/cli` unless stated. Node v20.20.2, Linux x64.

| # | Check | Exact command | Exit | Result |
|---|---|---|---|---|
| E-01 | Install (clean) | `npm ci` | **1** | **FAIL** — `opencode-ai` postinstall `EBADPLATFORM` (musl vs glibc) |
| E-01b | Install (workaround) | `npm install --ignore-scripts && npm rebuild better-sqlite3 node-pty` | 0 | 200 packages; native rebuild OK |
| E-02 | Typecheck (src) | `npx tsc -p tsconfig.json --noEmit` | **0** | PASS, no diagnostics, 14.3 s |
| E-02b | Typecheck (all) | `npm run typecheck` (`tsconfig.json` + `tsconfig.ui.json`) | **0** | PASS, 18.0 s |
| E-03 | Build | `npm run build` (`tsc -p tsconfig.build.json && node src/tui/bundle.js`) | **0** | PASS. `dist/` = 8.9 MB. UI bundle `dist/eamilos-ui.js` = 424.2 kb (+ 882.7 kb map), esbuild 149 ms |
| E-04 | Tests | `npx vitest run` | **0** | **113 test files / 628 tests passed**, 36.07 s. 1 stderr warning: un-awaited `expect(...).resolves` in `FleetIntelligence.test.ts:28` (will fail on next Vitest major) |
| E-05 | Security | `npm audit --audit-level=high` | 0 | **16 vulnerabilities: 3 critical, 7 high, 6 moderate** |
| E-06 | CLI help | `node bin/eamilos --help` | 0 | PASS — 34 top-level commands listed |
| E-07 | CLI version | `node bin/eamilos -V` | 0 | `1.9.0` |
| E-08 | Harness discovery | `node bin/eamilos agents list` | 0 | PASS — **35 catalog entries** rendered |
| E-09 | Readiness probe | `node bin/eamilos agents doctor` | 0 | PASS — 35 entries, all `ENOENT` (nothing installed in sandbox) |
| E-10 | Config validate | `node bin/eamilos validate` | 0 | **FAIL semantically** — "No config file found" (expected in clean dir); process still exits 0 |
| E-11 | Doctor | `node bin/eamilos doctor` | 0 | 5 passed / 2 warnings / 4 failed. **Defect below** |
| E-12 | Mission create | `node bin/eamilos mission create "..."` | 0 | PASS — mission persisted, JSON returned |
| E-13 | Mission list | `node bin/eamilos mission list` | 0 | PASS |
| E-14 | **Mission run** | `node bin/eamilos mission run "..."` | 0 | **FAIL functionally** — see B7.2 |
| E-15 | **Harness execution** | `node bin/eamilos agents run claude-code "say hello"` | 0 | **PASS** with a realistic stub harness — see B7.3 |
| E-16 | TUI startup | `node bin/eamilos ui` under a PTY (`script -qec`), killed at 12 s | 124 (timeout) | PASS — full-screen alternate-buffer UI renders; 652 KB of frames in 12 s |
| E-17 | TUI startup (no TTY) | `node bin/eamilos ui < /dev/null` | 0 | Degrades to line mode, exits cleanly, **no output** |

### B7.1 `doctor` reports false failures

```
❌ Core dependencies
   Missing: path, fs, os, crypto
```

`path`, `fs`, `os`, `crypto` are **Node.js built-in modules**. They cannot be "missing". This is a
false-negative in `commands/doctor.ts`: it appears to check a package-manifest dependency list
rather than `require`-ability. A diagnostic tool that cries wolf on every run trains users to
ignore it. **Defect, low severity, high nuisance.** Also `"1.0 GB free — low but functional"` is
reported as a *warning* in a sandbox with ample space; the threshold is unverified.

### B7.2 CRITICAL — the mission/loop path never reaches harness execution

```
$ node bin/eamilos mission run "Create a file c.txt with content hi"
Mission created: mission_9ea93273-...
Mission finished with status: active
Loop: 10 iterations, 0 executions
```

Loop event tail and persisted state (`.eamilos/loops/<id>.events.jsonl`, `.eamilos/loops/<id>.json`):

```
interpret.completed | action: PLAN, reason: "The mission has no authoritative tasks; create a
                      bounded deterministic plan from the mission goal."
approval.granted    | action: PLAN
plan.completed      | planned: false, message: "Laya submitted 0 authoritative proposal(s)."
loop.escalated      | reason: "Maximum planning budget reached"

status: ESCALATED, iterations 10, decisions 10, plans 10, executions 0, stagnantIterations 10
```

**Root cause (traced):**

1. The mission starts with `taskIds: []`.
2. `DeterministicStrategicEngine.decide()` correctly returns `DECOMPOSE`
   (`The mission has no authoritative tasks; create a bounded deterministic plan from the mission goal.`).
3. `DecisionApplier.plan()` delegates to `LayaPlanningEngine`, which requires a **Laya model adapter**
   to emit `TaskProposal`s.
4. `IntelligenceFactory.createLayaFromEnvironment()` supplies `FallbackLayaAdapter` when no Laya
   provider is configured. Fallback yields **0 proposals**.
5. Therefore no task is ever created, `EOMPOSE` makes no progress, the stagnation guard trips, and the
   loop escalates at iteration 10.

**Consequence:** out of the box, and with no external intelligence provider configured, **EamilOS
cannot execute a single task through its flagship `mission run` interface.** The only path that
performs real work is `agents run <agent> <prompt>`, which bypasses the mission, task graph,
scheduler, checkpoint and validation machinery entirely.

This single defect explains most of the discrepancy between the repository's architectural ambition
and its observed behaviour. It is the **primary Phase 01 and Phase 02 target**.

### B7.3 Harness execution does work (correcting an earlier false negative)

First probe used a stub `claude` that exited immediately; the runtime reported
`Unable to write prompt to agent stdin` / `permission_denied`. **That was a fixture artefact**, not a
product defect: an already-exited process has no writable stdin, and the runtime correctly refused to
pretend otherwise. Re-tested with a stub that blocks on `read`:

```sh
claude --version        -> "claude 9.9.9"
read -r line            -> "FAKE CLAUDE GOT: say hello"
```

```bash
HOME=/tmp/smoke-home PATH=/tmp/fakebin:$PATH node bin/eamilos agents run claude-code "say hello"
# stdout: FAKE CLAUDE GOT: say hello / {"type":"result",...}
# .eamilos/executions.json: status "completed", agentId "claude-code"
```

**Conclusion:** the universal agent runtime → PTY/child-process → streamed output → persisted
execution record chain **functions**. This is the preserved foundation Phase 01 builds on.

### B7.4 Readiness gating is coarse but binding

`agents doctor` reported `⚠ claude-code: Native login is required` for an installed stub, because
`AuthenticationManager` looks only for `~/.claude.json`/env vars and treats absence as *missing*,
which then makes the scheduler refuse to run (`Error: Agent claude-code is not ready: Native login
is required`). Creating an empty `~/.claude.json` flipped the status to `ready`.

This is a **usability and correctness risk**: authentication readiness is inferred from a *file
existence check*, not from the harness's own state. A harness can be fully authenticated through a
mechanism EamilOS does not model (keychain, browser session, enterprise SSO, `auth status` subcommand)
and still be blocked. Conversely, a stale config file reports `ready` for a deauthenticated harness.
Phase 03 must replace inference with provider-authoritative probing where the provider supports it.

### B7.5 Dependency vulnerabilities (E-05)

| Package | Severity | Advisory theme | Fix |
|---|---|---|---|
| `@simple-git/argv-parser` / `simple-git` | **critical** | `VISUAL` env var omitted from unsafe-editor detection | `simple-git@4.3.0` — **breaking** |
| `cross-spawn` | **critical** | Windows command injection via batch files / backslash-quote | `npm audit fix` |
| another critical | **critical** | see `npm audit` | varies |
| `brace-expansion` | high | 6 DoS advisories (unbounded expansion/recursion) | `npm audit fix` |
| `@vitest/mocker` / `vitest` | moderate | path traversal, unauthenticated mock registration | `npm audit fix` |
| `glob` / `rimraf` | moderate | AbortSignal bypass, brace-in-path ignore bypass | `rimraf@6` — **breaking** |
| `minimatch` | moderate | globparts amplification, `escape()` mismatch | `npm audit fix` |

Two of these matter directly to EamilOS's threat model:
- **`cross-spawn` Windows command injection** — EamilOS spawns provider CLIs with user-influenced
  arguments. Windows is an advertised CI target.
- **`simple-git` editor detection** — EamilOS drives Git operations on user repositories.

Per directive N.6 these are recorded now and assigned to Phase 11 (with the two criticals pulled
forward if they become reachable during Phases 02–07).

### B7.6 Test suite is NOT hermetic — passes only on a clean tree

`src/__tests__/ComposableRuntime.test.ts` constructs an `EventSourcedSession` with a **fixed,
repository-relative path**:

```ts
new EventSourcedSession('test-runtime-session', { count: 0 }, '.eamilos/test-session-events')
```

The event log is append-only and the test never cleans up. Reproduced deterministically:

```
run 1 (clean)  -> 4 tests passed            (2 events written)
run 2 (dirty)  -> AssertionError: expected [...] to have a length of 2 but got 4
rm -rf .eamilos/test-session-events
run 3 (clean)  -> 4 tests passed
run 4 (dirty)  -> AssertionError ... but got 6
```

**Consequences:**
1. The headline "628 tests pass" is **only true on a fresh tree**. On a developer machine the suite
   fails on re-run. CI hides this because every CI job starts clean.
2. It is the same class of defect the directive warns about: a green suite that does not prove what it
   appears to prove (T.1.21, R-J07).
3. It also means the repository's test isolation standard is not yet established — relevant to
   Phase 01 WP 01-6.

The Phase 00 exit state for this workspace was restored to clean (`.eamilos/` artefact removed), so the
recorded 628-pass figure remains valid **for a clean tree**.

## B8. What could NOT be verified in Phase 00

| Item | Reason | Consequence |
|---|---|---|
| CI run history / branch protection | No GitHub Actions credentials in sandbox | Cannot assert "CI is green" |
| Behaviour on macOS / Windows | Linux x64 only | Three-platform CI claim is **UNVERIFIED**; `node-pty` and `better-sqlite3` are the usual failure points |
| Real harness execution | No real harness installed; no provider accounts | E-15 proves the *plumbing*, not provider compatibility |
| `artifacts/*report*.md` provenance | No generator command, no commit hash, no date inside | Treated as **historical, non-authoritative** |
| Published npm artifact `@eamilos/cli@1.9.0` | `npm view @eamilos/cli version` → **`1.8.3`** | **`1.9.0` is not published.** `README`'s `npm install -g @eamilos/cli` installs 1.8.3, i.e. *older code than the repository* |
| `EAMILOS_COMMAND_AUDIT.md` "27/27 fully working" | Authored 2026-07-02 on Windows 10 / Node v24.15.0 / v1.8.0 | Superseded by this baseline; must not be cited as current evidence |
| Token/quota behaviour of any provider | Not usable in sandbox | All quota reasoning in Phase 04 is spec-only until measured |

## B9. Structural inventory (headline numbers)

| Metric | Value |
|---|---|
| Tracked files | 817 |
| TypeScript source files (non-test) | 652 |
| TypeScript source lines (non-test) | 94,551 |
| Test files | 113 |
| Test lines | 10,186 (**≈ 9.7 %** of source LOC) |
| Test cases | 628 |
| Source directories under `packages/cli/src` | 90+ subdirectories |
| Catalog harness definitions | **35** |
| Dedicated multi-agent adapters | 7 (`AiderAgent`, `ClaudeCodeAgent`, `CodexCliAgent`, `DeepSeekHarnessAgent`, `GeminiCliAgent`, `GooseAgent`, `OpenCodeAgent`) |
| CLI top-level commands | 34 |

Directories with **zero** tests: `commands/` (except `hello`), `detection/`, `terminal/`,
`tui/services/`, `core/session/`, `core/routing/`, `core/planning/`, `core/providers/`,
`core/workspace/`, `core/validation/`, `core/git/`.

> The tested surface is concentrated in `core/execution`, `core/loop`, `core/mission`,
> `core/approvals`, `core/distributed-mission` and `core/intelligence`. The *interfaces* (CLI, TUI),
> the *session orchestrator*, and the *workspace/Git layer* — three of the four places where real
> system behaviour actually happens — are effectively untested.

## B10. Baseline verdict

EamilOS at `8abf4da` is a **large, coherently typed, well-modularised TypeScript system that
compiles, builds, and passes 628 unit tests, and which cannot complete its headline workflow end to
end.**

- The engineering *craft* is real: strict TypeScript across 94 k LOC with an exit-0 typecheck, a
  working build pipeline, a real TUI, a 35-entry harness catalog with adapters, a functioning
  low-level agent execution path, and meaningful unit coverage of its domain core.
- The *product* is not real yet: the primary user path (`mission run`) does no work, the TUI is not
  connected to the mission runtime, the interfaces and the runtime disagree about what "the system"
  is, and there is no resource/quota/free-tier intelligence at all.

That combination — substantial verified components, absent verified integration — is exactly the
condition Master Directive 000 anticipated and authorised this programme to repair.
