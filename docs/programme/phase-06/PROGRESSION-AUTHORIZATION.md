# Phase 06 — Progression Authorization Record

**Date:** 2026-12-10 · **Phase:** 06 · **Directive:** `EAMILOS-MD-006` + Rev 002
**Branch:** `engineering/phase-06-herdr-terminal-integration` (from `e2af512`)

---

## 1. Purpose

Phase 06 was issued with an explicit instruction to proceed through **all 20 checkpoints without
stopping** (§AO). It also inherited a governance obligation from Phase 05: allocation may not be
released by engineering self-assessment, and Phase 05 was never founder-accepted.

This record states the authority under which Phase 06 work is proceeding, what it does **not** claim,
and what remains a founder decision.

---

## 2. Authority to proceed

| Item | Position |
|---|---|
| Phase 06 issuance | **Received** — `EAMILOS-MD-006` Rev 002, narrative directive summary |
| Proceed instruction | **§AO: proceed through all 20 checkpoints without stopping** |
| Engineering halt discretion | Granted **only** for: material scope change · genuine architectural blocker · licensing conflict · security compromise · financial/credential authorisation · destructive operation · founder acceptance decision |
| Phase 07 | **Not authorised.** §AM.12 forbids beginning it. |

## 3. What proceeding does NOT mean

- **It does not mean Phase 05 is accepted.** Phase 05 remains `AWAITING_FOUNDER_ACCEPTANCE`. Its 8.00 pp
  is planned and earned, not accepted. See `PHASE-05-RECONCILIATION.md`.
- **It does not mean Phase 06 allocation is released.** 8.00 pp is **planned**.
- **It does not grant engineering acceptance authority** for Phase 06 itself. Engineering will report
  **earned**; the founder decides **accepted**.
- **It does not authorise accepting on unseen requirement text.** `DIRECTIVE-PROVENANCE.md` governs.
- **It does not lift §AK.** Local-only: no push, no merge, no history rewrite, no remote integration claim.

---

## 4. Allocation ledger — three figures, never merged (§D.5)

| Figure | Value | Composition |
|---|---|---|
| **Planned** through Phase 06 | **51.00 pp** | 43.00 (Phases 00–05) + 8.00 (Phase 06) |
| **Earned** (engineering assessment) | **43.00 pp** | Phases 00–04 accepted-equivalent work + Phase 05 100/100 assessed |
| **Founder-accepted** | **35.00 pp** | Phases 00–03 = 26 % · Phase 04 = 9.00 pp (FD-004 8.82 + FD-005 0.18) |
| **Withheld / unearned** | **≈ 1.17 pp** | Phase 03, preserved; not available to any phase |
| **Phase 05 accepted** | **0 pp** | Until a founder decision exists |
| **Phase 06 accepted** | **0 pp** | Until a founder decision exists |

**Phase 06 does not begin from 43.00 pp accepted. It begins from 35.00 pp accepted.**

---

## 5. Standing prohibition on self-assessment (§D.5, §AG)

Engineering will **not**:

1. Mark Phase 05 or Phase 06 as accepted.
2. Convert an implementation gap into "founder-deferred verification".
3. Record a `NOT_APPLICABLE` it did not derive from the directive.
4. Report a PASS because a class exists, an interface exists, a mock responds, an event is emitted
   without a consumer, a command exits 0, a harness claims completion, or a demo bypasses production
   composition.
5. Claim 51 % product readiness from 51 % planned allocation (§AM.12).

---

## 6. Founder decisions this phase will need

| # | Decision | When |
|---|---|---|
| 1 | Phase 05 acceptance (100/100 earned; 3 `NOT_WIRED` + 1 `PARTIAL` open) | Any time; not blocking |
| 2 | Provision of the `EAMILOS-MD-006` directive text, **or** acceptance of capability-based assessment | Before any Phase 06 acceptance matrix can exist |
| 3 | Phase 06 acceptance | At CP-20 |
| 4 | Any adoption of `herdr`'s **TUI** as a surface (beyond `herdr-core` as backend) | If it arises |
| 5 | Cross-reboot recovery: accept sandbox-limited evidence, or designate an environment | At CP-14 |

---

## 7. Escalations recorded so far

**None.** No CP-01 finding meets the escalation threshold:

- The upstream question (301–308) is **resolved on verified evidence** — not a blocker.
- Both repositories being Apache-2.0 means there is **no licensing conflict**; §E.5's no-fork default is
  satisfiable without compromise, so nothing needs to be argued.
- Two `hc` hazards and two unverified areas were found and are handled by **plan** (CP-03, CP-06, CP-14),
  not by escalation. They constrain implementation; they do not change scope.
- Installing `hc` is permitted under §AH (infrastructure, not an AI provider) and required nothing
  privileged.

---

## 8. Record

```
Phase:            06
Branch:           engineering/phase-06-herdr-terminal-integration
Base:             e2af512
Directive:        EAMILOS-MD-006 Rev 002 (Phase 06 only)
Proceed authority: §AO — all 20 checkpoints without stopping
Planned:          8.00 pp (cumulative 51.00 pp)
Earned:           0.00 pp (phase in progress)
Accepted:         0.00 pp (founder decision outstanding)
Phase 07:         NOT AUTHORISED
Escalations:      none
```

---

*Recorded by engineering, 2026-12-10. Engineering proceeds; engineering does not accept.*
