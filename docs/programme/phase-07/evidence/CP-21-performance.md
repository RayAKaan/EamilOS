# CP-21 — Performance and scalability report (P07-AC-301…315)

## §5.1 Baseline (state this with every number below)

| Fact | Value |
|---|---|
| OS | Linux 6.1.190+ x86_64 |
| CPU | 2 vCPU |
| Memory | 1982 MB total, ~1392 MB available |
| Node | v20.20.2 |
| Herdr Core | 0.1.23 |
| Storage | JuiceFS-backed, 20 GB, 19 GB free |
| Workers | same-host, in-process for scheduler tests; separate processes for distributed |
| Workload | synthetic graph fixtures; sleep-based harness for execution |

**Measurements from another machine are not comparable without the same table.**

## §5.2 Scheduler benchmarks (SYNTHETIC — no process execution)

Median of 5 runs. Workload: one root task, N middle tasks depending on it, one sink depending on all N.

| Tasks | Graph validation + readiness | Node |
|---|---|---|
| 1 | 0.09 ms | |
| 10 | 0.17 ms | |
| 100 | 0.16 ms | |
| 1000 | 5.16 ms | growth 10→1000: **30.2x for 100x the tasks — sublinear to linear** |

| Operation (1000 tasks) | Median |
|---|---|
| Readiness recompute | 5.11 ms |
| `rankReady` selection | 0.63 ms |
| `criticalPathDepths` | 0.68 ms |

Selection is ~8x cheaper than recomputation, so the readiness set is genuinely reused rather than
rebuilt per candidate. **These are scheduling costs only.**

## §5.3 Actual parallel execution (REAL processes, timestamp overlap)

Sleep-based harness, so the work is waiting rather than computing — on 2 vCPU, CPU-bound work cannot
overlap usefully and a benchmark claiming otherwise would be measuring the scheduler's intent.

| Concurrency | Tasks | Delay | Elapsed | Peak overlap |
|---|---|---|---|---|
| 1 | 3 | 250 ms | 818 ms | **1** |
| 1 | 4 | 200 ms | 870 ms | 1 |
| 2 | 4 | 200 ms | 458 ms | **2** (ratio 0.53) |
| 4 | 8 | 150 ms | 448 ms | **4** |
| 1 | 6 | 100 ms | — | throughput 8.57 tasks/s |
| 3 | 6 | 100 ms | — | throughput 21.58 tasks/s (**2.52x, not 3x**) |

**Peak overlap equals the limit and never exceeds it.** The 2.52x rather than 3x is the fixed prologue —
graph validation, readiness, and one workspace-isolation step are paid once regardless of concurrency.
Reported because a claimed 3x would be arithmetic, not measurement.

Three attempts at concurrency 3 ran in three distinct workspaces (`new Set(workingDir).size === 3`, none
equal to the repository root). Parallelism without isolation would be a data race; this is the
measurement that separates them.

## §5.6 Defect found and fixed: superlinear persistence

The benchmark caught a real performance defect, which is the point of running it.

| Stage | 10 tasks | 100 tasks | Growth for 10x tasks |
|---|---|---|---|
| Before | 1.2 ms | 594 ms | **494x** |

**Root cause (two layers).**

1. `MissionStore.save()` ran `MissionSchema.parse` plus a `TaskNodeSchema.parse` for *every task* on
   *every* save. `addTask` saves after each task, so building a 100-task mission performed 100 saves of a
   growing snapshot — O(N²) schema validations. Removing the redundant parse (every task was already
   validated at creation, and `get()` validates the file on the way back in) took 494x → **49.9x**.
2. The remaining superlinearity was structural: O(N) writes of an O(N) document. Added `addTasks()`,
   which builds the graph once and persists once. 49.9x → **3.6x**.

Measured after both fixes: 10 tasks 0.31 ms, 100 tasks 2.47 ms — **ratio 8.0, i.e. linear** (8.0 < 10
because the fixed startup cost amortises).

Neither change skips validation: creation still validates each task, and `get()` still validates the
whole file. `save(snapshot, { validate: true })` remains available for snapshots assembled from
elsewhere.

## §5.6 Resource bounds

| Check | Result |
|---|---|
| Event log growth | 20 task updates → 5 events; bounded by operations, not a cross-product |
| Transport line bound | `MAX_LINE_BYTES` = 1 MiB, enforced in `EventTransport`, peer dropped on exceed |
| Handle/process leak | 50 dispatchers constructed and discarded: active resources 5 → 4 (no growth) |

## Limitations of this report

- **Not measured:** memory usage per concurrency level, cancellation latency, recovery latency, CPU
  utilisation sampling. These require instrumentation the sandbox does not provide cheaply, and inventing
  numbers for them would be worse than leaving the fields empty. Recorded as an external verification
  backlog item.
- **Not measured:** 16-way concurrency. 2 vCPU cannot support it meaningfully and the directive gates it
  on being "safely supported by the environment".
- **Distributed benchmarks** (§5.4) are same-host only; see the CP-22 report.
- These are single-run medians on a shared sandbox, not a controlled benchmark rig.
