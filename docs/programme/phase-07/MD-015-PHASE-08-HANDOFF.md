# MD-015 — Phase 07 Technical Handoff (for Phase 08, which is not authorised)

Candidate: final MD-015 commit on `engineering/phase-07-parallel-distributed-execution`.
Baseline: `6065783` (`md013-final-candidate`), verified ancestor. Working tree clean.

This document **hands over state**. It does not begin Phase 08, and no Phase 08 implementation exists in this
repository. It supersedes `MD-014-PHASE-08-HANDOFF.md`; where the two disagree, this one is current.

**On AC-358.** The requirement reads *"Phase 08 receives a complete technical handoff."* A handoff is a
deliverable, not an event — its existence does not depend on MD-008 being available, and nothing here is
fabricated to stand in for MD-008. The handoff is **prepared and submitted as Phase 08 input**; whether it has
been *received* is a founder action. The separate governance dependency on MD-008 is recorded at §9.

---

## 1. Mission runtime interfaces

| Interface | Location | Contract |
|---|---|---|
| Mission lifecycle | `core/mission/MissionEngine.ts`, `MissionStore.ts` | `createMission`, `addTask(s)`, `snapshot`, `load`. Tasks are idempotent by repeated key; divergence is reported, never silently dropped. |
| Identity | `core/mission/MissionIdentity.ts` | Mission/task/attempt ids are minted here and nowhere else. |
| Liveness / termination | `core/mission/ProcessLiveness.ts` | Persisted `processIdentity`; unknown stays unknown; `backend_unavailable` where `/proc` is absent. |
| Unified ownership | `core/mission/UnifiedOwnership.ts` | `closeMissionOwnership` takes one object. Ownership release is an observed event, not an inferred one. |
| Control plane | `core/mission-interface/MissionControl.ts` | `recoverOnStartup` (line ~320), called from `src/commands/mission.ts:323`. `integrate` is approval-gated on PUSH and a refusal changes nothing. |

## 2. Task and dependency model

`core/mission/TaskGraph.ts`. A task declares `requiredCapabilities`, dependencies and a state machine
(`PENDING → READY → ASSIGNED → …`). Only `READY` tasks are eligible for dispatch, and readiness is recomputed
from dependency completion rather than asserted by a caller.

**Namespace rule (established in MD-015).** `requiredCapabilities` draws from the *universal capability
vocabulary* in `core/execution/UniversalAdapterContract.ts` (25 axes: `nonInteractiveExecution`,
`workspaceModification`, `nativeSessionResume`, …). It is **not** a list of harness names. MD-014 compared the
two directly, which made every capability-bearing task ineligible (`missing_capabilities:nonInteractiveExecution`)
and looked like a worker fault. A requirement is now classified as a harness the worker advertises, a known
capability axis, or an unrecognised token that is surfaced to the operator rather than used to invent a refusal.

## 3. Scheduler interfaces

`core/distributed-mission/DistributedTaskScheduler.ts`. Placement is eligibility-first, then capacity. Round-robin
is **not** eligibility: a worker that has not advertised cannot be placed on. `core/distributed/FreeOnlyDispatch.ts`
admits only work whose `billingBasis` is an observation (`billingClass: 'local'`), never a claim.

`DistributedMissionCoordinator.ts` is **TEST-ONLY**. The production coordinator is
`src/commands/mission.ts` `mission workers coordinate`.

## 4. Worker authentication and transport

`core/distributed/WorkerIdentity.ts` (ed25519 challenge-response, per-mission enrolment at
`<stateDir>/worker-auth/worker-credentials.json`), `WorkerTransport.ts`, `NetworkManager.ts`.
One authority per incarnation; a second incarnation of the same worker id is refused. TLS cannot be
downgraded — the listener is `createServer(https)` with `secureConnection`, not `WebSocketServer({host,port})`.

A dispatch against a mission the worker was **not enrolled for** is correctly refused `unauthorized_mission` and
surfaces as `terminal: null`. Check enrolment before suspecting the transport.

