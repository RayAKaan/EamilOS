# Phase 01 — Defect Register

**Directive:** EAMILOS-MD-001 (Phase 01 — System Recovery, Functional Foundation and Verified Execution)
**Register IDs:** `EAM-P01-DEF-NNN`
**Statuses:** `OPEN` · `IN PROGRESS` · `CLOSED` · `BLOCKED`
**Discipline:** `OBSERVE → REPRODUCE → DIAGNOSE → REPAIR → REGRESSION TEST → VERIFY → RECORD`

Every entry below records a defect that was **observed on the installed product or the
repository as it actually was**, not a hypothetical risk. Where a defect is closed, the
closing commit and the verification commands are both recorded so the claim can be re-checked
rather than taken on trust.

> Governance note carried forward: Phase 00's acceptance record was never marked
> `FOUNDER_ACCEPTED`. Phase 01 work proceeded under MD-001's "AUTHORIZED CURRENT SCOPE"
> header. This is not reconciled yet and must be closed out at CP-12 — it is not something
> this register can resolve on the founder's behalf.

---

## Summary

| ID | Severity | Title | Status | Closed by |
|---|---|---|---|---|
| EAM-P01-DEF-001 | P0 | Clean `npm ci` fails — `EBADPLATFORM` on `opencode-ai` | **CLOSED** | `e9e9fde` |
| EAM-P01-DEF-002 | P2 | `doctor` reports Node.js built-in modules as missing | **CLOSED** | `047e848` |
| EAM-P01-DEF-003 | P1 | `validate` never signals failure (always exits 0) | **CLOSED** | `047e848` |
| EAM-P01-DEF-004 | P2 | `ComposableRuntime` test writes into the repository (non-hermetic) | **CLOSED** | `047e848` |
| EAM-P01-DEF-005 | P1 | Harness discovery never exits when a harness blocks on `--version` | **CLOSED** | `107f150`, `fee7aa1` |
| EAM-P01-DEF-012 | P1 | Workspace containment was textual — a symlink escaped the workspace | **CLOSED** | `4c3e716` |
| EAM-P01-DEF-013 | P1 | Session stop waited a flat 3s, never escalated, leaked grandchildren | **CLOSED** | `5bd8b00` |
| EAM-P01-DEF-011 | P2 | Test suites wrote state into the repository | **CLOSED** | `960d060` |
| EAM-P01-DEF-014 | P1 | CI security gate could never fail (`\|\| true`) | **CLOSED (gate) / OPEN (advisories)** | CP-11 |

Severity definitions (per MD-001): **P0** = prevents install, build, launch, configuration,
discovery, or invocation of a real harness, or causes unauthorised charge, destructive write,
credential exposure, or state corruption. **P1** = a primary Phase 01 path produces a wrong or
unusable result. **P2** = correctness or hygiene defect with a workaround.

---

## EAM-P01-DEF-001 — Clean `npm ci` fails (P0) — CLOSED

**Observed.** A clean checkout could not be installed. `rm -rf node_modules && npm ci` aborted
with `EBADPLATFORM`, naming `opencode-ai` and reporting `notsup libc musl (current glibc)`.

**Reproduced.** Reproduced in a pristine directory containing only the manifests
(`/tmp/repro`), so no local state was involved. Then reduced further: a plain
`npm install opencode-ai@1.17.13` in an otherwise empty project failed **identically**.

**Diagnosis.** Two upstream faults compounding, plus one EamilOS decision that made them fatal:

1. `opencode-ai@1.17.13` declares `libc: musl`-gated optional platform packages. npm 10.8.2
   attempts to install them on a glibc host and fails the platform check. Its `postinstall.mjs`
   then `require.resolve`s a platform package over a candidate list and **aborts** instead of
   degrading when none is found.
2. EamilOS declared `opencode-ai` as a hard `dependency` even though it is a *runtime-discovered*
   tool. A repository-wide grep confirmed **no module ever imports it** — it is only ever invoked
   by name through `PATH` or `npx`. The hard dependency therefore bought nothing and converted an
   upstream optional-package quirk into an un-installable product.

**Repair.** Moved `opencode-ai` from `dependencies` to `optionalDependencies` in
`packages/cli/package.json` and regenerated the lockfile. No import graph changed, because there
was no import graph.

