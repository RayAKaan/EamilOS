# MD-014 — Phase 07 Completion Report

Candidate `3b7c224` on `engineering/phase-07-parallel-distributed-execution`, baseline `6065783`
(`md013-final-candidate`). Working tree clean; baseline verified as ancestor; 17 commits ahead.

**Acceptance is withheld. 222 of 360 acceptance requirements have named evidence; 138 do not.**

---

**1. Ten work packages were executed. Six are closed, three are closed with stated limits, one is split.**

WP-01 acceptance baseline · WP-02 `P07-D-12` · WP-03 cross-harness continuation · WP-04 memory write-back
(partial) · WP-05 transport and replication · WP-06 resource authority and fencing · WP-07 remaining defects ·
WP-08 360-requirement adjudication · WP-09 installed-package verification (partial) · WP-10 closure.

**2. Six production defects were found by verification and fixed, not by inspection.**

*Replay was dead twice over* — `replayUnacknowledged()` had no caller, and once wired, the handshake drew from
the application sequence counter, so every replayed message was refused `sequence_gap`. Replay was structurally
impossible on any reconnect. The daemon also never reconnected, so the path was unreachable in production.

*The production coordinator ignored worker capability* — placement was `admittedWorkers[index % length]`, round
robin, while `worker:capabilities` arrived and was discarded. A task requiring a capability no worker had was
offered anyway and failed at launch with an error that said nothing about eligibility.

*NetworkManager could be downgraded* — passing `key`/`cert` to `WebSocketServer` with `port` does not create a
TLS listener in the installed version: a **plaintext client completed the upgrade against a `requireTLS`
controller**. Its `ws://` refusal also used `require()` in ESM source, so the operator got
`ReferenceError: require is not defined` instead of `INSECURE_CONNECTION`. `startController` emitted an event and
opened no socket.

*Integration bypassed approval entirely* — `integrate()` merged into a branch without consulting the approval
store, so `requireApprovalFor: ['PUSH']` did not stop it.

*A repeated idempotency key silently lost work* — `addTask` returned the OLD task and discarded the caller's
input; `addTasks` did not dedupe in-batch at all, so one key meant two things on two paths.

*The installed package could not start* — `node-pty@1.0.0` ships no `linux-x64` prebuild and was imported
eagerly, so the native addon loaded at module load and killed every command, `--version` included.

**3. Every claim in this phase was established by execution, and the six defects above each have a
counterfactual.** Disposable worktrees cut from `6065783`, tests copied in, failures observed, worktrees removed:
replay 5/6 fail · integration approval 2/3 · idempotency 3/6 · resource ledger 7/11 · liveness 3/7.

**4. The audit finding that opened this phase was correct and is now quantified.**
The MD-013 report cited all 360 requirements while only **2 of 354 rows named a test file**. MD-014 raised
AC IDs traceable to a named test from **186 to 215**, and adjudicated all 360 individually:
**211 named tests · 5 executed gates · 5 live runs · 1 declared · 137 prose-only · 1 blocked**.

**5. The verification gate was executed, not asserted.**
`tsc --noEmit` exit 0 · **696 suites / 1 932 tests discovered, executed, passed; 0 failed; 0 skipped** ·
production build ok · `npm audit` 0 critical, 4 high, 6 moderate.

**6. Live, multi-process evidence — not fixtures.**
Two authenticated workers, real harness processes: runnable task COMPLETED pid 217214 exit 0; capability task
refused `worker-A:missing_capabilities:gpu-cluster`. Pool capacity 2 with 4 tasks: 2 COMPLETED, 2 refused. bash
pid 147474 → python3 pid 147478 across genuinely different executables. Memory 0 → 240 chars across separate
processes. Reconnect `connected → disconnected → reconnect_refused → reconnected`.

**7. WP-04 is the one work package not fully delivered, and it is recorded as such.**
Write-back and one role→role reuse hop are proven. The full implementation → review → remediation → final
verification chain is **not** proven, and `MemoryWriteBack.ts` still has **no test file**.

**8. WP-09 delivered the installed-package check with its limits stated.**
Package 1.9.0 built (1 466 142 B, 1 358 files) and run from `/tmp/pkgtest5`, outside the source tree:
`--version` → `1.9.0`, mission create/status OK. **AC-343 and AC-344 are PARTIAL**, not PASS — no parallel
dispatch and no live admission refusal were run from the installed tree. A full `npm install` of the tarball
**did not complete on this host** (883 s → incomplete tree; then 300 s → 0 files), recorded rather than hidden.

**9. Two items remain blocked, with unchanged causes.**
`P07-D-33` (herdr 0.1.23 absent — socket permissions cannot be inspected without it; safe degradation *is*
implemented and tested). `P07-AC-358` (no MD-008 source; a handoff cannot be delivered to unauthorised work).

**10. The cumulative archive was verified by actual restoration, not by its existence.**
`md014-final-<candidate>.bundle` — *"The bundle records a complete history."* Cloned into a clean directory,
**built from scratch** (`dist/index.js` produced there), and **18/18 tests passed in the restored tree**.

**11. Nothing was self-granted, and no authority was duplicated.**
No founder acceptance recorded. No Phase 08 implementation, no remote push, no merge. All fixes extend existing
authorities — `PlanResume`, `ensureControlApproval`, `withFileLock`, `ProcessLiveness`, the replication ledger —
rather than creating a competing one.

**12. The remaining gap is evidence, not implementation.**
137 requirements describe behaviour that exists but that no test or execution names — concentrated in the
inventory checkpoints (CP-01, CP-02), identity separation (CP-03), and regression demonstrations (CP-23
AC-336…340). Counting those as pass would be the same error the MD-013 report made.

**13. Programme arithmetic, unchanged and unaltered retrospectively.**
24 checkpoints × 15 = 360 requirements; Phase 07 = 9 programme points; checkpoint weight 101 normalized to 100;
cumulative planned after Phase 07 = 60%. **Earned 222/360 · accepted 0 · withheld 360.**

**Phase 07 is submitted for founder acceptance on the evidence above, with 138 requirements undemonstrated.**
