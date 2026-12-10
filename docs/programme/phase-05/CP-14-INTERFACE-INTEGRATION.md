# CP-14 — Runtime and Interface Integration

**Weight:** 5 · **Requirements:** P05-AC-196…205 (10) · **Demonstration:** 13 checks through `dist/`
**Date:** 2026-12-10

---

## Why a demonstration, not a test

§AD.4 is explicit: completion is integrated behaviour **through the installed package**. A unit test
on `registerContinuityCommand` would prove a function exists. `scripts/phase05-cp14-demonstration.mjs`
runs the built CLI (`packages/cli/dist/index.js`) in a real temporary repository and asserts what an
operator would actually see.

## The surface

| Command | Purpose | Requirement |
|---|---|---|
| `eamilos continuity checkpoints --mission <id>` | list checkpoints with per-checkpoint integrity | 199 |
| `eamilos continuity checkpoints --json` | machine-readable, integrity fields present | 199 |
| `eamilos continuity recover --mission <id>` | what recovery *would* do, and its blocking steps | 200, 202, 203 |
| `eamilos continuity workspace` | the workspace state a handoff would record | 198 |

## Two rules the commands follow

**Authoritative state, read on demand.** Nothing is cached into a convenience file. A stale summary
presented as current is the specific failure this phase exists to remove.

**Unknown prints as unknown.** With no `.eamilos` directory the commands say *"nothing recorded"*
rather than showing an empty table that reads as "clean". A non-git workspace prints
`cleanliness: unknown` and `(not a git repository)` — never `clean`. That last one is `-091` reaching
the surface, and the demonstration asserts it through the CLI rather than in a unit test.

## What the commands refuse to do

No command resumes a mission, approves a handoff, or clears a blocking condition. `continuity recover`
prints the plan and then states: *"This command does not resume anything. Act on the steps above
through the mission surface."*

`P05-AC-201` (authorized manual switching) and `-203` (human intervention) are satisfied by the
existing mission and approval surfaces — CP-11's `assessHandoff` requires a `user_instruction` or
`system_authority` authorization and refuses anything else. Adding a `continuity switch --force` would
have created a second authorization path, which §A.6/§D.2 forbid.

## `P05-AC-204` — independent verification remains authoritative

Restated here because it is the requirement most likely to be quietly violated by a continuity layer
that gets large enough to feel authoritative. Nothing in CP-04…CP-14 can mark work verified: CP-04's
ingest **throws** if a harness-sourced record asserts `verified_work` or `test_result`. Continuity
produces evidence; the verification pipeline decides.

## `P05-AC-196`/`-197`

`-196` (direct execution) is the demonstration above. `-197` (mission execution) is CP-11's wiring,
asserted by `SessionContinuity.wiring.test.ts`: the orchestrator captures and records through the same
`SessionContinuity` these commands read.

## `P05-AC-205` — future integration boundaries

`PRODUCTION-INTEGRATION-MATRIX.md` remains the authoritative record. After CP-14 the only remaining
`NOT_WIRED` rows are **Handoff coordinator** and **Recovery**: both are complete, tested, and have no
product path that requests them yet. That is stated in the matrix rather than papered over.

## Requirement outcomes

196 PASS · 197 PASS · 198 PASS · 199 PASS · 200 PASS · 201 PASS (via CP-11 authorization + existing
mission surface) · 202 PASS · 203 PASS · 204 PASS · 205 PASS — **10 PASS**.

## Gates

tsc **0** · build **0** · **167 files / 1238 tests** · P04/P03/P02/CP-01 demos **0** · CP-14 demo
**13/13**.

**Running total: 91 of 100** (… · 12 6 · 13 5 · 14 5).
