# Phase 06 Recovery Report — MD-007 §B.2 Reconciliation

**Date:** 2026-12-10
**Directive:** EAMILOS-MD-007 Revision 001, §B.2, §B.3, §B.6, §AK
**Requirements:** P07-AC-001 … P07-AC-015
**Author:** Phase 07 execution agent

---

## 1. What happened

The Phase 06 workspace mount failed with `ENOTCONN` during CP-19's installed-package verification.
`/home/user` became unreadable, including the repository and the archive directory. Ten minutes of
retries did not recover it. The failure was reported at the time rather than worked around.

**The mount recovered on its own** before this directive arrived. This report is the reconciliation
required by §B.2, using actual repository state — not the historical execution record, which this
directive correctly instructed me not to treat as current fact.

---

## 2. Reported state vs actual state

Every row verified in this session by command.

| Claim in the historical record | Actual | Verdict |
|---|---|---|
| Last committed checkpoint: CP-18 | `eb2b4b2` was HEAD on arrival | **CONFIRMED** |
| CP-19 changes not committed | one modified file: `packages/cli/src/commands/run.ts`, +59/−1 | **CONFIRMED** |
| CP-19 changes lost to ENOTCONN | **survived intact** | **NOT LOST** |
| Suite 183 files / 1370 tests | 183 / 1370 passed, **0 skipped** | **CONFIRMED** |
| TypeScript zero errors | `tsc --noEmit` exit 0 | **CONFIRMED** |
| CP-20 blocked on requirement texts | no requirement texts in repo or sandbox | **CONFIRMED** |
| Installed-package verification interrupted | never completed; `ENOTCONN` mid-install | **CONFIRMED — BLOCKED** |
| External archive retrievability unverified | unverified, and unverifiable from here | **CONFIRMED — see §5** |

---

## 3. Repository identity (§B.2 steps 3–7)

```
remote     origin  https://github.com/RayAKaan/EamilOS.git
branch     engineering/phase-06-herdr-terminal-integration
HEAD       e404745  (CP-19, committed during this recovery)
branches   9
```

Phase 06 ancestry, all 13 commits present and reachable:

```
e404745  CP-19  claim path wired into production, claims closed on every exit
eb2b4b2  CP-18  two ownership records reconciled into one claim with a rule
80f08c4  CP-17  duplicate-execution prevention surviving a restart
51b0b51  CP-16  named HC_SESSION socket path fix; backend-restart recovery
461c5c6  CP-15  native-resume admissibility across harnesses
67babac  CP-14  handoff triggered by a real failure, proven end-to-end
4c069c7  CP-13  multiple isolated sessions, exact cancellation
b42b34b  CP-12  production caller for the inherited continuity engine
907741d  CP-09/10/11  observation, persistence, policy
7c4358c  CP-07/08  execution through Herdr Core
43d2047  docs    Decision B provenance
ee90ad1  CP-05/06  Herdr backend in the production run path
9e516f5  CP-05/06  discovery and adapter
```

**No commit was fabricated. No history was rewritten. No branch was deleted.**

---

## 4. CP-19 recovery (§B.3)

CP-19 was **not lost**, so §B.3's reconstruction branch does not apply. Instead the diff was verified
against the specification before being committed:

| Required behaviour | Present in the surviving diff | Verified |
|---|---|---|
| Durable attempt registration | `new DurableAttemptRegistry()` composed | yes |
| Production claim acquisition | `claimMissionAttempt(...)` on the ordinary run path | yes |
| `commands/run.ts` | claim placed **before** `discoverHerdr()` and before execution | yes |
| Attempt lifecycle closure | `claimDurable.markEnded(...)` in `finally` | yes |
| Finally-block behaviour | closes on success **and** failure; leaves open on crash | yes |
| P06-D-22 | the open-claim-permanent-block defect | fixed and re-verified |
| Ownership reconciliation | `claimMissionAttempt` over both records | yes |
| Installed-package verification | — | **BLOCKED**, see §6 |

Re-verified after recovery, before commit: `tsc` 0, 183 files / 1370 tests, 0 skipped.