**Rejected alternative.** `bundleDependencies` — would have vendored roughly 30 MB of foreign
platform binary into the package to work around a bug that is not ours.

**Verification.**

| Check | Result |
|---|---|
| `rm -rf node_modules packages/cli/node_modules && npm ci` | exit 0 |
| `tsc --noEmit` | exit 0 |
| `npm run build` | exit 0 |
| `bin/eamilos -V` | `1.9.0` |
| `better-sqlite3` create table / `node-pty` spawn | functional |

**Not claimed.** This does not make `opencode-ai` installable on musl/glibc-mismatch hosts — that
is an upstream packaging defect. It makes its absence non-fatal, which is what a
runtime-discovered tool should have been all along.

---

## EAM-P01-DEF-002 — `doctor` reports built-ins missing (P2) — CLOSED

**Observed.** `eamilos doctor` reported `path`, `fs`, `os` and `crypto` as missing runtime
dependencies on a working install.

**Reproduced.** Ran `doctor` against the packed install; the failures were deterministic.

**Diagnosis.** `checkDependencies` used `require(dep)` inside a `try/catch` in an **ESM** package.
In ESM there is no `require` binding, so the call threw `ReferenceError: require is not defined`
for *every* name, and the `catch` reported each as "missing". Proved directly in node:
`require('path')` throws while `builtinModules.includes('path' | 'fs' | 'crypto')` is `true` for
all three. A false negative that could never pass.

**Repair.** Replaced the check with a `builtinModules` membership test for built-ins plus
`import.meta.resolve` for the 12 real runtime dependencies. Function now exported so it is
testable.

**Verification.** `doctor` prints `✅ Core dependencies`; regression test asserts built-ins are
not reported missing.

---

## EAM-P01-DEF-003 — `validate` always exits 0 (P1) — CLOSED

**Observed.** `eamilos validate` exited 0 for a missing config file and for invalid YAML.

**Diagnosis.** `validateCommand` returned `Promise<void>` and printed its complaints, but nothing
propagated failure to the process exit status, so no script or CI step could gate on it. A
validator that cannot fail is not a validator.

**Repair.** `validateCommand` returns `boolean`; `src/index.ts` sets `process.exitCode = 1` when
invalid. `validateConfig` is exported for programmatic use.

**Verification.** Missing config → 1 · garbage YAML → 1 · unrecognised config → 1 · valid
config → 0. All four measured on the packed install, reading the binary's own status (not a
pipe's).

---

## EAM-P01-DEF-004 — Non-hermetic `ComposableRuntime` test (P2) — CLOSED

**Observed.** The suite passed on a first run and failed on a re-run, so the baseline was not
reproducible.

**Diagnosis.** The test wrote its session state into the repository's own working directory and
read prior state back on the next run. `EventSourcedSession` defaults its root to
`join(process.cwd(), '.eamilos', 'session-events')` and `append()` calls `load()` first, so the
second run replayed the first run's events — the test was consuming its own output.

**Repair.** Each test gets an isolated `mkdtempSync` root and an `afterEach` removal.

**Verification.** Two clean serial runs: 113/113 files, 628/628 tests, both times. (Serial, not
concurrent — see the recorded trap about running vitest alongside a build on this 2-CPU box,
which produced a spurious failure earlier.)

---

## EAM-P01-DEF-005 — Discovery never exits when a harness blocks (P1) — CLOSED

This is the CP-06 blocker and the most instructive defect in the phase, because the first two
attempts to write a regression test **passed against the broken code**.

**Observed.** With a fixture harness on `PATH` whose `--version` blocks, discovery did not
finish. Measured with an external ceiling:

| Command | Result |
|---|---|
| `agents doctor claude-code` (single agent) | 0.85 s |
| `agents list` | 90 s — killed at ceiling, **still running** |
| `agents doctor` | 300 s — killed at ceiling, **still running** |

The single-agent path being fast while the fleet path hung pointed at per-agent iteration, and
the results *were* printed correctly before the hang — every discovery answer was right; the
process simply never exited.

