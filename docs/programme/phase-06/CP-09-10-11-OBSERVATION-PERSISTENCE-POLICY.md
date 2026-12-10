# CP-09, CP-10, CP-11 — Native Observation, Persistence, and Resource Policy

**Date:** 2026-12-10 · **Weights:** 7 + 5 + 6 · **§AE:** 137–156 (input/steering), 157–170
(attach/detach), 171–186 (runtime/resource)
**Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. CP-09 — observation classification, enforced in the type

The directive requires these kept apart. The contract enforces the separation structurally:

| Source | Representation | Cannot be mistaken for |
|---|---|---|
| Native upstream observation | `NativeStatusObservation{kind:'reported', advisory:true}` | verification — `advisory` is a literal `true` |
| Controlled protocol event | same shape, provenance in `title`/`app` | real harness evidence — nothing infers a harness |
| Raw terminal output | `readScreen()` → `{text, complete, how, why}` | native state — separately typed |
| Process observation | `termination`, `state`, `pid`, `foreground` | completion — `ended` ≠ successful |
| Engineering verification | independent file read | anything the program said |

**Tests (10, live against a real core):**
- a controlled 7501 event is `reported` **and** `advisory: true`;
- `done` leaves `termination.kind === 'running'` and there is no `completed` field to reach for;
- a blocked terminal carries `kindOf: 'permission'` and the message;
- **text that looks like a status is not a status**: an `sh` printing `state=working progress=99` to the
  screen yields `nativeStatus.kind === 'none'`. Screen scraping cannot manufacture an observation.

### Two findings, both correcting *my* assumptions

**P06-D-11 — a malformed field discards the entire 7501 report.** Verified by three-way probe:

| Report | Recorded? |
|---|---|
| `state=working` | ✅ recorded |
| `state=working:title=Busy` (plain text) | **❌ nothing recorded** |
| `state=working:title=QnVzeQ==` (base64) | ✅ recorded, title `Busy` |

A plain-text `title` does not merely lose the title — the core rejects the whole record. The program
believes it reported; the core holds nothing. `HerdrTerminalBackend` always base64-encodes.

**P06-D-12 — `interrupt` is not universally non-fatal.** I had written a test asserting the process
survives. Against a plain program `interrupt` delivers SIGINT and the process **dies**
(`state: finished, signal: 2`). The upstream manual's "stop its current turn, not the process"
describes a SIGINT-trapping agent — the good case, not the general one. The test now asserts what is
**observed** and refuses to convert an interrupt into a clean exit. An invented guarantee was
withdrawn.

---

## 2. CP-10 — the five kinds of persistence, kept distinct

The directive requires these not be represented as equivalent:

| # | What | Verified position |
|---|---|---|
| 1 | EamilOS interface detachment | client-side; no process effect |
| 2 | EamilOS process restart | **processes survive** — they belong to `hc`, not to us (§J.4 work) |
| 3 | Herdr core restart | `--keep` + OSC 7577 resume restores *programs that advertise a resume command*; otherwise a fresh shell |
| 4 | OS restart | **NOT EXERCISED** — no init system in this sandbox (Decision C) |
| 5 | Harness-native conversation restoration | a property of the *harness*, not of Herdr Core |

**CP-10's central claim, tested:** re-reading a live session three times yields **the same pid**.
Reattachment cannot start a second process, because reading is not starting and the runtime has no
reuse-a-terminal launch path.

**Discovery without names:** `listOwned({label})` finds EamilOS terminals by label, never by name —
so it cannot wander into the operator's other work, and a name collision cannot misdirect it.

---

## 3. CP-11 — policy gates the launch, proven by counterfactual pair

The ordering is what delivers the guarantee, and it was verified on disk rather than assumed:
`routeThroughResourceAuthority()` runs **before** any adapter is created, and adapter creation is what
reaches the runtime. **A refusal therefore happens before a terminal exists.**

Tested as a pair, because either half alone proves nothing:

| Session | Policy | Outcome |
|---|---|---|
| Goal A | gate refuses (`no free capacity: all harnesses metered`) | `success:false`, **`runtime.history()` empty — no terminal was created**, no file written |
| Goal B | identical composition, gate permits | terminal on `herdr`, real file written |

The empty history in the first case is the load-bearing assertion: it proves automatic terminal
creation did not become an unauthorised execution path.

**Not claimed yet:** shared-pool exhaustion across *switching harnesses* (§9's second requirement)
needs a multi-harness pool fixture and is carried into CP-13, which is where multi-session
coordination lands. Recording the gap rather than implying coverage.

---

## 4. Defects

| ID | Severity | Status |
|---|---|---|
| P06-D-11 | P2 | Fixed — all 7501 fields base64-encoded; a malformed field silently voids the record |
| P06-D-12 | P3 | Corrected assumption — interrupt may terminate a plain program; reported as observed |

---

## 5. Suite

```
tsc --noEmit   0 errors
Observation.test.ts        10 passed (live)
ResourceGateIntegration     3 passed (live)
```