## 5. Resource admission and reservation

`core/resources/DurableReservations.ts`. File-locked durable ledger, atomic tmp+rename writes, expired
reservations swept. Exhaustion is reported as a **refusal** (`insufficient_capacity`), not a queue that silently
overruns. Proven from the installed package: `--pool-capacity 2` with 3 dispatchable tasks → 2 COMPLETED, 2 refusals.

## 6. Ownership and fencing

`core/mission/UnifiedOwnership.ts`, `core/mission-interface/ApprovalStore.ts`. Fencing identity is
`missionId + taskId + attemptId + generation`. Mutating protocol messages are refused without a matching accepted
assignment (`unknown_assignment`); the handshake carries sequence 0 and does not advance the application counter.

## 7. Harness execution

`core/agents/universal/HarnessCapabilities.ts` holds per-harness capability axes (`CLAUDE_CODE_CAPABILITIES`,
`CODEX_CAPABILITIES`, `GEMINI_CAPABILITIES`, `OPENCODE_CAPABILITIES`, `AIDER_CAPABILITIES`, `GOOSE_CAPABILITIES`).
A controlled harness (`<name>=<path>,<args>` under `mission workers serve --harness`) is how the demonstrations run
without external providers. `UniversalHarnessAdapter.start()` will hang if driven outside its expected flow —
use the controlled path for tests.

## 8. Cross-harness continuation

`core/continuity/CrossHarnessContinuation.ts`. First production caller of `planResume`; a portable target falls
back correctly. `CrossHarnessContinuation.test.ts` 10/10. The live recipe is two different harness binaries
writing successive halves of one artifact.

## 9. Collaborative memory

`core/continuity/MemoryWriteBack.ts` + `EngineeringMemory.ts`. **No second authority is introduced.**

- `recordAttemptOutcome` writes the observation as `observed_execution`. `verified_work` is **withheld** unless
  independent verification actually ran, and the withholding is *reported* (`withheld[]`) rather than dropped.
- `recordHarnessClaim` is a separate entry point precisely so the advisory nature is visible at every call site.
  Claims land as `unverified_work` under `harness_claim`, which ranks **below** `observed_execution`; the
  `AUTHORITY_OWNED_KINDS` guard throws `MemoryAuthorityViolation` if a claim tries to occupy a strong kind.
- Idempotent by deterministic record id: re-observing an attempt is a duplicate, not a second fact.

**New in MD-015:** `MemoryWriteBack.test.ts` (8 tests, all passing) covering the withheld promotion, the claim
ceiling, idempotency, and the full **implementation → independent verification → review retrieval → review finding
→ remediation retrieval and correction → final verification** chain, including **persistence across a store
restart**. WP-04's 4-role chain is now proven.

## 10. Git workspaces and integration

`core/distributed-mission/GitWorkspaceCoordinator.ts`, `core/integration/ChangesetIntegration.ts`.
A dirty base is refused (`dirty_base_refused`) — that is correct behaviour, not a defect. Integration is
approval-gated on PUSH and one-shot: a consumed approval does not authorise the next action.

## 11. Approvals and independent verification

`core/mission-interface/ApprovalStore.ts`; `core/integration/IntegrationApproval.test.ts`. Verification is
*independent* in the sense of a separate process, directory and evidence path — it is **all on one host**. There
is no independent-host verification in Phase 07.

## 12. Durable replication

`core/distributed/ReplicationRecovery.test.ts`. An unacknowledged message survives a reconnect;
`replayUnacknowledged()` is now called from the production reconnect path. Daemon reconnect is bounded with
back-off and uses the platform-correct termination signal.

## 13. Terminal backend

`core/pty/NodePtyBackend.ts` loads the native module **lazily** through `createRequire`. Absence is reported,
not fatal: the installed package correctly reports `DEGRADED — Failed to load native module: pty.node` rather
than crashing. Prebuilds ship only for darwin-arm64/x64, so a Linux install without a build toolchain degrades —
expected, and exactly what AC-345 exercises.

