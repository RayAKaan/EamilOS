# MD-014 — Phase 07 Technical Handoff (for Phase 08, not yet authorised)

Candidate: `be8b44f` on `engineering/phase-07-parallel-distributed-execution`.
Baseline: `6065783` (`md013-final-candidate`), verified ancestor. 16 commits ahead, working tree clean.

This document hands over state. It does **not** begin Phase 08, and no Phase 08 work exists in this repository.

## 1. What Phase 08 inherits, subsystem by subsystem

| Subsystem | Entry point | State |
|---|---|---|
| Mission lifecycle | `core/mission/MissionEngine.ts`, `MissionStore.ts` | Stable. `addTask`/`addTasks` now share one idempotency rule. |
| Liveness / termination | `core/mission/ProcessLiveness.ts` | Stable. Persisted `processIdentity`; unknown stays unknown; `backend_unavailable` on hosts without `/proc`. |
| Worker protocol | `core/distributed/WorkerTransport.ts` | Stable. ed25519 challenge-response, TLS optional, replay-on-reconnect, one authority per incarnation. |
| Worker daemon | `core/distributed/WorkerDaemon.ts` | Stable. Bounded reconnect with back-off; platform-correct termination signal. |
| Shared pool | `core/resources/DurableReservations.ts` | Stable. File-locked durable ledger, atomic tmp+rename, expired reservations swept. |
| Cross-harness continuation | `core/continuity/CrossHarnessContinuation.ts` | Stable. First production caller of `planResume`; portable falls back correctly. |
| Engineering memory | `core/continuity/MemoryWriteBack.ts`, `EngineeringMemory.ts` | Write-back works; `verified_work` withheld unless verification ran. **No test file for `MemoryWriteBack`.** |
| Network transport (WS) | `core/distributed/NetworkManager.ts` | Controller now listens; TLS cannot be downgraded; worker listener uses the same rule. |
| Integration | `core/mission-interface/MissionControl.ts:integrate` | Approval-gated on PUSH; refusal changes nothing. |
| PTY | `core/pty/NodePtyBackend.ts` | Native module loaded lazily; absence is reported, not fatal. |

## 2. Contracts a Phase 08 change must not break

1. **Termination requires observation.** `unknown` never independently establishes termination. A digest, a
   disconnect, an expired lease, a missing terminal or a cancellation request are not evidence of an ending.
2. **One authority each.** `ProcessLiveness`, `OwnershipRegistry`, `ReplacementGate`, the replication ledger and
   the Phase 05 memory authority are the authorities. Do not add a second one beside them.
3. **Fencing is `missionId + taskId + attemptId + generation`.** Mutating protocol messages are refused without a
   matching accepted assignment; the handshake carries sequence 0 and does not advance the application counter.
4. **Unknown capability is not eligibility.** A worker that has not advertised cannot be placed on.
5. **Free Only may not be weakened.** `billingBasis` must be an observation, not a claim.
6. **Idempotency:** repeated key → existing task; divergence is reported, never silently dropped.
7. **Approval consumption is one-shot.** A consumed approval does not authorise the next action.

## 3. Known defects and gaps Phase 08 should expect

| Item | Detail |
|---|---|
| `MemoryWriteBack` has no test | Wired into `mission workers coordinate --memory-dir` and proven live, but nothing asserts it in the suite. |
| WP-04 4-role chain unproven | Write-back and one role→role reuse hop are proven. The full implementation→review→remediation→final-verification chain is **not**. |
| AC-343/344 PARTIAL | Installed-package verification ran the entry point and mission lifecycle but no parallel dispatch or admission refusal from the installed tree. |
| Full `npm install` of the tarball fails to complete here | 883 s producing an incomplete tree; then a 300 s timeout with 0 files. Environment limit, recorded in `MD-014-INSTALLED-PACKAGE.md`. |
| herdr 0.1.23 absent | P07-D-33 BLOCKED. Herdr socket permissions cannot be inspected without herdr installed. Safe degradation *is* implemented and tested. |
| 137 PROSE-ONLY ACs | See `MD-014-AC-ADJUDICATION.md`. These are implemented behaviours with no named evidence. |
| npm audit | 0 critical, 4 high, 6 moderate, 10 total. Not remediated in this cycle. |
| No independent-host verification | Every "independent" check in MD-014 is a different process or directory on the same host. |

## 4. How to run the project

```bash
# from packages/cli (deps hoist to the repository ROOT)
node ../../node_modules/typescript/bin/tsc -p tsconfig.json --noEmit        # type gate
node ../../node_modules/vitest/vitest.mjs run                              # full suite
node ../../node_modules/typescript/bin/tsc -p tsconfig.build.json          # build -> dist/index.js
```

Run vitest **from `packages/cli`**, never from the repository root: from the root it collects stale `dist` output.

Environment used for the live demonstrations: `HOME=/tmp/fakehome2`,
`PATH=/home/user/.local/bin:/usr/local/bin:/usr/bin:/bin`, `EAMILOS_STATE_DIR` pointing at a scratch directory.

## 5. Reproduction recipes for the live evidence

| Claim | Recipe |
|---|---|
| Eligibility refusal | `mission workers coordinate --mission <id> --harness controlled --port N --expect 2 --dispatch --json` with a task requiring an absent capability → `ineligibleTasks` names the per-worker reason. |
| Shared-pool refusal | same, with `--pool-capacity 2` and 4 READY tasks → 2 COMPLETED, 2 `insufficient_capacity`. |
| Replay on reconnect | `ReplicationRecovery.test.ts` "an unacknowledged message survives a reconnect"; or kill and restart a coordinator on the same port and read the daemon journal: `connected → disconnected → reconnect_refused → reconnected`. |
| Cross-harness continuation | `/tmp/xharness` recipe in the WP-03 commit: bash harness writes HALF-ONE, python3 writes HALF-TWO, different pids, `continued: true`. |

Worker enrolment is **per mission** (`<stateDir>/worker-auth/worker-credentials.json`). A dispatch against a
mission the worker was not enrolled for is correctly refused `unauthorized_mission` and surfaces as
`terminal: null`. Check enrolment before suspecting the transport.

## 6. State carried outside the repository

Everything under `/tmp` is scratch and will not survive: `/tmp/demo`, `/tmp/xharness`, `/tmp/pkgtest5`,
`/tmp/restore14`, `/tmp/tls5`. Bundles live in `/home/user/eamilos-archive/` (33 files).
