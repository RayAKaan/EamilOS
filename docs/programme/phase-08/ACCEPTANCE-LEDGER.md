# Phase 08 — Authoritative Acceptance Ledger

Maintained continuously per Directive 001 §19/§23. Updated as evidence is produced, not at the end.

**Branch:** `engineering/phase-08-graph-and-skill-engineering`
**Base (Phase 07 tip):** `364bb2e`
**Checkpoints:** 24, weights sum 100. **Programme points:** 9 pp. **Cumulative after Phase 07:** 69%.

## Evidence levels

| Level | Meaning |
|---|---|
| L0 | Nothing — claim only |
| L1 | Code exists in the repository |
| L2 | Unit test asserts the behaviour in isolation |
| L3 | Integration test through the real production chain |
| L4 | Real OS process / real filesystem artifact produced |
| L5 | Independently verified outcome, not the producer's own report |
| L6 | Live UI interaction in a real browser |
| L7 | Installed-product demonstration from a clean install |

## Status by checkpoint

| CP | Weight | Title | Status | Evidence | Level |
|---|---|---|---|---|---|
| CP-01 | 5 | Predecessor reconciliation | PASS | `CP-01-CP-02-RECONCILIATION-AND-AUDIT.md` | L3 |
| CP-02 | 4 | Architecture + inventory | PASS | same document, §architecture | L3 |
| CP-03 | 5 | Identity separation | PARTIAL | graph/mission/task/execution ids distinct; `GraphExecutionStore` guard | L3 |
| CP-04 | 5 | Graph model + registry | PASS | `GraphModel.test.ts`, 13 node types | L3 |
| CP-05 | 5 | Expression + validator | PASS | `expression.test.ts`, `GraphValidator` codes | L3 |
| CP-06 | 7 | **Production runtime bridge** | **PASS** | `GraphRuntime.test.ts` 9/9 + Demonstration A 15/15 | **L5** |
| CP-07 | 4 | Deterministic compilation | PASS | `GraphCompiler.test.ts`, `plan_<sha256>` | L3 |
| CP-08 | 5 | Skill import + store | PASS | `SkillImport.test.ts` 29/29 | L3 |
| CP-09 | 6 | Skill resolution + delivery | PASS | `SkillResolver.ts`; node-scoped delivery proven by pid in Demo A | **L5** |
| CP-10 | 5 | Independent verification | PASS | `AcceptanceVerifier` is the only path to COMPLETED | **L5** |
| CP-11..CP-16 | — | workflow semantics, durability, Studio execution | IN PROGRESS | — | — |
| CP-17 | 6 | Studio (authoring) | PARTIAL | live 200/200, 12 node types; **no browser interaction yet** | L4 |
| CP-18..CP-24 | — | remaining scope | NOT STARTED | — | — |

## CP-06 — the decisive evidence

Command: `node vitest run src/core/graph/execution/` → **9/9 passed**.

The chain exercised, end to end, with no component stubbed:

1. `GraphStore.publish()` → immutable revision `grev_<sha256>`.
2. `validateGraph()` → refuses to compile an illegal graph; refusal names node + corrective.
3. `compileRevision()` → `plan_<sha256>`, deterministic task ids `gt_<graphId>_<nodeId>`.
4. `resolveSkills()` → a required, unresolved skill **blocks the start** (no mission created).
5. `MissionEngine.createMission` + `addTask` per node in dependency order.
6. `GraphExecutionStore.save()` → durable `gexec_<uuid>` **before** execution.
7. `MissionRuntimeDriver.execute` → `MissionTaskDispatcher.dispatchReadyTasks`
   → `HarnessScheduler.execute` → `UniversalHarnessAdapter` → **real shell process**.
8. `MissionRuntimeDriver.validate` → `AcceptanceVerifier` → COMPLETED only on real evidence.

**Observed artifacts** (from the actual run, not asserted by construction):

```
/harness.pid                → 295705            (real OS pid)
IMPL.txt                    → "implemented by 295705"   (written BY that process)
.harness-prompt-*.txt       → contains "ASSIGNED SKILLS" … "Implement carefully."
.harness-log                → two distinct pids, one per node that ran
graph execution state       → VERIFIED_COMPLETE
```

## Two real defects found and fixed by this work

Both were found because the vertical slice was run rather than reasoned about.

**D-08-01 — unverifiable acceptance criteria.** `GraphCompiler.buildAcceptanceCriteria` emitted
`execution.completed`, `verification.required` and `skills.required_delivered`. `AcceptanceVerifier` only
understands `<check>:<argument>`. Every graph task therefore resolved *inconclusive*, escalated, and a graph whose
work had genuinely succeeded could never reach COMPLETED — the record contradicting reality. Criteria are now
restricted to the verifier's real grammar.

**D-08-02 — validation of work that never ran.** When no harness accepted a task, `execute()` left it READY; the
runtime then validated it against the mission workspace, where `dir_exists:.` passes trivially, and recorded
COMPLETED for a node that never executed. Execution failure now stops the pass before validation.

