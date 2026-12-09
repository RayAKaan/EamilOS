# GRAPH AND LOOP ENGINEERING SPECIFICATION

**Directive:** EAMILOS-MD-000 · §J, §K
**Status:** Specification for Phases 08–09 · **No implementation exists for user-authored graphs or loops.**
**Baseline:** `8abf4da` · **Currency:** 2026-12-10

---

## 0. Current state — a clarification that matters

There are **two completely different things** called "graph" in this repository, and conflating them
is the most likely way to mis-scope Phases 08–09.

| Thing | Exists? | What it is | Directive |
|---|---|---|---|
| **Cognitive Execution Graph** (`core/cognitive-graph/`) | **Yes** — 15 modules, `CognitiveGraph`, `GraphBuilder`, `GraphValidator`, `GraphMutationEngine`, `GraphReplay`, `GraphDiff`, `SelfModifyingGraphEngine`, event log | An **introspection graph of a mission's history**: mission → task → decision → execution → artifact. Written by the runtime, read by the UI. | supports §J.5, §K.2 — *not* §J.2 |
| **User-authored workflow graph** (n8n-style) | **No** — `grep -rln "Workflow" src/` → 0 hits; `commands/graph.ts` registers **no subcommands** | The thing §J actually asks for: a portable, versioned, user-editable workflow of nodes and edges. | **§J — 0 % built** |
| **Autonomous loop** (`core/loop/`) | **Yes** — 7 stages, event hash chain, `LoopStateStore` | A *built-in* observe→interpret→plan→execute→measure→validate→adapt engine. | supports §K.2 |
| **User-defined loop** | **No** | Authorable, versioned loop definitions. | **§K.3 — 0 % built** |

So: §J and §K are **builds**, and the existing graph/loop code is the *substrate* they must reuse, not
a partial implementation to "finish".

---

## PART 1 — GRAPH ENGINEERING (§J)

### 1.1 What it is

A programmable workflow layer where users define how agents, commands, conditions, verification and
human decisions interact. **Not** restricted to one software-development shape (§J.1).

### 1.2 Workflow definition (versioned, portable)

```yaml
apiVersion: eamilos.dev/v1
kind: Workflow
metadata:
  id: wf_frontend_refactor
  name: Frontend refactor with review gate
  version: 3
  description: Refactor a module, verify with tests, obtain human approval
spec:
  inputs:                     # typed, with defaults
    repoPath: {type: string, required: true}
    targetModule: {type: string, required: true}
  outputs:
    prUrl: {type: string}
  variables:
    testCommand: {value: "npm test"}
  policies:                   # overrides inherited mission policy
    billing: free-only
    maxCostUsd: 0
    workspaceMode: worktree
  resourceConstraints:
    allowedHarnesses: [claude-code, codex-cli, gemini-cli]
    maxConcurrentNodes: 3
  permissions:
    allowCommandExecution: true
    allowGitCommit: true
    allowNetwork: false
  errorHandling:
    default: fail-fast        # fail-fast | retry | compensate | continue
    maxNodeAttempts: 2
  nodes: [...]                # see §1.3
  edges: [...]
  validation:
    requireTerminationProof: true
    maxNodes: 200
```

**Portability requirements (§R.8 Scenario 28):** import/export must round-trip; a workflow exported on
one machine must import on another with the same semantics; **no secrets in exports** (§N.2).

### 1.3 Node categories (§J.3) and their Phase-08 priority

