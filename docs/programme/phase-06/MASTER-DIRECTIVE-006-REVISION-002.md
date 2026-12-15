# EAMILOS-MD-006 REVISION 002 — Governance Record of Receipt

**Directive:** EAMILOS-MD-006 · **Revision:** 002 · **Phase:** 06 ONLY
**Recorded:** 2026-12-10 · **Branch:** `engineering/phase-06-herdr-terminal-integration`

> **⚠ READ `DIRECTIVE-PROVENANCE.md`.** This is a **record of receipt**, not the revision text. The
> revision body was not supplied to the implementation context. Requirement statements `P06-AC-301…340`
> are **not reproduced** below because they were **not received**. Nothing here is reconstructed.

---

## 1. What Revision 002 does

Rev 002 **extends** MD-006; it does not replace it. The original directive (`MASTER-DIRECTIVE-006.md`,
`P06-AC-001…300`) remains in force in full. Rev 002 adds 40 requirements, `P06-AC-301…340`, addressing

1. **which** Herdr upstream is adopted and on what basis (301–308),
2. what is **reused** vs duplicated, with justification required (309–316),
3. **native** agent observations as distinct from screen inference (317–324),
4. **native** interaction and event consumption (325–330),
5. **persistence and restoration** semantics (331–334),
6. preparation for Phase 07 (335–337),
7. final governance (338–340).

Both directives are committed **before** substantive implementation, per §J.1 and `P06-AC-010/011`.

---

## 2. §AF allocation (40 requirements)

| Range | Count | Area | Phase 06 status |
|---|---|---|---|
| 301–308 | 8 | Herdr Core and integration selection | **Selection concluded on verified evidence** — `UPSTREAM-ASSESSMENT.md` §3 |
| 309–316 | 8 | Feature adoption and reuse | Reuse map: `UPSTREAM-ASSESSMENT.md` §4.2 |
| 317–324 | 8 | Native agent observations | **Open** — OSC 7501 wire encoding unverified (§8 of assessment) |
| 325–330 | 6 | Native interaction and events | `events.subscribe` contract verified; consumer not yet built |
| 331–334 | 4 | Persistence and restoration | **Partially open** — `--keep` verified as contract, not exercised across reboot |
| 335–337 | 3 | Phase 07 preparation | Not started (§AM.12: Phase 07 must not begin) |
| 338–340 | 3 | Final governance | Applies at closure |

The status column above describes **evidence position**, not a PASS/FAIL verdict. No numbered requirement
is marked PASS in this phase while its text is unheld (see §P).

---

## 3. The substantive effect of Rev 002 on this phase

Rev 002's first block (301–308) forces an explicit, evidenced answer to *"which Herdr, and why"*. That
question was answered **before any adapter was written**, and the answer changed the shape of the phase:

- The `herdr` **TUI multiplexer** is **not** the backend.
- The `herdr-core` **headless runtime (`hc`)**, reached over a 44-method JSON-RPC 2.0 contract, **is**.
- Both are Apache-2.0, so §E.5's no-fork / no-vendor / no-modification default is satisfiable without
  compromise.

Rationale and evidence: `UPSTREAM-ASSESSMENT.md`. That document is the deliverable for 301–308.

---

## 4. §AL definition of done — unchanged by the revision

Rev 002 does not alter the §AL chain. Every requirement, original or added, is done only when the full
chain holds:

> objective → task → resource policy → eligible harness → authoritative attempt → Herdr-native terminal
> session → automatic accessibility → native agent **and** process observations → interactive session →
> authoritative memory and checkpoints → safe continuation on exhaustion → reattach → reconcile
> interruptions → exact-target cancellation → independent verification → durable result

**Still explicitly not completion:** dependency installed · adapter class exists · mock responds ·
screenshot looks right · pane id stored · native state observed · button rendered · termination accepted ·
isolated recovery tests pass · coordinator exists · demo imports components directly · large suite passes.

**Note on "native state observed".** This appears on the *not-completion* list and is worth dwelling on,
because Rev 002 is largely about native state. Observing `status: working` from Herdr is **necessary and
insufficient**. §AL requires the observation to reach an **authoritative** conclusion that survives
exhaustion, reattachment and interruption. The CP-01 probes already show why: `status: null` is normal for
plain programs, and an unchanged `turn` cannot prove completion after a core crash.

---

## 5. Binding constraints carried (unchanged by the revision)

| Ref | Constraint |
|---|---|
| §AO | Complete all 20 checkpoints; do not stop at a milestone |
| §G.19/20/21 | Timeout, connection loss, pane closure do **not** establish termination |
| §G.23 | Reattachment must not silently create another process |
| §G.24 | Unknown ownership blocks unsafe replacement |
| §G.27 | Terminal preferences cannot override mandatory resource policy |
| §G.31 | A successful IPC response does not prove termination |
| §G.35 | Unsupported operations must not report successful no-ops |
| §G.37/38 | Reuse native infrastructure; duplication needs documented justification |
| §G.39 | No legacy removal before verified parity |
| §G.41/42 | Real-harness ≠ controlled-process ≠ protocol-fixture evidence |
| §G.45 | No production integration claim from isolated unit tests |
| §D.4 | Do not create a second continuity system, handoff coordinator or recovery authority |
| §D.5 | Planned / earned / founder-accepted stay separate |
| §E.5 | No fork, no vendoring, no upstream modification by default |
| §AK | Local only; no push, no merge, no history rewrite |
| §AH | F-02 binds AI harnesses/accounts — **Herdr is infrastructure, not an AI provider** |
| §C.4 | AI output is advisory; cannot grant permission or approve destructive operations |
| §AM.12 | 51 % planned ≠ 51 % ready; do not self-release; do not begin Phase 07 |
| §B | Preserve both directives, both requirement sets, evidence, defects, decisions; no silent rewrite; no backdating |

---

## P. Provenance

**Received:** revision identification, phase scope, the 40-requirement range and its seven area titles, and
the constraints above.
**Not received:** the body of Rev 002, and therefore the verbatim text of `P06-AC-301…340`.

Same consequence as recorded in `MASTER-DIRECTIVE-006.md` §P: engineering reports evidence by capability
and by §AL chain position, and does not certify numbered requirements against unseen text.

---

*Recorded by engineering, 2026-12-10.*
