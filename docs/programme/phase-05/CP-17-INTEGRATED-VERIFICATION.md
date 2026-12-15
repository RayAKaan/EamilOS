# CP-17 — Integrated Verification

**Weight:** 3 · **Requirements:** P05-AC-227…250 (24) · **Result:** **23/23 checks, 0 failed**
**Artifact:** `scripts/phase05-cp17-integrated-verification.mjs` · **Date:** 2026-12-10

---

## What "controlled fixture" means here — precisely

No harness is installed or authenticated under §C.1 / F-02. Every process this demonstration starts is
a **controlled fixture**: a real child process, written for this demonstration, that writes files,
reports usage, and is terminated by signal with its exit observed.

So the behaviours are genuine process behaviours — real execution (228), real workspace modification
(229), real termination (231), real replacement execution (234) — while the *harness identity* is ours,
not Claude Code's or Codex's. **`P05-AC-250`: real-harness verification was not performed, and Phase
05 claims none.** See `REAL-HARNESS-LIMITATIONS.md`.

## Results

| Req | Check | Result |
|---|---|---|
| 227 | fixtures established and labelled `controlled_process` | PASS |
| 228 | a real source process executed (pid observed, usage reported) | PASS |
| 229 | that process really modified the workspace | PASS |
| 230 | resource interruption produced a switch naming its cause | PASS |
| 231 | termination established by observed signal **and** exit | PASS |
| 231 | handoff authorised only **after** termination was established | PASS |
| 232 | partial work survived termination, visible in the capture | PASS |
| 233 | portable context generated from live state, and rendered for a target | PASS |
| 234 | a real replacement process executed and modified the workspace | PASS |
| 235 | repeated switching across two further hops | PASS |
| 236 | both mandatory constraints in the package verbatim, package verifies | PASS |
| 237 | independent final validation: **168 files / 1251 tests** green | PASS |
| 238 | native continuation confirmed the requested session identity | PASS |
| 239 | restart during waiting preserves the wait | PASS |
| 240 | restart during handoff plans completion of that handoff | PASS |
| 241 | every negative precondition refuses, each refusal named | PASS |
| 242 | counterfactual: admissible **only because** termination is established | PASS |
| 243/244/245 | Phase 02 / 03 / 04 demonstrations still pass unchanged | PASS |
| 246 | type checking completed — tsc **0** | PASS |
| 247 | build completed — **0** | PASS |
| 248 | full regression suite executed — 168 files / 1251 tests | PASS |
| 249 | installed-package verification: the built CLI reads real checkpoints | PASS |
| 250 | real-harness limitation recorded, not glossed | PASS |

### The counterfactual that matters (242)

The same handoff request, with every precondition satisfied, is **admissible**; replace one field —
termination evidence — with `unknown`, and it becomes **inadmissible**. The handoff is not passing
because the test set it up to pass; it passes because termination was established, and removing that
establishment changes the answer.

### The refusal set (241)

A single handoff request with every precondition broken returns **all seven** refusal codes at once:
`unauthorized`, `termination_not_established`, `no_suitable_checkpoint`, `workspace_not_reconciled`,
`replacement_ineligible`, `resource_policy_refused`, `no_reservation`. A system that reports only the
first failure it notices makes an operator fix them one at a time.

## Two defects found inside this demonstration

1. **A regex that could not match.** `P05-AC-237` first reported `null files, null tests` because
   vitest emits ANSI colour codes when piped, and the pattern expected plain text. The suite was green;
   the *measurement* was broken. Fixed by stripping ANSI before matching — and worth recording, because
   a broken measurement that reports "null" looks exactly like a broken suite that reports nothing.
2. **A check that read a file it was supposed to produce.** The first version of 237 read this document
   for a magic string. That is a check that passes by writing the evidence first, which is no check at
   all. It now runs the suite in a separate process and reads the real counts.

## Honest limits

- **0 real-harness verification.** Unchanged since Phase 03 and Phase 04, by constraint.
- Independent external validation: **none**.
- Remote integration: **none**.
- The replacement process received a *rendered* package as a prompt file. It did not parse it as a
  protocol, because no documented harness accepts a continuity package as structured input. That is the
  boundary CP-10's rendering layer exists to cross, and it is a rendering, not a contract.
