# Phase 02 — Final Report (submitted for acceptance)

**Directive:** EAMILOS-MD-002 · Continuation Directive 001.
**Submitted by:** engineering. **Accepted by:** **nobody — founder acceptance is not self-granted (§AB.12).**

---

## 1. The five separate outcomes (§16)

| Question | Answer |
|---|---|
| **Development complete?** | **YES** for every feasible requirement. 12 of 13 checkpoints complete; CP-07 implementation complete, external verification deferred. |
| **Verification complete?** | **YES for everything testable here.** 737 automated tests + a 33-check integrated demonstration against the installed package. **NO** for real AI harness behaviour, which cannot be tested in this environment. |
| **Independent validation?** | **NONE.** No independent reviewer, no CI, no third party has examined this work. |
| **Founder acceptance?** | **NOT GRANTED.** Not requested in any binding sense; this document is a submission. |
| **Release readiness?** | **0 %.** No release gate is satisfied. This is not a criticism of the work; Phase 02 is not a release. |

## 2. Six readiness measures (§U.1 — never averaged)

| # | Measure | Phase 01 | Phase 02 | Basis |
|---|---|---|---|---|
| M1 | Programme progress | 0 % | **0 %** | No phase has been founder-accepted. Phase 02 is submitted, not accepted. |
| M2 | Implementation coverage | ≈39 % | **≈44 %** | Execution lifecycle, verification, exit status and process supervision moved from absent/partial to working. Estimated against the capability register; not re-audited line by line. |
| M3 | Verification coverage (≥L5 evidence) | ≈5 % | **≈9 %** | The execution boundary now has L5-equivalent evidence (controlled subsystem, real processes). Most other capabilities are unchanged. |
| M4 | Integration readiness | 0/30 | **0/30** | No §R.3 release scenario has been run end-to-end. The demonstration is not a release scenario. |
| M5 | User readiness | not measured | **not measured** | No usability testing was possible. |
| M6 | Release readiness | 0/7 | **0/7** | No §P.11 gate satisfied. |

**These are deliberately not summed.** M2 and M3 rising while M4, M5 and M6 stay at zero is the honest
shape of a phase that fixed the execution core without touching release gates.

## 3. Defects

| ID | Sev | Title | Status |
|---|---|---|---|
| DEF-201 | P0 | `cancel()` terminated unrelated running executions | **REPAIRED** — counterfactual test |
| DEF-202 | P0 | Missions ran 10 iterations with `executions: 0` | **REPAIRED** — execution *and* completion |
| DEF-203 | P1 | Mission control projection diverged from the engine | **REPAIRED** — counterfactual test |
| DEF-204 | P1 | Stop/cancel reported intent, not observed termination | **REPAIRED** — OS-level assertions |
| DEF-205 | P2 | Commands exited 0 for blocked, idle and failed-verification runs | **REPAIRED** — verified via installed binary |
| DEF-206 | P0 | A child exiting during cancel crashed the whole runtime (EPIPE) | **REPAIRED** — found by demonstration |

**DEF-206 is worth reading.** It was not a cancellation bug. Cancelling a *finished* execution killed the
process, taking every concurrent execution with it. It was found by building the demonstration the
directive demanded, not by reading code — which is the argument for demanding demonstrations.

## 4. Evidence of actual controlled execution

From `node scripts/phase02-demonstration.mjs`, running against the installed package:

- a real `bash` OS process launched through `UniversalHarnessAdapter` → `UniversalAgentRuntime` →
  `TerminalSessionManager`, observed alive, observed to exit;
- actual workspace modification (`out.txt` written by the process, read back and verified);
- harness reported `COMPLETED` and the task was **still `VALIDATING`** — harness success is not completion;
- independent acceptance checks ran; verdict `COMPLETED` only after they passed;
- evidence persisted and survived a runtime restart;
- cancellation confirmed by `process.kill(pid, 0)`, not by promise settlement;
- a harness that claimed success without doing the work was **rejected** and the task parked `RECOVERABLE`;
- missing harness reported as a resource condition with an actionable reason;
- safe shutdown confirmed no surviving process.

**The harness is a synthetic controlled executable. It is not an AI harness and nothing here claims to
verify one.** That verification is `DEFERRED_FOUNDER_AUTHORIZED` under the standing §B.2 decision, which
is the *only* thing recorded under that status.

## 5. Cancellation and recovery evidence

- `CancelTargeting.regression.test.ts` — wrong-target kill reproduced and fixed.
- `ProcessTermination.test.ts` — 9 tests, all liveness at OS level, including SIGKILL escalation against a
  child that traps INT/TERM, and grandchild termination.
- `RecoveryAndConcurrency.test.ts` — 10 tests: restart recovery, interrupted work returned to `READY` and
  never promoted, stale results rejected, cancellation not revivable by a late success.

## 6. Complete regression results

```
tsc --noEmit        0 errors
npm run build       exit 0
vitest run          129 files / 737 tests passed
demonstration       33/33 checks passed
```

Baseline at Phase 01 head was 117 files / 655 tests. No existing test was weakened, skipped or deleted to
reach green; the delta is new tests (737 − 655 = 82) plus 12 new files.

## 7. Installed-package verification

Performed with the built binary, not the source:

```
eamilos run --mission "<goal>"             -> exit 3  AWAITING_PLANNING
eamilos mission run "<goal>"               -> exit 3  AWAITING_PLANNING
eamilos mission start <tasked mission>     -> exit 2  BLOCKED_RESOURCES
```

Before: all three exited 0.

## 8. Security advisory status

| Package | Before | After | Result |
|---|---|---|---|
| `ws` | 8.22.2 | 8.23.2 | cleared |
| `zod` | 3.25.76 | **4.6.7** (major) | typecheck/build/737 tests clean |
| `simple-git` | 3.27.0 | **4.3.0** (major) | typecheck/build/737 tests clean |

**Open blocker SEC-P02-001:** the production audit gate still fails, on three findings whose installed
versions are all outside the flagged ranges. Recorded as an unresolved security blocker, **not** as
founder-deferred. The gate was not weakened to clear it.

## 9. Remaining legacy execution paths and gaps

- `MissionControlPlane`'s durable projection survives as a second copy, now provably subordinate.
- Two planning authorities (`RuntimeController`, `AutonomousLoopEngine`); the driver reports unplanned
  rather than driving either. Phase 03 work.
- Goal → task decomposition is absent. Reported honestly, not implemented.
- `ErrorHumanizer` still collapses unexpected errors to "Something went wrong" without `--debug`.
- 126 of 133 `P02-AC` requirement texts are unrecoverable from the workspace.

## 10. Commit, branch, bundle

See `COMMIT-AND-BRANCH-REGISTER.md` for the live head, the itemised commit list and bundle verification.
Nothing was pushed, reviewed, merged or CI-verified.

## 11. Phase 03 handoff

Not started, as instructed. `INTEGRATION-HANDOFF.md` §4 lists the five decisions that are yours before
Phase 03 can be scoped — the most important being the missing directive text, without which Phase 03's
acceptance would have the same problem as Phase 02's.

---

## 12. One paragraph, plainly

Phase 02 established an execution system that starts work, supervises real processes, verifies results
independently, completes or refuses to complete on evidence, cancels with observed confirmation, and
recovers after restart — and it did so by connecting machinery that already existed rather than adding a
sixth engine. It also found three P0 defects by running the product rather than reading it, one of which
(a crashed runtime caused by a *successful* child) would have been invisible to any amount of code
review. It is not complete in the sense of "ready to release", it is not verified against any real AI
harness, and it has not been reviewed by anyone but its author. It is submitted, not accepted.
