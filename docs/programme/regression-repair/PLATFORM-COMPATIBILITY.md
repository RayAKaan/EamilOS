# Platform compatibility — Windows

## Environment
- Host: Windows, Node `v24.15.0`, `bash` is WSL (`C:\WINDOWS\system32\bash.exe`, no Linux distro), Python `C:\Python314\python.exe`, `pwsh`/`wmic`/`cscript` absent.
- Windows PowerShell startup is ~3.1–3.7 s per invocation; process spawn is scanned by on-access antivirus (ReasonLabs `rsHelper` present), so concurrent spawns cause transient `EACCES`/`EPERM`/timeouts.

## vitest.config.ts (packages/cli)
- `TEMP`/`TMP`/`TMPDIR` redirected to `%LOCALAPPDATA%\eamilos-test-tmp` so test temp is not inside the checkout.
- `EAMILOS_STATE_DIR` / `EAMILOS_TEST_ISOLATION` set for every run; state root removed on exit with retries.
- Windows `maxWorkers` capped at 2 (`Math.max(1, Math.min(2, availableParallelism() - 1))`); POSIX uncapped (CI runners are small).

## Windows-specific behaviours preserved (not weakened)
- No POSIX mode-bit assertions (`0o666`/`0o777`); intent asserted, bits POSIX-guarded.
- Newline-containing filename test is platform-conditional (`it.skip` on Windows with explanation) because Windows cannot represent `\n` in filenames.
- Windows process-tree termination uses `taskkill /pid <pid> /t /f` and reports `SIGKILL`; no POSIX signals/groups.
- `AcceptanceVerifier` uses `%ComSpec%`/`cmd.exe /d /s /c`, `spawn`, `windowsVerbatimArguments: true`, tree-kills timed-out commands.
- `probeProcess` spawns non-batch executables directly on Windows; only `.cmd`/`.bat` go through `cmd.exe /d /s /c`; `cmdQuote` handles spaced paths.

## Platform-conditional tests (documented, not unconditional skips)
- `DiscoveryResolver.test.ts` test 10 (win32 pipe semantics), tests 6/7 (non-executable / symlink identity).
- `SkillImport.test.ts` executable bit, symlink type, case-insensitive FS `ctx.skip()`, FIFO silent return when `mkfifo` absent.
- `IntegratedDemonstration.test.ts` content now platform-identical (Node writer).
- `LocalParallelExecution.test.ts` wall-clock bound `win32 ? 6000 : 1600` (documented).
