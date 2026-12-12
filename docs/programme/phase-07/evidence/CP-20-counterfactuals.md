# CP-20 §4.12 — security counterfactuals

Each protection was removed from the source, the suite was run, and the failing tests were recorded.
Every edit was restored before committing (verified by a clean `git status`).

| # | Protection removed | Edit | Result |
|---|---|---|---|
| 1 | Worker mission-scope authorization | `if (!registration.authorizedMissions.includes(missionId))` → `if (false)` | **1 failed** — "287: a worker authorised for one mission cannot accept work for another" |
| 2 | Transport size bound | `if (bytes > MAX_LINE_BYTES)` → `if (false)` | **1 failed** — "292: drops a peer that exceeds the bound, and reports it" |
| 3 | Workspace symlink containment | `if (realEscape)` → `if (false && realEscape)` | **1 failed** — "294: refuses a symlink that points outside the workspace" |
| 4 | Fencing generation comparison | `if (presented.generation !== lease.generation)` → `if (false)` | **2 failed** (existing CP-07 tests) + subsequent direct test |

## The one that came back green, and why it matters

Counterfactual 4 was attempted twice before it failed.

**First attempt** targeted `if (input.generation !== record.highestGeneration)` inside `acquire` — a line
that exists, compiles, and is not on the path the test exercises. Thirteen tests passed with the
protection removed. A counterfactual that does not fail is a broken test, so the target was re-read
rather than the result accepted.

**Second attempt** hit the real comparison, but the fixture still did not reach it: `fence()` checks
`no_lease`, then the **leaseId**, then released, then expired, and only then the generation. The fixture
presented a *different* lease id, so it was refused at the leaseId check and the generation comparison
was never executed. Fourteen tests passed with the generation check removed.

**Third attempt** presents the *same* lease id at an earlier generation — the only shape that reaches the
comparison — and removing the check now fails it (`expected true to be false`).

Recorded because the failure mode is subtle and general: a counterfactual can be green because the test is
weak, because the target is wrong, or because an earlier guard short-circuits. All three look identical
from the outside.

## Not counterfactually tested, stated plainly

- Integration revalidation and integration locking (§4.10) were inspected but not removed-and-rebuilt
  here; the CP-17 evidence already exercises the revalidation path and a destructive edit to the
  integration lifecycle inside this cycle was judged higher risk than the evidence it would add.
- Completion verification removal (§4.9) was tested observationally — harness report, artifact existence,
  worker success and lease release each fail to complete a task — rather than by deleting the verifier.
