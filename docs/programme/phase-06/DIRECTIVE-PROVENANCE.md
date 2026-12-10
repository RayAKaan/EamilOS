# Phase 06 — Directive Provenance

**Date:** 2026-12-10 · **Phase:** 06 · **Checked at:** CP-01

> **One page, because it governs how every other Phase 06 document must be read.**
> The directive governing this phase was **not supplied as document text** to the implementation
> context. This file records exactly what was received, what was not, and what engineering will and
> will not claim as a result.

---

## 1. The finding

Phase 06 is governed by `EAMILOS-MD-006` (original, 300 requirements) and `REVISION 002` (adds
`P06-AC-301…340`). The directive states that the original 300 requirement texts are supplied
**verbatim in its own §AE**.

**That document is not present in this repository, in this workspace, or in the implementation
context.** A filesystem search across the workspace and the repository returns no file containing the
directive body.

What exists in context is the directive's **summary**: identification, revision, scope, allocation,
the 20 checkpoint weights, the 340 requirement *ranges and their area titles*, the §AC workload count,
the §AL definition of done, and the binding invariants and standing instructions.

**This is sufficient to do the engineering. It is not sufficient to certify numbered requirements.**

---

## 2. What was received (and is preserved verbatim in the two directive records)

- Directive identifier, title, revision (002), phase (06 ONLY)
- Allocation: **8.00 pp**, cumulative planned **51.00 pp**
- Branch name and the 20 checkpoint weights (verified to sum to 100)
- §AE: 20 ranges, their area titles, and counts (verified to sum to 300)
- §AF: 7 ranges, their area titles, and counts (verified to sum to 40); 300 + 40 = 340 (verified)
- §AC: 30 controlled end-to-end workloads, with the requirement that each pass through production
  entry points with real processes and real filesystem/Git changes
- §AL: the full definition-of-done chain, **and** the explicit list of things that do not constitute
  completion
- §AO: complete all 20 checkpoints without stopping; the escalation list
- The binding invariants and constraints enumerated in `MASTER-DIRECTIVE-006-REVISION-002.md` §5

## 3. What was not received

- The verbatim text of `P06-AC-001…300`
- The verbatim text of `P06-AC-301…340`
- The section bodies of §B, §C, §D, §E, §G, §J, §L, §R, §X, §Z and all others

---

## 4. The rule this establishes for Phase 06

| Engineering MAY | Engineering MAY NOT |
|---|---|
| Implement against requirement **areas** | Certify a numbered requirement against unseen text |
| Prove behaviour by **execution** and report the evidence | Invent a requirement statement and mark it PASS |
| Report status **by capability** and by **§AL chain position** | Generate `ACCEPTANCE-MATRIX.md` rows from a reconstruction |
| State a requirement range as **ADDRESSED** / **OPEN** / **BLOCKED** with evidence | State it as PASS/FAIL against a text it has not read |
| Ask the founder for the directive source | Present memory of the directive as the directive |

### Why this is not pedantry

`D-05-01` records that Phase 02 closed with **126 of 133 requirement texts unrecoverable**, because they
were never committed. The lesson drawn then was *commit the requirement texts before implementation*.
The lesson has a second half: **when the texts are absent, the correct response is to obtain them, not
to reconstruct them.** A reconstructed matrix would look complete and would be worthless — the exact
failure mode that made Phase 02's acceptance unverifiable.

`P06-AC-010/011` require both directives preserved as prospective governance before implementation. That
is satisfied *as records of receipt*. It cannot be satisfied as *verbatim directive preservation*, because
the source was never held. Saying so is the honest discharge of that requirement; fabricating 340
statements would be its violation.

---

## 5. What engineering therefore needs

To close the gap, one of:

1. The `EAMILOS-MD-006` document text (original + Rev 002), ideally placed in the repository at
   `docs/programme/phase-06/EAMILOS-MD-006.md`, from which `ACCEPTANCE-REQUIREMENTS-MD006.md` and
   `ACCEPTANCE-MATRIX.md` are generated mechanically — the Phase 05 method, which worked.
2. An explicit founder decision that Phase 06 acceptance will be assessed by **capability evidence**
   rather than by numbered requirement, with that decision recorded in the decision register.

Until one of these arrives, **Phase 06 proceeds** — the engineering does not depend on the numbering,
and §AO forbids stopping. What does not proceed is any claim that a specific numbered requirement has
been satisfied.

---

## 6. Current position against this rule

| Item | State |
|---|---|
| Directives preserved as receipt | **DONE** — `MASTER-DIRECTIVE-006.md`, `MASTER-DIRECTIVE-006-REVISION-002.md` |
| Weights and ranges arithmetically verified | **DONE** — 100 / 300 / 40 / 340 |
| Substantive implementation begun before preservation | **NO** — preservation committed first |
| Numbered requirement texts held | **NO** |
| Phase 06 acceptance matrix generated | **NOT POSSIBLE YET** — deliberately not fabricated |
| Evidence reported by capability | **YES** — this is the working mode |

---

*Recorded by engineering, 2026-12-10. This file is the honest version of a gap that would otherwise have
been papered over by a plausible-looking matrix.*

---

## 7. Update — Founder Continuation Directive, 2026-12-10

**Decision B directs that the complete EAMILOS-MD-006 Revision 002 directive, "including Sections AE and
AF, is supplied alongside this continuation directive."**

**It was not.** The continuation directive arrived as narrative only. The payload contained:

- Founder decisions A–E
- The 20-checkpoint remaining-weight table (CP-07…CP-20 = 67)
- Prose instructions per checkpoint
- The 23-step integrated product demonstration
- Governance, allocation and archive instructions

It did **not** contain:

- `P06-AC-001…300` texts
- `P06-AC-301…340` texts
- The body of §AE or §AF

Verified by filesystem search at commit `ee90ad1` and after: no file in this repository, and no file in
the sandbox, contains a single requirement statement. `grep -rl "P06-AC-001" docs/` returns only this
programme's own provenance records, which contain the *identifier* and no text.

### What engineering did about it

This is recorded, not worked around. Per Decision B — *"Do not fabricate missing requirements"* — and per
§P of this document, no matrix is generated from a reconstruction.

**Engineering proceeds** with CP-07 onward. The engineering does not depend on the numbering: every
checkpoint in the continuation directive is specified by *behaviour* (prose), and behaviour can be
implemented and verified without a numbered statement attached to it.

**What is gated:** only CP-20's per-requirement classification table, which by definition needs the 340
texts. CP-20 can and will deliver everything else — production integration matrix, counterfactuals,
installed-package evidence, allocation ledger, defect register, Phase 07 handoff — and will report the
classification table as **BLOCKED on source**, with the exact reason.

### Recorded honestly

| Fact | Value |
|---|---|
| Decision B issued | 2026-12-10 |
| Requirement texts received | **No** — as of commit `ee90ad1` and this record |
| Directive texts available before Decision B | **No** — never |
| Fabricated requirement statements | **0** (deliberate) |
| Checkpoints blocked by the absence | **CP-20 classification only** |
| Checkpoints proceeding on behaviour | CP-07 … CP-19, and all non-classification CP-20 work |

A later arrival of the directive text must be recorded here with its **date and the commit at which it
became available**, exactly as Decision B requires. That line is currently empty because the event has
not occurred.
