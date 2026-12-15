# MD-014 COMPLETION LEDGER

Baseline HEAD: 6065783 (md013-final-candidate), 228 files / 1870 tests, 30 bundles.
Requirements recovered from MD-007 source: 360 across 24 checkpoints (15 each, contiguous 1-360).
Audit finding: all 360 are "cited" in the Phase 07 report, but only 2 of 354 rows name a test file and 186
ACs are mentioned in any test. The audit gap is evidence quality, not missing rows.

## Work packages
| WP | State | Commit |
|---|---|---|
| WP-01 acceptance ledger | **DONE** — 360 recovered; gap quantified (was 2/354 naming a test, now 215) | — |
| WP-02 P07-D-12 | **DONE** — identity persisted; live/dead/mismatch/unknown all correct; CF 3/7 fail | 2388e8d |
| WP-03 cross-harness continuation | **DONE** — `planResume` production caller; live bash→python3; 10 tests | `6736ad2` |
| WP-04 memory write-back | **DONE (write-back + 1 role hop)** — `verified_work` withheld; live 0→240 chars; full 4-role chain NOT proven | `438e425` |
| WP-05 transport+replication | **DONE** — replay wired, TLS, daemon reconnect; 11 tests | `a986979` |
| WP-06 shared-pool fencing | **DONE** — durable ledger; live 2-of-4 admitted, 2 refused; CF 7/11 fail | cecfb24 |
| WP-07 remaining defects | **MOSTLY DONE** — integration approval, idempotency, NetworkManager TLS (+downgrade), win32 signals; herdr degradation pre-existing; herdr 0.1.23 + socket perms BLOCKED | `f849aa3` |
| WP-08 360 adjudication | **DONE** — all 360 adjudicated; 222 demonstrated, 138 not (137 prose + 1 blocked) | `1dc8fc6` |
| WP-09 installed-product | **DONE w/ limits** — package built+run outside tree; node-pty startup crash fixed; AC-343/344 PARTIAL | `be8b44f` |
| WP-10 closure + handoff | **DONE** — report, handoff, bundle restore-verified | `27be174` |

## FINAL STATE — MD-014 complete
Candidate **`27be174`**, branch `engineering/phase-07-parallel-distributed-execution`, baseline `6065783`
(verified ancestor, 18 commits ahead), working tree clean.
Bundle: `md014-final-27be174.bundle` — "records a complete history"; cloned to `/tmp/restore14/restored`,
built from scratch there, 18/18 tests passed in the restored tree.

Gate: tsc exit 0 · **696 suites / 1932 tests / 0 failed / 0 skipped** · build ok · npm audit 0 critical/4 high.
Adjudication: **222/360 demonstrated · 138 not** (137 prose-only, 1 blocked). AC IDs in tests 186 → 215.

Docs: `MD-014-AC-ADJUDICATION.md`, `MD-014-INSTALLED-PACKAGE.md`, `MD-014-PHASE-08-HANDOFF.md`,
`MD-014-COMPLETION-REPORT.md` (13 items). Acceptance withheld; nothing self-granted; no push, no Phase 08.

## WP-08 result (headline)
All 360 ACs individually adjudicated in `docs/programme/phase-07/MD-014-AC-ADJUDICATION.md`.
**222 demonstrated** (211 named tests, 5 executed gates, 5 live runs, 1 declared) · **138 not**
(137 PROSE-ONLY, 1 BLOCKED = AC-358/no MD-008). AC-IDs named in tests: 186 → 215.
CP-23 gates executed this cycle: tsc exit 0 · 696 suites / 1932 tests / 0 failed / 0 skipped ·
build ok · npm audit 0 critical / 4 high / 6 moderate.
**Acceptance withheld.**

## WP-09 result
Package 1.9.0 built (1 466 142 B, 1358 files) and run outside the tree: `--version` → 1.9.0,
mission create/status OK. Found and fixed a fatal startup defect: node-pty has no linux-x64
prebuild and was imported eagerly, so the installed CLI died before any command ran. AC-343/344
PARTIAL (no parallel dispatch or admission refusal from the installed tree). Full `npm install`
does not complete on this host (883 s, incomplete; then 300 s timeout) — recorded, not hidden.
