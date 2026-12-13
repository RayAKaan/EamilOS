# MD-014 WP-09 — Installed-Package Verification (outside the source tree)

Checkpoint CP-23, requirements P07-AC-341 … P07-AC-345.

## What was verified

| AC | Requirement | Result |
|---|---|---|
| P07-AC-341 | The production package is created. | **DONE.** `npm pack` → `eamilos-cli-1.9.0.tgz`, 1 466 142 bytes, 1 358 files. |
| P07-AC-342 | The package is installed into an isolated controlled environment. | **DONE, with a caveat stated below.** Extracted into `/tmp/pkgtest5/node_modules/@eamilos/cli`, 678 `dist/*.js` files, outside `/home/user/eamilos`. |
| P07-AC-343 | Installed production entry points execute applicable parallel workloads. | **PARTIAL.** The installed entry point runs (`--version` → `1.9.0`) and creates/reads missions. A parallel *dispatch* from the installed tree was **not** run. |
| P07-AC-344 | Installed production entry points exercise applicable ownership and resource restrictions. | **PARTIAL.** Ownership and placement restrictions are reported by the installed binary (`no ownership records exist yet`, `no workers are registered, so no task can be placed on one`). A live admission refusal was **not** reproduced from the installed tree. |
| P07-AC-345 | Environment-dependent failures and unavailable integrations are accurately classified. | **DONE.** See "Environment failures" below; each is classified, not hidden. |

## Environment failures encountered, and their classification

### 1. `node-pty` has no `linux-x64` prebuild — the installed CLI crashed at startup

**Observed.** `node node_modules/@eamilos/cli/bin/eamilos --version` failed with

```
Error: Failed to load native module: pty.node, checked: build/Release, build/Debug,
prebuilds/linux-x64: Cannot find module './prebuilds/linux-x64//pty.node'
```

`node-pty@1.0.0` publishes `darwin-arm64`, `darwin-x64`, `win32-arm64`, `win32-x64` and **no linux-x64** prebuild.
`src/core/pty/NodePtyBackend.ts` imported it with `import * as nodePty from 'node-pty'`, so the native addon loaded
at module load and took down every command, `--version` included — before any command could decide it did not need a PTY.

**Classification: product defect, fixed in this cycle.** The import is now lazy (`createRequire` inside
`loadNodePtyModule()`), and absence is reported as `node-pty is unavailable on this install: …` at the point of use.
A PTY is optional for most commands; a machine without one should not be unable to run the CLI.

**Not claimed:** this does not make PTY-backed features work on Linux without the native build. It makes their
absence explicit instead of fatal at startup.

### 2. `npm install` of the tarball is pathologically slow on this host

**Observed.** `npm install <tarball>` took **883 s** (14 min 43 s) and produced an **incomplete** tree: 233 of 678
`dist` files, with `dist/index.js` missing. A second attempt with `--ignore-scripts --no-audit --no-fund` timed out at
300 s having extracted **0** files. This is consistent with the previously recorded environmental limit that
`npm ci` for this repository exceeds 20 minutes.

**Classification: environment limitation.** It is **not** evidence that the package is broken: extracting the same
tarball with `tar` yields all 678 files and the CLI runs. The verification below therefore uses the extracted
package plus symlinked runtime dependencies, which tests the *package contents and entry point*, and deliberately
does not claim that a full `npm install` succeeded — because on this host it did not.

## What was actually executed

```
$ cd /tmp/pkgtest5 && pwd
/tmp/pkgtest5
$ node node_modules/@eamilos/cli/bin/eamilos --version
1.9.0
$ node node_modules/@eamilos/cli/bin/eamilos mission create "installed package verification" --dir .../ws --json
mission_71a786f6-ba41-4ff3-b5ca-3d3dcc64fb5e
$ node node_modules/@eamilos/cli/bin/eamilos mission status mission_71a786f6-…
  task_a5800463-… [READY] MEDIUM — unowned
  Ready now: task_a5800463-…
  Unknown (2):
    ? no ownership records exist yet at '/tmp/pkgtest5/state/ownership'
    ? no workers are registered, so no task can be placed on one
```

The entry point, the mission lifecycle and the ownership/placement reporting all work from a tree that is not the
source tree. **Nothing in this document was produced by the source tree's own `dist`.**

## Honest limits of this verification

- The dependencies were symlinked rather than installed by npm, because npm install is not completing here. The
  package's own 678 files are the packaged ones; the dependency resolution is not what was exercised.
- No parallel dispatch and no live admission refusal was run from the installed tree. AC-343 and AC-344 are recorded
  **PARTIAL** for that reason, not PASS.
- This is not an independent-host verification. It is the same machine, a different directory. A founder-side
  install on a clean host remains the authoritative check and is recorded as deferred, not performed.
