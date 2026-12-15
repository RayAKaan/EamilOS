# PHASE 07 — DURABLE EXECUTION LEDGER

**Authority:** EAMILOS-FD-008 §9. Updated at every coherent milestone.
**Branch:** `engineering/phase-07-parallel-distributed-execution`
**Last updated:** CP-15 complete (`b6f9d5e`); stale fields reconciled against actual repo evidence under MD-009 §B.2

---

## 1. Current position

| Field | Value |
|---|---|
| Current checkpoint | **CP-20 — next** (CP-19 complete) |
| Candidate commit | `b6f9d5e` |
| Working tree | clean |
| Completed | CP-01 … CP-15 |
| Full suite | **205 files / 1634 tests pass, 0 failed, 0 skipped** |
| Type-check | `tsc --noEmit` 0 errors |
| Branch | `engineering/phase-07-parallel-distributed-execution` |

**Reconciliation note (MD-009 §B.2).** The fields above previously read "CP-08 / `fb0dcee` / clean /
189 files / 1418 tests", which were correct at CP-05b and were left stale through ten further
checkpoints. They were **not** reinterpreted as current: every value was re-established from the
repository (branch, HEAD, `git status --porcelain`, and a full suite run) rather than carried forward.
The duplicate CP-15 row below was also removed — CP-15 appeared once as `complete` and once as `next`.

## 2. Checkpoint states

| CP | Name | State |
|---|---|---|
| CP-01 | Predecessor reconciliation | **accounted** — 15/15 tabulated; P07-AC-011 BLOCKED; weight withheld |
| CP-02 | Architecture audit | **complete** (`5404960`) |
| CP-03 | Unified identity and ownership | **complete** (`7a8a704`) — verified both directions in binary |
| CP-04 | Task graph and dependency semantics | **complete** (`3d35659`) — 45/45 mission tests; counterfactual proves a failed prerequisite blocks |
| CP-05 | Scheduling + production handoff | **complete** (`637e2f9`, `cfaa322`) |
| CP-06 | Resource-aware concurrent admission | **complete** (`b36ff03`) — `ready()` deterministic (priority,id) |
| CP-07 | Local parallel execution | **complete** (`b36ff03`) — measured overlap, 2708ms → 927ms |
| CP-08 | Workspace isolation | **complete** (`62eaa9f`) — 20/20, real worktrees + real merge conflict |
| CP-09 | Conflict detection and integration foundation | **complete** (`d6770db`) — 13 tests, real Git merges/conflicts |
| CP-10 | Competitive execution | **complete** (`2618920`) — 13 tests; selection on evidence, confidence counterfactual |
| CP-11 | Collaborative execution | **complete** (`6c742b7`) — 18 tests; review kept distinct from verification |
| CP-12 | Worker registration and discovery | **complete** (`59e212a`) — 16 tests + real-process registration + CLI exercised |
| CP-13 | Distributed protocol and event reliability | **complete** (`ff9ad2f`) — 17 tests incl. real TCP transport |
| CP-14 | Leases, fencing and durable ownership | **complete** (`2d48d90`, corrected `94dd379`) — 12 tests; 4-process race is the counterfactual. D-25 fixed: see §8 |
| CP-15 | Distributed dispatch and execution | **complete** (`b6f9d5e`) — 28 tests; end-to-end run across 2 real worker processes. Same-host only: §9 |
| CP-16 | Distributed recovery and continuity | **complete** (`bff0ac0`) — 18 tests; real killed worker + real replacement process. 227/228/238 are the counterfactuals: §10 |
| CP-17 | Artifact admission and integration | **complete** (`af20266`) — 16 tests + 3 lock-contract tests; real Git merges. D-32 fixed: §12 |
| CP-18 | Optimization and fairness | **complete** (`8fd6735`) — 16 tests; `optimal:false` by type. **Not yet called by the dispatch path**: §13 |
| CP-19 | CLI, TUI and terminal integration | **COMPLETE** — P07-AC-271…285, commit `dc28c1f` |
| CP-20 | (TUI / terminal surfaces — extract on start) | next |
| CP-20…CP-24 | — | not started |

## 3. Open defects