## 14. Recovery

`core/continuity/StartupRecovery.ts` `recoverInterruptedMissions` (line ~92) is **test-only**; the production
caller is `MissionControl.recoverOnStartup`. Recovery re-observes attempts, which is why write-back must be
idempotent.

## 15. Known limitations and genuine external blockers

| Item | State |
|---|---|
| **P07-D-33 herdr 0.1.23 absent** | **BLOCKED and preserved.** No upstream repair was reattempted in MD-015. Verified again: `herdr` is not installed; `src/core/terminal` runs **38 passed / 19 skipped** — the herdr-dependent tests are *skipped*, not falsely passed. Degraded-safe is distinct from successful live verification and must not be reported as the latter. |
| **MD-008 absent** | The AC-358 *handoff deliverable* is prepared without it; the governance dependency is recorded, not fabricated. |
| **AC-343/344** | **Now PASS** from the installed package (see §16). |
| **npm install of the tarball failing** | **RESOLVED — was environmental, not a package defect.** `/tmp` is a 992 MB tmpfs that fills (`ENOSPC`) producing empty dep dirs and no lockfile; orphaned coordinator processes also made every CLI call hang. Installing under `/home/user` on real disk succeeds: `added 96 packages in 20s`. |
| **No independent-host verification** | Every "independent" check is a different process on the same host. Stated as a limitation, not a substitute for external verification. |
| **Dev-only dependency advisories** | 10 findings, all build/test-only; production closure is clean (`npm audit --omit=dev --audit-level=high` → 0). See `MD-015-DEPENDENCY-AUDIT.md`. |

## 16. Installed-package evidence (MD-015, supersedes MD-014's PARTIAL)

Package `eamilos-cli-1.9.0.tgz`, 1358 files, installed with `--ignore-scripts` into isolated
`/home/user/.md015/install/app` (**96 packages in 20 s**).

| Demonstration | Result |
|---|---|
| Version + startup | `eamilos --version` → `1.9.0` |
| node-pty degradation | `DEGRADED — Failed to load native module: pty.node` (accurate, non-fatal) |
| Mission creation | `mission create` → `mission_c28eeb0d-…` |
| Coordinator startup | listening `127.0.0.1:7958` |
| Two authenticated workers | worker-A and worker-B both authenticated, distinct incarnations |
| Parallel execution | two controlled-harness tasks completed, exit 0 |
| **Actual overlap** | starts **9 ms apart**, durations 1220 ms / 1212 ms → overlap proven, not inferred |
| Free Only / pool capacity | `--pool-capacity 2`: capacity 2, **2 refusals** (`insufficient_capacity`) |
| Live admission refusal | same run, refusal recorded with worker id and reason |
| Outcome + cleanup | tasks COMPLETED, workers terminated, state dirs left consistent |

## 17. How to run it

```bash
# from packages/cli — deps hoist to the repository ROOT
node ../../node_modules/typescript/bin/tsc -p tsconfig.json --noEmit    # type gate (~20 s when /tmp is clear)
node ../../node_modules/vitest/vitest.mjs run                           # 239 files / 1940 tests
node ../../node_modules/typescript/bin/tsc -p tsconfig.build.json       # build -> dist/index.js
```

Run vitest **from `packages/cli`**: from the root it collects stale `dist` output. Install packages under
`/home/user`, **never `/tmp`**. Before timing any CLI command, run `ps aux | grep "[i]ndex.js"` and kill strays —
a 3.5-hour-old orphan coordinator will make every invocation hang silently.

## 18. How future graph engineering reuses these authorities

Multiply the existing task/attempt model; do not add a second scheduler, a second ownership registry, a second
replication ledger or a second memory authority. A graph node is a task with dependencies; a graph edge is a
dependency. Eligibility, capacity, fencing and verification are already per-task and compose to a graph without
new authority. Termination still requires observation; a claim is still not evidence.
