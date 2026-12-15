# P07-D-33 — Herdr Core interrupt diagnosis

Recorded under MD-011 §2.1 (preserve evidence) before any repair attempt.

## Environment baseline

| Fact | Value |
|---|---|
| `hc --version` | 0.1.23 |
| executable | `/home/user/.local/bin/herdr-core` (symlink target itself) |
| size | 8,598,744 bytes |
| digest (sha256) | `10efdba04b80f46be9c13a68fc28f9293084456f778f60c49f1ed0e4e6eedbee` |
| binary | ELF 64-bit PIE, static-pie linked, musl, BuildID `7c1a75c677717ddbef3c34fdc90e092a54fc3fa3`, stripped |
| IPC endpoint | `$XDG_STATE_HOME/herdr-core/default/core.json` + `default.holder.<id>.sock` |
| cores running at diagnosis | `herdr-core serve` (1), `herdr-core hold` (1) |
| nproc / memory | 2 CPUs / ~1 GB RAM |
| `ulimit -n` / `-u` | 1024 / 7909 |
| devpts mount | `rw,nosuid,noexec,relatime,gid=5,mode=600,ptmxmode=000` |
| `/dev/ptmx` | present, `crw-rw-rw-` |

## What works (verified)

1. **PTY allocation is healthy**, independent of herdr: a direct `node-pty` spawn of
   `/bin/sh -c 'echo PTY_OK; sleep 2'` echoes `PTY_OK` and exits with code 0.
2. Core startup — `hc server start` returns a core id and a live holder.
3. IPC connection — every `terminal.*` call returns a well-formed reply.
4. Terminal creation — `HerdrTerminalBackend.start` returns an address; the child exists
   (`sh -c 'sleep 60'`, session leader, `Ss+`).
5. Process startup — child PID observed via `terminal.get`.
6. Output observation — `readScreen` returns `STARTED` from `echo STARTED`.
7. Input delivery — `send('steer-42\n')` is accepted and the program's `read` receives it.
8. Terminal inspection — `facts()` returns state, pid, termination, native status.
9. Concurrent terminals, identity isolation — multiple addresses coexist.

## What fails

**10. Interrupt.** `terminal.interrupt` returns `{"key":"ctrl+c","outcome":"unknown"}` after
**exactly 10,019–10,035 ms** (herdr's own `hc interrupt --timeout` default is 10 s), and the target
process is **still alive** afterwards. `facts()` still reports `state: live`, `termination: running`.

**11. Actual process termination on Ctrl-C.** Sending the literal `\x03` byte through the normal
`send` path is `accepted: true` and also has no effect.

## Ruled out as causes

| Hypothesis | Test | Result |
|---|---|---|
| Corrupt binary | sha256 + `file` + isolated re-install of the same version | not corrupt; isolated copy behaves identically |
| Stale IPC endpoint / core state | fresh `HOME`, `XDG_STATE_HOME`, `XDG_RUNTIME_DIR`; new core id `7f67514d…` | same behaviour |
| Environment inherited SIGINT=SIG_IGN | `SigIgn` of the spawning shell = `0x0`; of the PTY child = `0x4` (**SIGINT not ignored**) | ruled out |
| Process-tree/orphan issue | child is a session leader in its own group, parented by `hold` | normal |
| PTY subsystem broken | direct `node-pty` probe works | ruled out |
| Resource exhaustion | 2 CPUs / 1 GB, 84 finished terminals, no zombies | not the cause |
| Parent-process lifetime | `hc server restart` keeps terminals alive by design | not the cause |

Note on the earlier hypothesis: the holder process does carry `SigIgn 0x1006/0x1007`
(SIGQUIT+SIGINT+SIGPIPE), i.e. herdr daemonises with those three ignored. That **looked** like the
cause and is worth recording as a red herring: the PTY **child** does not inherit it (`0x4`), so the
child would die on SIGINT if one arrived. It never arrives.

## Conclusion

The defect is inside herdr 0.1.23's interrupt/signal-delivery path — the terminal emulator consumes
`Ctrl+C` as input rather than delivering SIGINT to the foreground process group, and
`terminal.interrupt` does not compensate. It reproduces in a **pristine isolated instance of the same
version**, so it is not an environment or installation defect and **cannot be repaired by
reinstalling**.

Per MD-011 §2.3, the production compatibility baseline (0.1.23) is **not** changed. Per §2.4, this is
classified **BLOCKED_ENVIRONMENT (upstream capability)**, not a defect in this repository.

## Disposition

- The EamilOS-side test defect **is** fixed: `Observation.test.ts` gave a 5 000 ms vitest timeout to an
  operation herdr documents as watching for 10 000 ms, so it could never complete. It now allows the
  call to finish and asserts what the observation honestly reports.
- The **capability limitation remains open**: interactive interrupt cannot be relied on against a
  plain program with this herdr version. Recorded as an external verification backlog item, not as a
  pass.
