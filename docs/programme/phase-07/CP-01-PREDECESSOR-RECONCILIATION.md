# CP-01 — Predecessor Recovery, Identity Repair, and the §B.7 Gate

**Date:** 2026-12-10 · **Weight:** 7 · **Branch:** `engineering/phase-07-parallel-distributed-execution`
**Requirements:** P07-AC-001 … P07-AC-015

---

## 1. Outcome

| Requirement | State | Basis |
|---|---|---|
| P07-AC-001 repository identity recorded | **PASS** | §2 |
| P07-AC-002 Phase 06 commits identified and preserved | **PASS** | §2 — 13 commits, ancestry intact |
| P07-AC-003 uncommitted changes preserved | **PASS** | §3 — CP-19 diff survived and was committed |
| P07-AC-004 lost work recorded without fabricated recovery | **PASS** | §3 — nothing was lost; nothing reconstructed |
| P07-AC-005 cumulative archives verified and restored | **PASS** | new bundle `eamilos-phase06-cp19-20261211-0324.bundle`, restored and HEAD-matched |
| P07-AC-006 CP-19 ownership changes recovered | **PASS** | `e404745` |
| P07-AC-007 repeated invocation cannot bypass ownership | **PASS** | `6736814` — verified in the built binary |
| P07-AC-008 lifecycle closure reflects actual outcome | **PASS** | CP-19 `markEnded` in `finally`; crash deliberately leaves it open |
| P07-AC-009 Phase 06 installed-package verification | **BLOCKED** | interrupted by `ENOTCONN`; retry scheduled CP-23 |
| P07-AC-010 Phase 06 requirement provenance reconciled | **PASS** | no text invented; blocker preserved |
| P07-AC-011 inherited production handoff invocation | **NOT MET** | `composeHandoff` has no production caller |
| P07-AC-012 inherited startup recovery invocation | **PASS** | `reconcileStartup` on the ordinary `run` path |
| P07-AC-013 native restoration limitations reconciled | **PASS** | decided-only; documented as such |
| P07-AC-014 allocation ledgers separate | **PASS** | §6 |
| P07-AC-015 predecessor conditions verified before dispatch | **PASS** | §5 — four unmet, gate holds |

**11 PASS · 1 BLOCKED · 1 NOT MET · 0 FAIL.**

Two are not pass, and neither is dressed up.

---

## 2. Repository state (P07-AC-001, -002)

```
remote  origin  https://github.com/RayAKaan/EamilOS.git
Phase 06 branch  engineering/phase-06-herdr-terminal-integration  → 62e0c62   (preserved, unmodified)
Phase 07 branch  engineering/phase-07-parallel-distributed-execution  → branched FROM it
```

Phase 06 ancestry, all thirteen commits reachable: `e404745`, `eb2b4b2`, `80f08c4`, `51b0b51`,
`461c5c6`, `67babac`, `4c069c7`, `b42b34b`, `907741d`, `7c4358c`, `43d2047`, `ee90ad1`, `9e516f5`.

No commit was fabricated. No history was rewritten. No branch deleted.

---

## 3. The near-miss (P07-AC-003, -004)

CP-19's changes were written, `tsc`-clean, suite-green and **uncommitted** when the mount failed. On
recovery the diff was intact (`run.ts`, +59/−1) and re-verified green before commit. **Nothing was
lost, so nothing is claimed as recovered.** This is stated because a clean commit gives a reader no way
to tell recovery from reconstruction.

### The skip that was not a skip

An intermediate full-suite run reported **1339 passed / 31 skipped**. The herdr core had died with the
mount, so 31 live-backend tests skipped themselves. Restarting the core restored them: **1370/1370**.
A skipped integration test is not a passing one, and this was checked rather than assumed — §AL
requires exactly that distinction.

---

## 4. The identity repair (P07-AC-007)

The defect: `eamilos run` minted a fresh project id per invocation (`tLEQ5E-…` then `rlfHYFc-…`). The
durable claim is keyed on mission id, so **every invocation claimed a different mission and the guard
could never refuse** — a safety mechanism that was correct, wired, tested and inert.

`MissionIdentity` derives identity from **(workspace root, normalized objective)**. §B.4 forbids either
alone: directory alone merges unrelated objectives in one repo; prompt text alone lets a rephrase mint
a new mission and bypass ownership. Normalization is case and whitespace only — stemming or stop-word
folding would collide genuinely different objectives.

Verified in **the built binary**, same workspace and objective, `/tmp/idtest`:

