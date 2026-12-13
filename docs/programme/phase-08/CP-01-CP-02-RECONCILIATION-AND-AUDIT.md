# Phase 08 — CP-01 Predecessor Reconciliation and CP-02 Architecture Audit

**Directive:** EAMILOS-MD-008 Revision 002 · **Branch:** `engineering/phase-08-graph-and-skill-engineering`
**Date:** 2026-12-10 · **Author:** implementation cycle

---

## CP-01 — Predecessor recovery and dependency reconciliation

### 1. Actual starting state (verified, not assumed)

| Field | Value |
|---|---|
| Branch at verification | `engineering/phase-07-parallel-distributed-execution` → branched to `engineering/phase-08-graph-and-skill-engineering` |
| HEAD | `364bb2e7b9d3f18924331770dc2273135fdc3f61` |
| Tree | `8b0fd9fb166ce9319551e371cbd7fa3d379fbcd0` |
| Working tree | clean (0 entries in `git status --porcelain`) |
| Test files | 239 — matches the directive's reported baseline |
| Tags | 5 |
| Recovery point | `/home/user/eamilos-archive/p08-start-20261213-1947.bundle`, 4 125 108 B, sha256 `2ed1d2a1…` |
| Disk / memory at start | 19 G free on `/`, 707 MB available RAM, 0 orphaned CLI processes |

**Candidate discrepancy, resolved.** The directive names starting candidate `18dada6`. The actual workspace HEAD is
`364bb2e`, one commit later. `18dada6` **is an ancestor** of `364bb2e`; the intervening commit only records the
final bundle digest and size in `MD-015-FINAL-REPORT.md`. No source file differs. I proceeded from `364bb2e` rather
than rewinding, and record the substitution here instead of making it silently.

### 2. Baseline gates reproduced

Not taken on report. Re-run at the start of this phase: full suite **239 files / 1 940 tests / 1 897 passed /
0 failed / 43 skipped**; `tsc --noEmit` clean; production build clean; production dependency audit **0 findings**.
The 43 skips are environmental (herdr absent) and remain classified as skipped.

### 3. Phase 07 handoff — receipt (P07-AC-358)

| Field | Value |
|---|---|
| Document | `docs/programme/phase-07/MD-015-PHASE-08-HANDOFF.md` |
| Identity | present at the starting commit, 18 sections, complete against the MD-015 coverage list |
| **Receipt** | **RECEIVED and inspected this cycle** — Phase 08 formally accepts the technical handoff |
| Interfaces accepted for use | mission runtime; task/dependency model; scheduler; worker auth+transport; admission/reservation; ownership+fencing; harness execution; cross-harness continuation; collaborative memory; Git workspaces; approvals; replication; terminal backend; recovery |
| Known limitations accepted | herdr 0.1.23 absent (P07-D-33); no independent-host verification; dev-only advisories |
| Targeted remediation required | the 19 outstanding requirements in §4 below |

**Handoff receipt resolves the receipt portion of P07-AC-358.** It does **not** constitute founder acceptance of
Phase 07, and it does not release withheld Phase 07 programme points. Phase 07's acceptance state is preserved
unaltered: earned 71.5690/100, accepted 0.

### 4. The 19 inherited requirements — dependency assignments

The directive supplies the handling for each. Recorded here as the dependency-first plan; none is reclassified as
complete merely because Phase 08 has begun.

| AC | Handling | Consumed by |
|---|---|---|
| 083 mission/group concurrency | mandatory dependency | CP-11 graph groups |
| 084 worker/harness cap refusal | targeted production verification | CP-09, CP-11 |
| 085 provider-account caps | mandatory where graph scheduling uses them | CP-09 |
| 097 distinct process identity | include in parallel graph demonstration | CP-11 |
| 102 execution-group cancellation | mandatory for graph groups | CP-11 |
| 142 independent candidate authorization | before competitive graph execution | CP-11 |
| 149 attributable candidate synthesis | before synthesis functionality | CP-11 |
| 150 actual competitive overlap | before competitive graph execution | CP-11 |
| 153 explicit role objectives | for collaborative graph nodes | CP-11 |
| 164 collaboration-session workspace safety | targeted verification | CP-11 |
| 276 resource waiting visibility | integrate into graph status | CP-17, CP-18 |
| 277 conflict visibility | integrate into graph status | CP-17, CP-18 |
| 278 attempt↔terminal association | integrate with execution monitoring | CP-17, CP-18 |
| 281 cancellation control | installed graph demonstration | CP-22 |
| 282 recovery control | installed graph demonstration | CP-22 |
| 283 control↔authority binding | mandatory production integration | CP-18 |
| 299 product security visibility | required baseline diagnostics | CP-19 |
| 310 artifact storage growth | bounded storage benchmarks | CP-20 |
| 358 handoff receipt | **resolved above** | — |

