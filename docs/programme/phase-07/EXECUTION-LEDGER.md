# PHASE 07 — DURABLE EXECUTION LEDGER

**Authority:** EAMILOS-FD-008 §9. Updated at every coherent milestone.
**Branch:** `engineering/phase-07-parallel-distributed-execution`
**Last updated:** CP-05b complete (`fb0dcee`)

---

## 1. Current position

| Field | Value |
|---|---|
| Current checkpoint | **CP-08 — Workspace and Git isolation** |
| Candidate commit | `fb0dcee` |
| Working tree | clean |
| Completed this cycle | CP-05 (handoff caller), CP-05b (startup recovery) |
| Full suite | 189 files / 1418 tests pass, 0 skipped |

## 2. Checkpoint states

| CP | Name | State |
|---|---|---|
| CP-01 | Predecessor reconciliation | **accounted** — 15/15 tabulated; P07-AC-011 BLOCKED; weight withheld |
| CP-02 | Architecture audit | **complete** (`5404960`) |
| CP-03 | Unified identity and ownership | **complete** (`7a8a704`) — verified both directions in binary |
| CP-04 | Task graph and dependency semantics | not started |
| CP-05 | Scheduling + production handoff | **complete** (`637e2f9`, `cfaa322`) |
| CP-06 | Resource-aware concurrent admission | not started (component exists) |
| CP-07 | Local parallel execution | not started (component exists) |
| CP-08 | Workspace isolation | **IN PROGRESS** — next |
| CP-09…CP-24 | — | not started |

## 3. Open defects

| ID | Severity | Description | State |
|---|---|---|---|
| P07-D-01 | P1 | CP-01 tabulated 13 of 15 | fixed |
| P07-D-02 | P1 | `tasks.json` lost update | fixed (`c9d5fd9`) |
| P07-D-03 | P1 | dual identity schemes | fixed (`7a8a704`) |
| P07-D-04 | P2 | no attempt generation | fixed (`7a8a704`) |
| P07-D-05 | P1 | `recover()` claimed re-queue it never performed | fixed (`637e2f9`) |
| P07-D-06 | P2 | unwritable state dir crashed recovery | fixed |
| P07-D-07 | P2 | absent termination was a `TypeError` not a refusal | fixed |
| P07-D-08 | P2 | continuation context written to shared `/tmp` | fixed |
| P07-D-09 | P2 | ownership liveness hardcoded `'ended'` | fixed |
| P07-D-10 | P2 | missing handoff authority reported as silence | fixed (`cfaa322`) |
| P07-D-11 | P2 | resource authority unavailability lost its reason | fixed |
| **P07-D-12** | **P1** | `mission run` liveness always `'unknown'`; a dead claim cannot be escaped, and startup recovery now surfaces such claims every run with no supported release | **OPEN** |

## 4. Requirement classification (running)

| Classification | Count | Meaning |
|---|---|---|
| PASS | — | evidenced by controlled verification through production composition |
| BLOCKED | 1 (P07-AC-011) + P07-AC-009 | implementation present; verification environment unavailable under F-02 |
| FAIL | 0 | |
| not yet assessed | 358 | |

## 5. Verification environment

| Item | State |
|---|---|
| herdr-core | available via `hc server start`; `HOME=/tmp/fakehome2` |
| AI harnesses installed | **none** — all 35 report `installed=false` |
| F-02 | binding: no installs, no provider credentials, no charges |
| Consequence | harness-backed end-to-end demonstrations must use controlled executable harnesses, not mocks |

## 6. Next executable action

Implement **CP-08 workspace isolation**: real Git worktrees, ownership attribution, refusal of
unsafe concurrent writes, preservation of user work, symlink escape refusal — exercised through the
production dispatch path, not a helper.

## 7. Archive

Latest verified cumulative archive: `eamilos-phase06-cp19-20261211-0324.bundle`
SHA-256 `95fa736acf5c87552b63dfaabd560221b554a4dacac4676ad9856ef5bd435bd1`.
New archive due at each significant boundary; retrievability limitation recorded in
`ALLOCATION-LEDGER.md` §7.