| Step | Observed |
|---|---|
| run 1 | `Mission identity: m-848d09d97e89dda5 (new_mission; revision 1)` |
| run 2 | `Mission identity: m-848d09d97e89dda5 (continue_existing; invocation 2)` |
| run 1 closed its claim | run 2 proceeded — **correct**, a closed claim is not a conflict |
| simulated crash left claims open | `This mission cannot start a new attempt: … Refusal: ownership_unknown`, **exit code 1** |

The last row is the acceptance test for §B.4: before this fix that refusal was **unreachable in
production**, and the test suite could not have shown it, because the guard was correct and its key was
not.

A corrupt identity index **refuses** rather than minting over it — minting would silently bypass
ownership for every mission already recorded there.

**Open, and recorded as open:** `eamilos mission run` still mints `mission_<uuid>`. Two production
identity schemes now exist, unified in CP-03.

---

## 5. The §B.7 gate — four conditions unmet

§B.7 lists eleven conditions and says implementation proceeds "only after" they are established. Taken
literally:

| # | Condition | State | Why |
|---|---|---|---|
| 1 | Recoverable repository baseline | **MET** | HEAD recorded, archive restored-verified |
| 2 | Authoritative execution runtime identified | **MET** | `AuthoritativeExecutionRuntime` |
| 3 | Stable ownership identity | **MET (this CP)** | was the blocking defect |
| 4 | Durable attempt registration | **MET** | `DurableAttemptRegistry`, 9 tests |
| 5 | Actual termination semantics | **MET** | CP-16; `ended` vs `unknown` distinguished |
| 6 | Workspace ownership enforcement | **NOT MET** | Git worktree isolation is CP-08 |
| 7 | Resource authorization | **MET** | `ResourceAuthority` + gate |
| 8 | Resource reservation handling | **PARTIAL** | admission tested; atomic shared-pool is CP-06 |
| 9 | Startup recovery | **MET** | `reconcileStartup` on the ordinary path |
| 10 | Controlled execution via terminal backend | **MET** | herdr-core 0.1.23, real pids |
| 11 | Independent completion verification | **NOT MET** | no independent acceptance authority |

**Seven MET, one PARTIAL, three NOT MET.**

### How the gate is applied

- Conditions 1–5, 7, 9, 10 hold, so **scheduler work (CP-04/CP-05) may begin**.
- Condition 6 (workspace ownership) gates **CP-07 local parallel execution**: dispatching two writers
  before isolation exists is the exact unsafe concurrency §J.2 forbids. Order: CP-08 before CP-07.
- Condition 8 gates **CP-06**: shared-pool atomicity must be established before concurrent admission
  is claimed.
- Condition 11 gates any **completion** claim (CP-17, CP-22): no mission may be declared complete
  without an independent verification authority.

This is the gate working. It reorders work and blocks claims; it does not stop the programme.

---

## 6. Allocation ledger (P07-AC-014, §AM)

| Phase | Planned | Earned | Founder-accepted | Withheld |
|---|---|---|---|---|
| 03 | 12 | 9 | 9 | 3 (carried, unresolved) |
| 04 | 12 | 12 | 12 | 0 |
| 05 | 27 | 27 | 13 | 14 (Decision D) |
| 06 | 51 | 43 | **0** | 51 (not self-released) |
| **07** | **9** | **in progress** | **0** | **9** |

CP-01 is weight **7 of 100** within Phase 07's internal checkpoint scale. That is a *programme planning
figure*, not product readiness (§AM.12). No allocation is released by this document; §D.5 and §AM both
forbid self-granting.

---

## 7. Residual defects carried into Phase 07

| ID | Severity | State |
|---|---|---|
| `tasks.json` has no file lock — two concurrent CLIs can interleave | **P1** | **open**, sharpest correctness gap in the ownership path |
| `eamilos mission run` identity still `mission_<uuid>` | P1 | **open**, CP-03 |
| `HandoffCoordinator` has no production caller | P1 | **open**, P07-AC-011 |
| `NativeSessionContinuation` decision-only | P2 | **open**, blocked on F-02 |
| herdr socket auth unproven | P2 | **open**, CP-20 |
| Phase 06 CP-20 requirement texts absent | — | **BLOCKED**, administrative |
| Phase 06 installed-package verification | — | **BLOCKED**, retry CP-23 |

The file-lock gap is the one that could make a Phase 07 claim false, so it is scheduled before CP-06's
atomic admission rather than after.
