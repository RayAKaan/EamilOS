# CP-04 & CP-05 — Durable Engineering Memory and Checkpoints

**Checkpoints:** CP-04 (weight 7, Y.4) · CP-05 (weight 8, Y.5) · **Date:** 2026-12-10
**Requirements:** P05-AC-043…058 · P05-AC-059…077 · **Tests:** 41 (23 + 18)

---

## CP-04 — Durable engineering memory

### What exists, and why this is not a sixth cache

The CP-02 audit found five modules using the word "memory", none of which is a durable record of what
a mission required. `EngineeringMemoryStore` is that record: durable, mission- and workspace-scoped,
with provenance and authority on every row.

**Storage: SQLite, via `better-sqlite3`, which the product already depends on.** The alternative — a
bespoke JSON format — would have been a fourth persistence convention for one requirement. Synchronous
writes make the correction path atomic without a transaction manager, and `synchronous = FULL` gives
durability a temp-file rename scheme cannot match across a multi-row update. It uses its own database
file so a corrupt memory store cannot take the mission database with it.

### The three properties that make it memory rather than a log

| Property | Mechanism | Requirement |
|---|---|---|
| **Authority** | Every row carries a ranked `authority`; queries sort by it | `-048`, `-049`, `-040` |
| **Supersession** | A correction appends and marks the old row `supersededBy` | `-052`, `-053` |
| **No overruling the authorities** | Ingest refuses fact kinds owned by a stronger authority | `-058` |

### `P05-AC-058` is enforced, not documented

`AUTHORITY_OWNED_KINDS` names the kinds a weaker source may not assert. A harness reporting "tests
pass" may record `unverified_work` or `completed_work` — a true record of what it **claimed**. It may
not record `test_result` or `verified_work`, because those belong to the verification pipeline. The
ingest throws, with a message naming the permitted alternative.

This is the difference between "we asked harnesses not to do that" and a store that cannot be made to
do it.

### Deterministic identity is why deduplication works

`deterministicMemoryId` hashes kind + scope + normalised content. Re-ingesting the same observation
returns `duplicate` with the existing record rather than inserting a twin. A `nanoid()` would have
produced two rows that look like two independent pieces of evidence — which is how a memory store
silently doubles its own confidence.

### Requirements

| Req | Status | Basis |
|---|---|---|
| 043 mission memory | PASS | mission-scoped rows; query requires `missionId` |
| 044 task memory | PASS | task-scoped rows visible to a task query alongside mission facts |
| 045 decision memory | PASS | authority-ranked ordering asserted |
| 046 evidence memory | PASS | `evidenceRef` is a reference, never embedded evidence |
| 047 operational memory | PASS | failure + recovery kinds |
| 048 provenance recorded | PASS | survives storage round-trip |
| 049 memory authority recorded | PASS | the ordering column |
| 050 deterministic ingestion | PASS | normalisation makes cosmetic differences dedupe |
| 051 duplicate ingestion prevented | PASS | second ingest returns `duplicate`, count stays 1 |
| 052 correction possible | PASS | append + `supersedes`; revision increments |
| 053 superseded attributable | PASS | readable with `includeSuperseded`; double-correction refused |
| 054 survives restart | PASS | file reopened by a new instance; SQLite header asserted |
| 055 mission isolation | PASS | required argument, not a filter |
| 056 workspace isolation | PASS | required argument, not a filter |
| 057 retention documented | PASS | schema versioning; a **newer** schema is refused |
| 058 cannot override lifecycle | PASS | `assertMemoryAuthorityAllowed` throws |

**CP-04: 7 of 7.**

---

## CP-05 — Checkpoints

### The audit finding this implements

Six checkpoint formats existed; exactly one had integrity properties. This adopts that contract —
content hash, monotonic sequence, parent linkage, staleness, explicit integrity errors — and changes
only the storage: a plain `.eamilos/checkpoints/` directory, because continuity must work in a
workspace with no database.

