# PRODUCT VISION AND REQUIREMENTS

**Directive:** EAMILOS-MD-000 · §B
**Status:** Reconciled product definition, Phase 00
**Precedence:** rank 2 (authoritative product specification). Founder-approved directives rank 1.

---

## P1. Product identity

**EamilOS — the harness of harnesses.**

A universal, provider-independent orchestration and execution harness for AI CLI coding agents that
the user has already installed.

EamilOS does not contain a model. It does not sell inference. It does not replace Claude Code, Codex,
Gemini CLI, OpenCode, Aider or Goose. It makes the *collection* of them behave as one continuous,
resource-aware, programmable engineering system.

> One mission. Many harnesses. One control plane.

### P1.1 The five sentences that define the product

1. The user installs `eamilos`.
2. EamilOS finds the AI CLI harnesses the user already has.
3. The user says which ones it may use, and under what billing policy.
4. EamilOS runs the work, switching between harnesses as resources allow, without losing the thread.
5. Every "done" is backed by something that was actually checked.

Everything else in this programme serves those five sentences.

### P1.2 What EamilOS is not

Not a model. Not an LLM provider. Not a replacement for any harness. Not merely an API router. Not
merely a terminal multiplexer. Not a chat app. Not a prompt collection. Not a fixed autonomous coding
loop. Not a system that requires installing every supported harness. Not a system that requires
buying an EamilOS subscription. Not a quota-circumvention tool.

---

## P2. The differentiating promise (and its boundary)

EamilOS's defensible proposition is **coordinated use of independently available AI harnesses through
resource-aware, durable and programmable orchestration** (§S.3).

**Explicitly forbidden claims** (§S.3, §G.1):

- "unlimited free tokens"
- "billions of free tokens"
- "universal compatibility"
- "guaranteed superior performance"
- "guaranteed autonomous correctness"
- "world's first orchestration platform"
- "production-ready" (until §P.11 gates pass)

The product may say: *"use the harnesses you already have, without wasting them, and without losing
your work when one runs out."* That is provable. The rest is marketing.

---

## P3. Operating modes (normative)

Each mode is a **policy**, not a screen. All must be expressible in config and enforced by the runtime.

| Mode | Definition | Hard requirement |
|---|---|---|
| **Direct** | User picks one harness. | Consistent lifecycle + session visibility; still recorded as a mission/attempt |
| **Automatic routing** | EamilOS picks per task from eligible harnesses. | Decision + rationale persisted |
| **Free Only** | Only resources satisfying the strict free policy. | Excludes metered + unknown billing; **never** silently falls back to paid; waits when none |
| **Subscription-included** | May use allowances inside subscriptions the user already has. | Must never be labelled "free" |
| **Budget-controlled** | May use metered resources inside an enforceable limit. | If the provider exposes no enforceable control, the resource is **excluded** and the limitation disclosed |
| **Parallel** | Multiple harnesses, independent or coordinated tasks. | Workspace isolation + attempt provenance |
| **Graph engineering** | User-defined workflow of nodes/edges/conditions/humans. | Versioned, portable, validated, runs on the authoritative runtime |
| **Loop engineering** | User-defined iterative behaviour with explicit bounds. | Every loop bounded or explicitly governed; cancellable |
| **Combined** | Any composition of the above. | One runtime, one policy path |

**Invariant across all modes:** mandatory policy constraints are evaluated *before* ranking; a better
harness that violates policy is never selected (§G.6).

---

## P4. Users

Individual developers · students and independent builders on free resources · technical founders ·
AI-native teams · agencies · orchestration experimenters · teams standardising workflows ·
organisations needing controlled multi-agent execution.

**Design constraint:** the basic experience must be usable by one developer on one laptop with two
harnesses and no paid API keys. Enterprise shape must never be a prerequisite for local use (§B.5).

---

## P5. Functional requirements

Requirement IDs are stable; acceptance criteria live in `MASTER-ACCEPTANCE-MATRIX.md`.

