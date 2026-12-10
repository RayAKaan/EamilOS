# Commit and Branch Register

**Directive:** EAMILOS-MD-002 · founder decision of 2026-12-10 ("maintain a cumulative commit register,
branch register and integration handoff document").
**Purpose:** durable record of what exists, what is local-only, and what has **not** been pushed,
reviewed or merged.

---

## 1. Read this first — the durability limitation

**Founder instruction:** *"If durable export outside the sandbox is unavailable, explicitly report that
limitation immediately. Do not assume local commits will survive across sessions."*

**Reported:** all work exists in a sandbox filesystem rooted at `/home/user`. I cannot verify that this
survives across sessions, and I cannot place files outside it under my own control. Two mitigations are
in place, and neither is a guarantee:

1. **Git bundle** at `/home/user/eamilos-archive/`, regenerated at every completed phase, verified by
   test-restore (see §4). This is the recovery artifact.
2. **This register**, so that even if the working tree is lost, the exact commits and their content are
   documented well enough to confirm whether a restored bundle is complete.

**Treat every commit below as unpushed and unmerged.** Nothing in this repository has been reviewed by
anyone other than the agent, and the agent cannot approve its own work.

## 2. Remote state — divergence, recorded not resolved

| Ref | Commit | State |
|---|---|---|
| `origin/main` | `8abf4da` | the last commit actually on GitHub |
| local `main` | `0f1519a` | **3 commits ahead**; Phase 00 documentation, **local-only** |
| `engineering/phase-01-functional-foundation` | `0b0176f` | **never pushed** — 12 commits, no PR, unreviewed |
| `engineering/phase-02-unified-runtime` | see §3 | **never pushed** — stacked on Phase 01 |

**Pending pull requests: none.** No PR has been opened for Phase 00 (partial), Phase 01, or Phase 02.
The GitHub API returned `401` unauthenticated, so branch protection could not be inspected either.

**Consequences a reviewer must know:**
- `origin/main` does **not** contain Phase 00's governance documents.
- `origin/main` does **not** contain Phase 01's repairs. A clone of GitHub today **cannot run
  `npm ci`** (DEF-001) and has the discovery hang (DEF-005).
- Nothing in this register has been independently reviewed. `P02-AC-130` records that status.

## 3. Commit register

### 3.1 Phase 00 — `main`, local-only

| Commit | Subject |
|---|---|
| `c549478` | docs(phase-00): programme definition, baseline reconciliation and governance |
| `810ed44` | docs(phase-00): record Phase 00 checkpoint commit id in acceptance record and status |
| `0f1519a` | docs(phase-00): record non-hermetic test suite finding (B7.6, R-J09) |

### 3.2 Phase 01 — `engineering/phase-01-functional-foundation` (`0f1519a` → `0b0176f`)

| Commit | Subject |
|---|---|
| `e9e9fde` | fix(01-2): make clean `npm ci` succeed by making opencode-ai optional |
| `047e848` | fix(01-4..01-5): truthful diagnostics, gated validation, hermetic test |
| `107f150` | fix(01-6): bound harness discovery probe so it cannot pin the CLI open |
| `fee7aa1` | fix(01-6): consolidate bounded probes so no discovery path can leak a child |
| `d884f1e` | docs(01-6): phase-01 defect register, performance baseline, acceptance matrix |
| `6e9d6ae` | governance(01): founder accepts Phase 00; CP-07 deferred to real-environment validation |
| `4c3e716` | fix(01-8): decide workspace containment on the real path, not the text |
| `5bd8b00` | fix(01-9): make session shutdown prompt, escalating and complete |
| `29bfb40` | docs(01-8..01-9): runtime path assessment; CP-08/CP-09 evidence |
| `960d060` | fix(01-10): make the state root an input so tests stop writing into the repo |
| `7ec298e` | fix(01-11): make the CI security gate able to fail (it never could) |
| `0b0176f` | docs(01-12): complete the 13 Phase 01 deliverables; submit for acceptance |

### 3.3 Phase 02 — `engineering/phase-02-unified-runtime` (from `0b0176f`)

| Commit | Subject |
|---|---|
| `eb5a4d8` | docs(02-01..02-02): predecessor reconciliation and runtime inventory; Phase 02 defect register |
| `e326d08` | fix(p02): repair DEF-201 cancellation targeting and DEF-202 mission dispatch |
| `7a8af96` | docs(02): record DEF-201/DEF-202 repairs and the new recovery bundle |
| `4312e4d` | docs(02): write EXECUTION-PLAN.md, recording the §Y.7 deviation |
| `6a906a8` | docs(02): update the commit register to 4312e4d and its verified bundle |
| `eb7e688` | docs(02): record CP-03 strategy prospectively before implementation |
| `c376152` | feat(p02): CP-03 verified execution lifecycle — missions can now complete |
| `744ea83` | fix(p02): DEF-203 — mission control projection no longer diverges from engine |
| `6571cc8` | fix(p02): DEF-204 — stop/cancel report observed termination, not intent |
| `c92e5d9` | fix(p02): DEF-205 / CP-08 — honest exit status across every mission command |
| `b8a9c71` | fix(p02): DEF-206 EPIPE crash; CP-12 integrated demonstration (33/33) |
| `d4389db` | chore(p02): CP-11 security remediation — major upgrades, gate left RED |
| `55adc1c` | test(p02): CP-10 recovery, duplicate suppression and stale-result rejection |
| `(docs)` | CP-13 deliverables: acceptance matrix, architecture, handoff, final report |
| *(appended as Phase 02 proceeds — see `git log` for the live list)* | |

## 4. Recovery bundle — procedure and verification

**Location:** `/home/user/eamilos-archive/`

**Create (after every completed phase):**

```bash
cd /home/user/eamilos
git bundle create /home/user/eamilos-archive/eamilos-phaseNN-$(date +%Y%m%d-%H%M).bundle \
  main engineering/phase-01-functional-foundation engineering/phase-02-unified-runtime
git bundle verify <bundle>
```

**Restore (verified procedure — a plain `git clone` of a bundle does NOT work):**

```bash
mkdir restore && cd restore && git init -q .
git fetch <bundle> 'refs/heads/*:refs/heads/*'
git checkout engineering/phase-02-unified-runtime
git fsck --strict
```

**Why the restore procedure is explicit:** a bare `git clone <bundle>` reports success but leaves the
branches unfetched (`warning: remote HEAD refers to nonexistent ref`) — commits arrive, refs do not. The
first bundle I produced *also* failed to restore for a second reason: the repository was a **shallow
clone**, so bundle history referenced grafted parents that did not exist locally. `git fetch
--unshallow origin` fixed it (history went from a 386-commit lower bound to **1,219 real commits**).

**Verification performed on the current bundle:**

| Check | Result |
|---|---|
| `git bundle verify` | "records a complete history" |
| Test restore into an empty repo | 3 branches present |
| Commits after restore | 1,222 (matches source) |
| Phase 01 head after restore | `0b0176f` ✓ |
| Phase 02 head after restore | `4312e4d` ✓ |
| `0b0176f` is ancestor of phase-02 | **YES** (ancestry preserved) |
| Documents after restore | phase-01: 13, phase-02: 4 |
| `git fsck --strict` | clean (only notice: `HEAD` points to unborn `master`, expected for a `git init` restore) |

**Latest bundle:** `/home/user/eamilos-archive/eamilos-phase02-20261210-0030.bundle`
(created, verified complete, and test-restored after `4312e4d`; 1,222 commits, 3 branches). Earlier
bundles (`…-20261209-2330`, `…-20261210-0005`) are retained rather than overwritten — bundles are
append-only artefacts.

## 5. Standing rules honoured

- No reset, no force-push, no squash, no history rewrite, no branch deletion.
- Phase branches stay separate and dependency-ordered (`phase-02` branches from `phase-01`'s head).
- All 12 Phase 01 commits and the 3 divergent Phase 00 commits preserved.
- No claim that any branch is pushed, reviewed or merged.

**Open items for the founder:** push the three branches, open PRs, arrange independent review, decide
whether local `main`'s 3 Phase 00 commits should be reconciled with `origin/main`.
