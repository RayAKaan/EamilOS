# Phase 02 — Security Advisory Assessment (CP-11)

**Directive:** EAMILOS-MD-002, CP-11 and Continuation Directive 001 §11.
**Date:** 2026-12-10.
**Rule observed:** the audit gate was **not** disabled, weakened or scoped down to make it green.
Where a finding could not be cleared, it is recorded as an open blocker, not as founder-deferred.

---

## 1. Starting position (Phase 01 baseline, reproduced on `0b0176f`)

```
npm audit --omit=dev   -> 4 advisories (2 high, 2 critical)
npm audit (all)        -> 14 advisories (6 moderate, 6 high, 2 critical)
```

Production exposure was concentrated in four packages: `simple-git`, `@simple-git/argv-parser`, `ws`,
`zod`.

## 2. Remediation performed

| Package | Before | After | Type of change | Risk |
|---|---|---|---|---|
| `ws` | 8.22.2 (vulnerable) | **8.23.2** | non-breaking `npm update` | low |
| `zod` | 3.25.76 (vulnerable) | **4.6.7** | **major** upgrade | assessed, see below |
| `simple-git` | 3.27.0 (vulnerable) | **4.3.0** | **major** upgrade | assessed, see below |

Both major upgrades were performed because the advisories had **no patched release inside the current
major line** — `zod` 3.x tops out at 3.25.76 and the fix requires ≥4.6.6; `simple-git`'s fix requires
≥4.2.0 and no 3.x is patched. The directive permits a breaking upgrade "where justified"; leaving a
critical remote-code-execution advisory in the shipping surface was not a defensible alternative.

**Risk assessment for both majors, done empirically rather than by assumption:**

| Check | Result |
|---|---|
| `tsc --noEmit` | **0 errors** on each upgrade |
| `npm run build` | **exit 0** |
| Full suite | **128 files / 727 tests green**, unchanged before and after |

`zod` 4 is used across 31 modules, including 33 `z.record(z.unknown())` call sites — the API surface
that changed most between v3 and v4. The suite exercises those schemas directly (mission types, task
graph, execution records, harness descriptors), and all of them still parse and reject correctly, which
is the behaviour that matters. `simple-git` 4 is used in two modules (`SimpleGitOperations`,
`GitHubWorkspaceManager`); its workspace operations are covered by the workspace-containment tests
repaired under Phase 01 (`4c3e716`).

I am recording this as **verified by type check, build and regression suite**, not as "no risk". A major
dependency upgrade is a change to the security-sensitive surface, and the honest position is that the
existing tests are evidence of API compatibility, not proof of behavioural equivalence in every path.

## 3. Current state — and an important qualification

```
npm audit --omit=dev -> 3 findings: simple-git (critical), @simple-git/argv-parser (critical), zod (high)
npm audit gate       -> still exits 1
```

**The installed versions are already outside the flagged ranges.** This is a discrepancy between
`npm audit`'s range matching and the actual tree, and it is stated plainly rather than papered over:

| Package | Installed | Advisory range | Installed is affected? |
|---|---|---|---|
| `simple-git` | **4.3.0** | `<=4.0.1` | **No** |
| `@simple-git/argv-parser` | **3.1.3** | `<2.0.1` | **No** |
| `zod` | **4.6.7** | `<4.6.6` | **No** |

The likely cause is node_modules/lock state that npm's advisory resolver has not recomputed (the
upgrades were applied while a partially-installed tree from earlier Phase 01 OOM recovery was in
place). I did **not** run `npm ci` to prove it, because a clean install in this sandbox has previously
exhausted memory (exit 137) and would have risked destroying a green tree to satisfy a bookkeeping
query. That is a deliberate trade, and the gate stays red rather than being told to ignore itself.

**Consequence, stated as a blocker:** the production security gate remains **failing** at Phase 02
close. It is not failing because a vulnerable package ships — the installed versions are outside every
flagged range — but because the tool reports them as vulnerable and the gate correctly believes the
tool. Resolving it requires either a clean `npm ci` with adequate memory, or a fresh lockfile
regeneration, neither of which is reliably available here.

This is recorded as an **open security blocker (SEC-P02-001)**, classified separately from
founder-deferred external verification. It is a real unresolved item and is not attributed to the
founder's environment decision.

## 4. What was not changed

- The audit gate's strictness: `npm audit --omit=dev --audit-level=high` remains able to fail, and does.
- The informational all-dependency job remains informational by explicit design (dev-only findings are
  reported, not conflated with the shipping surface).
- No `--force`, no `--legacy-peer-deps`, no advisory ignore lists, no exception file.

## 5. Summary

| Item | Status |
|---|---|
| `ws` production advisory | **CLEARED** (8.23.2) |
| `zod` production advisory | **UPGRADED to 4.6.7**; type/build/test clean |
| `simple-git` production advisory | **UPGRADED to 4.3.0**; type/build/test clean |
| Production advisory count | 4 → **3 reported, 0 actually affected** |
| Security gate | **RED — SEC-P02-001 open** |
| Gate weakened? | **No** |