### R1 — Installation and first run
- R1.1 Install via one package manager command, with a working clean install.
- R1.2 First launch discovers harnesses and shows what is installed, authenticated and usable.
- R1.3 The user can select which harnesses EamilOS may use.
- R1.4 Authentication happens through the harness's own mechanism.
- R1.5 A user who reads nothing beyond `eamilos --help` can complete one real task.

### R2 — Universal harness integration
- R2.1 Stable harness identity independent of display name.
- R2.2 Readiness distinguishes cataloged / not installed / installed / version-incompatible / auth
  unknown / auth required / authenticated / configured / execution-verified / temporarily unavailable /
  quota exhausted / disabled / unsupported (§F.2).
- R2.3 Adapter contract covers detect, version, capabilities, auth readiness, prepare, start, stream,
  send input, inspect, cancel, resume, observe usage, normalise errors, collect results, release (§F.3).
- R2.4 Unsupported capabilities are represented explicitly, never faked.
- R2.5 Normalised error taxonomy of ≥18 classes (§F.4) with original provider evidence preserved.
- R2.6 Every *advertised* harness has a conformance suite (§F.5).
- R2.7 Users can add a harness EamilOS does not ship.

### R3 — Resource intelligence and free-tier
- R3.1 Resource identity: harness × provider × authorised account × model × quota pool (§F.1, §G.2).
- R3.2 Billing classes: free allowance / subscription-included / explicitly-authorised paid / local /
  unknown / unavailable (§G.3).
- R3.3 Usage, quota, rate-limit and reset *observations* with timestamp, source and confidence.
- R3.4 Unknown stays unknown — never zero, never infinity, never an estimate dressed as fact (§G.2).
- R3.5 Free Only excludes metered and unknown-billing resources deterministically.
- R3.6 Shared quota pools are never counted as independent capacity.
- R3.7 Routing: requirements → enabled harnesses → capability filter → availability filter → billing/
  permission constraints → concurrency → context fit → rank → select → **record rationale** (§G.6).
- R3.8 Exhaustion → observe → settle safely → preserve workspace → checkpoint → reroute → or wait (§G.8).
- R3.9 No aggressive polling; respect provider retry guidance.

### R4 — Cross-harness continuity
- R4.1 Portable checkpoint: objective, task, constraints, acceptance criteria, repo identity, base
  commit, workspace, changed files, changesets, completed/unfinished work, decisions, test/build
  results, known failures, evidence, required next action, approvals, resource history (§H.2).
- R4.2 Context provenance: user instruction / repository fact / runtime observation / agent summary /
  agent claim / verified result / approved decision / unverified assumption (§H.3).
- R4.3 A generated summary must never overwrite authoritative evidence.
- R4.4 Recovery from exhaustion, process death, provider failure, network failure, app crash, machine
  restart (where feasible), user pause, worker failure, invalid agent output, interrupted integration.
- R4.5 No duplicate accepted results. No promise of exactly-once external execution — use durable
  attempts, idempotency, reconciliation and **explicit uncertainty** (§H.4).
- R4.6 Never claim to transfer hidden model state between providers (§H.5).

### R5 — Parallel and distributed
- R5.1 Patterns: sequential, independent parallel, collaborative, competitive, mixed (§I.1).
- R5.2 Scheduler considers dependencies, readiness, resources, capabilities, provider restrictions,
  user policy, worker capacity, workspace availability, concurrency, priority, recovery state (§I.2).
- R5.3 Concurrency is created only when it helps, never because agents exist.
- R5.4 Isolated workspaces for concurrent modifying tasks with base commit, task, attempt, workspace
  and branch identity (§I.3).
- R5.5 Integration: changeset inspection, file overlap, dependency impact, merge handling, tests,
  build, semantic review, provenance, approval (§I.4).
- R5.6 Git merge success ≠ semantic correctness (§I.4, T.1.15).
- R5.7 Distributed: identity, auth, registration, capabilities, capacity, heartbeats, leases, fencing,
  assignment, attempt identity, reassignment, stale-result rejection, ordering, replication, recovery,
  partitions, result acceptance (§I.5).
- R5.8 Local execution must not require any distributed infrastructure.

