# EamilOS Documentation Index

**Authoritative map of every document in this repository.**
**Current phase:** 00 · **Last updated:** 2026-12-10 · **Baseline commit:** `8abf4da`

If two documents disagree, precedence decides (`AGENTS.md` → *Specification precedence*).
If a document is not listed as *normative* below, it is not authoritative.

---

## Tier 1 — Normative governance (read first)

| Document | Purpose | Phase |
|---|---|---|
| [`/AGENTS.md`](../AGENTS.md) | Engineering instructions for AI agents; precedence; principles | 00 |
| [`programme/EAMILOS-MASTER-DIRECTIVE-000.md`](programme/EAMILOS-MASTER-DIRECTIVE-000.md) | Directive index + normative extract (**not** the verbatim directive) | 00 |
| [`programme/PROGRAMME-STATUS.md`](programme/PROGRAMME-STATUS.md) | **Live status** — phase, readiness, blockers, next actions | 00 |
| [`programme/DECISION-REGISTER.md`](programme/DECISION-REGISTER.md) | Founder + engineering decisions, open questions | 00 |
| [`programme/RISK-REGISTER.md`](programme/RISK-REGISTER.md) | Permanent risk register (append-only) | 00 |

## Tier 2 — Normative product & engineering specifications

| Document | Purpose |
|---|---|
| [`product/PRODUCT-VISION-AND-REQUIREMENTS.md`](product/PRODUCT-VISION-AND-REQUIREMENTS.md) | Product identity, operating modes, requirements R1–R11 |
| [`programme/MASTER-IMPLEMENTATION-ROADMAP.md`](programme/MASTER-IMPLEMENTATION-ROADMAP.md) | All 12 phases, work packages, dependencies, acceptance |
| [`programme/MASTER-ACCEPTANCE-MATRIX.md`](programme/MASTER-ACCEPTANCE-MATRIX.md) | Readiness measures, 30 scenarios, release gates, benchmarks |
| [`architecture/CURRENT-AND-TARGET-ARCHITECTURE.md`](architecture/CURRENT-AND-TARGET-ARCHITECTURE.md) | Current architecture, traced flows, conflicts, target model |
| [`architecture/EXECUTION-LIFECYCLE-AND-STATE-OWNERSHIP.md`](architecture/EXECUTION-LIFECYCLE-AND-STATE-OWNERSHIP.md) | Authoritative lifecycle, state owners, guarantees |
| [`architecture/RESOURCE-ROUTING-AND-FREE-TIER-SPECIFICATION.md`](architecture/RESOURCE-ROUTING-AND-FREE-TIER-SPECIFICATION.md) | Resource identity, billing classes, routing, Free Only |
| [`architecture/GRAPH-AND-LOOP-ENGINEERING-SPECIFICATION.md`](architecture/GRAPH-AND-LOOP-ENGINEERING-SPECIFICATION.md) | Workflow & loop contracts, validation, composition |
| [`harnesses/HARNESS-COMPATIBILITY-REGISTER.md`](harnesses/HARNESS-COMPATIBILITY-REGISTER.md) | The 35 catalog entries, provider/quota relationships, conformance checklist |
| [`integrations/HERDR-INTEGRATION-ASSESSMENT.md`](integrations/HERDR-INTEGRATION-ASSESSMENT.md) | Herdr upstream verification, feasibility, boundary, migration gate |
| [`testing/MASTER-TEST-AND-VALIDATION-STRATEGY.md`](testing/MASTER-TEST-AND-VALIDATION-STRATEGY.md) | Test tiers, fixtures, scenarios, benchmarks, evidence levels |

## Tier 3 — Phase 00 evidence and handoff

