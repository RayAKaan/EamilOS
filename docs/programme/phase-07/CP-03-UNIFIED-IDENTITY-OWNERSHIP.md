# CP-03 — Unified Identity and Ownership (FD-006 §4)

**Date:** 2026-12-10 · **Weight:** 4 (effective 3.8095 / 3.9216) · **Requirements:** P07-AC-031 … P07-AC-045
**Branch:** `engineering/phase-07-parallel-distributed-execution`

---

## 1. The bypass this closes

`eamilos run` and `eamilos mission run` each had their own identity scheme: `project.id` (per-invocation
random) and `mission_<uuid>`. Two schemes meant a claim made by one was **invisible** to the other, so
switching entry point was a complete bypass of durable ownership.

FD-006 §4 item 3 requires this demonstrated against. It could not be demonstrated before unification,
because the bypass was real.

---

## 2. Shared semantics

| Identity | Established by | Persisted |
|---|---|---|
| Mission | `deriveMissionId(workspaceRoot, normalizedObjective)` — pure | `.eamilos/mission-identity.json` |
| Mission revision | `objectiveRevision`, incremented by `--new-mission` | same |
| Task | `MissionEngine` (`task_<uuid>`) | mission store |
| Execution attempt | per-invocation, distinct per run | ownership record |
| **Attempt generation** | monotonic per mission, **never reset** (§F, §Q.3) | ownership record |
| Repository / workspace | workspace root, recorded | identity + ownership |
| Process ownership | durable claim, entry-point-tagged | `.eamilos/mission-ownership.json` |
| Terminal session | herdr address, **distinct from** attempt id (P07-AC-038) | backend |
| Recovery state | `RecoveryRegistry` + `DurableAttemptRegistry` (CP-17/18) | `.eamilos/tasks.json` |

`MissionEngine.createMission` already accepted an `id`; `MissionControl.create` now forwards one, so the
mission path uses the **same** identifier rather than a parallel scheme.

---

## 3. The eight required properties, verified in the built binary

Each was exercised through the real CLI, not only in tests.

| # | Property | Evidence |
|---|---|---|
| 1 | Repeated direct execution cannot bypass ownership | tests; exit 1 observed |
| 2 | Repeated mission execution cannot bypass ownership | tests |
| 3 | **Switching entry point cannot bypass ownership** | **observed both directions, below** |
| 4 | Concurrent invocations cannot lose authoritative state | `FileLock` counterfactual (CP-03 §4) |
| 5 | Independent missions remain distinguishable | distinct objectives → distinct ids |
| 6 | Runtime restart preserves durable ownership | record re-read from disk |
| 7 | Unknown ownership blocks incompatible execution | `ownership_unknown`, exit 1 |
| 8 | Stale attempts cannot acquire current authority | generation monotonicity + stale-close refused |

### Direction 1 — direct run holds, mission run attempts

```
ℹ Mission identity: m-465558f8207fbdab (new_mission; revision 1)
ℹ Ownership: attempt-sa-Zg3OU generation 1 (new_mission)

# claim left open, then:
This mission cannot start a new attempt: attempt 'attempt-sa-Zg3OU' holds mission
'm-465558f8207fbdab' (via direct_run, generation 1) and its liveness could not be
observed. Unobserved is not ended: a replacement started now could run beside a
live process (§G-24).
Refusal: ownership_unknown (held by 'attempt-sa-Zg3OU')
EXIT CODE: 1
```

### Direction 2 — mission run holds, direct run attempts

```
ℹ Mission identity: m-793d147db6b0e9c1 (continue_existing; revision 1)
✗ This mission cannot start a new attempt: attempt 'attempt-m-mxkdaxpb' holds
  mission 'm-793d147db6b0e9c1' (via mission_run, generation 1) …
Refusal: ownership_unknown (held by 'attempt-m-mxkdaxpb')
```

The refusal **names the entry point** that holds the claim, so an operator knows where to look.

---

## 4. Race-condition evidence — real processes, not `execFileSync`

FD-006 §4 requires actual concurrent OS processes and explicitly forbids sequential synchronous child
calls as evidence. That instruction proved decisive: the first `FileLock` test used `execFileSync`,
which blocks, so four "concurrent" claims ran one after another and the test **passed with the lock
bypassed**. Rewritten with four real children racing a barrier file, bypassing the lock then failed
honestly:

```
expected ['claim-A','claim-B','claim-C','claim-D']
received ['claim-A','claim-D']            ← 2 of 4 claims silently lost
```

Lock restored; all 4 survive. The counterfactual is retained as the standing concurrency test.

---

## 5. Defects

| ID | Severity | State |
|---|---|---|
| P07-D-01 — CP-01 tabulated 13 of 15 requirements | P1 | **fixed** — 15/15 accounted (FD-006 §2) |
| P07-D-02 — `tasks.json` lost-update across processes | **P1** | **fixed** — `FileLock`, counterfactual proven |
| P07-D-03 — two independent identity schemes across entry points | **P1** | **fixed** — this checkpoint |
| P07-D-04 — attempt generation did not exist | P2 | **fixed** — monotonic, never reset |

---

## 6. Honest limits

| Item | Status |
|---|---|
| `livenessOf` answered `'unknown'` on both production paths | **by design** — neither entry point can observe a process it did not start. Refusal is correct; a `--force`-style override is **not** implemented and would need founder authority (§V.7). |
| Operator escape from a genuinely dead claim | **NOT IMPLEMENTED** — needs an observation path (e.g. herdr `terminal.get`) wired to the claim; scheduled with CP-16 recovery |
| Two CLIs racing on the *same* mission | narrowed by `FileLock` + generation, **not** eliminated; a truly simultaneous claim pair is untested |
| Cross-machine identity | **out of scope** — CP-12/15 |
| `concurrent_mission` shares one identity | intended: the attempt layer must separate the runs, and a refusal there is the safe outcome |

---

## 7. Suite

```
tsc --noEmit              0 errors
MissionIdentity.test      12 passed
UnifiedOwnership.test     12 passed
FileLock.test              8 passed (4 real processes)
full suite              186 files / 1402 tests PASS
```
