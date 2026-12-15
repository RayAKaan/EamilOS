# Phase 01 — Execution Plan

**Directive:** EAMILOS-MD-001.
**Status: retrospective.** This plan was written **after** the work, from the commit history and the
defect register. It is not a plan that was drafted first and then followed.

That is stated up front because it changes what the document is evidence for. A plan written in
advance proves intent; this one records **what actually happened**, including the three occasions on
which the intended approach was wrong. Those are more useful to Phase 02 than a clean-looking plan
would be.

---

## 1. The sequencing rule that governed the phase

Phase 01's checkpoints are not independent. Each one's evidence depends on the previous one being
sound, so the order was not optional:

```
CP-01 baseline ──▶ CP-02 install ──▶ CP-03 build/package ──▶ CP-04 config
                                                                │
                                                                ▼
                                              CP-05 startup ──▶ CP-06 discovery
                                                                │
                                                                ▼
                                                   CP-07 real execution (DEFERRED)
                                                                │
                                                                ▼
                                              CP-08 workspace ──▶ CP-09 lifecycle
                                                                │
                                                                ▼
                                        CP-10 regression ──▶ CP-11 docs ──▶ CP-12 acceptance
```

The practical consequence: **nothing downstream could be tested until `npm ci` worked**. DEF-001 was
therefore not "one of the defects" — it was the gate on the entire phase, which is why it was the first
thing fixed and why it was classified P0.

## 2. Plan as executed

| Step | Intent | What actually happened |
|---|---|---|
| 1 | Reproduce baseline failures before changing anything | Reproduced `npm ci`, `doctor`, `validate` failures and the CVE audit. Correct. |
| 2 | Isolate work on a branch | `engineering/phase-01-functional-foundation` from `0f1519a`; `main` never touched |
| 3 | CP-02: fix clean install | DEF-001. Root-caused to two upstream faults + a wrong dependency class. `opencode-ai` → `optionalDependencies` |
| 4 | CP-03: verify build and package | `tsc`, build, `npm pack`, install outside tree |
| 5 | CP-04/05: config and startup | DEF-002 (ESM `require` trap), DEF-003 (`validate` always 0) |
| 6 | CP-06: harness discovery | **Became the hardest step.** DEF-005, and two failed attempts at a regression test |
| 7 | CP-07: real execution | **Deferred by founder (F-02)** — no harness, no authorised account, mocks forbidden |
| 8 | CP-08: workspace safety | DEF-012 found by asking "does the validator handle symlinks?" — it did not |
| 9 | CP-09: lifecycle | DEF-013 found by asking "what happens when a harness refuses to die?" |
| 10 | CP-10: regression and isolation | DEF-011; state root made injectable |
| 11 | CP-11: readiness docs | DEF-014 (CI gate `\|\| true`); 13 documents |
| 12 | CP-12: acceptance | `ACCEPTANCE.md`, submitted not self-accepted |

## 3. Where the plan was wrong

Recorded because each one produced a defect that review had missed.

### 3.1 CP-07 assumed a harness would be available

The plan treated CP-07 as a step to be executed. It could not be: no harness binary exists in this
environment, the founder's installs are unreachable, and no account was authorised. The plan should
have established harness availability **before** committing to a 15 % checkpoint.

**Resolved by the founder** (F-02): deferred to real-environment validation after Phase 12. Phase 01
proceeded and reports CP-07 as `DEFERRED`, never as passed.

### 3.2 The first two DEF-005 tests measured the wrong thing

The assumption was that a hang means a slow promise. It did not: the promise settled inside its 3 s
bound, and the process then failed to **exit**, because a surviving grandchild held the inherited stdio
pipes open.

Both tests passed against the broken code. Both were **deleted**, not weakened, and replaced with a
test that runs a real process and requires it to exit.

**Rule derived and applied to the rest of the phase:** assert on observable OS state (process alive?
file changed? exit status?) rather than on our own internal bookkeeping.

### 3.3 The first DEF-011 "fix" looked green and was not

Pointing the test runner at a temp state root made the suite pass and removed the leaked directory. It
was green because the stores that hardcoded `process.cwd()` had not been touched — the ones that were
redirected were the ones that already worked.

A guard test that asserts *the run leaves nothing in the checkout* failed and exposed it. The guard,
not the green suite, is what closed the defect.

### 3.4 The first `ws` advisory fix was reverted

Adding `ws` to the root `package.json` deduped the lockfile but changed EamilOS's own dependency
surface to address a transitive dev-tool advisory. Cosmetic fix, real cost. Reverted, and the remaining
advisories recorded as **open** rather than quietly reduced.

## 4. Standing verification discipline

Every closed defect was verified the same way, and this is the part most worth carrying forward:

1. **Reproduce** the defect on the installed product or a real process — not by reading code.
2. Write the regression test.
3. **Run it against the pre-repair code** (`git stash`) and confirm it **fails**.
4. Restore the fix, confirm it passes.
5. Re-run the full suite serially.
6. Re-verify through the **packed, installed** package.

Counterfactual results are recorded per defect in `DEFECT-REGISTER.md`. Three tests that could not fail
were found this way; one "green" fix was caught by a guard rather than by the suite.

## 5. What the plan did not include, and why

| Not done | Reason |
|---|---|
| Merging the two agent registries | Requires demonstrated parity; MD-001 forbids retiring an execution path in Phase 01 |
| Removing the `npx --no-install` fallbacks | Suspected of causing the CP-06 hang; **exonerated**. Still not removed |
| Auditing the other 4 process-spawn sites | Out of Phase 01 scope; recorded as a Phase 02 item |
| Independent verification wired to the verdict | A design change, not a repair — `core/verification/` scaffold recorded, not adopted |
| Choosing a default state location | State-ownership decision, Phase 02 |
| Breaking-major dependency upgrades (`simple-git` 4, `zod` 4) | Would risk the very paths Phase 01 exists to prove working |
| A true fresh-machine test | No second platform or clean host available |

## 6. Remaining work in this phase

| Item | Owner |
|---|---|
| **Phase 01 acceptance decision** | **Founder** — `ACCEPTANCE.md` §Y.7 |
| Per-ID reconciliation of `P01-AC-001…075` | Requires the directive text, which is not in this workspace |
| CP-07 real-environment validation | Founder, after Phase 12 (F-02) |
