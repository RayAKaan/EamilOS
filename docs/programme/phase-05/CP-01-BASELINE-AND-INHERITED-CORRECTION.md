# CP-01 — Baseline and Inherited P1 Correction

**Checkpoint:** CP-01 (weight 7 of 100) · **Requirements:** P05-AC-001…015 · **Date:** 2026-12-10
**Directive:** EAMILOS-MD-005 §Y.1, §B.3, §F · **Founder Decision:** FD-004 items 2, 3, 4, 5, 6, 7, 9, 10

---

## 1. Result in one paragraph

The baseline reproduced exactly. **P04-D-02 was reproduced, diagnosed, repaired and counterfactually
verified**, and the diagnosis found the defect was larger than recorded: the resource authority was not
bypassed by the TUI alone — **no shipped execution path in the product ever constructed a router at
all**, so the CLI and mission paths were equally ungated and Phase 04's rules governed a router that
no user execution reached. The authority is now composed from disk in one place and passed through the
TUI, CLI and mission dispatch paths. Two of the fifteen requirements remain open: `P05-AC-013` and
`P05-AC-014` cannot be marked PASS because Phase 04's matrix rows are FAIL by definition and the
repair's evidence is recorded here instead.

## 2. Baseline reproduction (§F.4) — all figures matched before any edit

| Gate | Expected (Phase 04 close) | Reproduced |
|---|---|---|
| `tsc --noEmit` | 0 | **0** |
| `npm run build` | 0 | **0** |
| Tests | 153 files / 1047 | **153 / 1047** |
| Phase 04 demonstration | 79 / 79 | **79 / 79** |
| Phase 03 demonstration | 37 / 37 | **37 / 37** |
| Phase 02 demonstration | 33 / 33 | **33 / 33** |
| `npm audit --omit=dev --audit-level=high` | 0 | **0** |

No figure was adjusted to match. The baseline was reproduced at commit `5786e39`.

## 3. P04-D-02 reproduction — before the repair, with the recorded method

Two tests were written **first** and run against unfixed code. Both failed:

```
expected [ 'harness-paid', undefined ] to deeply equal []
expected [ 'harness-paid', undefined ] to include 'harness-free'
```

Read what that means. Under a `Free Only` policy whose only free resource was exhausted, the TUI path
constructed an adapter for **`harness-paid`** — a metered harness — and then constructed a second one
with an **`undefined` id**. The bypass did not merely fail to consult the policy; it selected the
resource the policy exists to forbid, and it did so twice.

The recorded defect said "does not route through the resource authority". That was accurate and too
narrow. See §4.

## 4. Diagnosis — the defect was product-wide, not TUI-specific

A search for every construction of the routing authority in shipped code:

```
grep -rn "new ResourceGate" src --include=*.ts | grep -v "\.test\."     → no matches
grep -rn "ResourceRouter(" src --include=*.ts | grep -v "\.test\."      → no matches
```

Every `new ResourceRouter(...)` in the repository was in a test file or
`scripts/phase04-demonstration.mjs`. `ResourceGate` was constructed **only** in tests.

The consequence is the part worth stating plainly: `ResourceGate`'s documented behaviour — "no router
configured → behave exactly as Phase 03" — was not a compatibility branch for old callers. It was the
**only** branch the product had ever executed. Phase 04's 79-check demonstration, 12 counterfactual
tests and 98/100 assessment were true of a router that no user's execution touched.

This is why `P04-AC-018`/`-151` failed, and it is why repairing the TUI alone would have been
insufficient: it would have gated one of three ungated doors and closed the finding.

## 5. Repair

### 5.1 One composition root, not three

`packages/cli/src/core/resources/ResourceAuthority.ts` — `loadResourceAuthority()` builds the registry,
observation store, controls, router and gate from `.eamilos/`. It is the only place a production
router is constructed.

It refuses to fabricate anything:

| Absent / invalid | Behaviour |
|---|---|
| No `resource-registry.json` | No authority; a reason naming the path and what it is for |
| Registry is not JSON | No authority; the parse error |
| Registry rejected by validation | No authority; the validation summary |
| State file fails validation | No authority — never routing on untrusted state |
| Authentication not probed | Refuses every resource (§7) |

### 5.2 Every entry point now passes through it

| Path | Change |
|---|---|
| **TUI** | `tui/app.ts` loads the authority per session and passes the gate into `runSession` → `SessionOrchestrator`. If it cannot be loaded, the reason is logged **where the user sees it**. |
| **CLI** | `commands/run.ts` does the same, printing the reason when routing is inactive. |
| **Mission** | `MissionTaskDispatcher` / `MissionRuntimeDriver` accept and forward `resourceGate` to `HarnessScheduler`. |

### 5.3 The enforcement is one choke point, not a guard per executor