**Reproduced.** Built four fixture harnesses in `/tmp/fx/bin` (one healthy, one hanging, one
exiting 127, one requiring interactive login) and ran discovery with that `PATH`. Also proved
the hang is caused by the hanging harness specifically: the same command with that one fixture
removed returned in 0.8 s.

**Diagnosis.** Not a missing timeout — the probe's promise *did* settle within its 3 s bound. The
probe spawned with `stdio: ['ignore', 'pipe', 'pipe']` and on timeout called `child.kill()`,
which signals only the direct child. A harness that is a shell or `npx` wrapper leaves a
**grandchild** that inherits the stdout/stderr pipe descriptors; those descriptors stay open, so
the pipe streams never emit `end`, and the inherited handles keep the Node event loop alive. The
command printed its results and then waited forever. Iterating 35 agents made it a 35-fold hang.

**The false start, recorded deliberately.** Two regression tests were written first and both
**passed against the unfixed implementation**, because they measured how long the probe's promise
took to settle — which was never the broken part. A test that cannot fail is not evidence. They
were deleted and replaced with a test that runs a real child process and requires that process to
**exit on its own**. That version fails on the old code (15.1 s, still alive at the ceiling) and
passes on the new code (0.5 s). The counterfactual was run in both directions.

**Repair.** All four copies of the probe now delegate to one helper,
`core/agents/universal/probeProcess.ts`: POSIX `detached: true` so the child leads its own
process group; on timeout the **whole group** is signalled (SIGTERM, then SIGKILL after 250 ms);
both pipe streams are destroyed; the child and timers are `unref`'d; the result settles exactly
once. Windows uses `taskkill /t /f` and destroys the pipes.

**The defect had four copies.** Repairing only the registry one would have left the same hang
latent in `AgentDoctor.probe` (reachable via `agents doctor --deep`), `InstallationVerifier.probe`
and `AgentInstaller.run`. All four are now on the shared helper and keep their own result shapes
and user-visible error wording.

**Verification — installed product, not source tree:**

| Scenario | Before | After |
|---|---|---|
| `agents list`, hostile `PATH` | 90 s → killed, still running | 3.4 s, exit 0 |
| `agents doctor`, hostile `PATH` | 300 s → killed, still running | 3.4 s, exit 0 |
| `agents list`, no harnesses on `PATH` | — | 0.44 s, exit 0 |
| `agents doctor --deep` | same latent defect | 0.8 s, exit 0 |
| Discovery results | — | unchanged (`ENOENT` / login required / timeout / broken install) |
| Surviving probe processes after exit | present | **none** |
| Full suite | — | 114/114 files, 639/639 tests |

**Scope limit, stated plainly.** This makes discovery *bounded*, not *fast*. Probing is still
sequential: a hostile `PATH` costs one 3 s bound per blocking harness, so 3.4 s here is one
blocking fixture, not a ceiling. Parallel probing and caching are later work and are not claimed.

**Explicitly not done.** The legacy `AgentRegistry.runCommand` path — including its
`npx --no-install opencode-ai` fallbacks — was left exactly as it was. It is not reachable from
the fleet commands, and retiring or merging a runtime path requires demonstrated parity and
belongs to Phase 02. It is recorded in the duplicate execution path map for that phase rather
than quietly changed here.

---

## EAM-P01-DEF-011 — Repo-local test state (P2) — OPEN

**Observed.** After a full suite run, `find .eamilos -type f` shows the suite still writes
`.eamilos/comms/`, `distributed/missions.sqlite`, `loops/`, `mission-policies/`, `missions/` and
`test_session.json` into the repository.

**Why it is P2 and not P0.** The writes are idempotent — repeated runs still pass — so they were
not the cause of the DEF-004 flake. They are a real hygiene and isolation problem, and they mean
a fresh clone's own working tree is a test input.

**Status.** Open, scheduled for CP-10 (isolation and regression), not yet repaired. Fixing it
means giving each suite an isolated root, which is a broader change than CP-06 warranted and
should not be smuggled in under a discovery defect.

---

## EAM-P01-DEF-012 — Symlink escapes workspace containment (P1) — CLOSED

**Observed.** A workspace containing `link -> ../outside` accepted `link/target.txt` as safe. The
write landed outside the workspace: `../outside/victim.txt` was overwritten with attacker content.