### 5. Accounting discrepancy — reconciled, with the historical correction retained

The directive asks which denominator is authoritative between 101 (as reported in MD-014/MD-015 prose) and 102
(as in `ALLOCATION-LEDGER.md`). I summed the published table rather than trusting either claim.

**The 24 published Section Z rows sum to 102.** Verified programmatically from
`docs/programme/phase-07/ALLOCATION-LEDGER.md` §2.

Three figures exist and all differ:

| Source | Total |
|---|---|
| Section Z, summing the 24 published rows (verified) | **102** |
| Section Z's own footer, "Total" | 100 |
| FD-006 §2 | 105 |
| `EXECUTION-LEDGER.md:471` and MD-014 report prose | 101 — **not derivable from any table; a transcription error** |

The 101 figure appears in narrative text, never as a computed sum. It is withdrawn as a transcription error and the
corrected record is kept here rather than silently overwritten. `x × 100 / 102` was the normalisation actually
applied in MD-015 (§11), which is the defensible one; the `100/101` divisor in `EXECUTION-LEDGER.md` was applied
to no computation of consequence.

**Phase 07's 9 pp is fixed by directive and is not derived from the checkpoint total.** No phase decision turns on
the divisor, and no allocation is released on either basis.

**Phase 08's own arithmetic, checked:** the 24 weights in MD-008 Rev 002 §72 sum to exactly **100**, and
60 + 9 = **69%** cumulative planned. Both confirmed programmatically. Phase 08 introduces no new arithmetic defect.

### 6. Herdr limitation preserved

P07-D-33 stands. `herdr` is not installed. Herdr-dependent tests **skip** (19 in `src/core/terminal`); they are
never reported as passes. No upstream repair was reattempted. Degraded-safe behaviour is not live verification.

---

## CP-02 — Architecture and production-path audit

Method: for each subsystem, locate production callers outside its own module and outside `*.test.ts`, then classify.
A component with no production caller is reported as component-only regardless of how complete it looks.

### 1. What already exists — and what it is not

| Subsystem | Path | Classification | Finding |
|---|---|---|---|
| **Cognitive graph** | `core/cognitive-graph/` (15 files) | **implemented — read-only projection** | `GraphBuilder.build(snapshot)` derives a graph **from** mission state. It visualizes and queries mission state; it cannot author a workflow. Production callers: `src/commands/graph.ts` (`show`/`verify`/`why`), `core/loop/AutonomousLoopFactory.ts`. |
| **Skill runtime** | `core/skills/SkillRuntime.ts` (79 lines) | **implemented — different concept** | A registry of **JavaScript functions** (`SkillDefinition.run(ctx)`). Not Agent Skills packages, not SKILL.md, not content-addressed. Production caller: `runtime/EamilOSRuntimeKernel.ts` + `sdk/EamilOSSDK.ts`. This is the registered-skill kernel, **not** the user-owned skill library the directive requires. |
| **Task graph** | `core/mission/TaskGraph.ts` | **implemented — the authoritative authored dependency model** | Task readiness, dependency satisfaction, fan-out/fan-in. This is what a graph compiler must target. |
| **Mission runtime** | `core/mission/MissionEngine.ts` | **implemented, production** | `addTask` accepts `dependencies`, `requiredCapabilities`, `acceptanceCriteria`, `maxAttempts`, `idempotencyKey`. |
| **DAG scheduler** | `core/del/dag-scheduler.ts`, `multi-agent-orchestrator.ts` | **implemented — separate lineage** | Generic DAG execution. Not the mission runtime path; must not become a second scheduler. |
| **Distributed scheduler** | `core/distributed-mission/DistributedTaskScheduler.ts` | implemented, coordinator test-only | Eligibility-first placement. |
| **Resource authority** | `core/resources/` | implemented, production | Admission, durable reservations, Free Only. |
| **Worker transport** | `core/distributed/WorkerIdentity.ts`, `WorkerTransport.ts`, `NetworkManager.ts` | implemented, production | ed25519, TLS, fencing. |
| **Harness execution** | `core/agents/universal/AgentRuntime.ts`, `WorkerDaemon.ts` | implemented, production | `WorkerHarnessConfig` delivers a prompt by `argv` or `stdin`. |
| **Prompt construction** | `core/continuity/CollaborativePrompt.ts` | implemented, production | `buildCollaborativePrompt` composes MISSION GOAL → memory → TASK. **This is the seam where materialized skill instructions must enter the execution context.** |
| **Engineering memory** | `core/continuity/EngineeringMemory.ts`, `MemoryWriteBack.ts` | implemented, production | Authority-ranked, idempotent. Phase 08 reuses; adds no authority. |
| **Approvals** | `core/mission-interface/ApprovalStore.ts` | implemented, production | Scoped, one-shot. |
| **Terminal (herdr)** | `core/pty/NodePtyBackend.ts`, `core/terminal/` | implemented, degrading | Native module lazy; absence reported. |
| **UI surface** | `src/tui/`, `src/ui/` | implemented | Ink/React TUI. **No graph canvas exists.** |
| **Existing graph CLI** | `src/commands/graph.ts` (62 lines) | implemented — 3 commands | `show`, `verify`, `why` — all read-only projections of a mission. No authoring, no validation of a user-authored graph, no execution. |