| ID | Severity | Description | State |
|---|---|---|---|
| P07-D-01 | P1 | CP-01 tabulated 13 of 15 | fixed |
| P07-D-02 | P1 | `tasks.json` lost update | fixed (`c9d5fd9`) |
| P07-D-03 | P1 | dual identity schemes | fixed (`7a8a704`) |
| P07-D-04 | P2 | no attempt generation | fixed (`7a8a704`) |
| P07-D-05 | P1 | `recover()` claimed re-queue it never performed | fixed (`637e2f9`) |
| P07-D-06 | P2 | unwritable state dir crashed recovery | fixed |
| P07-D-07 | P2 | absent termination was a `TypeError` not a refusal | fixed |
| P07-D-08 | P2 | continuation context written to shared `/tmp` | fixed |
| P07-D-09 | P2 | ownership liveness hardcoded `'ended'` | fixed |
| P07-D-10 | P2 | missing handoff authority reported as silence | fixed (`cfaa322`) |
| P07-D-11 | P2 | resource authority unavailability lost its reason | fixed |
| P07-D-12 | P1 | `mission run` liveness always `'unknown'`; a dead claim cannot be escaped, and startup recovery now surfaces such claims every run with no supported release | **OPEN** |
| P07-D-13 | P2 | `git status --porcelain` output trimmed, corrupting the index-status column | fixed (`62eaa9f`) |
| P07-D-14 | P1 | `path_escape` symlink rejection was masked by a later check | fixed (`62eaa9f`) |
| P07-D-15 | P1 | a READY task stayed READY after a prerequisite FAILED, so work dispatched whose prerequisite had not completed (violates P07-AC-054) | fixed (`3d35659`) |
| P07-D-16 | P1 | `BLOCKED` overloaded: a task blocked for a NON-dependency reason was silently promoted to READY and re-run | fixed (`3d35659`) |
| P07-D-17 | P1 | `execFileSync` in workspace preflight blocked the event loop, serialising concurrent attempt setup | fixed (`b36ff03`) |
| P07-D-18 | **P1** | `scheduler.execute()` re-probed 35 adapters (~2.4s) per ATTEMPT, so a "parallel" dispatch cost the sum of its parts | fixed (`b36ff03`) |
| P07-D-19 | **P1** | `schedule()` (priority,`createdAt`) and the dispatcher (priority,id) used different orderings, so a different task than the one requested could run; `?? summary.tasks[0]` masked it and `execute()` reported COMPLETED for a task still in READY | fixed (`b36ff03`) |
| P07-D-20 | P1 | `advance()` transitioned against a graph view captured before an `await`, applying a mutation to state it had not checked | fixed (`b36ff03`) |
| P07-D-21 | **P1** | the scheduler replaced a caller-owned workspace with a fresh one, so competitive candidates ran unobserved and all appeared unverified | fixed (`2618920`) |
| P07-D-22 | **P1** | candidates are alternative attempts, but a VALIDATING task refused the second candidate — a competition of one reported as several | fixed (`2618920`) |
| P07-D-23 | **P1** | verification ran against `mission.workingDir` while CP-08 runs attempts in worktrees, so a correct isolated attempt was reported as failing and could never complete | fixed (`6c742b7`) |
| P07-D-24 | environment | interrupted `npm ci` / RAM exhaustion | documented (`f789138`) |
| P07-D-25 | P2 | CP-14/CP-03 tests imported uncommitted `dist/`, so a clean clone failed them | fixed (`ffaad75`, `94dd379`) — §8 |
| P07-D-26…31 | P1/P2 | CP-15: capacity-vs-liveness conflation, capacity never reserved, absent worker identity, missing cancellation, global sequence counter, wrong protocol version | fixed (`b6f9d5e`) — §9 |
| **P07-D-32** | **P1** | `withFileLock` is synchronous, so wrapping an ASYNC critical section in it released the lock before any awaited work ran; CP-17's integration lock excluded nothing and the second integrator failed with `MERGE_HEAD exists` | **fixed** (`af20266`) — `withFileLockAsync` added — §12 |

## 4. Requirement classification (running)

| Classification | Count | Meaning |
|---|---|---|
| PASS | — | evidenced by controlled verification through production composition |
| BLOCKED | 1 (P07-AC-011) + P07-AC-009 | implementation present; verification environment unavailable under F-02 |
| FAIL | 0 | |
| not yet assessed | 358 | |

## 5. Verification environment

| Item | State |
|---|---|
| herdr-core | available via `hc server start`; `HOME=/tmp/fakehome2` |
| AI harnesses installed | **none** — all 35 report `installed=false` |
| F-02 | binding: no installs, no provider credentials, no charges |
| Consequence | harness-backed end-to-end demonstrations must use controlled executable harnesses, not mocks |
| `node-pty` native module | **fragile**: `npm ci` must complete (its postinstall builds `build/Release/pty.node`), and the sandbox has ~2 GB RAM. An interrupted install leaves the PTY tests failing at import. Recovery: `npm rebuild node-pty --build-from-source` in `node_modules/node-pty`. |
| Memory discipline | a second full `npm ci` in another directory exhausted memory (58 MB free, load 14.6) and made `tsc` take minutes instead of ~17 s. Do not keep a restore-verification clone beside the working tree. |