**D-08-03 — skill delivery silently dropped.** `UniversalHarnessAdapter` rebuilds the prompt from
`request.context`, so a skill section placed in `request.prompt` never reached the harness. Assigned skills now
travel in the request context (the same channel `engineeringMemory` already uses) and are emitted by both adapters.

## Regression — inherited baseline preserved

Historical Phase 08 run after CP-06 corrections: **244 files, 1,995 passed, 0 failed, 43 skipped**; `tsc --noEmit` exit 0 (as recorded at `0844799`).

Directive 002 revalidation on candidate `0844799`: full suite **244 files, 1,992 passed, 0 failed, 46 skipped**. Three tests that previously ran are skipped in this environment; total discovered remains 2,038. Demonstration A reran **15/15**, but still uses source checkout and controlled harness (not installed-product evidence). Current `tsc -p tsconfig.json --noEmit` **fails** with numerous TS6133/TS6196 unused declarations across the inherited tree, including `workflow.ts`'s unused `options`; an earlier parallel typecheck process was terminated under load. Therefore the historical clean typecheck is not reproduced, and typecheck is currently **GAP/FAIL**, not green. Baseline of 1,940 discovered Phase 07 tests remains exceeded, not replaced.

## Honest gaps

- **No browser interaction has been performed.** CP-17 remains PARTIAL (L4, not L6). Directive §2 and §15 apply.
- Studio is authoring/serving only. It does **not** start graph executions; the runtime bridge is a library and
  a CLI surface, deliberately not a second scheduler.
- Demos A–H, distributed packages, recovery/continuation, and the installed-product run are **not** done.
- **Founder acceptance: 0. Nothing pushed or merged.**


## Demonstration A — production-composition controlled harness (15/15; NOT installed-product evidence)

`HOME=/tmp/fh15 node scripts/phase08-demonstration-A.mjs`

The script exercises ordinary CLI commands and then invokes the production graph runtime in-process. Its controlled harness is an external shell executable, but this is not an independent clean installation: the script uses the source checkout and its compiled/development dependencies. The evidence establishes the controlled graph execution path and node-scoped instruction delivery only. It does **not** establish the originally required three-skill implementation/testing/review demonstration, supporting-resource accessibility, browser execution, or installed-package independence.

```
PASS  skill imported with a content-addressed revision
PASS  graph authored and stored
PASS  graph validates with zero errors                    0 error(s), 0 warning(s)
PASS  revision published and content-addressed            grev_9581a7a4…
PASS  compiled plan is fingerprinted with one task per node   3 tasks, plan_a97a4962…
PASS  recompiling the same revision yields an identical fingerprint     identical
PASS  republishing identical content does not create a second revision  same revision id
PASS  execution started with a durable identity           gexec_9e5845dc… → mission_f6047b58…
PASS  repeating the start returns the same execution      same graph execution id
PASS  the graph reached VERIFIED_COMPLETE                 after 3 passes
PASS  every node is COMPLETED                             COMPLETED, COMPLETED, COMPLETED
PASS  a real OS process performed the work                implemented by 320026
PASS  the assigned skill reached the harness prompt        SENTINEL-A-7731 delivered
PASS  skills the graph did not assign were not delivered
PASS  independent verification ran                        3 harness invocations, one per node
15/15 checks passed
```

**Node-scoped delivery, proved by process identity.** The harness log records every invocation:

```
1797197420057363279  319932  no-skills     ← input.objective
1797197420226132814  320026  with-skills   ← harness.execute  (the only node with a binding)
1797197420403287230  320121  no-skills     ← output.result
```

Only `320026` received `ASSIGNED SKILLS`, and only `320026` wrote `IMPL.txt`. Delivery is per-node, not
per-mission — a skill attached to one node does not leak into its neighbours.

**Durable identity survives process exit.** `/tmp/demoA/state/graph-executions/gexec_9e5845dc….json` persists the
full pin chain (`graphId`, `revisionId`, `planFingerprint`, `missionId`, `nodeToTask`, `taskToNode`, `skillPins`)
with `state: VERIFIED_COMPLETE` — so recovery reads what was authored, not what the draft says now.

## Gap recorded by Demonstration A

`verification.check` declares an `artifact` subject and a `workspace` input. `harness.execute` emits a `record`.
`canConvert` permits number/boolean/artifact→text and identity only, and **the registry has no conversion node**, so
a graph cannot wire `harness.execute.result` into `verification.check.subject`. Demonstration A therefore declares
verification on the producing node (`verification: { required: true, checks: [...] }`), which compiles to
`command_succeeds:` criteria and is decided by `AcceptanceVerifier` in the attempt's own workspace.

This is a genuine authoring limitation, not a demo shortcut. It is recorded rather than worked around, and a
conversion node (or an `artifact` output on `harness.execute`) is required before a `verification.check` node can be
used in the position the node catalogue implies.