| Category | Node types | Priority |
|---|---|---|
| **Input** | `prompt`, `repo`, `file`, `structured-input`, `manual-trigger`, `event-trigger`, `schedule-trigger` | P0 (prompt, repo) |
| **Intelligence** | `analyze`, `plan`, `classify`, `review`, `summarize`, `generate-workflow` | P0 (analyze, review) |
| **Agent** | `execute-harness`, `auto-select-harness`, `capability-constrained`, `free-only` | **P0 — the core node** |
| **Execution** | `command`, `script`, `tool-invocation` | P0 (`command`) |
| **Control** | `condition`, `switch`, `wait`, `branch`, `dependency`, `error-handler` | P0 (condition, branch) |
| **Parallel** | `fan-out`, `fan-in`, `competitive`, `aggregate` | P1 |
| **Loop** | `retry`, `repeat`, `repeat-until`, `refine`, `adaptive-loop` | P1 |
| **Git** | `workspace-create`, `diff`, `commit`, `integrate`, `conflict-handling` | P1 |
| **Verification** | `test`, `lint`, `build`, `custom-acceptance`, `independent-review` | **P0 (test)** |
| **Human** | `approve`, `reject`, `provide-input`, `intervene` | P0 (`approve`) |
| **Output** | `report`, `artifact`, `structured-result`, `notification` | P0 (`report`) |

P0 = the minimum set that makes the product's promise demonstrable in Phase 08. Everything else is P1
within the same phase or deferred with an explicit record.

### 1.4 Validation (§J.4) — must run before every execution, and *always* for AI-generated workflows

| Check | Failure behaviour |
|---|---|
| Schema conformance | reject |
| Unique node ids, no dangling edge refs | reject |
| Input/output type compatibility on every edge | reject |
| Dependency acyclicity, except **explicitly bounded** loop constructs | reject unbounded cycle |
| Unsupported node types | reject |
| Required permissions declared and permitted by mission policy | reject |
| Resource policy satisfiable (e.g. free-only but only metered harnesses configured) | reject with explanation |
| Unreachable nodes | warn |
| Termination provable | **reject** if not |

**AI-generated workflows (§J.4, §N.4):** a workflow produced by a harness is *untrusted input*. It must
pass the same validator **plus** a policy-diff check: it may not raise its own permissions, expand its
own billing class, or approve its own human gates. §N.4 says AI output cannot authorise itself; the
graph layer is where that rule is enforceable.

### 1.5 Execution (§J.5)

- Runs on the **authoritative execution runtime** (Phase 02). No separate graph engine.
- Per-node: status, attempt, output, evidence, error.
- Failure propagation per `errorHandling`.
- Checkpoints at node boundaries (a graph is naturally checkpointable — use it).
- Pause / resume / cancel operate at node granularity and delegate to the runtime.
- Recovery: an interrupted graph resumes at the last checkpointed node boundary, not from the start.

### 1.6 Editor (§J.6) — technology decision deferred

Requirements are behavioural, not technological: create/connect/configure nodes, inspect IO, set
routing policy, set parallelism, define conditions, configure loops, validate, execute, inspect
running/failed nodes, history, import/export, templates.

**Directive §W.3 is explicit:** do not introduce a new application framework prematurely. The
decision is founder-gated (`DECISION-REGISTER.md` D-03). Recommend evaluating, in order:
the existing TUI, a generated local web UI served by the CLI, or a file-first experience
(edit YAML, validate, run) for the first release. The last is cheapest and most honest; the middle is
the most usable; the first is the most consistent.

---

## PART 2 — LOOP ENGINEERING (§K)

### 2.1 Relationship to graphs

- Graph = **structure** of work.
- Loop = **iterative behaviour** over work.
- A graph may contain loops; a loop may execute a graph. Both share one runtime (§K.7).
- Reuse the existing `AutonomousLoopEngine` as the **executor** of a user-defined loop; do not write a
  second loop engine.

### 2.2 Loop definition

