# EAMILOS-MD-006 — Governance Record of Receipt

**Directive:** EAMILOS-MD-006 · **Title:** Herdr-native agent infrastructure, interactive execution and
terminal architecture migration
**Revision:** 002 (Phase 06 scope) · **Recorded:** 2026-12-10
**Branch:** `engineering/phase-06-herdr-terminal-integration` (from `e2af512`)

> **⚠ READ `DIRECTIVE-PROVENANCE.md` BEFORE USING THIS FILE.**
> This is a **record of receipt**, not the directive text. The directive body was **not supplied to the
> implementation context** and has **not** been reconstructed. Where a section is cited below, it is
> cited from the issued *summary* of the directive. No requirement statement, invariant or section body
> in this phase was written by engineering. See §P.

---

## 1. Identification

| Field | Value |
|---|---|
| Directive | `EAMILOS-MD-006` |
| Revision in force | **002** (Phase 06 scope) |
| Phase | **06** |
| Allocation | **8.00 pp** planned (not released; see `PHASE-05-RECONCILIATION.md`) |
| Cumulative planned | **51.00 pp** through Phase 06 |
| Requirement count | **340** — `P06-AC-001…300` (original, §AE) + `P06-AC-301…340` (Rev 002, §AF) |
| Branch | `engineering/phase-06-herdr-terminal-integration` |
| Base commit | `e2af512` |
| Predecessor | Phase 05, `COMPLETE — AWAITING_FOUNDER_ACCEPTANCE` |

---

## 2. Two directives, both preserved as the record of issue

Rev 002 **adds to** the original directive; it does not replace it. Both are carried:

| Directive | Requirement range | Scope |
|---|---|---|
| `MASTER-DIRECTIVE-006` (original) | `P06-AC-001…300` | The 20-checkpoint phase |
| `MASTER-DIRECTIVE-006-REVISION-002` | `P06-AC-301…340` | Herdr Core selection, feature adoption, native observations, native interaction, persistence, Phase 07 preparation, final governance |

The directive summary states the original 300 texts are supplied **verbatim in its own §AE**. That
source was not available to this context (§P), so this file preserves the **structure** of §AE —
which is what was conveyed — and not invented statements.

---

## 3. Checkpoints and weights (sum = 100)

As conveyed by the directive summary, preserved exactly:

| CP | Weight | CP | Weight | CP | Weight | CP | Weight |
|---|---|---|---|---|---|---|---|
| CP-01 | 7 | CP-06 | 7 | CP-11 | 6 | CP-16 | 4 |
| CP-02 | 4 | CP-07 | 6 | CP-12 | 6 | CP-17 | 4 |
| CP-03 | 5 | CP-08 | 7 | CP-13 | 4 | CP-18 | 3 |
| CP-04 | 6 | CP-09 | 7 | CP-14 | 6 | CP-19 | 4 |
| CP-05 | 4 | CP-10 | 5 | CP-15 | 3 | CP-20 | 2 |

**Sum verified = 100.** (7+4+5+6+4+7+6+7+7+5+6+6+4+6+3+4+4+3+4+2)

---

## 4. §AE requirement allocation by checkpoint

As conveyed. The mapping and the ranges are preserved; the individual statements are not reproduced.

| Range | Count | Area |
|---|---|---|
| 001–020 | 20 | Governance / predecessor reconciliation |
| 021–034 | 14 | Existing terminal architecture audit |
| 035–052 | 18 | Herdr upstream assessment |
| 053–068 | 16 | Backend contracts and authority |
| 069–082 | 14 | Discovery and configuration |
| 083–098 | 16 | Adapter and transport |
| 099–114 | 16 | Workspace and pane |
| 115–136 | 22 | Process and session lifecycle |
| 137–156 | 20 | Input, output and steering |
| 157–170 | 14 | Attach, detach and reconnect |
| 171–186 | 16 | Runtime and resource |
| 187–204 | 18 | Continuity and recovery |
| 205–214 | 10 | Multi-session |
| 215–232 | 18 | CLI and TUI |
| 233–240 | 8 | Headless and platform |
| 241–256 | 16 | Security |
| 257–266 | 10 | Legacy migration |
| 267–276 | 10 | Performance |
| 277–290 | 14 | Integrated verification |
| 291–300 | 10 | Closure and handoff |

