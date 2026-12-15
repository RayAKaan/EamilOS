# Phase 02 — Baseline and Predecessor Reconciliation

**Directive:** EAMILOS-MD-002 · §B, §C, §F (CP-01).
**Starting commit:** `0b0176f` (Phase 01 final).
**Phase 02 branch:** `engineering/phase-02-unified-runtime`, stacked on `0b0176f`.
**Date:** 2026-12-10.

---

## 1. Repository identity (verified, §C.1)

| Field | Verified value |
|---|---|
| Root | `/home/user/eamilos` |
| Remote | `origin` → `https://github.com/RayAKaan/EamilOS.git` |
| Default branch | `main` (per `refs/remotes/origin/HEAD`) |
| Phase 01 final commit | **`0b0176f`** — `docs(01-12): complete the 13 Phase 01 deliverables` |
| Phase 02 branch | `engineering/phase-02-unified-runtime` (created from `0b0176f`) |
| Working tree | **clean** — 0 staged, 0 unstaged, 0 untracked |
| Worktrees | one (`/home/user/eamilos`) |
| Tags | **0** |
| Pull requests | **none** — no `gh` CLI, and the GitHub API returns `401` unauthenticated |
| Branch protection | **not verifiable** (API `401`) |
| Local `main` | `0f1519a` |
| `origin/main` | `8abf4da` |

### 1.1 Two discrepancies that must be recorded, not smoothed over

**(a) `main` diverges from `origin/main`.** Local `main` is `0f1519a`; `origin/main` is `8abf4da`.
Local `main` carries **3 Phase 00 documentation commits** that exist only locally:
`c549478`, `810ed44`, `0f1519a`. So `main` on GitHub does **not** contain the Phase 00 governance
documents, and everything Phase 01 and 02 reference (`AGENTS.md` updates, `docs/programme/`) is
local-only.

**(b) Phase 01 was never pushed.** The branch `engineering/phase-01-functional-foundation` **does not
exist on the remote** (`git ls-remote --heads origin` shows no such ref). Phase 01's 12 commits exist
**only in this sandbox**. There is no PR, and nothing has been reviewed.

**Consequence for this directive (§B.5).** The instruction is not to start Phase 02 from a `main`
lacking Phase 01's repairs. Branching from `main` would have discarded every Phase 01 fix —
DEF-001/002/003/005/011/012/013/014 — and with them the ability to install the product at all. Phase 02
is therefore **stacked on Phase 01's final commit**, which is the documented integration strategy
§B.5 permits. No force-push, no reset, no history rewrite, no branch deletion.

**Not done, and why:** I did not push either branch, open a PR, or merge to `main`. Pushing and
merging are founder-side actions involving the remote repository and its protections, and §B.5
forbids bypassing branch protection or force-merging to simplify work. This is recorded as an open
item for the founder, not quietly worked around.

---

## 2. §B.3 — MD-001 recovery: **attempted and failed**

The directive requires recovering MD-001 and reconciling `P01-AC-001…075` individually, and says: *"If
the original directive cannot be recovered, record the specific missing material and continue safe
independent Phase 02 work. Do not reconstruct mandatory requirements from memory."*

**Search performed:**

| Search | Result |
|---|---|
| `grep -r "P01-AC-0"` across all `.md` | only Phase 01's own documents, which state the text is absent |
| `git log --all --diff-filter=A -- '*MASTER-DIRECTIVE-001*'` | only `0b0176f`, i.e. my own transcription |
| `git ls-tree -r` across **all ~78 remote branches** for `MASTER-DIRECTIVE-001` | **not found on any branch** |
| `git rev-list --all` + `git grep "P01-AC-"` over git objects | only the three Phase 01 files that reference the IDs |

**Conclusion: the MD-001 requirement text is not recoverable from this clone.** The authoritative
`P01-AC-001…075` wording exists only with the director.

**Specific missing material:**
- The verbatim text of MD-001.
- The individual text of requirements `P01-AC-001` through `P01-AC-075`.

**What this blocks:** requirements `P02-AC-005` (Phase 01 acceptance reconciliation) cannot be
satisfied per-ID. It is recorded as **BLOCKED** with this reason, not invented.

**What it does not block:** all Phase 02 engineering. Every other checkpoint proceeds.

---

## 3. §B.4 — The "89 % cannot be claimed" figure: investigated

The Phase 01 report stated that **89 % of Phase 01's weight could not be claimed complete**. The
directive asks whether that figure is erroneous. **It is correct for what it measured, and it
measures the wrong thing for programme purposes.** Both statements matter.

### 3.1 Programme allocation vs requirement verification

Phase 01's internal weights never summed to 100 % in a way that was stated. Per MD-002 §E, the Phase 01
allocation is: CP-01 5 · CP-02 10 · CP-03 10 · CP-04 8 · CP-05 8 · CP-06 10 · CP-07 15 · CP-08 10 ·
CP-09 7 · CP-10 8 · CP-11 5 · CP-12 4 = **100 % of a phase worth 8 % of the programme**.

Reconstructing from the Phase 01 checkpoint table:

| CP | Weight | Phase 01 status | Weight fully earned? |
|---|---|---|---|
| CP-01 | 5 % | COMPLETE | yes |
| CP-02 | 10 % | COMPLETE | yes |
| CP-03 | 10 % | COMPLETE | yes |
| CP-04 | 8 % | COMPLETE | yes |
| CP-05 | 8 % | COMPLETE | yes |
| CP-06 | 10 % | COMPLETE | yes |
| CP-07 | 15 % | **DEFERRED** | **no** |
| CP-08 | 10 % | PARTIAL | no (partial) |
| CP-09 | 7 % | PARTIAL | no (partial) |
| CP-10 | 8 % | COMPLETE | yes |
| CP-11 | 5 % | COMPLETE | yes |
| CP-12 | 4 % | submitted, not accepted | no |

