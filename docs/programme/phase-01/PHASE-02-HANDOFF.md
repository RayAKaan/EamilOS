# Phase 01 → Phase 02 Handoff

**Directive:** EAMILOS-MD-001 — Phase 02 inputs (runtime path map, state-ownership map, duplicate
execution paths, lifecycle defect register U.1–U.5).
**Phase 02 must not begin until MD-002 is issued.** This document records what Phase 01 hands over; it
does not authorise the next phase.

---

## 1. What Phase 02 inherits

### 1.1 State of the tree

| Field | Value |
|---|---|
| Branch | `engineering/phase-01-functional-foundation` — **not merged to `main`** |
| `main` | untouched at `0f1519a` |
| Commits | 12 on the branch, `e9e9fde` … `7ec298e` |
| Suite | 117 files / 655 tests, all passing |
| Install | clean `npm ci` works |
| CI | **expected red** on the security gate — see §4.1 |

**First decision Phase 02 must take:** merge the branch, or continue from it. Phase 01 deliberately
did not merge, because Phase 01 acceptance has not been recorded.

### 1.2 The one thing that is still unproven

**Real harness execution.** CP-07 is deferred (F-02). Everything in Phase 01 is foundation repair;
none of it demonstrates the product doing real work. When MD-002 is written, its first checkpoint
should be the founder's real-environment validation, using
`REAL-HARNESS-EXECUTION-EVIDENCE.md` §6 as the script.

Do not let Phase 02 build on the assumption that execution works. It is unknown.

---

## 2. Duplicate execution paths — the Phase 02 decision

Full detail in `RUNTIME-PATH-ASSESSMENT.md` §3. Summary for planning:

| # | Concern | Implementations | Phase 02 question |
|---|---|---|---|
| D-1 | Harness **detection** | 4 probes (now unified on `probeProcess`) | Keep the unified probe; decide which registry survives |
| D-2 | **Execution lifecycle authority** | `RuntimeController`, `HarnessScheduler`, `SessionOrchestrator`, `UniversalAgentScheduler` | The original D-01 question — Phase 00 proposed building `ExecutionRuntime` in `core/execution`. Still `PROPOSED` |
| D-3 | **Process termination** | 5 spawn sites | **4 were not audited.** DEF-013's shape may exist in all of them |
| D-4 | **Workspace/staging** | `Workspace.writeArtifact`, `StagingWorkspace`, `ChangeCollector` | `StagingWorkspace` swallows copy errors and was not audited |

**What Phase 01 deliberately did not do,** and why it matters for Phase 02's cost:

- It did **not** merge the two agent registries. `AgentRegistry` (legacy) still carries its own
  detection and `npx --no-install` fallbacks; it is reachable only via `SessionOrchestrator` →
  `AgentFactory`. Retiring it needs demonstrated parity, which was not established.
- It did **not** remove the `npx` path. It was the prime suspect for the CP-06 hang and was
  **exonerated** — the hang reproduced with a plain fixture shell script. It remains a real
  characteristic (network-dependent, per-agent spawn), not a defect.
- It did **not** unify the 5 process-spawn sites. Only the one on the Phase 01 path was repaired.

---

## 3. State ownership — the missing decision

`RUNTIME-PATH-ASSESSMENT.md` §4 has the full map. The finding to carry:

**No component owns "where state lives."** Roughly twenty stores defaulted to
`join(process.cwd(), '.eamilos', ...)`, making the working directory the de facto owner. That single
absence caused two separate Phase 01 defects (DEF-004 non-hermeticity, DEF-011 repo-local test state)
and will cause more.

Phase 01 made the root **injectable** (`EAMILOS_STATE_DIR`, `core/stateRoot.ts`) and made 14 stores
honour it. It did **not** choose a default, migrate existing state, or change any file layout — those
are ownership decisions, not wiring.

**Phase 02 question:** who owns runtime state, where does it live, and what happens to existing
`.eamilos/` directories?

---

## 4. Open items, ranked by consequence

### 4.1 Blocking or near-blocking

1. **CP-07 real-environment validation** — the founder's, post-Phase-12. Nothing in Phase 01
   substitutes for it.
