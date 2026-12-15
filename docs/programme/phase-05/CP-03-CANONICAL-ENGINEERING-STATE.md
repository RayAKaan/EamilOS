# CP-03 — Canonical Engineering State

**Checkpoint:** CP-03 (weight 7 of 100) · **Requirements:** P05-AC-026…042 · **Date:** 2026-12-10
**Commit:** `EngineeringState.ts`, `StateAssembly.ts`

---

## 1. What was built, and what was refused

A schema for what a replacement harness must be told (`EngineeringState.ts`) and an assembler that
fills it from the authorities that already exist (`StateAssembly.ts`).

**Refused by design:** a second mission engine, execution runtime, verification authority or Git
authority (§D.3). Every field is either *stated by the user*, *read from an authority*, or *carried
with provenance*. Nothing is inferred.

## 2. The decision that carries the checkpoint

`P05-AC-040` — "harness claims distinguished from verified facts" — has an obvious cheap answer:
a `verified: boolean`. That boolean records an *opinion about a claim*, not the basis for it, and it is
set by whoever writes the record. So every assertion instead carries a `Provenance` whose `authority`
is drawn from a ranked scale:

```
user_instruction 6 → system_authority 5 → observed_execution 4
  → observed_workspace 3 → documented 2 → harness_claim 1 → unestablished 0
```

`harnessId` is present **exactly when a harness made the claim**. A claim is therefore visibly a claim,
and a fact verified by the pipeline carries no harness on its verification. `overrides()` makes
"which of these two wins" a property of the type rather than of whoever wrote the merge — which is what
`P05-AC-104` and §C.3 require.

## 3. Requirements

| Req | Text (abbreviated) | Status | Basis |
|---|---|---|---|
| 026 | Original objective preserved | PASS | `objective.original` immutable; revisions point at it |
| 027 | Current authorized objective represented | PASS | last revision, provenance attached |
| 028 | Objective revisions represented | **PASS** | chained `supersedes`; **a revision with no stated reason throws** |
| 029 | Requirements represented | PASS | verbatim text + `sourceRef`; a paraphrase is a silent weakening |
| 030 | Mandatory constraints represented | PASS | `mandatory` flag; `mandatoryConstraints()` is the single definition |
| 031 | Acceptance criteria represented | PASS | met flag + evidence refs |
| 032 | Task identities preserved | PASS | mission's own ids, asserted verbatim |
| 033 | Task dependencies represented | PASS | `dependsOn` from `task.dependencies` |
| 034 | Engineering decisions represented | PASS | |
| 035 | Decision authority represented | PASS | ranked `Authority`, `overrides()` |
| 036 | Superseded decisions represented | PASS | retained in state, excluded by `effectiveDecisions()` |
| 037 | Workspace references represented | PASS | path + hash; content never copied |
| 038 | Git references represented | PASS | absent (`null`) when not a repository — asserted |
| 039 | Validation evidence represented | PASS | carries the **commit it applies to** |
| 040 | Harness claims ≠ verified facts | PASS | §2 |
| 041 | State revisions represented | PASS | monotonic; negative rejected |
| 042 | Causal relationships represented | PASS | edge requires stated `relevance` |

**CP-03: 7 of 7.** 27 tests.

## 4. Two things the type checker caught that I had wrong

**1. Task states.** My schema modelled 8 of `MissionEngine`'s 12. The compiler refused the assembly.
Collapsing `CHECKPOINTED` into `RUNNING`, or `ESCALATED` into `BLOCKED`, would have been **the exact
information loss this record exists to prevent** — and invisible, because a coerced state looks like a
legitimate one. The schema now carries all twelve.

**2. Field name.** I assumed `task.dependsOn`; the mission calls it `dependencies`. A record that
invents a field name reads correctly and stores nothing.

Neither was found by review. Both were found by the compiler being given real data instead of my
mental model of it — the same lesson as CP-01's missing reservation boundary, arriving a second time.

## 5. Assembly refuses to fill gaps

| Situation | Behaviour |
|---|---|
| Not a git repository | `git: null` + a reported gap. Not a zeroed object with an empty commit |
| `git status` fails after `HEAD` succeeded | `dirty` is **absent**, not `false`. "Probably clean" is the assumption that loses work |
| File unreadable | reference recorded **without** a hash, gap reported |
| No mission snapshot | `tasks: []` + a reported gap |

The `dirty` row is the one worth keeping: defaulting to `false` there would have produced a record
saying the workspace was clean when the product had simply failed to ask.

## 6. Verification

| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 |
| `npm run build` | 0 |
| Full suite | **157 files / 1095 tests** |
| CP-03 tests | 27 |
| P04 / P03 / P02 / CP-01 demos | 79/79 · 37/37 · 33/33 · 24/24 |

Assembly is verified against **this repository** — real commit hash, real branch, real file hashes —
not only against fixtures.

## 7. Carried forward

- CP-04 (memory) consumes this state; it does not re-model it.
- CP-05 (checkpoints) persists it, adopting the integrity properties identified in the CP-02 audit.
- `P05-AC-118` (reference-based artifact inclusion) is already satisfied in shape: workspace entries are
  paths and hashes. CP-08 must not undo that by inlining content.