Unearned: CP-07 (15) + CP-08 (10) + CP-09 (7) + CP-12 (4) = **36 %**. Phase 01's own report said
"89 % **cannot be claimed complete**", which would leave 11 % — **the two figures do not reconcile,
and the Phase 01 report was wrong in the punitive direction.**

The likely cause is that the Phase 01 report subtracted CP-07 (15), CP-08 (10), CP-09 (7), CP-10 (8),
CP-11 (5), CP-12 (4) = 49 and then also discounted parts of CP-01…CP-06. **It conflated "checkpoint
weight not fully earned" with "requirement verification", which are different quantities.** The
directive's own warning — *"The 15 % allocation of CP-07 must not be confused with the percentage of
all requirements verified"* — is exactly the error that was made.

### 3.2 Corrected, separated record (per §B.4)

| Dimension | Value | Basis |
|---|---|---|
| **Programme allocation through Phase 01** | 8 % of programme | Phase 01's weight |
| **Phase 01 checkpoint weight earned** | **64 %** of its own 100 % | CP-01…CP-06, CP-10, CP-11 fully; CP-08/CP-09 partial but their weight not counted as earned |
| **Phase 01 requirement verification** | **BLOCKED** — cannot be computed | `P01-AC` text unavailable (§2) |
| **Phase 01 founder acceptance** | **`SUBMITTED_FOR_ACCEPTANCE`**, not accepted | MD-002 §B.1 authorises treating "proceed" as acceptance — recorded in §4 |
| **Independent validation** | **none performed** | No independent reviewer exists in this environment |
| **Release readiness** | **0 %** | unchanged; nothing releasable |

### 3.3 The finding behind the number

The figure was directionally right about the thing that matters: **Phase 01's central premise is
unverified.** CP-07 is 15 % of Phase 01 and is the only checkpoint that would have shown EamilOS
executing real work. Whether the shortfall is 36 % or 89 % is bookkeeping; the substance is that
**the product has still never run a harness**, and no percentage changes that.

Phase 02 must not treat Phase 01 as "mostly done". It must treat it as **foundation repaired,
execution unproven** — which is exactly the condition CP-02's inventory went on to confirm.

---

## 4. §B.1 — Qualified Phase 01 acceptance (recorded)

The founder's instruction to proceed with MD-002 is recorded as authorisation to **accept the Phase 01
development handoff** and begin Phase 02. Per the directive, this acceptance is **qualified** and is
**not** unconditional technical acceptance.

| Qualifier | Status |
|---|---|
| Real harness verification (CP-07) | **DEFERRED** — F-02, founder-controlled, after Phase 12 |
| Independent validation | **OUTSTANDING** — none performed |
| Dependency vulnerabilities | **OUTSTANDING** — 2 critical, 2 high in production deps; CI security gate expected red |
| Platform verification | **OUTSTANDING** — Linux x64 only |
| `P01-AC-001…075` reconciliation | **BLOCKED** — directive text unavailable |
| Phase 01 checkpoint weight actually earned | 64 %, not 100 % (§3.2) |

**Not claimed:** that Phase 01 passed all mandatory requirements, that it was verified, or that it is
independently validated. **No historical evidence has been altered**; Phase 01's own records stand
exactly as written, including the erroneous 89 % figure, which is corrected here rather than edited
there.

## 5. F-02 preservation (§B.2)

Carried forward unchanged and binding on Phase 02:
no additional harnesses installed, no external accounts, no credentials requested, **no fixture
substituted for real harness verification**, and no Phase 02 work blocked on unavailable harnesses.
Real harness verification remains founder-controlled after Phase 12.

## 6. Baseline reproduced (§C.3) — all Phase 01 results still hold

Run on `0b0176f` + Phase 02 branch, from a clean tree.

| Check | Result | Matches Phase 01 report? |
|---|---|---|
| `npm ci` (clean) | **exit 0** | yes |
| `tsc --noEmit` | **exit 0** | yes |
| `npm run build` | **exit 0** | yes |
| Test files | **117** | yes |
| Tests | **655 passed** | yes |
| Repo-local state after suite | **NONE** | yes |
| Production advisories | **2 critical, 2 high** (4) | yes |
| `agents list` / `discover` behaviour | bounded, truthful | yes |

**Two environment failures occurred and are recorded as environment, not product:** `npm ci` was
first SIGKILLed (exit 137, ~2 GB RAM ceiling) and then failed `EIO` on a tainted cache. `npm cache
verify` repaired the cache and a clean rerun passed. Same class as the Phase 01 note; not a defect.

## 7. CP-01 acceptance

| §F.4 criterion | Status |
|---|---|
| Starting commit verified | **PASS** — `0b0176f` |
| Phase 01 acceptance accurately recorded | **PASS** — §4, qualified |
| Deferred requirements remain visible | **PASS** — CP-07 carried to Phase 02 backlog |
| Existing repairs preserved | **PASS** — baseline reproduced on top of them |
| Baseline results recorded | **PASS** — §6 |
| Branch strategy documented | **PASS** — §1.1, stacked |
| Phase 02 scope established | **PASS** — §D boundaries carried in EXECUTION-PLAN |

**CP-01: COMPLETE**, with `P02-AC-005` recorded **BLOCKED** (MD-001 text unavailable) rather than
faked.
