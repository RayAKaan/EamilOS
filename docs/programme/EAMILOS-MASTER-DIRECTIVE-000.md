# EAMILOS MASTER DIRECTIVE 000

**Identifier:** EAMILOS-MD-000
**Title:** Programme Definition, Engineering Governance, Repository Reconciliation and Implementation Roadmap
**Programme:** EamilOS Recovery, Consolidation and Product Readiness
**Authority:** Project founder
**Current phase:** 00
**Status of this file:** **index and normative extract — not the verbatim directive**

---

## 1. Status of this document

The **verbatim** text of Master Directive 000 was issued by the founder outside the repository. This
file does **not** reproduce it and must never be treated as a replacement for it. Where this file and
the issued directive differ, **the issued directive governs**.

What this file does is provide, inside the repository, the parts an engineering agent needs in order to
work without holding the original in context: the phase table, the governance rules, the precedence
model and the pointers to every derived document.

> Directive §X is explicit: *"Phase 00 cannot be accepted merely because this directive has been copied
> into the repository."* This file is therefore an index, not evidence of compliance.

---

## 2. Programme in one paragraph

EamilOS is a universal, provider-independent orchestration and execution harness for AI CLI coding
agents that the user has already installed — *the harness of harnesses*. The programme is **not a
rewrite**. It is the disciplined process of making the intended product actually work: preserve what
works, repair what is broken, connect what is disconnected, complete what is missing, remove what is
genuinely redundant only after verification, measure actual outcomes, and never fabricate progress.

Authorised current scope: **Phase 00 only.**

---

## 3. Phase table

| Phase | Name | Weight | Cumulative |
|---|---|---|---|
| 00 | Programme definition, governance, reconciliation | — | — |
| 01 | System recovery and functional foundation | 8 % | 8 % |
| 02 | Unified execution runtime | 9 % | 17 % |
| 03 | Universal harness integration | 9 % | 26 % |
| 04 | Free-tier intelligence and resource routing | 9 % | 35 % |
| 05 | Cross-harness continuity and recovery | 8 % | 43 % |
| 06 | Herdr integration and terminal migration | 8 % | 51 % |
| 07 | Parallel and distributed execution | 9 % | 60 % |
| 08 | Graph engineering | 9 % | 69 % |
| 09 | Loop engineering | 8 % | 77 % |
| 10 | Complete product experience | 8 % | 85 % |
| 11 | Reliability, security and performance | 8 % | 93 % |
| 12 | Real-world validation and release | 7 % | 100 % |

Full work packages, dependencies and acceptance criteria: `MASTER-IMPLEMENTATION-ROADMAP.md`.

---

## 4. Governance rules (normative)

### 4.1 Non-negotiable principles (directive §T.1 — reproduced because they constrain every commit)

1. Existing working functionality must be preserved.
2. Evidence precedes architectural replacement.
3. One authoritative runtime governs execution.
4. AI output is not authoritative state.
5. Mandatory policies precede optimisation.
6. Unknown mandatory conditions block affected actions.
7. User authorisation governs sensitive operations.
8. Free Only mode cannot silently incur charges.
9. Provider restrictions must be respected.
10. Resource observations must preserve uncertainty.
11. Catalog entries are not verified integrations.
12. Terminal state is not mission state.
13. Checkpoints must preserve engineering continuity.
14. Parallel execution must preserve workspace integrity.
15. Git merge success is not semantic correctness.
16. Task completion requires appropriate validation.
17. Loops must remain bounded or explicitly governed.
18. Recovery must not silently duplicate accepted work.
19. Security must apply throughout development.
20. Documentation must reflect actual behaviour.
21. Tests must not fabricate external execution evidence.
22. Accepted phases must not be reopened without evidence.
23. New dependencies require justification.
24. Public interfaces require compatibility discipline.
25. No silent scope changes.

### 4.2 Engineering workflow

`Inspect → Reproduce → Plan → Implement → Test → Validate → Review → Record → Accept`

### 4.3 Specification precedence

1. Explicit founder-approved decisions (`DECISION-REGISTER.md`, `FOUNDER_APPROVED`)
2. Authoritative product and engineering specifications
3. Approved architecture decisions and contracts
4. Current phase directive
5. Repository implementation guidance (`AGENTS.md`, code, README)
6. Historical documentation

A lower rank never overrides a higher rank. Source code contradicting ranks 1–2 is defective, not
authoritative.

### 4.4 Phase progression

`00 → 01 → … → 12`, sequentially. Subordinate work packages may be reordered inside a phase; phase
boundaries may not. Cross-cutting quality applies from Phase 01, not Phase 11. Do not begin future-phase
implementation because it appears convenient.

### 4.5 Acceptance states

`NOT_STARTED` · `IN_PROGRESS` · `BLOCKED` · `DEVELOPMENT_COMPLETE` · `VERIFICATION_COMPLETE` ·
`SUBMITTED_FOR_ACCEPTANCE` · `FOUNDER_ACCEPTED`

Development completion, verification completion, founder acceptance and release authorisation are
**four separate states**. An agent may never mark `FOUNDER_ACCEPTED`.

---

## 5. Derived authoritative documents

| Subject | Document |
|---|---|
| Product identity, modes, requirements | `docs/product/PRODUCT-VISION-AND-REQUIREMENTS.md` |
| Repository baseline | `docs/programme/PHASE-00-REPOSITORY-BASELINE.md` |
| Current vs target architecture | `docs/architecture/CURRENT-AND-TARGET-ARCHITECTURE.md` |
| Capability status register | `docs/programme/CAPABILITY-REGISTER.md` |
| Harness catalog & compatibility | `docs/harnesses/HARNESS-COMPATIBILITY-REGISTER.md` |
| Resource routing & free-tier spec | `docs/architecture/RESOURCE-ROUTING-AND-FREE-TIER-SPECIFICATION.md` |
| Execution lifecycle & state ownership | `docs/architecture/EXECUTION-LIFECYCLE-AND-STATE-OWNERSHIP.md` |
| Graph & loop engineering spec | `docs/architecture/GRAPH-AND-LOOP-ENGINEERING-SPECIFICATION.md` |
| Herdr assessment | `docs/integrations/HERDR-INTEGRATION-ASSESSMENT.md` |
| Roadmap | `docs/programme/MASTER-IMPLEMENTATION-ROADMAP.md` |
| Acceptance matrix & readiness | `docs/programme/MASTER-ACCEPTANCE-MATRIX.md` |
| Risk register | `docs/programme/RISK-REGISTER.md` |
| Decision register | `docs/programme/DECISION-REGISTER.md` |
| Test & validation strategy | `docs/testing/MASTER-TEST-AND-VALIDATION-STRATEGY.md` |
| Programme status | `docs/programme/PROGRAMME-STATUS.md` |
| Phase 00 acceptance | `docs/programme/phase-00/ACCEPTANCE.md` |
| Phase 01 handoff | `docs/programme/phase-00/PHASE-01-HANDOFF.md` |
| Engineering instructions | `AGENTS.md` (repository root) |
| Documentation index | `docs/README.md` |

---

## 6. Founder intent (quoted, because it resolves most ambiguity)

> EamilOS must become the infrastructure through which users orchestrate their collection of AI CLI
> harnesses as one continuous, resource-aware, programmable engineering system. Its purpose is to make
> existing AI harnesses more useful together than they are when operated independently.
>
> The existing repository is the foundation. The programme is not a rewrite.

When a decision is unclear, prefer the option that makes the collection of harnesses more useful
together, preserves the user's work, and refuses to claim what has not been measured.