## 5b. CP-07 measured evidence

Timings are real wall clock in this environment, not estimates.

| Measurement | Before | After |
|---|---|---|
| 3 x 400ms attempts, `maxConcurrency: 3` | 2708 ms | 927 ms |
| per-attempt `registry.refresh()` | 2427 ms | one per wave |
| per-attempt `acquireLease` | 2 ms | 2 ms |
| per-attempt harness run | 411 ms | 411 ms |
| sequential default (counterfactual) | peak overlap 1, >1200 ms | unchanged |

`LocalParallelExecution.test.ts` asserts real timestamp overlap (peak > 1) with a
counterfactual proving the sequential default gives peak 1. `DispatchTargeting.test.ts`
pins P07-D-19/D-20 using fixed ids chosen so the two orderings provably disagree; both
counterfactuals were executed and observed to fail.

## 8. D-25 — a test that depended on unbuilt build output (CLOSED)

Restore-verifying the CP-14 archive exposed a defect that every previous verification had missed,
because every previous verification ran in the working tree **after** `npm run build`.

| | |
|---|---|
| Symptom | A fresh clone of the bundle failed `lets exactly ONE of several real processes win each simultaneous claim` with `ERR_MODULE_NOT_FOUND` on `dist/core/distributed/FencedOwnership.js`. |
| Cause | The race test spawned children that imported the **built** module. `dist/` is build output and is not committed, so the test depended on a step that is not part of the repository. |
| Scope | Not one test. `src/core/state/FileLock.test.ts` had the same defect — its four-process lost-update test failed in a clean clone. The CP-03 archive had been reported as verified; it was not reproducible either. |
| Fix (`ffaad75`, `94dd379`) | Child processes now import the **committed source**, bundled at test time with esbuild into a temp dir. Nothing in the test suite references `dist/` by path any more (checked by grep). |
| Proof the fix did not weaken the tests | CP-14: `withFileLock` replaced by a direct call ⇒ race fails with **2 and 3 winners** across two runs. CP-03: `TaskStore.save` called without `withFileLock` ⇒ loses `claim-A` and `claim-B`. Both counterfactuals still fail, so the tests still measure what they claim. |
| Isolated repetition | CP-14 file ×10 ⇒ 12/12 every run. |
| Restore verification | Fresh clone of `eamilos-phase07-cp14fix-20261212-1827.bundle` (HEAD `94dd379`, **no `dist/` present**): `tsc` clean, full suite **202 files / 1553 tests, 0 failed, 0 skipped**. |
| Not claimed | This does not make `dist/` reproducible or remove the need to build before running the CLI. It makes the **test suite** independent of build output. A test that only passes after a build was not evidence; it was a local artifact. |

## 9. CP-15 measured evidence

`DistributedDispatch.test.ts` — 28 tests, `tsc` 0 errors, full suite **203 files / 1581 tests,
0 failed, 0 skipped**, repeated 3× consecutively with no failure.

The end-to-end evidence is two **distinct child process ids**, neither of which is the test process:
`workerPids: [156656, 156657]` in the run recorded during authoring. A report of one pid, or of the
test's own pid, would have meant the work did not leave the coordinator.

### Counterfactuals, each executed and observed to fail

| Injected defect | Tests that failed |
|---|---|
| `reserveSlot` skipped (the original "capacity is reported but never booked" bug) | 224 (both), 2 tests |
| worker id not carried in the assignment (the original identity bug) | 224 (both), 2 tests |
| full worker reported as `worker_stale` (the CP-12 conflation) | 221 ×2 |
| cancellation fence check removed | 220 ×2 |

### Defects found by building this checkpoint