2. **Security advisories** — 2 critical (`simple-git` via `@simple-git/argv-parser`, and Windows
   command injection) and 2 high (`zod`, `ws`) in production dependencies. Both real fixes are
   breaking majors (`simple-git` 3→4, `zod` 3→4) across ~12 files. CI is **expected red** until then;
   that is the honest state and was previously hidden by `|| true`.
3. **`UniversalHarnessAdapter.cancel()`** — suspected P1. `find(item => item.id === executionId || item.status === 'running')`
   cancels an **arbitrary running session** when the id does not match. Read, not exercised (only
   reachable during a live execution, which CP-07's deferral prevented). **Verify before trusting
   cancellation.**

### 4.2 Correctness gaps on the Phase 01 path

4. **Shutdown is not observable** (U.4). No durable record distinguishes exited-0, killed-after-
   escalation, and kill-failed. `AgentRuntime.stop()` sets `status='stopped'` regardless.
5. **Callers cannot detect a failed stop** (U.2). Fixing this means defining a `stop` contract.
6. **Independent verification is not wired to the verdict.** `core/verification/inline-verification.ts`
   and `re-verification.ts` construct `PathValidator` against hardcoded paths (`/home/user/workspace`,
   `/workspace`) and contain `console.log` scaffolding. This is precisely the "verification never
   gates COMPLETED" gap from Phase 00 — still open.
7. **Windows tree termination unverified.** `stopSession` uses `child.kill()`; `taskkill /t /f` is not
   wired.

### 4.3 Hygiene

8. **`StagingWorkspace` swallows copy errors** (`catch { }`), skips `.git`/`node_modules`.
9. **Stores outside the 14 switched** may still hardcode `process.cwd()`; not exhaustively enumerated.
10. **`npm audit fix` is broken** on this workspace layout (npm 10.8.2, `Cannot read properties of
    null (edgesOut)`). Do not write remediation steps that assume it works.

### 4.4 Decisions still `PROPOSED` from Phase 00

`D-01`…`D-09` remain `PROPOSED` — including D-01 (which component becomes the single execution
runtime), D-06 (planner fix), D-07 (platform tiering). Phase 00 acceptance did **not** approve them;
accepting a phase is not approving its recommendations.

---

## 5. Recommendations for MD-002's shape

Offered as engineering input, not as a directive:

1. **Lead with real harness execution.** Put the founder's validation first, before any
   consolidation. If execution reveals the harness flags or auth flows differ from what the catalog
   assumes, that changes everything downstream — and it is cheap to learn now.
2. **Then one runtime authority (D-2), not five.** This is the D-01 decision. Do not add a sixth.
3. **Audit the 4 unaudited spawn sites** before claiming lifecycle correctness. DEF-013's shape was a
   five-line method that looked fine.
4. **Decide state ownership** — it is the root of two Phase 01 defects and will keep producing them.
5. **Schedule the breaking-major dependency upgrades** in a phase allowed to change dependencies.
6. **Keep the counterfactual discipline.** Every Phase 01 fix was verified by running its test against
   the pre-repair code. Two tests that passed against broken code were deleted. This caught more than
   review did.

## 6. Files a Phase 02 agent should read first

| File | Why |
|---|---|
| `AGENTS.md` | Principles, precedence, known traps |
| `PROGRAMME-STATUS.md` §1a | Phase 00 acceptance + CP-07 deferral |
| `DECISION-REGISTER.md` Part 5 (F-01, F-02) | What the founder actually decided, in their words |
| `phase-01/ACCEPTANCE.md` §Y.5 | What Phase 01 does **not** claim |
| `phase-01/RUNTIME-PATH-ASSESSMENT.md` | Path map, duplicates, state ownership, U.1–U.5 |
| `phase-01/DEFECT-REGISTER.md` | Nine defects with root causes and counterfactuals |
| `phase-01/SECURITY-AND-LIMITATIONS.md` | Advisories, and the containment claims that are *not* made |
| `phase-01/REAL-HARNESS-EXECUTION-EVIDENCE.md` | Why CP-07 has no evidence, and the validation script |
