# Skipped-test register

All skips are platform-conditional or runtime-probed (never unconditional), with reason recorded.

## DiscoveryResolver.test.ts
- Test 6: non-executable file — `skipIf` on win32 (Windows has no POSIX executable bit; the assertion is POSIX-meaningful).
- Test 7: symlink identity — `skipIf` on win32 (Windows cannot create a POSIX-style file symlink without elevation).
- Test 10: platform-conditional assertion (win32 vs POSIX pipe semantics) — not a skip; both branches assert real behaviour.

## SkillImport.test.ts
- Executable-bit assertion: `process.platform === 'win32' ? false : true` (Windows has no POSIX mode bit; the capability is still asserted).
- Symlink: directory `'junction'` on win32 vs `/etc/passwd` file symlink on POSIX.
- Case-insensitive collision test: probes `CaseProbe`/`caseprobe`; calls `ctx.skip()` when the filesystem is case-insensitive. Not an unconditional skip — it is a runtime probe.
- FIFO test: silently returns when `mkfifo` is absent on Windows. Pre-existing behaviour; retained as a skip candidate because `mkfifo` is unavailable on Windows and the test cannot meaningfully run there. Recorded here so the gap is visible rather than hidden.

## Skipped-test count (latest green Windows run)
- 50 skipped / 2030 passed / 2080 total across 248 files.
