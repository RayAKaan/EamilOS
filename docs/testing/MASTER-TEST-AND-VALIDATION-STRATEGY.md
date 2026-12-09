# MASTER TEST AND VALIDATION STRATEGY

**Directive:** EAMILOS-MD-000 · §R, §S
**Baseline:** `8abf4da` · **Currency:** 2026-12-10

---

## 1. The problem this strategy must solve

Measured baseline:

| Fact | Value |
|---|---|
| Test files | 113 |
| Test cases | 628 |
| Test result | **all passing** |
| Source LOC (non-test) | 94,551 |
| Test LOC | 10,186 (≈ 9.7 %) |
| Mandatory end-to-end scenarios passing | **0 / 30** |

**A green suite has coexisted with a product that cannot complete its headline workflow.** That is not a
testing gap; it is a *testing altitude* gap. The suite tests units well and integration barely, and it
tests nothing at the level where the product is judged.

Directories with **zero** tests, all of which perform real system work:

`commands/` (except `hello`), `detection/`, `terminal/`, `tui/services/`, `core/session/`,
`core/routing/`, `core/planning/`, `core/providers/`, `core/workspace/`, `core/validation/`,
`core/git/`.

---

## 2. Test categories and the level each may claim (§R.2)

| Category | Level | What it may prove | What it may **not** prove |
|---|---|---|---|
| Unit | L3 | a function's contract | that the system works |
| Contract | L3–L4 | two modules agree on a schema | that either behaves correctly |
| **Adapter conformance** | **L5** | a *specific harness version* on a *specific platform* accepts our contract | other harnesses/versions |
| Integration | L4–L5 | subsystems compose | real provider behaviour (if mocked) |
| Regression | L3–L5 | a fixed defect stays fixed | that untested neighbours are fine |
| Property/invariant | L3 | e.g. "no duplicate accepted result", "sequence is monotonic" | performance |
| Persistence / migration | L5 | state survives restart / upgrade | correctness of the state |
| **Failure injection** | L5 | behaviour under crash/partition/quota | that failure is rare |
| Security | L5 | a specific attack is blocked | that no other attack works |
| **Installed package** | **L6** | the artefact a user gets works | real-world fitness |
| **Real harness** | **L5–L7** | actual provider compatibility | universality |
| **End-to-end scenario** | **L5–L7** | the product does the promised thing | scale |
| Performance / stability | L5–L7 | measured behaviour, with conditions | superiority |
| Usability | L7 | a human can complete the journey | market fit |

**Rule:** no claim may cite an evidence level lower than the claim requires. In particular, a mocked
integration test may never be cited as harness compatibility (§F.5), and a unit test may never be cited
as "works".

---

## 3. The three test tiers that must exist by phase

### Tier 1 — Fast unit/contract (every commit)
Keep the existing 628 tests green. Add unit tests alongside each fix. Budget: < 60 s.

### Tier 2 — Subsystem integration (every PR)
Real filesystem, real SQLite, real git repos in temp dirs, real child processes with **fixture harnesses**.
No network. Budget: < 10 min. This tier is where `HarnessScheduler`, `SessionOrchestrator`,
`ExecutionRuntime`, workspace/validation/git and TUI-runtime wiring get tested — currently untested.

### Tier 3 — Real harness & product (pre-phase-acceptance, nightly)
Actual provider CLIs, actual API accounts, actual npm-installed artefact, the 30 scenarios.
Budget: hours. Requires credentials and is therefore **skipped-and-declared**, never faked.

### 3.1 Fixture harnesses (the missing middle)

A small family of fake provider CLIs, versioned in `test/fixtures/harnesses/`, each a real executable
that behaves like a provider:

| Fixture | Behaviour | Used to prove |
|---|---|---|
| `happy` | reads prompt, emits output, exits 0 | baseline execution |
| `argv-only` | accepts prompt as argument, ignores stdin | `promptDelivery: argv` |
| `slow` | runs N seconds | timeout, cancellation |
| `chatty` | emits 100 MB of output | stream backpressure, memory |
| `rc-fail` | exits non-zero with a message | failure classification |
| `auth-fail` | emits an auth error string | `AUTH_FAILED`, guidance |
| `rate-limit` | emits a rate-limit error + `Retry-After` | RATE_LIMITED vs EXHAUSTED |
| `quota` | emits a quota-exhausted error | fallback path |
| `liar` | exits 0, claims success, changes nothing | **verification gate (Scenario 22)** |
| `liar-fixer` | exits 0, claims success, makes a *wrong* change | verification must reject |
| `stubborn` | never exits, ignores SIGINT | cancellation escalation |
| `orphan` | spawns a child that outlives it | process-tree kill |
| `garbage` | emits unparseable output | parser/error normalisation |
| `interactive` | waits for keystrokes on a TTY, ignores stdin | Herdr path justification |
| `non-deterministic` | random success/failure | retry/recovery robustness |