`SessionOrchestrator.routeThroughResourceAuthority()` runs **before planning and routing**, and its
answer replaces both. Four escape hatches were closed rather than guarded:

| Escape hatch | Before | After |
|---|---|---|
| `createBestAdapter` when no id was chosen | registry picks anything | `null` when routed — the gate decides |
| Fallback list widened with *every* available agent | unpermitted harnesses appended | `[]` when routed |
| Swarm fan-out to first three available | beyond the permit | `[]` when routed |
| Empty `SessionResult` on refusal | silent stop | `success: false` carrying the gate's own reason |

Routing **before** `routeTask` matters: consulting the gate after the ranking was already computed is
how a refusal turns into a fall-through.

## 6. Counterfactual verification (§V.9, FD-004 item 5)

`TuiResourceRouting.counterfactual.test.ts` reinstates the pre-repair resolver as a **parallel naive
implementation** (never a mutation of the module under test) and drives both through the same real
`ResourceGate`:

| Check | Repaired | Bypassed | Proves |
|---|---|---|---|
| CF-1 Free Only | `harness-free` | `harness-paid` | the bypass dispatches metered work the policy refused |
| CF-2 No policy configured | `null` (refuse) | `harness-free` | default-deny is real, not stylistic |
| CF-3 Unbound harness | `null` | `harness-unbound` | unknown billing is not permission |

If these ever agree, the repaired path has stopped being repaired. The tests fail when the property
fails — which is the only thing that makes a passing test evidence.

## 7. A defect the repair found: a composition root that could only refuse

First run of the composition root: **every resource refused for `permission`**. `permissionFor`
defaults to `not_authorised` when the control surface is empty, which is correct for an unfilled *user
control* — but the registry is not an empty control. Every binding carries an explicit
`authorised: true|false` written by whoever configured the deployment.

Leaving it empty produced a product that was safe and useless: policy correct, allowances correct,
every resource still refused. **A product that only ever refuses is indistinguishable from one that is
broken**, and it teaches users to disable the check. Controls now derive `enabledHarnesses` and
`authorisedAccounts` from the registry's own `authorised` statements; a binding marked
`authorised: false` stays refused.

**Authentication was left un-invented.** After that fix, every resource was refused for
`authentication: not probed`. The correct repair was **not** to assume authentication: EAMILOS is not
permitted to authenticate (F-02), and §C.4 forbids infrastructure granting permission on its own.
`loadResourceAuthority` therefore accepts an `axes` callback — facts from a completed probe or a
controlled fixture — and refuses everything when the caller supplies nothing. Recorded as
**P05-D-01**: *on a fresh installation the first run refuses every resource until a probe exists.*
That is correct behaviour with a poor first-run message, and it is a usability gap, not a safety one.

## 8. Verification through the installed package (§AD)

`scripts/phase05-cp01-demonstration.mjs` — **24 / 24**, every import from `dist/`, real `.eamilos/`
directory on disk, one real child process. Grouped against FD-004 item 5:

| Group | Checks | What it establishes |
|---|---|---|
| A | 3 | The defect is reproducible from the built package, and repaired ≠ bypassed |
| B | 4 | Free Only cannot be bypassed; the refusal **names exhaustion** |
| C | 3 | Metered resources are never authorised implicitly |
| D | 2 | Ineligible and unauthorised harnesses are not selectable |
| E | 3 | No unauthorised fallback, including default-deny with no policy |
| F | 7 | The shipped composition root builds from disk; a corrupt registry refuses |
| G | 2 | A permitted decision is followed by a **real child process** (`pid` reported); a refusal launches none |

`G` is the check FD-004 item 5 actually asks for: not "a function returned null" but "no process
existed".

The built CLI was also exercised by hand: `resources status` with no state, `resources set free_only`,
and `resources status` again, in a temporary directory.

## 9. Gates after the repair

| Gate | Before | After |
|---|---|---|
| `tsc --noEmit` | 0 | **0** |
| `npm run build` | 0 | **0** |
| Tests | 153 files / 1047 | **155 files / 1052** |
| Phase 04 demonstration | 79 / 79 | **79 / 79** (re-run) |
| Phase 03 demonstration | 37 / 37 | **37 / 37** (re-run) |
| Phase 02 demonstration | 33 / 33 | **33 / 33** (re-run) |
| CP-01 demonstration | — | **24 / 24** |
| Counterfactual tests | 12 | **15** |
| Audit | 0 | **0** |

The inherited suite was **not modified**. Every one of the 1047 inherited tests still passes unchanged,
which is what gives CP-01's "one authority, preserved Phase 03 behaviour when unrouted" claim any
weight.

## 10. Three fixture errors, recorded because they are instructive

Each was a real mistake in my own demonstration harness, found by the harness failing:

1. **Key format.** I joined resource-key parts with `::`; the product uses `|`. Fixed by calling
   `resourceKeyString()` instead of retyping the format.