**Total = 300.** (verified by summation)

## 5. §AF (Rev 002) allocation

| Range | Count | Area |
|---|---|---|
| 301–308 | 8 | Herdr Core and integration selection |
| 309–316 | 8 | Feature adoption and reuse |
| 317–324 | 8 | Native agent observations |
| 325–330 | 6 | Native interaction and events |
| 331–334 | 4 | Persistence and restoration |
| 335–337 | 3 | Phase 07 preparation |
| 338–340 | 3 | Final governance |

**Total = 40.** 300 + 40 = **340.** Verified.

---

## 6. The 30 controlled end-to-end workloads (§AC)

`AC.1 … AC.30`. Every one must pass through **production entry points**, with **real local processes**
and **real filesystem / Git changes**. A workload driven by importing components directly does not count
(§AL "explicitly not completion").

---

## 7. §AL definition of done — the full chain

A requirement is done only when the whole chain holds:

> objective → task → resource policy → eligible harness → authoritative attempt → **Herdr-native terminal
> session** → automatic accessibility → native agent **and** process observations → interactive session →
> authoritative memory and checkpoints → safe continuation on exhaustion → reattach → reconcile
> interruptions → exact-target cancellation → independent verification → durable result

**Explicitly NOT completion** (verbatim from the directive summary, preserved because it is the operative
test): dependency installed · adapter class exists · mock responds · screenshot looks right · pane id
stored · native state observed · button rendered · termination accepted · isolated recovery tests pass ·
coordinator exists · demo imports components directly · large suite passes.

---

## 8. Operation under the directive

**§AO — proceed through all 20 checkpoints without stopping.** Engineering does not halt after CP-01,
after upstream assessment, after architecture selection, after an adapter, after tests pass, or after a
demo. If one requirement is blocked, safe independent work continues.

**Escalation is reserved for:** material scope change · genuine architectural blocker · licensing conflict
· security compromise · financial or credential authorisation · destructive operation · founder
acceptance decision.

---

## P. Provenance — what this file does and does not contain

**Supplied to this implementation context:** the directive's summary — identification, revision, phase
scope, the 8 pp / 51 pp allocation, all 20 checkpoint weights, the 340 requirement *ranges and area
titles*, the §AC 30-workload count, the §AL definition of done, and the binding invariants and standing
instructions.

**NOT supplied:** the directive body itself. Specifically absent:
- the verbatim text of `P06-AC-001…300` (the summary locates them in the directive's own §AE)
- the verbatim text of `P06-AC-301…340`
- the section bodies of §B, §C, §D, §E, §G, §J, §L, §R, §X, §Z and the remainder

**Consequence, stated plainly.** Engineering can and does implement against requirement *areas* with
precision, and can prove behaviour by execution. Engineering **cannot** certify that a specific numbered
requirement's text has been satisfied when it has never seen that text. Accordingly:

- No Phase 06 document claims a numbered requirement PASS against unseen text.
- `ACCEPTANCE-MATRIX.md` for Phase 06 will be generated **from the directive source** when it is supplied,
  exactly as Phase 05's was generated from `ACCEPTANCE-REQUIREMENTS-MD005-SECTION-Y.md`.
- Until then, evidence is reported **by capability and by §AL chain position**, which is verifiable, and
  the matrix remains unpopulated rather than fabricated.

This is the `D-05-01` lesson applied honestly: Phase 02 lost 126 of 133 texts by not committing them
first. The remedy for a missing source is to obtain the source — **not** to reconstruct it from memory and
present the reconstruction as the directive.

---

*Recorded by engineering, 2026-12-10. Structural facts are arithmetic-verified. Nothing here is
attributed to the directive that was not conveyed.*