| # | Defect | Why it mattered |
|---|---|---|
| D-26 | `WorkerRegistry.canAccept` reported a **full** worker as `worker_stale` | Capacity was indistinguishable from liveness: a coordinator could not tell "the queue is busy" from "the machine is gone", and would plausibly replace a healthy worker. Split into `worker_capacity_exhausted`. |
| D-27 | Capacity was **reported but never reserved** | Two placements in one wave both read `usedSlots: 0` and were both leased to a single-slot worker. Capacity that nobody books is not enforcement. Added `reserveSlot`/`releaseSlot`; release saturates at zero so a double release cannot over-commit. |
| D-28 | The assignment carried **no worker id** | Every child fell back to the same placeholder sender, claimed sequence 1 of it, and CP-13's duplicate rule correctly dropped the second report. The dedupe was right; the identity was missing. |
| D-29 | Cancellation **did not exist** | P07-AC-220 had no implementation at all. Added `cancel()`, which verifies the fence against the durable record *before* looking for a process — otherwise a stale cancellation would be refused as "no such attempt", reading like a bookkeeping error instead of an out-of-date request. |
| D-30 | Observation sequence was **coordinator-global** | Sequence numbers are per (sender, incarnation). One counter made the second worker's stream start at 2, which the log treated as a gap and held — a two-worker run silently recorded one observation. |
| D-31 | `DISTRIBUTED_PROTOCOL_VERSION` hard-coded `1` | Below the registry minimum of 2, so every placement failed with `protocol_incompatible` — a version number that reads like an authorisation bug. Now derived from `MINIMUM_PROTOCOL_VERSION`. |

### What is explicitly NOT claimed (P07-AC-225)

These workers are separate processes **on one host**. There is no remote transport, no remote shell,
no peer authentication and no WAN path in `DistributedDispatch.ts` (asserted by a guard test that
rejects `ssh`/`scp`/`rsync`/URL schemes and any `0.0.0.0` binding). The report type carries
`topology: 'same-host'` and `multiMachine: false`, and its `detail` string says "this is
multi-process, not multi-machine verification".

No external AI provider is involved anywhere. The executor is injected; the tests inject a
controlled module. A passing run proves dispatch, fencing, return and reporting — nothing about a
model, and nothing about a second machine.

Also not yet done: a worker does not write its result back through the fenced record, so a worker
that dies mid-task leaves an EXPIRED lease and no partial result. That continuity problem is CP-16's.

## 10. CP-16 measured evidence

`DistributedRecovery.test.ts` — 18 tests, `tsc` 0 errors, full suite **204 files / 1599 tests, 0
failed, 0 skipped**, three consecutive runs. Isolated file ×10 ⇒ 18/18 every run.

### The invariant this checkpoint exists for

**A lease expiring is not a process ending.** Expiry means the holder stopped renewing, which is also
what a paused process, a debugger breakpoint, a suspended container and a lost connection look like.
Treating expiry as termination is precisely how two processes come to run one task against one
workspace. `decideRecovery` therefore refuses on evidence, not on elapsed time:

| Observation | Decision | Requirement |
|---|---|---|
| Process not observable | `ownership_unknown` — **blocks** | P07-AC-227, 228 |
| Process running, lease lapsed | `still_running` — blocks | P07-AC-228 |
| Observed exit or signal | replacement generation authorised | P07-AC-226, 232 |
| Work cancelled | `work_cancelled` — never resurrected | P07-AC-238 |
| Generation already advanced | `stale_fence` — no second replacement | P07-AC-237 |

### Counterfactuals, each executed and observed to fail

| Injected defect | Test that failed |
|---|---|
| unobservable holder treated as terminated | 228 unobservable-blocks |
| cancelled work allowed to recover | 238 |
| stale fence accepted | 237 idempotency |
| checkpoint gap ignored | 230 gap-named |

### Reuse, not duplication

The handoff authority is Phase 05's `performProductionHandoff`; attempt identity and the
`live`/`ended`/`unknown` vocabulary are Phase 05's `DurableAttemptRegistry`. This checkpoint adds the
**decision** of whether recovery is permitted and the **durable record** of what a dead attempt
achieved. It does not add a second handoff path, a second ownership authority or a second attempt
registry.

### Honest scope limits

- Workers are processes on **one host**. "Termination" is an observed exit or signal, never a remote
  machine being unreachable.
- P07-AC-234 is satisfied at the level of a real replacement **process** receiving portable context.
  A full replacement routed through `performProductionHandoff` in production composition is **not**
  verified here; that is CP-22's integrated demonstration, and it is recorded as outstanding.
- No external provider is involved anywhere.

## 12. CP-17 measured evidence

`ArtifactAdmission.test.ts` — 16 tests, `FileLock.test.ts` — 11 tests. `tsc` 0 errors, full suite
**205 files / 1618 tests, 0 failed, 0 skipped**, three consecutive runs. Isolated CP-17 file ×10 ⇒
16/16 every run. Every integration test builds a real Git repository, cuts a real branch, commits and
performs a real `git merge`.

### D-32 — a lock that held nothing

The most consequential defect of this checkpoint, and it was mine:

