# Phase 01 — Installation and Package Verification

**Directive:** EAMILOS-MD-001 — CP-02, CP-03, CP-10.
**Product under test:** `@eamilos/cli@1.9.0`, packed from
`packages/cli` as `eamilos-cli-1.9.0.tgz`.
**Method:** every check runs the **installed package outside the source tree**, with an isolated
`HOME`. Running `node bin/eamilos` from the checkout is not product verification and is not used as
evidence here.

---

## 1. Clean install from the lockfile

| Check | Command | Result |
|---|---|---|
| Clean install | `rm -rf node_modules packages/cli/node_modules && npm ci` | **exit 0** |
| Type check | `npx tsc -p tsconfig.json --noEmit` | exit 0, no suppressions |
| Build | `npm run build` | exit 0; bundle at `dist/eamilos-ui.js` |
| Native: sqlite | `better-sqlite3` create table | functional |
| Native: pty | `node-pty` exposes spawn | functional |

**Was a P0.** Before DEF-001 this failed with `EBADPLATFORM` on `opencode-ai`. Root cause and repair
in `DEFECT-REGISTER.md` — two upstream packaging faults plus EamilOS declaring a runtime-discovered
tool as a hard dependency. Fix: `optionalDependencies`, because nothing imports it.

## 2. Package contents

| Field | Value |
|---|---|
| Tarball | `eamilos-cli-1.9.0.tgz` |
| Size | 875,197 bytes (at CP-11; 866,446 at CP-03 before the new tests and modules) |
| Files | ~1,180 |
| `dist/tui` | empty — the TUI is bundled to `dist/eamilos-ui.js` |

## 3. Install and run outside the tree

| Check | Result |
|---|---|
| Install into isolated project | exit 0 |
| `eamilos -V` from installed tree | `1.9.0` |
| `--help` | full command list renders |
| Runs with no repo on the path | yes — isolated `HOME`, `cwd` outside checkout |

**Environment caveat, stated because it affected measurements:** this sandbox has a 992 MB `/tmp`
tmpfs and ~2 GB RAM. Two `npm install` runs were SIGKILLed (exit 137) and one failed `ENOTEMPTY`
during a package upgrade. Re-running after freeing space succeeded, and a control install of an
unrelated tiny package reproduced the same behaviour — so these were **environment exhaustion, not
product defects**. They are not recorded as defects.

## 4. Exit-code matrix (installed binary)

| Invocation | Exit | Expected |
|---|---|---|
| `--version` | 0 | 0 |
| `--help` | 0 | 0 |
| `bogus` | 1 | non-zero |
| `agents bogus` | 1 | non-zero |
| `mission show` | 1 | non-zero |
| `--bogusflag` | 1 | non-zero |
| `doctor` | 0 | 0 (diagnostics ran) |
| `validate` (valid config) | 0 | 0 |
| `validate` (missing / garbage / unrecognised) | 1 | non-zero — **was 0**, DEF-003 |

**Measurement note:** an earlier pass mis-recorded these because status was read from `tail` in a
pipeline. All figures above were re-measured reading the binary's own status directly.

## 5. Packaged behaviour checks

| Behaviour | Result | Defect |
|---|---|---|
| Discovery completes with a harness that blocks on `--version` | 3.5 s, exit 0 | DEF-005 |
| Discovery leaves no orphan processes | confirmed none | DEF-005 |
| Discovery results are truthful | `ENOENT` / login required / `timeout after 3000ms` / broken install | — |
| `doctor` core dependency report | `✅ Core dependencies` | DEF-002 |
| `PathValidator` rejects a symlink escape | `safe=false rule=SYMLINK_ESCAPE` | DEF-012 |
| `stopSession` terminates promptly | `stop=3ms main=gone` | DEF-013 |
| Test suite leaves no repo-local state | none | DEF-011 |

## 6. What is not verified here

- **No real harness was installed or invoked.** CP-07 is deferred (F-02); the founder validates in a
  real environment. Nothing in this document should be read as evidence that harness execution works.
- **One platform only:** Linux x64 glibc, Node 20.20.2. No macOS, Windows, or ARM check.
- **`npm ci` on a fresh machine with a cold cache** was not measured; a warm registry cache was
  present.
- **Global install (`npm i -g`)** was not exercised — installation was local to a project tree.
- **Registry publication** is untouched: npm serves `1.8.3`, the repository is `1.9.0`. This package
  was never published.
