# CP-15 · CP-16 — Security and Integrity, Performance

**Weights:** 3 · 2 · **Requirements:** P05-AC-206…217 · 218…226 · **Date:** 2026-12-10

---

## CP-15 — security and integrity

### Every check is adversarial

Each test attempts the attack the requirement names. A security requirement demonstrated by reading the
code is one nobody has tested.

### Two defects the adversarial tests found

**1. `P05-AC-058`'s guard was never called.** `assertMemoryAuthorityAllowed` existed, was exported and
was unit-tested — but `ingest()` never invoked it. A harness could record `verified_work` through the
documented API and the store accepted it. The CP-04 tests missed this because they exercised the guard
*directly*; the CP-15 test went through the API a harness would actually use.

This is the difference between a guard that is available and a guard that is applied, and it is exactly
the `P05-AC-204` failure mode — a continuity layer quietly becoming an authority.

**2. Checkpoint directories were world-traversable.** Created with default mode (`0755`), so any local
account could read mission objectives, mandatory constraints, workspace paths and commit ids. Now
created `0700` at `mkdir` time rather than chmod-ed afterwards, so there is no window in which the
directory exists with the wrong permissions.

### The boundaries

| Attack | Result |
|---|---|
| Instruction-shaped commit message | never reaches objective/constraints; fenced and labelled on render (208) |
| Harness asserting `verified_work` | `MemoryAuthorityViolation` thrown (207, 204) |
| Secret-classified row | excluded from every default query (209) |
| Query for another mission or workspace | empty, from both directions (210, 211) |
| `../../etc/passwd`, `/etc/shadow`, `src/../../out` | refused before any write (212) |
| Package with one character changed | `valid: false` (213) |
| Package from before a commit | `action: 'reconcile'` (214) |
| Ungranted approval | renders `[NOT GRANTED]` (215) |
| Recovery granting resource eligibility | nothing in `planRecovery` does this; unknown resource state is flagged (216) |
| Dependency gate | `npm audit --omit=dev --audit-level=high` → 0 high/critical (217) |

---

## CP-16 — performance

Measured through the built package against a real 40-file repository with a 30-task state.

| Operation | iters | ms/op |
|---|---|---|
| 218 checkpoint creation | 100 | **2.40** (was 17.11 — see below) |
| 221 workspace reconciliation | 10 | 13.72 |
| 219 context reconstruction | 100 | 0.146 |
| 220 context rendering | 200 | 0.092 |
| 222 recovery planning | 100 | 0.005 |
| 224 memory ingest | 200 | 0.091 |
| 224 memory query | 100 | 1.702 |
| 223 storage growth | — | 33 KB/checkpoint at this state size; 128 KB memory DB |
| 224 memory consumption | — | 98 MiB RSS (measurement process, incl. 13 modules) |

No thresholds are asserted. A threshold chosen to make the run pass measures the threshold.

### `P05-AC-226` — a real O(n²) found and fixed

`tip()` called `list()`, which re-read and re-parsed **every** checkpoint file. Writing n checkpoints
therefore cost O(n²) parses: at 100 checkpoints, 17 ms per write and 3.2 MB on disk for what should be
a few hundred KB.

Fixed by deriving the tip from the filename sequence (`ckpt-<seq4>-<hash>.json`) with one `readdir` and
one file read. **17.11 → 2.40 ms**, a 7× improvement, with the full 18-test checkpoint suite still green
— including the corrupt-tip-falls-back and restart tests, which are the ones a broken `tip()`
implementation would break.

Two intermediate attempts are worth recording because they were wrong in instructive ways: a cache
keyed by mission with a file-count invalidation could never hit (the file count is always *above* the
stored baseline), and my first edit deleted the constructor and `pathFor` along with the old `tip()` —
caught immediately by 22 failing tests. Prefer deriving from data over caching, and check the diff.

### `P05-AC-225` — no context cache exists

Reconstruction reads state on every call. The demonstration asserts this behaviourally: a file written
between two reconstructions changes the output. There is no cache to invalidate, which is a stronger
guarantee than a correct invalidation policy.

## Requirements

- CP-15: 206–217 (12) — **12 PASS**
- CP-16: 218–226 (9) — **9 PASS**

**Running total: 100 of 100** pending CP-17/18 verification and governance.