2. **Evidence strength.** A fixture claiming `free` with evidence the policy does not consider
   authoritative is correctly refused. The refusal looked like a routing bug; it was the policy working.
3. **No declared quota.** The router reads observations from the account's first declared quota unit.
   An account with no quota has no bucket to observe, so no observation could ever be found.

In all three cases the fix was to the fixture. **None was fixed by weakening an assertion.**

## 11. Requirements

| Req | Text (abbreviated) | Status |
|---|---|---|
| 001 Repository identity verified | PASS |
| 002 Correct Phase 04 baseline selected | PASS — `386243c` |
| 003 Qualified Phase 04 acceptance recorded | PASS — `FOUNDER-DECISION-004.md` |
| 004 Complete Phase 05 directive preserved | PASS — 263/263, before implementation |
| 005 Prospective execution plan established | PASS — `EXECUTION-PLAN.md` |
| 006 Previous branches and ancestry preserved | PASS — 4/4 ancestors, `main` untouched |
| 007 Applicable baseline checks reproduced | PASS — §2 |
| 008 Inherited implementation gaps reconciled | PASS — `BASELINE-AND-INHERITED-WORK.md` §3 |
| 009 P04-D-02 reproduced | PASS — §3, failing tests first |
| **010** TUI resource-routing bypass repaired | **PASS** — §5, §6, §8 |
| **011** TUI Free Only enforcement verified | **PASS** — demo B1–B4 |
| **012** TUI unauthorized fallback prevented | **PASS** — demo E1–E3, counterfactual CF-2 |
| **013** P04-AC-018 reverified | **PASS** (FD-005 items 2–3) — Phase 04 row reconciled to PASS on evidence; historical FAIL preserved in the row |
| **014** P04-AC-151 reverified | **PASS** (FD-005 items 2–3) — as 013 |
| 015 Inherited allocation reconciliation recorded | PASS — 0.18 pp reconciled, excluded from Phase 05's 8 % (D-05-02) |

**CP-01 weighted self-assessment: 7.0 of 7** (FD-005 item 6, recorded 2026-12-10).

The 6.0 recorded before FD-005 withheld 1.0 for `P05-AC-013`/`-014`: the behaviour was repaired and
demonstrated, but the requirement asks for *reverification* of a Phase 04 row that only the founder
could change, and claiming PASS would have been engineering granting itself the founder's authority.
FD-005 supplied that authority and required the evidence to satisfy the complete original texts before
any status changed. It did — after one further gap was found and closed; see §14.

## 12. Defects

| ID | Severity | Defect | State |
|---|---|---|---|
| **P04-D-02** | P1 | TUI execution bypassed the resource authority | **REPAIRED** — verified by failing tests, repair, counterfactuals, installed-package demo. Allocation release is the founder's to make |
| **P05-D-01** | P3 | On a fresh installation every resource is refused until a probe supplies authentication; correct, but the first-run message does not explain the fix | **OPEN** — carried to CP-14 (interface) |
| P05-D-02 | P3 | `P05-AC-013`/`-014` are worded as reverification of another phase's rows, which engineering cannot perform | **OPEN** — for founder resolution in the acceptance record |

## 14. A fifth boundary, found by re-reading the decision against the code

FD-004 item 4 names five boundaries: **policy, eligibility, ranking, reservation and execution**. The
first version of CP-01 applied four. Comparing the decision text to the code — rather than to my own
summary of the code — showed the session path never called `router.reserve()` at all.

Reservation is not decoration. Without it, two sessions routed to the same resource within the same
instant are both told the last unallocated unit is theirs, and the allowance is oversubscribed by
exactly the number of concurrent starts. Fixed by reserving **before** the adapter is constructed, and
released in `finally` whether the run succeeds, fails or is cancelled (V.11).

Three behaviours, each tested:

| Case | Behaviour | Why |
|---|---|---|
| Capacity declared, available | Reserve, then dispatch | The boundary FD-004 item 4 names |
| Capacity declared, insufficient | Refuse before any adapter exists | Oversubscription prevented at the only point it can be |
| **No capacity declared** | Run **unreserved**, emit `resource.unreserved` | "We do not know the capacity" is not "no capacity". Inventing one would let the ledger claim to protect an allowance it never read |

### What this says about the review that missed it

The gap survived because I checked my implementation against my own plan instead of against the
founder's decision text. The decision listed five nouns; my plan listed four; the four agreed with each
other and neither was checked against the fifth. `P05-AC-018` and `P05-AC-019` (inventory existing
recovery paths) are the same failure mode waiting to happen in CP-02, and CP-02 will enumerate against
the requirement text rather than against a plan.

## 13. What CP-01 did not do

No substantive continuity work. No engineering-state store, no memory, no checkpoints, no handoff, no
recovery. CP-02 has not begun. That ordering is FD-004 item 2, and it is the reason this checkpoint
came first.