| Document | Purpose |
|---|---|
| [`programme/PHASE-00-REPOSITORY-BASELINE.md`](programme/PHASE-00-REPOSITORY-BASELINE.md) | Verified baseline: identity, commit, commands, outcomes, limitations |
| [`programme/CAPABILITY-REGISTER.md`](programme/CAPABILITY-REGISTER.md) | Evidence-based status of ~120 capabilities (~120 rows, 15 sections) |
| [`programme/phase-00/ACCEPTANCE.md`](programme/phase-00/ACCEPTANCE.md) | Phase 00 deliverables, evidence, limitations, acceptance status |
| [`programme/phase-00/PHASE-01-HANDOFF.md`](programme/phase-00/PHASE-01-HANDOFF.md) | Exact starting point and required work for Phase 01 |

---

## Historical — NON-AUTHORITATIVE (precedence rank 6)

These predate the programme. They are retained for context and **must not be cited as current
evidence**. None carries a commit hash or a reproducible command.

| Document | Note |
|---|---|
| [`../EAMILOS_COMMAND_AUDIT.md`](../EAMILOS_COMMAND_AUDIT.md) | v1.8.0 audit, Windows 10, Node 24.15.0, dated 2026-07-02. Superseded by the Phase 00 baseline. |
| [`../README.md`](../README.md) | Product description. Contains claims the code does not currently support (see baseline §B8, UX-09). Scheduled for correction in Phase 10. |
| [`../DEPRECATION.md`](../DEPRECATION.md) | npm package consolidation record (v1.7.0). Historical. |
| [`../artifacts/`](../artifacts/) | Validation/stress-test outputs of unknown provenance. Historical. |
| [`architecture/phase-a-runtime-foundation.md`](architecture/phase-a-runtime-foundation.md) | Internal "Phase A" note. Historical. |
| [`architecture/phase-c-persistence-replay-recovery.md`](architecture/phase-c-persistence-replay-recovery.md) | Internal "Phase C" note. Historical. |
| [`architecture/phase-d-runtime-composition.md`](architecture/phase-d-runtime-composition.md) | Internal "Phase D" note. Historical. |
| [`architecture/phase-e-user-capabilities.md`](architecture/phase-e-user-capabilities.md) | Internal "Phase E" note. Historical. |
| [`architecture/phase-f-differentiation.md`](architecture/phase-f-differentiation.md) | Internal "Phase F" note. Historical. |
| [`architecture/universal-agent-platform.md`](architecture/universal-agent-platform.md) | Internal "Phase 1" note. Historical. |
| [`../packages/cli/ADAPTIVE_TERMINAL_MULTIPLEXING.md`](../packages/cli/ADAPTIVE_TERMINAL_MULTIPLEXING.md) | Terminal subsystem notes. To be superseded in Phase 06. |

> The internal letters (A, C–F) and numbers (1, 1.5) refer to **earlier internal phases**. They are
> unrelated to programme Phases 01–12. Do not confuse the vocabularies.

---

## Reading orders

**A new engineering agent**
1. `AGENTS.md` → 2. `PROGRAMME-STATUS.md` → 3. the current phase handoff → 4. the specification for the
work package → 5. the relevant rows of `CAPABILITY-REGISTER.md`.

**The founder, deciding whether to accept Phase 00**
1. `phase-00/ACCEPTANCE.md` → 2. `PROGRAMME-STATUS.md` §2–§5 → 3. `DECISION-REGISTER.md` Part 1.

**Anyone judging a capability claim**
`CAPABILITY-REGISTER.md` (status + evidence level) → `PHASE-00-REPOSITORY-BASELINE.md` (the command
that produced it) → `MASTER-ACCEPTANCE-MATRIX.md` (the scenario that would prove it).

**Anyone about to change the execution path**
`EXECUTION-LIFECYCLE-AND-STATE-OWNERSHIP.md` → `CURRENT-AND-TARGET-ARCHITECTURE.md` §C3 (traced flows)
→ `RISK-REGISTER.md` §A.

---

## Document conventions

- **Status header** on every document: directive reference, status, baseline commit, currency date.
- **Evidence levels** L1–L8 are used consistently (§R.2). "Implemented" ≠ "verified".
- **Never** mark a document `FOUNDER_ACCEPTED`. Acceptance lives in the register.
- Numbers in Phase 00 documents are **measured or explicitly marked unknown**. Do not round them into
  claims.
