# Defect register — regression repair

Each entry: defect, root cause, fix, verification.

## GraphRuntime bounded retry (GraphCompiler / GraphRuntime)
- Defect: `verification.checks` entries were written as `file_exists:...` but `GraphCompiler.ts` wraps every check as `command_succeeds:<check>`, so `file_exists:REMEDIATED.txt` was executed as a shell command and never satisfied.
- Fix: replaced `file_exists:REMEDIATED.txt` with `node verify-remediated.js` and `test -f NEVER_CREATED.txt` with `node verify-never.js`, writing both helper scripts into the workspace before publish (no `file_exists:` in `checks`).
- Verification: `GraphRuntime.test.ts` 31/31 pass.

## DiscoveryResolver Windows pipe semantics
- Defect: test 10 asserted POSIX `timedOut=true`; on Windows the batch host pipe is closed by the parent so the probe completes.
- Fix: platform-conditional assertion (win32: `timedOut=false`, `ok=true`, `version='2.0.0'`; POSIX: `timedOut=true`, `ok=false`). Tests 6/7 skipped on Windows (non-executable / symlink identity).
- Verification: suite 18 passed / 2 skipped.

## GitWorkspaceIsolator Windows path / symlink
- Defect: Git worktree paths exceeded Windows limits (`'$GIT_DIR' too big`) and symlink creation used `'dir'` which requires elevation.
- Fix: `safeComponent` shortened with SHA-256 digest suffix; worktree-list assertion normalises backslashes; symlink uses `'junction'` on win32.
- Verification: 16/16 pass.

## WorkerDaemon executable resolution on Windows
- Defect: `isExecutableUsable` treated any command lacking `/` as a PATH lookup, breaking absolute/backslash Windows paths; fixture harnesses were `.cmd`/batch which cmd closes prematurely.
- Fix: import `delimiter, isAbsolute` from `node:path`; absolute/backslash paths checked with `existsSync`; PATH split uses `delimiter`. Fixtures rewritten as Node `.js` scripts via `process.execPath` returning `FixtureHarness {command,args,script}`.
- Verification: 7/7 pass.

## Continuity / distributed harnesses
- Defect: harness fixtures were shell/batch scripts that behave differently on Windows; `$$` collapsed by `String.replace`.
- Fix: Node `.js` recorder/replacement harnesses via `process.execPath`; `CrossHarnessContinuation` uses `HarnessSpec {command,args}` with win32 Node (bash lang) / `powershell.exe -NoProfile -NonInteractive -File` (python lang); POSIX keeps shebangs.
- Verification: CollaborativeMemoryContext, DistributedContinuation (10/10), CrossHarnessContinuation pass.

## ProcessLiveness Windows backend
- Defect: `readProcessIdentity` had no Windows backend; identity fell back to `pid_only` and each cold probe launches PowerShell (~3–4s), timing out the 5s default under load and causing forged-startTime / strength mismatches.
- Fix: Windows backend via `spawnSync('powershell.exe ... Get-Process ... StartTime.Ticks')` with `/^\d+$/` validation and 20s timeout; module-level `ownStartTime` cache for `process.pid` (win32 only; arbitrary-PID caching deliberately avoided for PID-reuse safety).
- Verification: ProcessLiveness tests pass with `beforeAll` warm-up and 30s hooks; ProductionLivenessWiring bundles source with `esbuild.buildSync` and passes 7/7.

## DurableReservations bundling
- Defect: test required a `dist/` build that does not exist pre-build.
- Fix: bundle `src/core/resources/DurableReservations.ts` with `esbuild.buildSync` to `durable-reservations.cjs`; removed `DIST`.
- Verification: 11/11 pass.

## SkillImport platform assumptions
- Defect: executable-bit assertion and symlink test assumed POSIX; case-collision test assumed case-sensitive FS.
- Fix: executable flag asserts `process.platform === 'win32' ? false : true`; symlink uses directory junction on win32; collision test probes `CaseProbe`/`caseprobe` and calls `ctx.skip()` on case-insensitive FS.
- Verification: pass (FIFO test still silently returns when `mkfifo` absent — pre-existing; registered in SKIPPED-TEST-REGISTER).

## TerminalSessionManager shell re-interpretation wiring (P07-AC-293)
- Defect: detector existed but was never called from the launch path; on Windows every command went through cmd.exe so ordinary arguments were refused as hostile.
- Fix: resolve launcher first; shell involved only for `.cmd`/`.bat`; build cmd.exe line with `quoteForCmdExe` and `windowsVerbatimArguments: shellInvolved`; `shell: false`; `stopSession` uses `taskkill /pid /t /f` and awaits the tree kill (reports `SIGKILL`).
- Verification: CommandSafety.test.ts structural assertions updated to current wiring; targeted terminal/process suites pass.

## Continuity EPERM cleanup (Windows handle races)
- Defect: `afterAll` `rmSync` on test roots failed `EPERM` because SQLite handles (`EngineeringMemoryStore`) and terminal child processes still held directories.
- Fix: close `EngineeringMemoryStore` before removal; retry `rmSync` (maxRetries/retryDelay); await terminal shutdown.
- Files: `HandoffEndToEnd.test.ts`, `ProductionContinuity.test.ts`, `ProductionHandoff.test.ts`.

## IntegratedDemonstration CRLF (Windows)
- Defect: `cmd /c echo ...> output.txt` writes `\r\n`; contract expects exact content.
- Fix: artifact written by Node (`process.execPath -e ... writeFileSync`) so content is identical on every platform.

## Symlink EPERM (Windows)
- Defect: `symlinkSync(..., 'dir')` requires elevation on Windows (`EPERM`).
- Fix: `Phase20Boundaries.test.ts` and `StudioServer.test.ts` use `'junction'` on win32.

## CommandSafety source assertion (stale)
- Defect: test asserted literal source token `shell: shellInvolved`; implementation correctly uses `shell: false` with explicit cmd.exe for batch shims.
- Fix: assertion now checks `shell: false`, launcher gating by `shellInvolved`, and `windowsVerbatimArguments: shellInvolved`.

## ExecutionBenchmarks / GraphRuntime fanout timing under load
- Defect: wall-clock ratio and 60s fanout bound truncated under Windows process-spawn contention (Defender/antivirus scan each spawn).
- Fix: `vitest.config.ts` caps Windows `maxWorkers` at 2 (`Math.max(1, Math.min(2, availableParallelism() - 1))`); GraphRuntime fanout bound raised to 120s with documented root cause (several complete graph runs with real Git worktrees and processes; ~45s uncontended). `vi.setConfig({ testTimeout: 30_000 })` added to git/process-heavy suites (CompetitiveExecution, ArtifactAdmission, ChangesetIntegration) because real Git startup on Windows is not a 5s operation under load.
- Git launch failures (`error launching git: Access is denied`) retried in `LocalParallelExecution.test.ts` and `WorkspaceIsolationWiring.test.ts`.