### 2. Conflicts identified

1. **Two "graph" concepts.** `cognitive-graph` (derived, read-only) vs the directive's authorable workflow graph.
   Resolution: the authored workflow graph is a **new** model; `cognitive-graph` remains the mission-state
   projection. They compose — the authored graph compiles *into* a mission, and the cognitive graph can then
   project that mission. Neither is deleted or duplicated.
2. **Two "skill" concepts.** `SkillRuntime` (JS function registry) vs user-owned Agent Skills packages.
   Resolution: the directive's skill subsystem is new. `SkillRuntime` is left untouched and **not** repurposed; the
   two must never be conflated in reports. The new subsystem is about *methodology content*, the old one about
   *registered code capabilities*.
3. **`graph` CLI subcommand name is taken.** Resolution: extend the existing `graph` command group with the new
   authoring verbs rather than creating a parallel `workflow` command, so one name maps to one concept for users.

### 3. Authority ownership map — no second authority

| Authority | Existing holder | Phase 08 uses it by |
|---|---|---|
| Execution state | `MissionEngine` | compiling nodes to tasks |
| Task dependencies | `TaskGraph` | emitting explicit `dependencies` |
| Ownership / fencing | `UnifiedOwnership` | passing generation through attempts |
| Resource admission | `resources/` policies + `DurableReservations` | node resource policy |
| Worker transport | `WorkerIdentity`/`WorkerTransport` | unchanged |
| Harness launch | `WorkerDaemon` / `AgentRuntime` | unchanged |
| Prompt composition | `buildCollaborativePrompt` | adding a skill section |
| Memory | `EngineeringMemory` | unchanged |
| Approvals | `ApprovalStore` | human nodes |
| Verification | existing verification pipeline | verification nodes |

**New authorities introduced by Phase 08: none for execution.** New *stores* introduced: graph definitions,
graph revisions, skill library, skill content objects. These own no execution state and cannot contradict the
mission runtime — they hold intent and methodology, not state.

### 4. Architectural amendments required

1. Add a skill section to `CollaborativePrompt` — the only correct delivery seam for portable skill content.
2. Extend `src/commands/graph.ts` rather than creating a second command group.
3. The graph execution projection must read from the mission, never maintain a parallel mutable history.

### 5. Reuse decisions

Reuse unchanged: mission runtime, task graph, ownership, resources, transport, harness launch, memory, approvals,
verification, persistence. Build new: graph model + revisions, typed ports/validation, node registry, compiler,
skill library/importer/store/resolver/materializer, graph CLI verbs, visual authoring surface, templates.

---

## Dependency-first plan

Predecessor gaps are repaired **only** as the Phase 08 feature requiring them is built, per the directive. The
mapping is §4 above. No Phase 07 requirement is marked complete by Phase 08 beginning.
