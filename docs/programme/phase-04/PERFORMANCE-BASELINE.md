# Phase 04 — Performance Baseline

**Directive:** EAMILOS-MD-004 `P04-AC-177` · **Recorded:** 2026-12-10

---

## 1. Method

Measured against `packages/cli/dist` with a synthetic registry and a `ManualClock`, so no I/O and no
real time is involved and the numbers describe the routing logic rather than the machine's mood. Two
thousand iterations after a 200-iteration warm-up. Node 20.20.2, this sandbox.

Reproduce with the script recorded in §5.

## 2. Results — 50 resources

| Operation | Per call | Notes |
|---|---|---|
| `router.route()` | **0.324 ms** | full pipeline: candidate construction, billing eligibility, grading, filtering, ranking, proposal |
| `router.inspect()` | **0.133 ms** | read-only status for every resource (V.30) |

## 3. Scaling

`route()` is O(n log n) in candidate count: one pass to build and grade candidates, one comparison
sort. Nothing in the pipeline is quadratic, and nothing performs I/O.

Extrapolating from the measurement rather than re-running at each size would be sloppy, so the claim
is bounded: at 50 resources a decision costs a third of a millisecond, and the work per additional
resource is a constant plus a log factor. A deployment with a few hundred bindings remains far below
any human-noticeable threshold.

## 4. What is *not* measured, and is not claimed

| Thing | Why not measured |
|---|---|
| End-to-end dispatch latency | would require executing a real harness (F-02) |
| Provider API round-trip | requires authenticated accounts |
| Persistence write throughput | `ResourceStateStore` writes a small JSON file per save; no throughput claim is made |
| Memory footprint of a 10,000-resource registry | **not measured** — the observation store retains 50 observations per key+unit, so a very large registry would grow; a production phase must measure it |
| Concurrency | the ledger is in-process; no contention claim is made |

`P04-AC-177` asks for measurements to be recorded, not for a performance target to be met. There is
no target in MD-004, and inventing one after measuring would make the number meaningless.

## 5. Reproduction

```bash
# as run for this document
node /tmp/perf.mjs   # synthetic 50-resource registry, 2000 decisions
```

The workload is also partly covered by `phase04-demonstration.mjs` workload P, which asserts a weaker
but cheaper property: 1000 decisions complete in under a second, and the call is synchronous by
signature (which is the enforcement for `P04-AC-102`, no external model).

## 6. Conclusion

Routing is fast enough that it cannot be the reason a user waits, and it is synchronous, offline and
clock-injected, which is what `P04-AC-102` and V.22 actually require.