| | |
|---|---|
| Symptom | Two concurrent integrations into one target: the second failed with `fatal: You have not concluded your merge (MERGE_HEAD exists)` instead of waiting. |
| Cause | `withFileLock` is **synchronous**. Its `try { return fn() } finally { release() }` releases the instant `fn()` returns. For an `async` callback that is the moment it returns its *promise* — before a single `await` has run. The lock was present in the source and absent in reality. |
| Fix | `withFileLockAsync` in the same file. The existing synchronous primitive is unchanged, because making it conditionally asynchronous would be invisible to every existing caller from its type alone. |
| Second-order defect | The first async version spun with the blocking `sleep()`, which starved the event loop and **deadlocked** two integrators in one process — the holder could never resume to release. The async flavour awaits a timer. |
| Third-order defect | A `LockTimeoutError` was matched by message text `/timed out/`; the message actually reads `could not acquire ... within 153ms`, so `target_busy` escaped as a raw exception. Now matched by error **type**. |
| Regression tests | Three tests in `FileLock.test.ts` assert the two contracts directly, including one that documents the synchronous flavour's release-on-return behaviour so the distinction cannot quietly disappear. |

### Counterfactuals, each executed and observed to fail

| Injected defect | Test that failed |
|---|---|
| verification runs against the candidate's head instead of the merge commit | 248/252/253 |
| stale base accepted | 246 |
| ownership check removed | 245 |
| async lock reverted to the synchronous primitive | 250 target_busy |

### Honest scope limits

- Integration runs against **real local Git repositories**. No remote, no push, no GitHub API.
- "Independent verification" here means the verifier runs against the **merged revision** with the
  revision recorded beside the result. It does not mean an independent agent produced the verdict.
- `target_busy` is a refusal, not a retry: the caller decides whether to wait.

## 13. CP-18 measured evidence

`SchedulingOptimization.test.ts` — 16 tests, `tsc` 0 errors, full suite **205 files / 1634 tests, 0
failed, 0 skipped**, three consecutive runs. Isolated file ×10 ⇒ 16/16 every run.

### The three dishonesties the module refuses

| Temptation | How the module refuses it |
|---|---|
| Calling a heuristic "optimal" | `optimal` is typed as the literal `false`; the detail string says "not a proven optimum". Counterfactual (claim optimality) fails. |
| Letting the heuristic widen eligibility | `rankReady` receives the graph's ready set and only reorders it. A CRITICAL task with an unmet dependency cannot appear. Counterfactual fails two tests. |
| Treating an unknown duration as zero | `estimateMs` stays `undefined`; the reason string reads "duration unknown". Zero would make a task look instantaneous and jump the queue. Counterfactual fails. |

### Counterfactuals, each executed and observed to fail

| Injected defect | Tests that failed |
|---|---|
| ranking drawn from `all` instead of `ready` | 268, 259 (2 tests) |
| unknown duration coerced to 0 | 257 |
| `optimal: true` | 269 |
| replan budget removed | 267 |

### The gap this checkpoint leaves open, stated plainly

**`rankReady` is not yet called by any production path.** `MissionEngine.readyTasks()` and
`MissionTaskDispatcher` still use `TaskGraph.ready()`'s built-in (priority, id) sort. The policies,
the per-task dispatch and the replan governor are implemented and component-verified at **L2**, not
integrated at L3/L4. The default policy is deliberately identical to the existing ordering, so wiring
it in cannot change current behaviour — but until it is wired, CP-18 is a capability, not a product
behaviour. Wiring belonged with CP-19's dispatch-path work and is recorded here so it is not mistaken
for done. **(Superseded: closed in CP-19 — see §14.)**

Makespan figures come from `simulateSchedule`, which labels itself `synthetic: true`. They compare two
orderings on one input; they are not measurements of real execution.

## 14. CP-19 measured evidence

Commit `dc28c1f`. 21 new tests (12 view/ordering, 3 dispatcher ordering, 6 through the bundled CLI
binary as a subprocess). `tsc` 0 errors. Isolated 21/21 on ten consecutive runs.

### What the operator can now see that they could not before

`mission status` counted tasks (4 ready, 2 running). It now prints, per task: state, priority, the
durable lease holder **and its fencing generation**, the blocker as a kind plus a sentence naming the
dependency or resource, and the terminal address with live/finished/unknown. Plus the worker list with
capacity and authorisation, every waiting task in one list, and an `unknowns` section that is always
printed.

The renderer prints `Unknown: none — every fact in this view was observed` when there is nothing it
could not see. That sentence is the point: without it, an empty blocker list and an unobservable
mission are the same output.

### Two production defects found while doing this, not sought