**Provenance note.** A reader cannot distinguish a reconstructed commit from a recovered one without
being told, so `docs/programme/phase-06/CP-19-CLAIM-WIRED-AND-RECOVERED.md` states it explicitly: the
diff was intact, nothing was reconstructed, and no recovery of lost work is claimed.

### A skip count that was not a skip count

One intermediate full-suite run reported **1339 passed / 31 skipped**. The herdr core had died with
the mount, so every live-backend test skipped itself rather than failing. Restarting the core restored
all 31 to passing (1370/1370). Recorded because **a skipped integration test is not a passing one**,
and the difference was checked rather than assumed.

---

## 5. Archive evidence (§AK, P07-AC-005, P07-AC-355…357)

| Archive | Size | Verify | Restored |
|---|---|---|---|
| `eamilos-phase06-cp06-20261210.bundle` | 2 518 632 B | **okay**, 13 refs | not restored (superseded) |
| **`eamilos-phase06-cp19-20261211-0324.bundle`** | **3 404 052 B** | **okay**, 13 refs | **yes — see below** |

The pre-existing archive **predated CP-07 through CP-19**, so it was not a recoverable head. A new
bundle was created from `--all` and verified by **actual restoration**, not by inspection:

```
$ git clone eamilos-phase06-cp19-20261211-0324.bundle /tmp/restore-test
$ git -C /tmp/restore-test rev-parse HEAD
e40474509de6e3dd3c6661cfc8f9980c2a119aa4
$ git -C /home/user/eamilos rev-parse HEAD
e40474509de6e3dd3c6661cfc8f9980c2a119aa4      # identical
```

The restored tree has **no `node_modules`**, so a restored repository cannot be tested without an
install. Restoration proves the *history* is recoverable; it does not prove the restored tree is
buildable offline.

### External retrievability — not verifiable, and not claimed

The bundle lives at `/home/user/eamilos-archive/`, which is **the same mount that failed**. Writing
there is exactly what failed. This is sandbox-local storage on the failing filesystem — **not
independent durable storage**, and it is not represented as such. §AK asks for an authorized location
independent of the failing mount; none is available to me without credentials I must not request.

---

## 6. CP-19 installed-package verification — BLOCKED (P07-AC-009)

`npm pack` succeeded (`eamilos-cli-1.9.0.tgz`, ~900 KB payload). Installation into an isolated
environment failed repeatedly with `ENOTCONN` writing to `/home/user/.npm`, immediately before the
mount dropped. **No installed entry point was ever executed.**

Classified **BLOCKED**, not passed, not founder-deferred. §AG is explicit that a missing production
implementation must not be recorded as deferred external verification, and the converse holds here: an
interrupted check is not a completed one.

Retry is scheduled for CP-23, where the toolchain is available again.

---

## 7. CP-20 and the missing requirement texts (§B.6, P07-AC-010)

Phase 06's 340 requirement texts were **declared supplied and were not** in the payload. Verified in
Phase 06 by filesystem search: no file in the repository or sandbox contains a requirement statement;
`grep -rl "P06-AC-001" docs/` returns only my own provenance files, which record the identifier and no
text.

Consequences, per §B.6, all observed:

- the provenance limitation is recorded in `docs/programme/phase-06/DIRECTIVE-PROVENANCE.md` §7;
- known identifiers and structure are preserved;
- **no requirement text was invented, paraphrased into existence, or backdated**;
- CP-20's classification table remains **BLOCKED on source** and is not populated from
  reconstruction;
- **no Phase 06 acceptance is granted**, and no withheld allocation is released;
- the capability evidence produced by CP-01…CP-19 is a **capability evidence register**, not an
  acceptance matrix, and is not described as one.

Missing texts are an administrative blocker to *formal acceptance*. Per §B.6 they do not waive any
safety or runtime prerequisite — which is why §8 is a gate, not a formality.

---

## 8. Inherited production invocation (§B.5, P07-AC-011…013)

§B.5 warns specifically against accepting a helper invocation inside an integration test as evidence of
ordinary production invocation. Audited on that basis:

