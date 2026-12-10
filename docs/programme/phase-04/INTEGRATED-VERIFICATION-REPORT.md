# Phase 04 — Integrated Verification Report

**Directive:** EAMILOS-MD-004 §W.15, §X, §AB · **Recorded:** 2026-12-10

---

## 1. Gates

| Gate | Result |
|---|---|
| `tsc --noEmit` | **0 errors** |
| `npm run build` | **exit 0** |
| Test suite | **153 files / 1047 tests, all passing** (837 inherited + 210 new) |
| Phase 04 demonstration | **79 / 79** |
| Phase 03 demonstration | **37 / 37** (re-run, not replaced) |
| Phase 02 demonstration | **33 / 33** (re-run, not replaced) |
| `npm audit --omit=dev --audit-level=high` | **exit 0, 0 vulnerabilities** |
| Counterfactual tests | **12**, each removing a protection |

Every number above was produced by running the command in this environment today. None is inherited
from a previous report.

## 2. §X workloads A–R, plus S

The directive requires 18 workloads. The demonstration implements all 18 and adds one:

| WL | Content | Checks | Result |
|---|---|---|---|
| A | resource identity distinct at every level | 5 | pass |
| B | free vs subscription vs metered | 3 | pass |
| C | unknown billing is not free billing | 3 | pass |
| D | unknown quota is not unlimited | 2 | pass |
| E | availability axes do not collapse | 6 | pass |
| F | six policies | 8 | pass |
| G | deterministic ranking, no external model | 5 | pass |
| H | shared allowance counted once | 4 | pass |
| I | fallback preserves billing class | 4 | pass |
| J | reset timers are claims; waits end in a probe | 6 | pass |
| K | one routing authority, revalidated | 6 | pass |
| L | user controls bound what may run | 3 | pass |
| M | scheduler dispatches only what the router permits | 3 | pass |
| N | persistence reloads facts, not conclusions | 3 | pass |
| O | resource state cannot hold a credential | 2 | pass |
| P | routing is fast and bounded | 2 | pass |
| Q | contradictions reported, not averaged | 3 | pass |
| R | integrated chain end to end | 5 | pass |
| **S** | **added: a real service class routed to, and a real child process executed** | 6 | pass |

Workload S was added because §AB defines completion as integrated behaviour, and A–R alone verified
decisions rather than executions. S runs a **real child process** against a controlled service whose
exit code depends on the allowance argument, and shows the routing decision is what decides whether
the process is started.

## 3. The integration test that matters most

`RoutedScheduler.integration.test.ts` drives the **real** `HarnessScheduler` with a real
`MissionEngine`, `CoordinationEngine` and `HarnessRegistry`, and asserts on **which adapter's `start()`
was called** — not on a returned reason string.

| Scenario | Result |
|---|---|
| Free Only, free resource has allowance | `free-cli` invoked; **`metered-cli` never invoked** |
| Free Only, free resource exhausted | **nothing dispatched**; the scheduler throws a policy refusal |
| Best Available, same exhausted resource | `metered-cli` invoked |
| no gate supplied | Phase 03 behaviour, unchanged |

Row 3 is the counterfactual for rows 1 and 2: same fixture, different policy, different execution. That
is what distinguishes a routing decision from a decorative one.

## 4. §AB conformance

| §AB clause | Evidence |
|---|---|
| behaviour through the installed package | demonstration imports `packages/cli/dist`; `resources` CLI exercised through `dist/index.js` |
| all 212 requirements individually statused | `ACCEPTANCE-MATRIX.md`, 212 rows |
| counterfactual verification per protection | `Counterfactual.test.ts`, 12 tests |
| nothing marked complete because a type exists | 2 FAIL recorded where behaviour is absent (`-018`, `-151`) |
| acceptance recommended, never self-granted | `ACCEPTANCE.md` |

## 5. What failed during this phase

Recorded because a verification report that lists only successes is a marketing document.

Eight defects were found and repaired, seven of them **by a test failing** rather than by review
(`DEFECT-REGISTER.md`):
- a confirming observation could never confirm a reset;
- billing eligibility was computed by a full policy evaluation, refusing free resources for the wrong
  reason;
- the integration gate rebuilt its own candidates and could disagree with the router;
- refusals printed status codes instead of reasons;
- the mechanical gate blocked a decision the policy layer owns;
- `failing` health did not block;
- the Free Only subscription rejection named no alternative;
- **a replenishment was treated as a contradiction**, which would have made any token-bucket provider's
  resource permanently unroutable.

The last one is the most instructive: it was found by a demonstration fixture that restored an
exhausted resource and saw the router refuse to believe it. Reading the code would not have found it,
and reading the documentation without writing that fixture would not have either.

## 6. What was NOT verified

| Not verified | Status |
|---|---|
| Any real provider behaviour | 0 of 10 procedures; F-02 |
| Any real harness execution | 0 of 2 procedures |
| The TUI path | **not implemented** — P04-D-02, FAIL |
| Memory at very large registry size | not measured |
| Concurrency across processes | revision guard tested with two stores in one process; no multi-process test |
| Independent review | **none** |

## 7. Conclusion

The deterministic resource-intelligence implementation MD-004 describes is present and integrated
through the built package, with two recorded FAILs and one founder-deferred item. Nothing was verified
against a real provider or a real harness, and this report makes no claim that it was.
