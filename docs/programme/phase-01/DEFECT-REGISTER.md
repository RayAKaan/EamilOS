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
| EAM-P01-DEF-011 | P2 | Other test suites still write repo-local `.eamilos/` state | **OPEN** | — |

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