| Subsystem | Production caller | Evidence level | Honest position |
|---|---|---|---|
| `RestartRecovery` / `reconcileStartup` | `commands/run.ts`, before `discoverHerdr()` | **4 — production composition** | verified in the built binary against real on-disk checkpoints |
| `DurableAttemptRegistry` + `claimMissionAttempt` | `commands/run.ts`, before execution | **4** | wired, but **inert** — see §9 |
| `HandoffCoordinator` / `composeHandoff` | **none** | **3 — integrated controlled** | trigger exists, called only from tests |
| `NativeSessionContinuation` | **none** | **2 — component verified** | `NOT_WIRED`; admissibility wired via CLI, resume is not |
| Continuity presentation | **none** | **1 — implemented** | no TUI surface |

### The substituted-dependency problem §B.5 predicted

The audit found exactly the pattern §B.5 warns about, in Phase 06's own work:

- **CP-12's** admissible-path handoff test asserted `admissibility.admissible === true` and returned
  **one line before** `coordinateHandoff` ran. The dependencies it passed were `{} as never`. The test
  was green and the coordinator never executed. Found and fixed during CP-14 (**P06-D-16**).
- **CP-14's** handoff used a **manually constructed** checkpoint verifier and **manually supplied**
  reservation/eligibility records, and launched the replacement itself rather than through a production
  handoff call. That is legitimate **component-level** evidence for the coordinator's rules.
  It is **not** evidence that the product performs a handoff.
- **CP-13's** first counterfactual searched for a label the terminals never carried, so it found
  nothing because it was **broken**, not because nothing existed (**P06-D-18**). Fixed and re-verified
  by also finding the source's own label.

**Corrected classification:** handoff and native continuation are **not** production-wired. Phase 06's
CP-12/14/15 evidence is Level 3 at best. That correction is recorded here rather than left implicit.

---

## 9. The stable-identity defect (§B.4, P07-AC-007)

Measured, not inferred: two consecutive `eamilos run` invocations in one directory created projects
`tLEQ5E-…` and `rlfHYFc-…`. The durable ownership guard is keyed on project id, so **every invocation
claims a different mission and the guard can never refuse**.

A durable guard that cannot refuse is the `NOT_WIRED` disease wearing a commit. §B.4 requires this
corrected before Phase 07 dispatch work, and §B.7 lists stable ownership identity among the conditions
for proceeding. It is addressed in CP-01 §B, and until it is demonstrated, **no Phase 07 scheduling
implementation begins**.

---

## 10. Condition gate (§B.7, P07-AC-015)

| Condition | State | Basis |
|---|---|---|
| Recoverable repository baseline | **MET** | HEAD `e404745`, archive restored-verified |
| Authoritative execution runtime identified | **MET** | `AuthoritativeExecutionRuntime` |
| Stable ownership identity | **NOT MET** | §9 — defect open |
| Durable attempt registration | **MET** | `DurableAttemptRegistry`, 9 tests |
| Actual termination semantics | **MET** | CP-16 probe; `ended` vs `unknown` distinguished |
| Workspace ownership enforcement | **NOT MET** | Git worktree isolation is Phase 07 CP-08 work |
| Resource authorization | **MET** | `ResourceAuthority` + gate (Phase 04/05) |
| Resource reservation handling | **PARTIAL** | admission tested; atomic shared-pool admission is CP-06 |
| Startup recovery | **MET** | production path, verified in built binary |
| Controlled execution through terminal backend | **MET** | Herdr Core 0.1.23, real processes |
| Independent completion verification | **NOT MET** | no independent acceptance authority yet |

**Four of eleven unmet or partial.** Scheduler implementation does not start until the identity defect
is closed. That is the gate working, not an inconvenience.

---

## 11. Allocation ledger (P07-AC-014, §AM)

Phase 06: planned **51.00** · earned **43.00** · founder-accepted **0.00** · withheld **51.00**.
Phase 05: planned 27 · earned 27 · founder-accepted 13 · withheld 14 (Decision D).

No allocation was released, rounded, or retrospectively re-weighted during this recovery. A committed
checkpoint is not an accepted one, and this report does not treat it as either.