**Reproduced.** Real directories, real symlinks, no mocking — the defect is about what the OS does
with a path. Verified through `PathValidator` directly, then end-to-end against the exact sequence
`Workspace.writeArtifact` performs.

**Diagnosis.** Containment was decided **textually**. The validator rejected `..`, absolute paths and
any string that escaped lexically, then approved the remainder. A symlink contains no traversal
sequence and resolves *lexically* under the root, so it passed every check — while the OS followed it
out of the sandbox. The check was correct about strings and wrong about filesystems.

**Repair.** Containment is now decided on the **real** path. `realPathOf()` fully resolves a target
and tolerates two cases that a naive `realpath` mishandles:

- **Target does not exist yet** (the normal case on a write): resolve the deepest existing ancestor,
  then rejoin the missing segments, so the comparison is against a real base rather than a guess.
- **Dangling symlink:** the link is followed by hand, because "target missing" must not be read as
  "nothing to escape to". My first version of the helper made exactly that mistake and walked past a
  dangling link; the regression test caught it before commit.

Symlink loops are depth-guarded, and resolution that cannot be trusted is **refused**, not assumed
safe. New rejection rule: `SYMLINK_ESCAPE`.

**Verification.**

| Check | Result |
|---|---|
| 8 new regression tests | pass |
| same tests on pre-repair code | **4 fail**, including the end-to-end write |
| symlink staying inside workspace | still allowed (no false positive) |
| workspace root reached via a symlink | still usable |
| ordinary nested / new paths (`src/deep/new/file.ts`) | still allowed |
| `PATH_TRAVERSAL` / `ABSOLUTE_PATH` | unchanged |
| installed package | `safe=false rule=SYMLINK_ESCAPE` |

**Not claimed.** This is path containment, not a sandbox. It constrains paths that pass through
`PathValidator`; it does not confine a harness process, which can still write wherever its own
permissions allow. `StagingWorkspace` copies trees with its own code path and was **not audited**.

---

## EAM-P01-DEF-013 — Session stop is slow, non-escalating and leaks processes (P1) — CLOSED

**Observed**, with real processes through `TerminalSessionManager`:

| Fixture | Before repair |
|---|---|
| Session exits on SIGINT | `stopSession` took **3001 ms** |
| Session ignores SIGINT | stopped only after the flat wait; no escalation attempted |
| Session spawns `sleep 300` | **grandchild alive after stop**, holding the inherited pipes |
| Session ignores INT and TERM | never SIGKILLed |

The grandchild survivor also kept the *host* process alive, so the diagnostic probe itself had to be
killed — the same event-loop pin as DEF-005, arriving through a different door.

**Diagnosis.** `stopSession` wrote Ctrl-C to stdin and then always waited a flat 3000 ms before
`proc.kill()`. Three faults in one line: the wait was unconditional (no early return when the process
had already exited), `proc.kill()` is SIGTERM to the **direct child only** (no escalation, no tree),
and nothing destroyed the inherited pipes.

**Repair.**

- Sessions spawn `detached` on POSIX so each leads its own process group.
- Ctrl-C on stdin, then **SIGINT → SIGTERM → SIGKILL across the whole group**, budgeted 1.5 s /
  1.5 s / 1 s, returning as soon as the process actually exits.
- At finalise, the group is swept once more and the stdio pipes destroyed.
- The child handle is passed into `finaliseStop` explicitly — the `exit` handler has already removed
  it from the session map, so looking it up there found nothing. **That gap is why the grandchild
  survived the first attempt at this fix**, and it is recorded because the same mistake is easy to
  repeat elsewhere.

**Verification.**

| Fixture | After repair |
|---|---|
| A exits on SIGINT | **1 ms**, main gone |
| B ignores SIGINT | **1.5 s**, main gone (escalated) |
| C spawns grandchild | **1 ms**, main gone, **grandchild gone** |
| D ignores INT and TERM | **3.0 s**, main gone (SIGKILL) |
| survivors after a clean run | **none** |
| full suite | 116/116 files, 651/651 tests |
| pre-repair counterfactual | **3 of 4** new tests fail |
| installed package | `stop=3ms main=gone`, wrapper exits 0 |