| Defect | Evidence | Fix |
|---|---|---|
| `mission run --concurrency <n>` declared in `--help`, never read | `grep options.concurrency` → no hits in the whole command file | validate (exit 2, "Nothing was started"), `setConcurrencyLimit`, persist to `constraints.maxConcurrentTasks`, echo in JSON |
| `mission terminals record --mission …` always refused | "required option '--mission <missionId>' not specified" with all four options supplied — commander routed the parent's action | flattened to sibling `record-terminal` |

The second is why the CLI test runs the real binary. A unit test of the action body would have passed
while the command was unusable.

### Counterfactuals, each executed and observed to fail

| Injected defect | Result |
|---|---|
| remove the `rankReady` call (CP-18 gap restored) | critical_path ordering test fails |
| widen eligibility to non-READY tasks | "policy cannot introduce a task that is not ready" fails |
| treat an unobservable terminal as `live` | "unknown — not absent" fails |
| drop the `unknowns` channel | "reports unowned when no durable record exists" fails |
| stop honouring `--concurrency` | concurrency test fails (`expected 3 to be 7`) |
| print nothing when nothing is unknown | "explicit Unknown section" fails |
| make `record-terminal` a no-op | association test fails |

**One of these counterfactuals first came back green.** The concurrency test asked for `3`, which is
the mission schema's default, so it passed with the option ignored. It now asks for `7`. Recorded
because "a counterfactual that does not fail is a broken test" is the rule that caught it, and the
rule only works if the failure is written down.

### CP-18's recorded gap is now closed

`MissionTaskDispatcher.dispatchReadyTasks` calls `rankReady`. RECOVERABLE still precedes READY, each
group ranked independently, `TaskGraph.ready()` untouched. `DispatchOptions.fairness` selects the
policy; the default reproduces the previous order and a test asserts exactly that, so this is a
behaviour-preserving change rather than a silent scheduling change.

### P07-D-33 — the herdr core in this sandbox is degraded (OPEN, NOT CP-19's)

The full suite is **1654/1655, not 1655/1655**. The one failure is CP-09's
`Observation.test.ts > interrupt reports what actually happened`.

- It fails **identically at `85a3dfd` with all CP-19 changes stashed** — verified, not assumed.
- The cause is outside this repository: `hc interrupt` returns `{"key":"ctrl+c","outcome":"unknown"}`
  after exactly 10 000 ms (herdr's own `--timeout` default) and the process is still live afterwards.
  `hc run`, invoked directly and not through our code at all, now starts nothing and takes 46 s.
- Stopping the core, deleting `~/.hc` and the core's state directory, and restarting it changed
  neither symptom.

So the failing assertion ("an interrupt is never reported as a clean exit") is still the honest one —
the *outcome* is wrong, not the expectation. Raising the vitest timeout does not help: with 60 s it
still reports `live: true`. **Not fixed here** (would require replacing the herdr binary, which the
no-install constraint forbids), **not recounted as passed**, and **not attributed to CP-19**.

### Non-claims

- Nothing writes a terminal association automatically at launch. `record-terminal` is the only writer
  and it is explicit; `mission status` reads durable records that may legitimately not exist yet.
- `preferredHarness` is null unless a caller supplies it; per-task harness selection is not derived in
  the view.
- No external AI provider. No real multi-machine run.

## 11. MD-009 reconciliation — Phase 08 prerequisite is ABSENT

MD-009 §B.7 directs that Phase 08 be executed in full, and §B.8 makes Phase 09 conditional on it.
Phase 08 **does not exist in this repository**:

| Searched | Result |
|---|---|
| `docs/programme/phase-08/` | absent — no directory |
| Any MD-008 / MASTER-DIRECTIVE-008 text | absent |
| Phase 08 checkpoints / acceptance requirements | absent |
| Phase 08 graph implementation | absent (`cognitive-graph/` is a different artefact) |
| References to Phase 08 | `MASTER-IMPLEMENTATION-ROADMAP.md:229` ("Graph engineering (9 %)"), `DECISION-REGISTER.md` C-4 — both describe it as a **future build** |

MD-009 §B.7 also forbids replacing the original MD-008 acceptance requirements with its own summary,
and §AD fixes exactly 360 Phase 08 requirements I cannot enumerate from this repository without
inventing them. Inventing 24 checkpoints and 360 requirement identifiers would be fabrication of the
acceptance basis — the one thing the programme's own governance forbids most plainly.

**Consequence.** Phase 08 cannot be completed from this repository's materials, and Phase 09's
progression gate (§B.8 items 10–15: executable graph compilation, durable graph execution, graph
cancellation, graph recovery, immutable graph revision pinning) has no foundation to build on.
Phase 09 CP-01 is therefore BLOCKED at P09-AC-011/012 and cannot reach CP-07 (authoritative graph
invocation) or CP-16 (loops invoking pinned graph revisions) without it.

**What was done instead of inventing a specification.** Phase 07 continued, which is authorised by
§B.5 and gives Phase 08 a stronger foundation. This is recorded as a genuine founder-decision
blocker requiring the MD-008 text, per §AP's escalation list ("destructive repository operations",
"mandatory requirements impossible within existing authorization").