### R6 — Graph engineering
- R6.1 Versioned, portable workflow representation (§J.2).
- R6.2 Node categories: input, intelligence, agent, execution, control, parallel, loop, git,
  verification, human, output (§J.3).
- R6.3 Validation: schema, node identity, edge refs, IO compatibility, dependencies, unsupported
  types, permissions, resource policy, invalid cycles, bounded loops, unreachable nodes, termination.
- R6.4 AI-generated workflows must be validated **before** execution and cannot bypass policy (§J.4).
- R6.5 Graph execution uses the authoritative runtime — no second engine (§J.5).
- R6.6 Visual editing, inspection of running/failed nodes, history, import/export, templates (§J.6).
- R6.7 UI technology chosen only after inspecting existing interfaces; no new framework without an
  approved architectural decision.

### R7 — Loop engineering
- R7.1 Authorable, versioned loop definitions (§K.3, K.4).
- R7.2 Every loop declares: objective, inputs, stages, success, failure, max iterations or explicit
  bound, resource policy, timeout, retry, stagnation, human intervention, recovery, termination.
- R7.3 Stagnation detection: identical failures, unchanged outputs, no measurable progress, repeated
  failed replanning, repeated exhaustion, repeated invalid output, exceeded budgets (§K.5).
- R7.4 Loop success depends on acceptance **evidence**, never on an agent's claim or a `COMPLETED`
  flag (§K.6).
- R7.5 Graph↔loop composition preserves policy, state authority and termination semantics (§K.7).

### R8 — Herdr / terminal
- R8.1 Herdr integration is terminal infrastructure only; mission state authority stays in EamilOS.
- R8.2 Requirements in `HERDR-INTEGRATION-ASSESSMENT.md`.
- R8.3 Terminal disappearance must never be reported as cancellation; terminal exit must never be
  reported as success (§L.3).
- R8.4 Headless execution must remain possible.
- R8.5 Existing multi-terminal code is removed only after parity is proven (§L.4).

### R9 — Product experience
- R9.1 Primary journey of 13 steps completes without documentation (§M.1).
- R9.2 Workspaces: Home, Harnesses, Parallel, Graphs, Loops, History, Settings/Diagnostics (§M.2).
- R9.3 Principles: simple defaults, progressive disclosure, clear terms, consistent commands,
  accurate status, actionable errors, minimal config, keyboard accessible, clear running/waiting/
  failed/cancelled/**verified** distinction (§M.3).
- R9.4 Every control performs a real runtime action (§M.4). No decorative UI.

### R10 — Security and governance
- R10.1 Untrusted: repo content, agent output, workflows, imported templates, provider responses,
  terminal output, worker messages, tool results, generated commands and plans (§N.1).
- R10.2 Official harness auth preferred; never log secrets; never export credentials in workflows;
  redact diagnostics (§N.2).
- R10.3 Explicit policies for filesystem, workspace, network, command, Git, external comms, paid
  usage, destructive actions, credential access, distributed execution (§N.3).
- R10.4 AI output cannot authorise itself; unknown mandatory conditions **block** (§N.4).
- R10.5 Durable audit: execution ids, transitions, decisions, routing rationale, resource
  observations, approvals, attempts, checkpoints, evidence, validation, integration history (§N.5).
- R10.6 Do not claim isolation beyond what the OS and harnesses enforce (§N.3).

### R11 — Performance
- R11.1 Orchestration overhead must not consume the resources it is meant to preserve: no unnecessary
  AI calls, planning, repo analysis, context transfer, duplicate execution, parallelism, provider
  polling, event growth, process/terminal creation (§O.2).
- R11.2 Measurements per §O.3; benchmarks only with reproducible conditions recorded (§O.4).

---

## P6. What "done" means (product-level)

EamilOS is a finished product when a developer who has never read this programme can:

1. install it, 2. see their harnesses, 3. choose a policy, 4. describe a task, 5. watch real work
happen, 6. interact with a live agent, 7. have the work survive a harness running out, 8. receive a
result that was actually verified, and 9. repeat that tomorrow.

Not before. Not partially. Not by assertion.