**Not claimed.** POSIX only. Windows uses `child.kill()` without `taskkill /t /f`, so **tree
termination on Windows is unverified**. Escalation behaviour depends on the harness actually reading
and honouring signals. And per U.2 in the runtime assessment, callers still cannot distinguish a
clean stop from a failed one — that contract is Phase 02.

---

## EAM-P01-DEF-011 — Test suite writes state into the repository (P2) — CLOSED

**Observed.** After a full suite run, the checkout contained 33 files under `.eamilos/` across six
directories: `comms/messages`, `distributed/missions.sqlite`, `loops`, `mission-policies`, `missions`
and `test_session.json`. `git status` could never be clean after tests.

**Diagnosis.** Not one hardcoded path — a pattern. Roughly twenty stores each computed
`join(process.cwd(), '.eamilos', ...)`, which made the **working directory the de facto state owner**.
The test runner's `cwd` is the package root, so every suite wrote into the checkout. This is also the
mechanism behind DEF-004's non-hermeticity: state survived between runs.

**Repair.** Made the state root an **input** rather than a hardcoded expression:

- `core/stateRoot.ts` — `stateRoot()` / `statePath()`. `EAMILOS_STATE_DIR` wins; otherwise
  `process.cwd()/.eamilos`, so normal CLI behaviour is byte-identical.
- 14 stores switched to `statePath(...)`.
- `vitest.config.ts` gives each run a throwaway temp root, exported through `env` so every worker
  inherits it, cleaned on exit.
- `CallsignRegistry.test.ts` was using the literal `'./.eamilos/test_session.json'` — fixed to an
  `mkdtemp` root (same class as DEF-004).

**A trap worth recording.** The first version of the vitest config *looked* green: the suite passed
and the state directory was gone. But it was green because the config pointed stores at a temp root —
the stores that hardcoded `process.cwd()` had simply not been touched. The guard test caught it: it
asserted the run leaves nothing in the checkout, and failed. **A green run is not evidence the defect
is fixed**; the guard is what made the remaining leak visible.

**Verification.**

| Check | Result |
|---|---|
| Full suite, repo-local state afterwards | **NONE** (was 33 files / 6 dirs) |
| Full suite | 117/117 files, 655/655 tests |
| `tsc --noEmit` | exit 0 |
| `EAMILOS_STATE_DIR` honoured | `validate` runs with no `.eamilos` created in cwd |
| CLI behaviour unchanged | `agents list` exit 0 |
| Pre-existing state migrated? | **No** — deliberately. Choosing where state belongs is Phase 02 |

---

## EAM-P01-DEF-014 — CI security gate structurally unable to fail (P1) — CLOSED (gate); OPEN (advisories)

**Observed.** `.github/workflows/ci.yml`:

```yaml
run: npm audit --audit-level=high || true
```

**Diagnosis.** `|| true` makes the step exit 0 unconditionally. CI was green while the tree carried
**2 critical and 7 high** advisories. This is the exact anti-pattern MD-001 names — a vulnerability
check that cannot fail is not proof of security.

**Repair.** Split into a real gate and an informational report:

```yaml
- name: Security gate — production dependencies
  run: npm audit --omit=dev --audit-level=high
- name: Security report — all dependencies (informational)
  if: always()
  run: npm audit --audit-level=high || true
```

**Verification.** `npm audit --omit=dev --audit-level=high` locally → **exit 1**. The gate can now
fail, and does.

**Partially remediated advisories.** `npm update cross-spawn nanoid` cleared two (production
advisories 5 → 4). Remaining: `simple-git` (critical), `zod` (high), `ws` (high) — all requiring
breaking-major upgrades, which are out of Phase 01 scope and scheduled for Phase 02.

**Honest status.** **The gate is fixed. The vulnerabilities are not.** CI is now expected to be red on
this step, and that is the correct state — it was only ever green because the check was disabled. Do
not report this as "security resolved".

An attempt to fix `ws` by adding it to the root `package.json` was **reverted**: it deduped the
lockfile but changed EamilOS's own dependency surface to address a transitive dev-tool advisory — a
cosmetic fix paying a real cost. See `SECURITY-AND-LIMITATIONS.md` §1b.