```yaml
apiVersion: eamilos.dev/v1
kind: Loop
metadata: {id: lp_until_tests_pass, version: 2}
spec:
  objective: "Make the acceptance test suite pass without weakening it"
  inputs: {repoPath: ..., testCommand: "npm test"}
  stages:                                   # any subset; not all 7 are required (§K.2)
    - observe
    - interpret   {provider: deterministic}
    - plan        {provider: laya, optional: true}
    - execute     {harnessPolicy: auto}
    - measure
    - validate    {checks: [{type: test, command: "npm test", mustPass: true}]}
    - adapt       {onFailure: replan, onStagnation: escalate}
  successCondition:
    all: [{check: tests_pass}, {check: no_new_failing_tests}]
  failureCondition:
    any: [{iterations: "> 20"}, {stagnantIterations: 3}]
  bounds:
    maxIterations: 20
    maxWallClockMs: 3600000
    maxCostUsd: 0
    maxTasksCreated: 40
  resourcePolicy: free-only
  timeoutPolicy: {perIterationMs: 600000}
  retryPolicy: {perIteration: 1, backoff: exponential, maxBackoffMs: 30000}
  stagnationPolicy: {detect: [identical-failure, unchanged-output, no-progress],
                     action: escalate, threshold: 3}
  humanIntervention: {requireApprovalOn: [destructive-command, git-push],
                      checkpointBeforeDestructive: true}
  recovery: {resumeFrom: last-checkpoint, onHarnessChange: handoff}
  termination: {mustBeProvable: true, requiresEvidence: true}
```

### 2.3 Mandatory per-loop policy (§K.4)

Every loop **must** define or inherit: objective, inputs, stages, success, failure,
**max iterations or another explicit bound**, resource policy, timeout, retry, stagnation, human
intervention, recovery, termination.

A loop with no bound is rejected at validation. "Run until it works" is not a bound.

### 2.4 Stagnation detection (§K.5)

| Signal | Detection |
|---|---|
| Identical repeated failure | same error class + same normalised message N times |
| Unchanged output | output hash identical N iterations |
| No measurable progress | progress metric delta ≤ ε over N iterations |
| Failed replanning | replan produced no accepted proposals N times |
| Repeated exhaustion | same pool exhausted N times |
| Invalid agent responses | parse/validation failure N times |
| Budget exceeded | any bound hit |

Action: `stop` | `wait` | `escalate` per policy. **Never** silently continue.

### 2.5 Validation is evidence, not assertion (§K.6)

The loop may only declare success when its `successCondition` checks were **executed and passed** in
this iteration (or are provably still valid). An agent saying "all tests pass" is an observation; the
test run's exit code is evidence. This is the same G6 gate as the execution runtime.

### 2.6 Composition (§K.7)

| Composition | Requirement |
|---|---|
| Graph contains loop node | loop bounded, reports per-iteration status to the graph node |
| Loop executes a sub-graph | sub-graph validates independently; failure propagates per outer policy |
| Parallel inside loop | workspace isolation per iteration/attempt; no cross-iteration workspace reuse |
| Resource fallback inside loop | checkpoint carries loop position; a harness swap must not restart the loop |
| Loop inside distributed worker | fencing token binds the iteration; stale worker result rejected |

---

## 3. Why this ordering (08 then 09)

Graphs give users *structure*. Loops give users *repetition*. But:

- A loop with no graph can only loop a single agent call — limited value.
- A graph with loop *nodes* needs the loop engine.
- Both need the authoritative runtime (Phase 02), real harnesses (Phase 03), resource routing including
  Free-Only (Phase 04) and cross-harness continuation (Phase 05) — because the *entire point* of a long
  loop is to survive resources running out mid-way.

Doing 09 first would produce a loop engine that cannot survive exhaustion. The Phase 08→09 order in the
directive is correct and should not be reordered.

---

## 4. Minimum demonstrable workflows for acceptance

Phase 08 acceptance needs at least these three, executing for real:

1. **Sequential with verification:** `prompt → auto-select-harness → command(test) → condition → report`.
2. **Parallel with fan-in:** `prompt → fan-out(3 harnesses, competitive) → aggregate → human-approve → git-commit`.
3. **Graph with loop node:** `prompt → loop(until tests pass, max 5) → verify → report`.

Phase 09 acceptance needs:

4. **Until-tests-pass loop** that changes harness mid-loop (exhaustion injected) and still terminates.
5. **Stagnating loop** that escalates instead of spinning.
6. **AI-generated loop/graph** that is rejected when it tries to raise its own billing policy.
