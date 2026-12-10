# Phase 06 — Revision Impact Assessment

**Date:** 2026-12-10 · **Directive:** `EAMILOS-MD-006` + Rev 002 · **Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. This is a PROSPECTIVE assessment — state it before anything else

**No Phase 06 implementation had commenced when Revision 002 arrived.**

This is therefore **not** a retroactive impact assessment. Nothing has been built, so nothing has been
invalidated, reworked or wasted. The revision did not arrive mid-flight and does not describe a change of
direction after work was done.

Recorded explicitly because the distinction is material:

| | This document | A retroactive assessment |
|---|---|---|
| Work already built | **none** | would need rework estimates |
| Prior requirement already satisfied | **none** | would need re-verification |
| Sunk cost created by the revision | **zero** | would need disclosure |
| Statement of the revision's timing | *arrived before implementation* | *arrived after implementation* |

**Verified basis for that claim:** at `e2af512` the branch
`engineering/phase-06-herdr-terminal-integration` did not exist, `docs/programme/phase-06/` did not
exist, and no Phase 06 code, test or document existed anywhere in the repository. Phase 06 work began
only after the current directive summary was received, and its first commits are the governance records
in this directory.

**Do not read this document as evidence that the revision predates the work it affects.** It does not.
The revision predates *all* Phase 06 work.

---

## 2. What Rev 002 adds

40 requirements, `P06-AC-301…340`, in seven areas:

| Range | Area | Effect on the plan |
|---|---|---|
| 301–308 | Herdr Core and integration selection | **Forces an explicit, evidenced backend choice before any adapter** |
| 309–316 | Feature adoption and reuse | Requires a reuse-vs-duplicate map with justification (§G-37/38) |
| 317–324 | Native agent observations | Distinguishes native state from screen inference (§G-41/42) |
| 325–330 | Native interaction and events | Event consumption with gap handling (`missed`, `seq`) |
| 331–334 | Persistence and restoration | Continuity across restart, tied to §D.4 (no second system) |
| 335–337 | Phase 07 preparation | Preparation only; §AM.12 forbids *beginning* Phase 07 |
| 338–340 | Final governance | Applies at closure |

---

## 3. The one finding that reshaped the phase

Block 301–308 asks *which* Herdr. The answer was not knowable from the directive and was not knowable
from engineering's prior knowledge, because **the programme held verified knowledge of neither project**.
So the assessment began by fetching and executing the upstreams, not by reading their names.

Result (`UPSTREAM-ASSESSMENT.md`, all verified by fetch or execution):

- `herdrdev/herdr` — TUI multiplexer. **Does not depend on `herdr-core`.** Machine restarts do not
  preserve processes.
- `herdrdev/herdr-core` (`hc`) — headless terminal runtime, **OpenRPC 1.3.2, 44 methods**, JSON-RPC over
  a socket. Designed to be driven by another program. `--keep` + OSC 7577 preserves programs across
  restart.
- Both **Apache-2.0**. A third, unrelated `herder-sh/herder` exists one letter away.
- `hc` 0.1.23 installed and executed here: 14 probes PASS / 0 FAIL / 2 NOT_RUN.

**Impact on the plan:** the architecture takes `herdr-core` as the backend. Had this not been checked,
Phase 06 could have been built against the TUI's socket API and discovered, late, that its process
semantics cannot satisfy §G-19/20/21 or the §AL recovery chain.

**This is the clearest possible vindication of doing 301–308 first.**

---

## 4. Impact on the 20 checkpoints

No checkpoint is added, removed or re-weighted. Weights are directive-controlled and are preserved
exactly (verified sum 100).

| CP | Weight | Rev 002 effect |
|---|---|---|
| CP-01 | 7 | **Extended** — directive preservation, provenance, Phase 05 reconciliation, **and upstream assessment** all land here. Heaviest governance checkpoint, appropriately. |
| CP-02 | 4 | Unchanged — existing terminal architecture audit |
| CP-03 | 5 | **Extended** — must now also establish the OSC 7501 wire encoding and the socket/framing/auth details left open by CP-01 |
| CP-04 | 6 | **Sharpened** — backend contract must express `address`-identity, `status:null`, `screen:inexact`, `missed`-gap semantics |
| CP-05 | 4 | Unchanged — discovery/config |
| CP-06–09 | 7/6/7/7 | **Sharpened** — adapter must not treat call success as termination (§G-31); state is `address`-keyed; events must handle `missed` |
| CP-10–13 | 5/6/6/4 | **Extended** — native observations (317–324) and event consumption (325–330) enter here |
| CP-14 | 6 | **Extended** — persistence/restoration (331–334) and startup recovery (§J.4, Phase 05 `NOT_WIRED`) |
| CP-15–18 | 3/4/4/3 | Unchanged — surfaces, headless, security, migration |
| CP-19 | 4 | Unchanged — performance |
| CP-20 | 2 | Unchanged — closure; 335–340 apply |

---

## 5. Risks introduced or reduced by the revision

| # | Risk | Direction |
|---|---|---|
| R1 | Building against the wrong upstream (TUI vs core) | **Reduced to near-zero** by 301–308 being done first |
| R2 | Native-state observation overclaimed from screen scraping | **Reduced** — §AL and 317–324 name the failure; `hc` provides a real channel |
| R3 | OSC 7501 wire encoding still unknown | **Introduced/unresolved** — CP-01 could not establish it; carried to CP-03; no claim made |
| R4 | Cross-reboot recovery unexercised in this sandbox | **Unresolved** — no init system; must be exercised or honestly reported |
| R5 | `hc` `kill` returns success on a finished terminal | **Reduced** — detected in CP-01, made a mandatory adapter assertion |
| R6 | Terminal names are not unique | **Reduced** — detected; identity is `address` |
| R7 | Requirement texts unheld | **Introduced by circumstances, disclosed** — `DIRECTIVE-PROVENANCE.md` |
| R8 | Upstream is young (core created 2026-10-16, v0.1.x) and may change | **Live** — mitigated by `hello` version/generation negotiation and typed `incompatible`/`unsupported_generation` errors |

---

## 6. Allocation impact

**None.** 8.00 pp planned; 51.00 pp cumulative planned. Rev 002 adds requirements, not allocation.

Per §D.5, and per `PHASE-05-RECONCILIATION.md`: **planned ≠ earned ≠ founder-accepted.** Phase 05's
8 pp is **not accepted** and is not counted as such. Phase 06 therefore begins from
**planned 51.00 / earned 43.00 / accepted 35.00**.

---

## 7. What would make this assessment retroactive

If implementation had already begun, this document would owe the founder: what was built, what the
revision invalidates, what must be reworked, and what evidence is re-opened. **None of that applies.**
If any Phase 06 work is later found to predate the revision, this section must be corrected rather than
left standing.

---

*Prepared by engineering, 2026-12-10, before substantive implementation. Prospective, and labelled as
such wherever cited.*