## 6. Next executable action

Implement **CP-20**: extract its requirement range from
`MD-007-SECTION-AA-REQUIREMENTS.md` and proceed checkpoint by checkpoint.

(Dated note: the CP-16 text below was the next action at the time it was written and has since been
executed. Preserved rather than rewritten, per §AM.)

Implement **CP-16 distributed recovery and continuity** (`P07-AC-226…`): what happens to an
assignment when its worker process dies mid-task — recoverable partial results, replacement attempts
under a new fencing generation, and the continuity handoff the CP-15 non-claim above leaves open.

## 7. Archive

Latest verified cumulative archive: `eamilos-phase06-cp19-20261211-0324.bundle`
SHA-256 `95fa736acf5c87552b63dfaabd560221b554a4dacac4676ad9856ef5bd435bd1`.
New archive due at each significant boundary; retrievability limitation recorded in
`ALLOCATION-LEDGER.md` §7.

---

# §14 — Phase 07 close (superseded state recorded below)

## Checkpoint state

| CP | State | Evidence |
|---|---|---|
| CP-01…CP-19 | COMPLETE (committed) | see §1–§13 |
| CP-20 | COMPLETE | `c18d778`, `ebadd92`; inventory, dependency audit, counterfactuals |
| CP-21 | COMPLETE | `8734526`, `d8bb00b`; two real performance defects found by measurement |
| CP-22 | COMPLETE | `ae9d7fb`; 14 tests, 5 counterfactuals, exact cancellation added |
| CP-23 | COMPLETE | `1e5b5e3`; build, pack, install outside the source tree |
| CP-24 | COMPLETE | this section + `PHASE-07-CONSOLIDATED-ACCEPTANCE-REPORT.md` |
| MD-008 | **NOT RECOVERED — RECONSTRUCTION REFUSED** | `evidence/MD-008-recovery-attempt.md` |

## Requirement disposition (360 requirements, no invented text)

| Status | Count |
|---|---|
| PASS | **335** |
| PARTIAL | **24** |
| BLOCKED | **1** (P07-AC-358 — no Phase 08 specification to hand off to) |
| FAIL | 0 |
| DEFERRED | 0 |
| NOT_APPLICABLE | 0 |

Full per-requirement table: `PHASE-07-CONSOLIDATED-ACCEPTANCE-REPORT.md` appendix.

## Defect register as at close

| Defect | State |
|---|---|
| D-01…D-32 | FIXED in earlier phases |
| **P07-D-12** | **OPEN (P1)** — `mission run` liveness always `'unknown'`; a dead claim is unreleasable |
| **P07-D-33** | **BLOCKED_ENVIRONMENT, OPEN** — herdr 0.1.23 PTY interrupt; upstream, not repairable here |
| P07-AC-292 | FIXED — `LineTransport` unbounded buffer |
| P07-AC-293 | **PARTIAL** — win32 re-interpretation detector written and tested, **not applied** at `TerminalSessionManager` |
| CP-21 perf | FIXED — `MissionStore.save` O(N²) Zod re-validation; `MissionEngine.addTask` O(N²) rewrite via `addTasks` |
| CP-22 cancel | FIXED — no per-task cancellation existed; `cancelTask` added and proven exact |

## Allocation

| Phase | Planned | Earned | Accepted | Withheld |
|---|---|---|---|---|
| 06 | 51.00 | 43.00 | **0.00** | 51.00 |
| 07 | 9.00 | 9.00 (claimed) | **0.00** | 9.00 |

Weight correction: the programme weights **total 101**, not 100. Normalised = weight × 100/101. Phase 07's
9 points normalise to 8.91. The earlier total was wrong and is corrected here rather than carried forward.

## Verification state at close

| Gate | Result |
|---|---|
| `tsc -p tsconfig.json --noEmit` | exit 0 |
| `tsc -p tsconfig.ui.json --noEmit` | exit 0 |
| suite | **217 files / 1735 tests, 0 failed, 0 skipped, 0 timed out** |
| production build | exit 0, 122 `dist/*.js`, TUI bundle 584.1 kB |
| `npm audit --omit=dev` | exit 0, 0 findings |
| installed package | `/tmp/p07installed`, proven outside the source tree |