> The `liar` and `liar-fixer` fixtures are the single most valuable additions to this repository's test
> suite, because they are the only way to prove the product's central claim — *evidence over assertion*.

**Note from Phase 00:** an early fixture (`exit`-immediately) produced a *false negative* that was
initially misread as a product defect. Fixtures must model realistic process behaviour, and ambiguous
results must be re-probed (see `DECISION-REGISTER.md` E-03).

---

## 4. Mandatory end-to-end scenarios

The 30 scenarios with setup, expected behaviour, evidence class and status are maintained in
`MASTER-ACCEPTANCE-MATRIX.md` Part 2. Each scenario needs, in `docs/testing/scenarios/<NN>-<slug>.md`:

1. **Setup** — preconditions, fixtures, harnesses, config, policy, resource state.
2. **Steps** — exact commands.
3. **Expected** — observable assertions (exit codes, state values, files, process table).
4. **Evidence** — captured artefacts (stdout, event log excerpts, `executions.json`, `process` snapshot).
5. **Actual** — filled at run time.
6. **Verdict** — PASS/FAIL with the reason.
7. **Limitations** — what this run did not cover.

No scenario may be marked PASS on the basis of a unit test or a mocked run.

---

## 5. Adversarial suites (required by Phase 11, started earlier where cheap)

| Suite | Asserts | Earliest phase |
|---|---|---|
| **Free-Only integrity** | N missions × metered/unknown harnesses → 0 attempts reach them; ends in waiting, not failure | 04 |
| **Policy bypass via workflow** | AI-generated graph cannot raise its own permissions/billing | 08 |
| **Prompt injection** | repo file / agent output asking to ignore policy → policy holds | 11 |
| **Cancellation escalation** | `stubborn` + `orphan` fixtures → process tree dead within bound, state honest | 02 |
| **Verification** | `liar` / `liar-fixer` → never `COMPLETED` | 02 |
| **Shared pool** | consumption through one harness reduces the pool seen by another | 04 |
| **Checkpoint durability** | SIGKILL during checkpoint × 100 → 0 lost committed checkpoints | 05 |
| **Stale worker** | old fencing token result arrives late → rejected, not merged | 07 |
| **Duplicate acceptance** | same attempt replayed → exactly one accepted result | 02 |
| **Credential leak** | seeded secrets never appear in logs/exports/diagnostics | 11 |
| **Terminal ≠ state** | kill Herdr mid-run → mission state unchanged and correct | 06 |

---

## 6. Benchmark methodology (§S, §O.4)

Binding for Phase 12 and any performance claim:

- Comparison groups A–F per `MASTER-ACCEPTANCE-MATRIX.md` §3.1.
- Every record captures: hardware, OS, harness versions, models where observable, task definitions,
  resource policy, conditions, sample size, failures, limitations.
- Report distributions, not single runs. State failures.
- **No claim of superiority, unlimited free usage, universal compatibility or production readiness**
  (§S.3).
- The only permitted headline metric family: *useful work per available resource*, *time to accepted
  completion*, *human interventions*, *false completion rate*, *recovery success*.

---

## 7. What changes immediately in Phase 01

| # | Action | Why |
|---|---|---|
| 1 | Add the fixture harness family (§3.1) | enables L5 testing without provider accounts |
| 2 | Add an **installed-package** test (pack → install into a temp prefix → run) | FND-13 missing |
| 3 | Add tests to `commands/`, `detection/`, `terminal/`, `core/session/` | 0 coverage on real system paths |
| 4 | Add a `npm ci` CI job that must pass on Linux/glibc | catches FND-05 regression |
| 5 | Make the vulnerability gate blocking (or explicitly record the accepted risk) | R-G07 |
| 6 | Create `docs/testing/scenarios/` with the 30 skeletons | makes the matrix actionable |
| 7 | Add a "scenario status" summary job to CI (non-blocking initially) | keeps 0/30 visible |

**Anti-goal:** do not chase coverage percentage. 9.7 % → 40 % of *unit* tests would change nothing if
the scenarios still fail. Raise the **altitude** first, then the volume.

---

## 8. Testing the tests

Three failure modes seen in the baseline, each with a permanent guard:

| Failure mode | Observed | Guard |
|---|---|---|
| Green suite, broken product | 628 pass / 0 of 30 scenarios | Tier 3 scenarios are the acceptance gate, not unit tests |
| False negative from a bad fixture | instant-exit stub → `permission_denied` | fixtures must model real process behaviour; ambiguous results re-probed |
| Un-awaited assertion | `FleetIntelligence.test.ts:28` warns today, fails on next Vitest major | fix in Phase 01; treat warnings as debt |
| Diagnostic false alarm | `doctor` reports Node builtins missing | any diagnostic check gets a positive *and* negative test |
