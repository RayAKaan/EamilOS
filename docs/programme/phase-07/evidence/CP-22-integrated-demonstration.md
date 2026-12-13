# CP-22 — Integrated production verification (P07-AC-316…330)

Executable: `packages/cli/src/core/execution/IntegratedDemonstration.test.ts` — 14 tests, all passing.
Every case composes the production stack: real Git repositories, real worktrees, real child processes,
`MissionEngine`, `MissionTaskDispatcher`, `HarnessScheduler`, `GitWorkspaceIsolator`, `OwnershipRegistry`,
`CompetitiveExecutor`, `CollaborationSession`, `AcceptanceVerifier`.

**What this is not.** No external AI harness (F-02). Workers are separate processes on one host; there is
no multi-machine transport and no peer identity (see CP-20). Harnesses are controlled executables that
write known files.

## Results

| AC | What was demonstrated | Evidence |
|---|---|---|
| 316 | Sequential mission through production composition | 2 waves, 2 real processes, `prereq` then `dependent` |
| 317 | Parallel mission through production composition | 3 tasks, 640 ms, **peak overlap 3**, 3 worktrees |
| 318 | Dependencies enforced during actual execution | `dependent` not ready while `prereq` at VALIDATING |
| 319 | Resource/dependency restriction during execution | failing prerequisite left `blocked` at BLOCKED; it never ran |
| 320 | Real isolated Git workspaces | `git worktree list` shows ≥3; distinct dirs, none the repo root |
| 321 | Real independent process execution | `child.pid > 0` recorded per attempt; async `spawn` |
| 322 | **Exact** cancellation preserves unrelated execution | 2 attempts in flight, **1 killed**, survivor VALIDATING with intact work |
| 323 | Competitive execution, independently evaluated | 2 candidates, 2 workspaces, `candidate-1` accepted on evidence |
| 324 | Collaborative artifacts, attributable | `change.txt` → `coder/shared-harness/execution-xyz` |
| 325 | Separate worker processes take assignments | 2 worker identities, cross-mission refusal |
| 326 | Worker interruption → ownership-safe recovery | restart detected (`restarted: true`), expired lease not restored |
| 327 | Continuation preserves prior work | produced file present and intact after the attempt ended |
| 328 | Changes integrated using Git | real commit, `--no-ff` merge into `main` |
| 329 | Independent combined verification | content **and** `merge-base --is-ancestor` checked; user work preserved |
| 330 | Counterfactual failures prove the wiring | 5 counterfactuals, each asserting the FAILURE |

## The 322 correction — the most important entry in this report

The first version of 322 called `engine.cancel(missionId)`, which cancels the **whole mission**. Both tasks
came back `CANCELLED` and the test passed while proving the *opposite* of "preserves unrelated execution":
nothing was preserved, because there was no per-task cancellation to exercise. `MissionTaskDispatcher` had
none.

It now does. `cancelTask(missionId, taskId)` addresses one attempt, using the harness execution id that a
new `onExecution` hook reports the moment it exists; `HarnessAdapter.cancel(executionId)` receives it. The
test asserts that **two processes were alive at the moment of cancellation** and that **exactly one was
killed**, and that the survivor reached VALIDATING with its file intact. A no-op `cancel` stub (the first
attempt) made the test pass vacuously; the harness now SIGTERMs a real child, and a wrong pin made it fail.
Three attempts were needed to make this test mean what it says.

## The 323 correction

The first version asserted that two dispatches happened and read **no evaluation at all** — it would have
passed with the evaluator deleted. The second version called the production `CompetitiveExecutor` with
`policy: undefined` and got a refusal with **0 candidates**, passing because the assertion was `outcome` is
defined. The third used prose acceptance criteria (`'the task produced an output file'`), which the verifier
cannot evaluate, so every candidate was rejected and `accepted` was `null`.

The working version supplies an authorising policy and machine-checkable criteria
(`file_exists:output.txt`, `file_contains:output.txt::variant-`), asserts `accepted !== null`, and requires
two candidates in two distinct workspace paths. Selection is on evidence, with the branch and base commit
named in the rationale.

## Counterfactuals (330) — each removes one production input and asserts the failure

| CF | Input removed | Observed failure |
|---|---|---|
| CF-1 | No harness registered | `anyAttempted=false`, `anyCompleted=false`, task not COMPLETED |
| CF-2 | No workspace isolator | all attempts in **one** directory, equal to the repo root |
| CF-3 | Verification (harness reports COMPLETED) | task stays at **VALIDATING**, not COMPLETED |
| CF-4 | `onExecution` hook | cancellation cannot address the attempt; 0 kills |
| CF-5 | Predecessor completion | successor does not run while predecessor is VALIDATING |

## Harness defects found by writing this file

1. **`spawnSync` cannot produce concurrency evidence.** The first parallel run reported peak overlap **1** at
   concurrency 3 because a synchronous spawn blocks the event loop. Fixed with async `spawn`. This was
   already a recorded lesson and was still made; it is recorded again because the failure was silent.
2. **`preferredHarnessId` is a +25 score hint, not a pin.** Pinning a task to a harness by that field does
   not work when capabilities are identical, so both tasks were routed to one harness.
3. **`onExecution` fires before the adapter spawns.** Waiting for "two attempts in flight" and then
   cancelling hit a not-yet-spawned process; the kill was a no-op. The test now waits for two live children.
4. **`mission.taskIds` on the create response is empty** — tasks live in the snapshot's `tasks` array.
5. **`engine.cancel()` is mission-wide**, and **`engine.addTask`/`addTasks` ids differ from `snapshot().tasks`**
   expectations; both were read from the source rather than assumed.

## Not established here

- Multi-machine execution, network transport authentication, peer identity.
- CPU-bound parallel speedup on 2 vCPU (sleep-based workloads are used deliberately: see the CP-21 report).
- A real AI harness of any kind (F-02).
- Continuation across a process restart (`NativeSessionContinuation` is decision-only).