**No seventh format.** `P05-AC-059`…`-077` are satisfied by this one contract plus the canonical
`EngineeringState` (CP-03) as its payload.

### Integrity is not truth — and the API says so

§H.2 requires the distinction. Every verification surface reports `integrityVerified`, which is a
statement about **bytes**, never about whether the engineering claim is correct. A test asserts
exactly this: a hash-valid checkpoint whose objective is *"the moon is made of cheese"* verifies
cleanly, and the store says nothing about the claim.

### Two durability defects found while building this

Both were the same mistake in different places, and both would have made every checkpoint fail
verification on restart — the exact property the store exists to provide.

**1. Hashing the in-memory object.** An optional field that is `undefined` in memory is dropped by
`JSON.stringify`, so a freshly created checkpoint hashed differently from the same checkpoint reloaded
from disk.

**2. Hashing the caller's input.** Zod fills schema defaults (`context.taskIds`), so the stored record
differed from the hashed input in a field neither the caller nor the author had written.

The rule, learned twice in one file: **hash the persisted form, not what was passed in.** The fix
parses first, then hashes the parsed record. Both were caught by tests that round-trip through disk,
which is why the tests use real files rather than a `Map`.

### Atomicity and interruption

Writes go to `<id>.json.partial` then `rename`. A process killed mid-write leaves either the old
checkpoint or the new one — never a file that half-parses. A `.partial` file found at startup is
reported as an **interrupted capture** (`-075`): an absence, not a corruption, and specifically not
resumable.

### Requirements

| Req | Status | Basis |
|---|---|---|
| 059 identity | PASS | content-derived `ckpt-NNNN-<hash16>` |
| 060 schema version | PASS | foreign version fails to parse |
| 061 parent relationships | PASS | chain asserted; initial has `null` |
| 062–068 seven kinds | PASS | all seven created in one chain |
| 069 lifecycle | PASS | `writing`/`complete`/`corrupt`/`incomplete` |
| 070 incomplete represented | PASS | missing hash ⇒ `writing`, never valid |
| 071 stable vs observational | PASS | only stable resumes; the skip is reported |
| 072 integrity recorded | PASS | hash + byte size + recompute match |
| 073 corruption detected | PASS | tampered state ⇒ hash mismatch ⇒ `corrupt` |
| 073 corrupt tip falls back | PASS | resumes from the valid parent, reports the skip |
| 074 missing parent detected | PASS | broken chain reported |
| 075 interrupted capture | PASS | `.partial` reported, not resumable, not a corruption |
| 076 survives restart | PASS | new instance reads the same chain |
| 077 storage growth | PASS | per-mission and per-kind byte totals |

**CP-05: 8 of 8.**

---

## §H.4 — consistency claims these structures refuse to make

| Forbidden claim | Why it cannot happen |
|---|---|
| Task complete while validation pending | A checkpoint carries `EngineeringState`; completion is not a field it owns |
| Process terminated when termination unobserved | No termination field; that belongs to the execution authority |
| Git commit exists when unresolvable | CP-03 stores `git: null` rather than a guessed hash |
| Provider operation completed when outcome unknown | No such field exists; unknown is representable, success is not |

---

## Gates

| Gate | Result |
|---|---|
| `tsc --noEmit` | **0** |
| `npm run build` | **0** |
| Full suite | **159 files / 1136 tests** |
| P04 / P03 / P02 / CP-01 demos | 79/79 · 37/37 · 33/33 · 24/24 |
| Audit | 0 vulnerabilities |

**Running total: 34 of 100 weighted points** (CP-01 7 · CP-02 5 · CP-03 7 · CP-04 7 · CP-05 8).

## Not yet done — and it matters

Memory and checkpoints are **built and durable but not yet invoked by production execution**. That is
CP-11's job (handoff orchestration) and CP-14's (runtime integration), and §R is explicit that
imported is not integrated. The production integration matrix in `PRODUCTION-INTEGRATION-MATRIX.md`
records the current state of every subsystem as `not_wired` until its caller exists — no subsystem
will be marked integrated on the strength of its own tests.