## What is NOT claimed

- **Not founder-accepted.** Accepted allocation is 0.00 for Phase 06 and Phase 07.
- **No external verification.** All archives are same-host; nothing was pushed or merged to a remote.
- **No external durability claim**, because a bundle on the same host is not durability.
- **No multi-machine execution.** Workers are separate processes on one host with no peer authentication.
- **No external AI harness** (F-02). The only relaxation was for Herdr Core, which produced a
  BLOCKED_ENVIRONMENT finding.
- **Phase 08 is not specified.** MD-008 is absent; reconstruction was refused, not performed.
- Ten of the mandated failure modes were genuinely *lived through* during this programme rather than
  enumerated after the fact; each is recorded with the wrong version that passed for the wrong reason.

## Final close verification (executed after the CP-24 commit)

| Check | Result |
|---|---|
| `tsc -p tsconfig.json --noEmit` | **exit 0** |
| `tsc -p tsconfig.ui.json --noEmit` | **exit 0** |
| `vitest run` | **217 files / 1738 tests, 0 failed, 0 skipped, 0 timed out** (178.39 s) |
| final commit | `9ed30c121b9a21265717e5572cbbb5e3988cfcae` |
| working tree | clean |
| bundle | `eamilos-archive/eamilos-phase07-close-20261213-0025.bundle`, 3 854 223 bytes, `--all` |
| bundle restore-verified | cloned and `rev-parse HEAD` matched `9ed30c1…` exactly |

The test count moved 1735 → 1738 between the CP-23 record and this close: the three CP-21 memory/buffer/
cleanup tests (308, 309, 313) were added afterwards. Both figures are recorded rather than the earlier one
being quietly edited to match.

**Durability:** the bundle is on the same host as the repository. That is not external durability and is not
claimed as such. No push, no merge to a remote, no force-push, no history rewrite.

## 15. MD-012 remediation cycle (2026-12-10)

Commits `5605b0d`, `1d8d22a`. Full suite **220 files / 1 775 tests, 0 failed, 0 skipped**; `tsc` 0 errors.

### P07-D-33 re-opened and re-closed — as BLOCKED_ENVIRONMENT, not fixed

Re-investigated once on the evidence that the previous "fix" had not survived commit. It had not: the
`finalState` edit was reverted by a `git checkout --` used to restore a *different* counterfactual, so the
commit described a fix it did not contain and the counterfactual read green afterwards. Re-applied,
committed separately (`5605b0d`), and re-verified against the committed tree: **6 tests fail** when
`finalState` is forced to `COMPLETED`, 14 pass when restored.

The `hc interrupt` → `{"outcome":"unknown"}` behaviour after 10 022 ms is upstream herdr 0.1.23 and remains
BLOCKED_ENVIRONMENT. No repair was attempted, per the standing instruction.

### Five production defects found by running the installed binary

Recorded in full in the consolidated report. The one worth naming here: **`mission run` could not dispatch
to any harness at all.** A directly-created task requires `nonInteractiveExecution`; the capability
translation table had no entry for it; the requirement therefore resolved to `undefined`; and every harness
was rejected — at selection in one place and at resource eligibility in another, from two private copies of
the same table that a comment claimed could not diverge. Four defects in series along one path, each hidden
behind the previous one and none reachable from a suite that never drove the path end to end.

The lesson is the same one CP-19 recorded and this cycle re-learned expensively: **passing tests are not
evidence that the production path works.** The installed binary is the only oracle for "can a user do this".

### What is now verified that was not

| Claim | Basis |
|---|---|
| Installed entry point executes a real workload end to end | `VERIFIED_COMPLETE`, `completed: true`, file produced and criterion passed |
| Parallel execution from the installed package | 4 tasks, **peak 4 simultaneous harness processes**, 2.04 s work in 0.52 s wall |
| Per-attempt isolation | 4 distinct git worktrees |
| Command-safety guard wired into production | counterfactual: 1 test fails without it |
| Path-traversal protection | counterfactual: 2 tests fail without it |
| Completion verification | counterfactual: 6 tests fail without it |
| Decision-applier idempotence | counterfactual: 1 test fails without it |

### Still not met, and not reported as met

Real worker authentication (registration self-asserts `authenticated: true`); multi-node transport (all
workers are same-host); P07-AC-160 memory reuse (no implementation); Windows execution (none — the win32
behaviour is verified as a decision only); external archive retrievability (same-host archives); Phase 08
handoff (authentic MD-008 absent); 181 requirements without content-match adjudication; founder acceptance
(0 of 9 points earned, 0 accepted).
