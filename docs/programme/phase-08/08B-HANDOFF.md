# 08B graph control semantics · engineering handoff

2027-01-01 · RayAKaan/EamilOS · engineering/phase-08b-control-semantics

## Decision and scope

Submitted for acceptance. [PR #92](https://github.com/RayAKaan/EamilOS/pull/92) is the candidate. Use its head SHA and [live checks](https://github.com/RayAKaan/EamilOS/pull/92/checks) together. All six required matrix jobs must succeed at that SHA before treating B19 as verified. Any red, cancelled or missing job keeps the gate open. [B01–B20](08B-ACCEPTANCE.md) records the individual proofs. Founder acceptance is outstanding.

## Changes and evidence

- [Repair PR #91](https://github.com/RayAKaan/EamilOS/pull/91) at `25fafdf` passed [six jobs](https://github.com/RayAKaan/EamilOS/actions/runs/53151649958). Preserve the dispatch and recovery attempt guards. Claiming the last legal attempt remains allowed.
- [First 08B candidate](https://github.com/RayAKaan/EamilOS/actions/runs/53151496284) at `77f12a6` passed six jobs. The collision regression failed before replacing millisecond terminal IDs. The Linux fan-out, B17 and B18 filter passed five consecutive runs of 26 cases. These results belong to that candidate.
- [Runtime changes](https://github.com/RayAKaan/EamilOS/actions/runs/53152100656) at `37068ca` distinguish resource refusal from execution failure, preserve concurrency ceilings, reject premature resume, and enforce pinned child safety. Linux GraphRuntime, CompetitiveExecution and DispatchTargeting passed 79 tests. CLI typecheck and production build passed. macOS CI now runs the interruption scenario five times per Node version, with independent stores.
- The submission also isolates the CLI bundle per run and restricts the CLI fixture search path to OS utilities. Two overlapping Linux invocations each passed all eight tests. The environment suite separately checks default and inherited NO_COLOR values, with 11 passing tests. The lockfile audit returned zero vulnerabilities at verification time.
- At `9dc8eea` the CLI and environment fixtures were isolated. The follow-up isolates controlled runtime, workspace and distributed fixtures. On a loaded host a single 200 ms benchmark pair measured 840 ms versus 1050 ms. The revised test checks exact overlap and all four launches for every pair, and requires the median of three alternating-order ratios to stay below 0.75. All 42 tests in the five affected files passed locally.
- L3/L4 tests exercise state contracts and controlled resource availability. L5 covers real child processes, filesystem artifacts, terminal shutdown, Git workspaces, local HTTP dispatch and persisted recovery. No paid providers or live account qualification are part of this submission.

## Reproduction

Use a fresh checkout with Git and Node 20 or 22. From the repository root run the following.

```sh
npm ci
npm audit --omit=dev --audit-level=high
git diff --check
git fsck --full --no-dangling
cd packages/cli
npm run typecheck
npm test
npm run build
```

For a targeted recovery rerun use `npx --no-install vitest run src/core/graph/execution/GraphRuntime.test.ts -t "bounded finite fan-out|B17|B18"` inside packages/cli. Check for two distinct launches, original termination before recovery, one completed instance, no retained lease and no third launch.

## Boundaries and next action

Opt-in DiagTrace remains bounded and disabled by default. The existing dispatch-off legacy path can still discover agents outside controlled fixtures. Do not rely on that flag as a sandbox. Resource waits require re-entry through run and fresh approval by the resource gate. They do not install a background watcher.

Review the current CI matrix and reconcile the two PRs through the normal review process. Neither has been merged by this work. After verified 08B closure MD-018 places L3–L7 before 08C, 08D and 08E. No new phase, TUI redesign, release or provider spend was authorized here.
