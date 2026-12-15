# Phase 01 — Baseline

**Directive:** EAMILOS-MD-001 — CP-01.
**Baseline commit:** `8abf4da9ff8189189223042e937564fc66f7ae62` — the `main` HEAD at Phase 01 start, and
the same baseline Phase 00 used.
**Branch point:** `0f1519a` — Phase 00's closing commit, from which
`engineering/phase-01-functional-foundation` was created.
**Isolation strategy:** a feature branch off `0f1519a`. `main` was never written to during Phase 01.
No force-push, no reset, no branch deletion, no rewrite of accepted history.

---

## 1. Why two commits are named

`8abf4da` is the **product** baseline — the state of the code under assessment.
`0f1519a` is the **documentation** baseline — `8abf4da` plus Phase 00's 20 governance deliverables,
which change no product code.

Phase 01 branched from `0f1519a` so that its work sits on top of the governance it must respect,
without touching `main`.

| Field | Value |
|---|---|
| `main` at Phase 01 start | `0f1519a` |
| `main` at Phase 01 end | `0f1519a` — **unchanged** |
| Phase 01 branch | `engineering/phase-01-functional-foundation` |
| Root package version | `1.9.0` (npm registry serves `1.8.3`) |
| Tags / releases | none |
| Open PRs at baseline | 0 |
| Upstream last modified | 2026-10-04 |

## 2. Environment

| Field | Value |
|---|---|
| OS | Debian 13 (trixie), x86_64, glibc 2.41 |
| CPU / RAM | 2 vCPU / 1,982 MB (≈1,414 MB available) |
| Disk | 20 GB, 778 MB used. **`/tmp` is a 992 MB tmpfs** |
| Node / npm | 20.20.2 / 10.8.2 |
| git | 2.47.3 |
| Harness binaries present | **none** — `claude`, `codex`, `gemini`, `opencode`, `aider`, `goose`, `crush`, `qwen`, `kimi`, `vibe` all absent |

**Environment limits that shaped the evidence.** The 992 MB `/tmp` and ~2 GB RAM caused two
`npm install` runs to be SIGKILLed (exit 137) and one `ENOTEMPTY` failure. These were confirmed as
**environment exhaustion, not product defects** — by re-running successfully after freeing space, and
by a control install of an unrelated package behaving identically. They are recorded so a later reader
does not mis-attribute them.

## 3. Baseline test and build state

| Check | At baseline `0f1519a` | At Phase 01 head |
|---|---|---|
| `npm ci` (clean) | **FAILED** — `EBADPLATFORM` on `opencode-ai` (DEF-001) | exit 0 |
| `tsc --noEmit` | exit 0 | exit 0 |
| `npm run build` | exit 0 | exit 0 |
| Test files | 113 | 117 |
| Tests | 628 | 655 |
| Serial re-run stability | **failed on re-run** (DEF-004) | two clean consecutive runs |
| Repo-local state after tests | 33 files / 6 dirs | none |
| `validate` exit codes | always 0 (DEF-003) | 0 valid / 1 invalid |
| `doctor` core deps | reported built-ins missing (DEF-002) | `✅ Core dependencies` |
| `agents list` with a blocking harness | **never exited** (DEF-005) | 3.4 s |
| Workspace containment vs symlink | escaped (DEF-012) | `SYMLINK_ESCAPE` |
| Session stop | flat 3 s, leaked grandchildren (DEF-013) | 1 ms–3 s, no survivors |
| CI security gate | `\|\| true` — could not fail (DEF-014) | can fail, and does |

## 4. What the baseline could not establish

Recorded because absence of evidence is not evidence:

- **No real harness was ever available**, so the baseline could not measure real execution, real file
  changes, or real provider behaviour. This remained true for all of Phase 01 (CP-07 deferred).
- **One platform.** No macOS, Windows, or ARM baseline exists, so the Windows-specific advisories and
  Windows tree-termination paths are unassessed.
- **`mission run` produced 0 executions** at baseline (Phase 00 §B7.2). Phase 01 did not re-test this
  end-to-end because it requires a harness; the planner gap (D-06) remains open.
- **Shallow clone.** The Phase 00 clone was `--depth 50`, so commit-history statements are lower
  bounds, not totals.

## 5. Conflicts resolved at baseline (carried from Phase 00)

| # | Conflict | Resolution |
|---|---|---|
| C-1 | README claims 7 "production" adapters; `catalog.ts` marks 4 | Catalog is authoritative |
| C-2 | `EAMILOS_COMMAND_AUDIT.md` claims 27/27 working | Historical (precedence rank 6), superseded by the Phase 00 baseline |
| C-3 | README implies npm install gets repo code | Registry serves 1.8.3, repo is 1.9.0 — README is wrong |
| C-4 | Graph engineering described as a pillar | Not a workflow schema; a different artefact |
| C-5 | Directive lists architecture concerns as *potential* | Several confirmed present; unverified ones marked `UNVERIFIED` |

## 6. Governance state at baseline

| Item | State |
|---|---|
| Phase 00 acceptance | `SUBMITTED_FOR_ACCEPTANCE` at Phase 01 start. **Granted retrospectively 2026-12-10 (F-01), not backdated.** Phase 01 work began before it |
| Decision register | D-01…D-09 all `PROPOSED`; remain so |
| Readiness measures | M1 0 % · M2 ≈39 % · M3 ≈5 % · M4 0/30 · M5 not measured · M6 0/8 |
| Six measures | Reported separately, **never averaged** |
