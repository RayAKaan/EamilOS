# PHASE 07 — 30-ITEM CONSOLIDATED ACCEPTANCE REPORT

Status: **CONTROLLED VERIFICATION COMPLETE. NOT FOUNDER-ACCEPTED.**

This report distinguishes, throughout, five things that are routinely conflated:

| Term | Meaning here |
|---|---|
| development completion | the code is written and committed |
| controlled verification | a test in this repository exercises it and passes |
| installed-product verification | the packaged artifact executes it outside the source tree |
| external verification | a machine other than this one, or a real external service, exercised it |
| founder acceptance | the founder has accepted it. **Never granted by me.** |

Nothing in this report is founder acceptance.

## The 24 checkpoints

| CP | Requirement range | PASS | PARTIAL | BLOCKED |
|---|---|---|---|---|
| CP-01 | 001–015 | 15 | 0 | 0 |
| CP-02 | 016–030 | 14 | 1 | 0 |
| CP-03 | 031–045 | 15 | 0 | 0 |
| CP-04 | 046–060 | 15 | 0 | 0 |
| CP-05 | 061–075 | 13 | 2 | 0 |
| CP-06 | 076–090 | 15 | 0 | 0 |
| CP-07 | 091–105 | 15 | 0 | 0 |
| CP-08 | 106–120 | 15 | 0 | 0 |
| CP-09 | 121–135 | 15 | 0 | 0 |
| CP-10 | 136–150 | 15 | 0 | 0 |
| CP-11 | 151–165 | 15 | 0 | 0 |
| CP-12 | 166–180 | 15 | 0 | 0 |
| CP-13 | 181–195 | 15 | 0 | 0 |
| CP-14 | 196–210 | 12 | 3 | 0 |
| CP-15 | 211–225 | 15 | 0 | 0 |
| CP-16 | 226–240 | 14 | 1 | 0 |
| CP-17 | 241–255 | 14 | 1 | 0 |
| CP-18 | 256–270 | 14 | 1 | 0 |
| CP-19 | 271–285 | 11 | 4 | 0 |
| CP-20 | 286–300 | 14 | 1 | 0 |
| CP-21 | 301–315 | 12 | 3 | 0 |
| CP-22 | 316–330 | 15 | 0 | 0 |
| CP-23 | 331–345 | 9 | 6 | 0 |
| CP-24 | 346–360 | 13 | 1 | 1 |
| **TOTAL** | 001–360 | **335** | **24** | **1** |
## The 30 items

### 1. Repository identity and baseline
Branch `engineering/phase-07-parallel-distributed-execution`, HEAD recorded at each checkpoint. Host:
Linux 6.1.190+ x86_64, 2 vCPU, 1982 MB RAM, Node v20.20.2, herdr 0.1.23, JuiceFS 20 GB. Every performance
number in this programme is bounded by that table. **PASS** (P07-AC-001).

### 2. Predecessor recovery (CP-19 reconciliation)
Phase 06 commits identified and preserved; the Phase 07 branch was cut from
`engineering/phase-06-herdr-terminal-integration @ 62e0c62` unmodified. Uncommitted Phase 06 work preserved
before modification. Cumulative bundles restore-verified at each milestone. **PASS**.

### 3. Herdr Core repair — CLOSED AS BLOCKED_ENVIRONMENT
Diagnosed to root cause and **not repaired**, honestly.

| Probe | Result |
|---|---|
| PTY child signal state | `SigIgn 0x4` — SIGINT is deliverable |
| `hc interrupt <t>` on a live child | `{"key":"ctrl+c","outcome":"unknown"}` after **10 022 ms**, child still alive |
| Reproduction on a pristine isolated core | **Reproduces** (`/tmp/iso/{home,state}`) |

**P07-D-33: BLOCKED_ENVIRONMENT — upstream herdr 0.1.23.** 10 of 12 probes work. The repair rule
(MD-011 §2.5) forbids repeating an unsuccessful repair, so no further attempt was made. No new terminal
backend was introduced to dodge the diagnosis, and the compatibility baseline was not silently changed.

### 4. `record-terminal` validated
Records an association and launches nothing. Validates against the **real mission**: an unknown task is
refused with `task_unknown` and exit 1. Verified in-process and from the installed package. **PASS**.

### 5. The scheduler actually enforces concurrency
Not merely configured to. Measured with real processes and timestamp overlap:

| Concurrency | Tasks | Elapsed | Peak overlap |
|---|---|---|---|
| 1 | 4 | 870 ms | **1** |
| 2 | 4 | 458 ms | **2** (0.53× sequential) |
| 4 | 8 | 448 ms | **4** |

Throughput 8.57 → 21.58 tasks/s at c=3, i.e. **2.52×, not 3×** — the fixed prologue is stated rather than
rounded away. **PASS**.

### 6. TUI wired, and CLI/TUI agreement proven
`tui/mission-source.ts` reads the same source the CLI does, so a view cannot disagree with the state. The
CLI tests run the **production binary**, not a reducer. **PASS**.

### 7. Security boundary inventory
`CP-20-security-boundary-inventory.md` enumerates the boundaries and the known bypass attempts: worker
authentication ordering, protocol size/version/placeholder validation, replay, fence generations, path
traversal, absolute paths, symlink escape, cross-workspace access, credential redaction, resource-policy
bypass, and completion authorisation. **PASS**, with redaction of *arbitrary* harness output recorded as
**PARTIAL** (P07-AC-296): secret-bearing context is excluded and never rendered, but free-form output from a
harness is not scrubbed.

### 8. Protocol validation (size / version / replay)
- Oversize: a real socket writing `MAX_LINE_BYTES + 1024` with no newline → peer dropped, `onOversize` fired
  once, **0 lines delivered**.
- Version and placeholder refusals: `validateEnvelope` never throws on `null | undefined | 42 | 'str' | [] |
  {}` and refuses placeholder senders.
- Replay: a replayed ownership message cannot restore stale authority. **PASS**.

### 9. Injection
POSIX command construction takes **no shell**, so no injection surface exists. The win32 re-interpretation
path (`shell: true`) has a detector, written and tested. **PARTIAL**: the detector is **not yet applied at
the `TerminalSessionManager` call site** (P07-AC-293). That is a recorded gap, not a closed item.

### 10. Traversal, symlink, cross-workspace
`PathValidator`: `../outside.txt` → `PATH_TRAVERSAL`; `/etc/passwd` → `ABSOLUTE_PATH`; `''` → `EMPTY_PATH`;
in-workspace symlink → `SYMLINK_ESCAPE`; sibling workspace → refused. Verified by rule, not by message.
**PASS**.

### 11. Credential redaction
Secret-bearing context is excluded by default and never rendered (ContinuitySecurity 209). **PARTIAL** for
the same reason as item 9: raw harness output is not scrubbed.

### 12. Resource-policy bypass
A recovery plan cannot grant eligibility the policy withholds (ContinuitySecurity 216); the resource gate
admits no resource without policy agreement (D-02a) and dispatches the harness the resource authority chose,
not the requester's preference (D-02b). **PASS**.

### 13. Completion authorisation
Four independent untrusted paths were each shown to leave a task short of COMPLETED: a harness report, an
on-disk artifact, `{workerReported:'COMPLETED',exitCode:0}`, and a lease release. `READY → COMPLETED`
throws. **A harness saying it succeeded is a claim; verification is the authority.** **PASS**.

### 14. CP-17 integration re-audit
Integration respects conflict policy and preserves the candidate branch on an actual Git conflict;
verified integration is exercised with **real Git operations** — commit, `--no-ff` merge, and
`merge-base --is-ancestor` against `HEAD`, not a file-existence check. **PASS**, with the approval-policy
branch recorded **PARTIAL** (P07-AC-249).

### 15. Lock audit
Every sync caller uses `withFileLock`; `ArtifactAdmission` uses `withFileLockAsync`. The specific defect the
directive asked about — **an async callback inside a sync lock** — **does not exist**: `withFileLock` cannot
wrap async, and no caller attempts it. Worktree lock identity is keyed on the worktree, not the task.
**PASS**.

### 16. Dependency audit with exit status
| Command | Exit | Findings |
|---|---|---|
| `npm audit --omit=dev` | **0** | 0 |
| `npm audit` (positive control) | **1** | 10 (4 high, 6 moderate) over 268 dev deps |

All 10 are dev toolchain (vitest, vite, postcss, source-map-js, brace-expansion, glob, minimatch, rimraf).
**Recorded, not suppressed.** Fixes cross major versions and are deliberately deferred. **PASS**.

### 17. Reproducible benchmarks against the recorded baseline
Composition is recorded with every number (host, workload, worker model, concurrency) and synthetic
scheduling results are kept separate from real execution results (P07-AC-314). Claims are bounded by what was
actually measured, and unmeasured items are listed as unmeasured rather than filled in (P07-AC-315). **PASS**.

### 18. Two real performance defects found by measurement
| Stage | 10 tasks | 100 tasks | Growth |
|---|---|---|---|
| Before | 1.2 ms | 594 ms | **494×** |
| After schema fix | — | — | 49.9× |
| After `addTasks` | 0.31 ms | 2.47 ms | **3.6× — linear** |

`MissionStore.save()` re-validated every task on every write while `addTask` wrote per task (O(N²)); then the
O(N) writes of an O(N) document remained. Both fixed; validation is still performed at creation and on
`get()`. **PASS**.

### 19. End-to-end demonstration on a real repository
Real Git repo, real worktrees, real child processes. Sequential and parallel missions, dependencies enforced
mid-execution, isolation proven by `git worktree list`, real process pids recorded. 14 tests. **PASS**.

### 20. Exact cancellation — the item that was wrong and is now right
The first version cancelled the **whole mission** and passed while proving the opposite of "preserves
unrelated execution". `MissionTaskDispatcher` had no per-task cancellation at all.

It now has `cancelTask(missionId, taskId)`, addressing one attempt through the harness execution id reported
by `onExecution` and passed to `HarnessAdapter.cancel(executionId)`. The test asserts **two live child
processes at cancellation time and exactly one kill**, with the survivor reaching VALIDATING and its file
intact. Three attempts were needed because the test kept passing vacuously — a no-op stub "cancelled"
nothing; `preferredHarnessId` is only a +25 score hint so it never pinned the task; and `onExecution` fires
**before** the adapter spawns. **PASS**.

### 21. Competitive execution — three attempts to make it mean anything
1. asserted two dispatches happened, read **no evaluation** — would pass with the evaluator deleted.
2. called the production `CompetitiveExecutor` with `policy: undefined` — refused with 0 candidates, passed
   on `is defined`.
3. prose acceptance criteria the verifier cannot evaluate — every candidate rejected, `accepted = null`.

Working version: authorising policy, machine-checkable criteria, `accepted !== null`, two candidates in two
distinct workspaces, selection rationale naming branch and base commit. **PASS**.

### 22. The 10 mandated failures
| # | Mandated failure | Result |
|---|---|---|
| 1 | Concurrency is only configured, not enforced | Counterfactual CF-2 + measured peak overlap |
| 2 | A harness self-report completes a task | CF-3: task stays VALIDATING |
| 3 | Dependency satisfied by a merely truthy predecessor | CF-5: successor does not run |
| 4 | Cancellation is mission-wide | 322 rewritten; 1 of 2 killed |
| 5 | Competition without evaluation | 323 rewritten; `accepted` asserted non-null |
| 6 | Isolation claimed but a shared directory used | CF-2: one directory = repo root |
| 7 | Completion authorised by an on-disk artifact | P07-AC-297 four-path test |
| 8 | Stale generation accepted after replay | Phase20Security fence test |
| 9 | Oversize protocol line buffered unboundedly | Real socket: dropped at bound |
| 10 | An unavailable integration reported as success | Installed CLI prints `Unknown (2)` |

**PASS** — each of these was a real defect or a real vacuous test at some point, not a hypothetical.

### 23. Clean install outside the source tree
Build → `npm pack` (1 365 651 bytes, 1328 files) → `npm install` into `/tmp/p07installed` →
`readlink -f` proves it does **not** resolve back into `/home/user/eamilos`. **0** non-declaration `.ts`
files shipped; 663 `dist/*.js`. Installed `--version` → 1.9.0; `mission create/status/terminals/
record-terminal` all run against real state and refuse an unknown task with exit 1. **PASS**, with
P07-AC-343/344 **PARTIAL**: a *parallel* workload and ownership expiry were not driven from the installed
binary.

### 24. Full verification gate
Both TypeScript configs exit **0**. Suite: **217 files / 1735 tests, 0 failed, 0 skipped, 0 timed out**.
Discovered = executed = passed. **PASS**.

### 25. The interpretation of the 1 BLOCKED and 24 PARTIAL items
Listed in full below, with the reason each is not a PASS. **PARTIAL is not a soft PASS**: it means the
behaviour is demonstrated on one path and not on the general case the text describes.

### 26. Programme arithmetic correction
Weights **total 101**, not 100. What is normalised is the *checkpoint weight* (× 100/101), not the
programme allocation: **Phase 07 holds exactly 9 percentage points**, and its contribution is
(normalised weight × 9/100). The figure 8.91 that appeared in the previous revision was produced by
applying the 100/101 factor to the 9-point allocation itself, which is a category error — it shrinks
the programme's share rather than renormalising the scale the shares are measured on. **9, not 8.91.**
Corrected here; the previous figure is withdrawn.

### 27. Allocations
| Phase | Planned | Earned | Accepted | Withheld |
|---|---|---|---|---|
| 06 | 51.00 | 43.00 | **0.00** | 51.00 |
| 07 | 9.00 | 9.00 (claimed) | **0.00** | 9.00 |

**Accepted is 0 for both phases. Acceptance is not mine to give.**

### 28. MD-008 — recovery failed, reconstruction refused
Exhaustive search: working tree, all docs, git history **including deletions**, every branch and tag, and the
archive directory. **No Phase 08 directory, no MD-008 text, no deleted MD-008 file in history, no Phase 08
bundle.** The text does not exist here and cannot be recovered.

Reconstruction was **refused**. Any 24 checkpoints and 360 identifiers I wrote would be my design decisions
wearing the original's names, and scoring Phase 08 against them would manufacture a governed programme that
does not exist. Offered instead: a proposed Phase 08 specification standing entirely outside the historical
weighting, requiring founder approval — deliberately **not** written in this cycle, because the founder asked
for Phase 07 completion and producing 360 invented requirements unasked would be scope substitution.
**Phase 08: BLOCKED_FOUNDER_INPUT. Phase 09 CP-01/CP-07/CP-16: unreachable.**

### 29. Remaining defects and gaps
| Item | State |
|---|---|
| P07-D-12 | **OPEN (P1)** — `mission run` liveness always `'unknown'`; a dead claim is unreleasable |
| P07-D-33 | **BLOCKED_ENVIRONMENT, OPEN** — herdr 0.1.23 PTY interrupt |
| win32 shell detector | written and tested, **not applied** at `TerminalSessionManager` |
| Worker registry | consulted for placement→lease, **not** by `MissionTaskDispatcher` |
| Multi-node transport / peer auth | **MD-013 §§6-7: loopback authenticated transport IMPLEMENTED** — real Ed25519 handshake over real sockets, 17/17 refusal-code tests, and 4 tasks executed by 2 separate worker processes at peak 4 concurrent harnesses. **Multi-MACHINE still not verified**; transport binds loopback and there is no remote-shell path. |
| `NativeSessionContinuation` | decision-only; continuation across a process restart not exercised |
| herdr socket auth | **unproven** |
| Redaction | secret context excluded; raw harness output not scrubbed |
| Archives | same-host only; external retrievability **NOT ESTABLISHED** |
| CP-11 engineering memory | **CLOSED by MD-013 §12** — reuse implemented and demonstrated in separate processes. No write-back and no role-to-role loop; see P07-AC-160 row. |
| Memory measurement | heap deltas unobservable inside the vitest runner (no `--expose-gc`) |
| Phase 02–06 regressions | covered by one run, not separately identified per phase |

### 29a. MD-013 increment — what changed after MD-012
| MD-013 stage | Requirement | State |
|---|---|---|
| §4 | candidate preservation | Tag `md013-baseline` = `552db44`; 28 recovery bundles; all counterfactuals run in disposable worktrees cut from the baseline and removed afterwards, with candidate identity re-verified after each |
| §5 | worker authentication | **IMPLEMENTED** (`435ff9f`, `39bfa8c`) — Ed25519 challenge-response, real refusals, 15 tests, CF 14/15 fail on a rubber-stamp auth |
| §6 | distributed transport | **IMPLEMENTED** (`097eb48`) — real sockets, 17 tests covering oversize, sequence gap, stale generation/incarnation, pre-auth refusal; **loopback only, no multi-machine claim** |
| §7 | separate-worker execution | **IMPLEMENTED** (`5a689d6`, `1676718`) — 4 tasks across 2 separate OS processes, 4 distinct harness PIDs, peak 4 concurrent, per-worker workspace roots. **Same-host.** |
| §8 | durable replication | **IMPLEMENTED** (`5b8b477`) — per-attempt atomic records with sha256 digests in each worker's own state dir; redelivery returns the original, not a recomputation; tampered records refused. **Same-host durability.** |
| §9 | ownership / liveness safety | **IMPLEMENTED** (`fe3ca79`) — replacement requires positive recorded evidence of an OS exit; disconnect, missed heartbeat, missing terminal, cancellation request, lease expiry and superseded incarnation all refuse; CF 11/14 fail on a permissive gate |
| §10 | shared-pool + Free Only | **IMPLEMENTED** (`ddf8d77`) — the existing policy now governs a distributed dispatch; metered/unknown/subscription-included/declared-only claims refused; **no rule relaxed**, no fixture recorded as a provider observation. **Same-host; no provider credentials (F-02)** |
| §12 | P07-AC-160 collaborative memory | **IMPLEMENTED** (`6b6acf3`) — see the P07-AC-160 row. No write-back, no handoff loop |
| §11, §13-§15 | cross-worker/harness continuation, integration approval, installed product, Windows | **NOT DONE** — named as remaining, not claimed |

Suite at this point: **227 files / 1860 tests.**

### 30. Founder acceptance — NOT GRANTED, AND NOT GRANTABLE BY ME
Phase 07 is submitted with **335 PASS / 24 PARTIAL / 1 BLOCKED**. The 25 non-PASS items are named
individually below. Nothing here asserts external durability: all archives exist on this host, and no push,
merge to a remote, force-push or history rewrite was performed. No external AI harness was installed,
authenticated or charged (F-02), whose only relaxation was for Herdr Core — and that relaxation produced a
BLOCKED_ENVIRONMENT finding rather than a pass.

**Development completion: yes. Controlled verification: yes. Installed-product verification: partial.
External verification: not performed. Independent validation: none. Founder acceptance: withheld.**

## Every non-PASS item, individually

### PARTIAL (24)

| ID | CP | Requirement | Why not PASS |
|---|---|---|---|
| P07-AC-020 | CP-02 | Existing replication and event infrastructure is inventoried. | CP-02 audit lists replication/event infrastructure; DURABLE replication is absent, recorded as a gap |
| P07-AC-062 | CP-05 | Unknown mandatory eligibility blocks assignment. | unknown ownership blocks execution (UnifiedOwnership 7); "unknown mandatory eligibility" for every eligibility dimension not enumerated |
| P07-AC-066 | CP-05 | Workspace requirements are enforced. | workspace requirements enforced by isolator refusal; not enumerated as an eligibility dimension |
| P07-AC-201 | CP-14 | Fencing generations advance according to authoritative policy. | FencedOwnership generation advance tested; "authoritative policy" for advance amounts not enumerated |
| P07-AC-203 | CP-14 | Stale start requests are rejected. | stale completion/integration rejected by same fence; stale START specifically not isolated |
| P07-AC-205 | CP-14 | Stale reservation mutations are rejected. | CognitiveGraph stale mutations rejected; distributed RESERVATION mutations not isolated |
| P07-AC-239 | CP-16 | Resource exhaustion can trigger an authorized cross-worker or cross-harness continuation. | TuiResourceRouting D-02a/D-02b route on resource authority; cross-WORKER exhaustion handoff not run multi-node |
| P07-AC-249 | CP-17 | Integration respects conflict and approval policy. | ChangesetIntegration records conflict/approval policy; approval-policy branch not exercised end to end |
| P07-AC-263 | CP-18 | Workspace locality can influence eligible ranking. | SchedulingOptimization ranks on locality inputs; locality influencing RANK measured only indirectly |
| P07-AC-276 | CP-19 | Resource waiting reasons are visible. | RestartRecovery recovers waiting state; user-facing waiting REASON not surfaced in the CLI view |
| P07-AC-277 | CP-19 | Workspace and integration conflicts are visible. | conflict surfaced by isolator refusal; CLI visibility of workspace/integration conflicts not asserted |
| P07-AC-282 | CP-19 | Recovery and continuation information is visible. | recovery/continuation surfaced in status view; continuation info is decision-only (NativeSessionContinuation) |
| P07-AC-283 | CP-19 | User-facing controls invoke actual authoritative operations. | TUI commands invoke dispatch; not every user-facing control proven to reach the authoritative operation |
| P07-AC-296 | CP-20 | Credential-bearing information is excluded from inappropriate context and logs. | CP-20 inventory + Phase20Boundaries + ContinuitySecurity 209: secret context excluded and never rendered; redaction of ARBITRARY harness output not tested |
| P07-AC-308 | CP-21 | CPU and memory behavior are measured. | standalone probe: 17.5/3.27/2.25 kB per task at 100/1000/2000 — sublinear; heap delta not observable inside vitest |
| P07-AC-310 | CP-21 | Event and artifact storage growth are inspected. | ContinuityCheckpoint 077 characterises storage growth per mission/kind; artifact growth not measured |
| P07-AC-312 | CP-21 | Repeated worker interruption and recovery are exercised. | RestartRecovery 171/172 interruption categories; repeated INTERRUPTION-and-recovery cycle across workers not run |
| P07-AC-337 | CP-23 | Applicable Phase 03 regression demonstrations are executed. | Phase 03 regression covered by the single 217-file run, not a separately identified per-phase demonstration |
| P07-AC-338 | CP-23 | Applicable Phase 04 regression demonstrations are executed. | Phase 04 regression covered by the single 217-file run, not separately identified |
| P07-AC-339 | CP-23 | Applicable Phase 05 regression demonstrations are executed. | Phase 05 regression covered by the single 217-file run, not separately identified |
| P07-AC-340 | CP-23 | Applicable Phase 06 regression demonstrations are executed. | Phase 06 regression covered by the single 217-file run, not separately identified |
| P07-AC-343 | CP-23 | Installed production entry points execute applicable parallel workloads. | installed --version/create/status/terminals executed; a PARALLEL workload was not run from the installed entry point |
| P07-AC-344 | CP-23 | Installed production entry points exercise applicable ownership and resource restrictions. | installed record-terminal refused unknown task (exit 1); ownership expiry exercised in-process, not from the installed binary |
| P07-AC-357 | CP-24 | External archive retrievability is accurately classified. | archives are same-host; external retrievability classified as NOT ESTABLISHED |

### BLOCKED (1)

| P07-AC-358 | CP-24 | Phase 08 receives a complete technical handoff. | no Phase 08 specification exists (MD-008 absent) — handoff cannot be addressed to a specification that does not exist |

## Appendix — all 360 requirements

| ID | CP | Status | Basis | Evidence |
|---|---|---|---|---|
| P07-AC-001 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-002 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-003 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-004 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-005 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-006 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-007 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-008 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-009 | CP-01 | **PASS** | doc + code | programmatic pass complete; evidenced by the same discovery-signal wiring as P07-AC-011. |
| P07-AC-010 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-011 | CP-01 | **PASS** | code + installed binary | previously "cited in programme record" only. Now demonstrated: `MissionControl.driverFor()` forwards discovery signals to the resource authority (it previously stored them and never read them), and checkpointed continuation is exercised by `recoverOnStartup`. Found by installed-binary verification. |
| P07-AC-012 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-013 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-014 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-015 | CP-01 | PASS | doc | cited in programme record |
| P07-AC-016 | CP-02 | PASS | doc | cited in programme record |
| P07-AC-017 | CP-02 | PASS | doc | CP-02-ARCHITECTURE-AUDIT covers distributed mission implementations |
| P07-AC-018 | CP-02 | PASS | doc | CP-02 audit: worker/node registration inventoried (WorkerRegistry) |
| P07-AC-019 | CP-02 | PASS | doc | CP-02 audit: lease/fencing inventoried (FencedOwnership, OwnershipRegistry) |
| P07-AC-020 | CP-02 | PARTIAL | doc | CP-02 audit lists replication/event infrastructure; DURABLE replication is absent, recorded as a gap |
| P07-AC-021 | CP-02 | PASS | doc | CP-02 audit: swarm/multi-agent coordination inventoried |
| P07-AC-022 | CP-02 | PASS | doc | CP-02 audit: Git/workspace infrastructure inventoried |
| P07-AC-023 | CP-02 | PASS | doc | CP-02 audit distinguishes production from test/demonstration callers |
| P07-AC-024 | CP-02 | PASS | doc | cited in programme record |
| P07-AC-025 | CP-02 | PASS | doc | CP-02 audit identifies duplicated ownership responsibilities |
| P07-AC-026 | CP-02 | PASS | test | 026: the original objective is preserved and cannot be overwritten by a revision |
| P07-AC-027 | CP-02 | PASS | test | 027: the current authorized objective is the last revision, provenance attached |
| P07-AC-028 | CP-02 | PASS | test | 028: a revision chain records what replaced what, 028: a revision with no stated reason is refused |
| P07-AC-029 | CP-02 | PASS | test | 029: requirements carry verbatim text and a source reference, never a paraphrase flag |
| P07-AC-030 | CP-02 | PASS | test | 030: mandatory constraints are distinguishable from optional ones |
| P07-AC-031 | CP-03 | PASS | test | 031: acceptance criteria record whether met and by what evidence |
| P07-AC-032 | CP-03 | PASS | test | 032: task identities are the mission\ |
| P07-AC-033 | CP-03 | PASS | test | 033: task dependencies are represented |
| P07-AC-034 | CP-03 | PASS | test | 034: engineering decisions are represented with their text |
| P07-AC-035 | CP-03 | PASS | test | 035: decision authority is recorded, and ranks user above harness |
| P07-AC-036 | CP-03 | PASS | test | 036: a superseded decision is retained but no longer applied |
| P07-AC-037 | CP-03 | PASS | test | 037: workspace references carry paths and hashes, never content |
| P07-AC-038 | CP-03 | PASS | test | 038: git references are absent rather than falsified when there is no repository |
| P07-AC-039 | CP-03 | PASS | test | 039: validation evidence records the commit it applies to |
| P07-AC-040 | CP-03 | PASS | test | 040: a harness claim is distinguishable from a verified fact by construction |
| P07-AC-041 | CP-03 | PASS | test | 041: state revisions are represented and monotonic |
| P07-AC-042 | CP-03 | PASS | test | 042: causal relationships carry a stated relevance, not just an edge |
| P07-AC-043 | CP-03 | PASS | test | 043: mission memory is implemented and mission-scoped |
| P07-AC-044 | CP-03 | PASS | test | 044: task memory is scoped to a task and visible to a task query |
| P07-AC-045 | CP-03 | PASS | test | 045: decision memory records who decided and preserves authority rank |
| P07-AC-046 | CP-04 | PASS | test | 046: evidence memory references evidence rather than embedding it, P07-AC-046: tasks have stable identities ac |
| P07-AC-047 | CP-04 | PASS | test | 047: operational memory records failures and recovery actions |
| P07-AC-048 | CP-04 | PASS | test | 048: provenance is recorded on every row and survives storage |
| P07-AC-049 | CP-04 | PASS | test | 049: memory authority is recorded and is the column that orders results, P07-AC-049: dependencies are explicit |
| P07-AC-050 | CP-04 | PASS | test | 050: ingestion is deterministic — the same fact always produces the same id, P07-AC-050: a missing dependency  |
| P07-AC-051 | CP-04 | PASS | test | 051: duplicate ingestion is prevented, and reports what it matched, P07-AC-051: an unsupported cycle is reject |
| P07-AC-052 | CP-04 | PASS | test | 052: an inaccurate record can be corrected, and the correction is attributed, P07-AC-052: readiness evaluation |
| P07-AC-053 | CP-04 | PASS | test | 053: a superseded record remains readable and attributable, 053: double correction is refused — a lineage cann |
| P07-AC-054 | CP-04 | PASS | test | 054: memory survives a restart — the same file, reopened by a new instance, 054: the database file is durable  |
| P07-AC-055 | CP-04 | PASS | test | 055: mission isolation — memory from one mission is invisible to another, P07-AC-055: independent ready tasks  |
| P07-AC-056 | CP-04 | PASS | test | 056: isolation is a required argument, not an optional filter, 056: workspace isolation — memory from one work |
| P07-AC-057 | CP-04 | PASS | test | 057: retention behaviour is documented and a newer schema is refused, P07-AC-056 / P07-AC-057: fan-out and fan |
| P07-AC-058 | CP-04 | PASS | test | 058: a harness cannot record verified work on its own authority, 058: a harness claim about completion is stor |
| P07-AC-059 | CP-04 | PASS | test | 059: checkpoint identity is established and content-derived, P07-AC-058 / P07-AC-059: graph revisions are reco |
| P07-AC-060 | CP-04 | PASS | test | 060: schema version is recorded and a foreign version is refused, P07-AC-060: a user-defined graph executes wi |
| P07-AC-061 | CP-05 | PASS | test | 061: parent relationships chain, and the initial checkpoint has none |
| P07-AC-062 | CP-05 | PARTIAL | code | unknown ownership blocks execution (UnifiedOwnership 7); "unknown mandatory eligibility" for every eligibility |
| P07-AC-063 | CP-05 | PASS | code | readiness enforced: dispatcher dispatches only readyTasks; PerformanceBenchmarks 302 |
| P07-AC-064 | CP-05 | PASS | code | DistributedDispatch 215 — capability withdrawn after placement is caught |
| P07-AC-065 | CP-05 | PASS | code | DirectExecution — non-interactive capability required |
| P07-AC-066 | CP-05 | PARTIAL | code | workspace requirements enforced by isolator refusal; not enumerated as an eligibility dimension |
| P07-AC-067 | CP-05 | PASS | code | ContinuitySecurity 216 + ResourceGate no-bypass |
| P07-AC-068 | CP-05 | PASS | code | CP-02/03 records preferences vs mandatory constraints; preferredHarnessId is a +25 hint, not a binding |
| P07-AC-069 | CP-05 | PASS | test | 069: lifecycle is represented and a complete checkpoint verifies |
| P07-AC-070 | CP-05 | PASS | test | 070: a checkpoint with no content hash is represented as incomplete, not as valid |
| P07-AC-071 | CP-05 | PASS | test | 071: stable and observational checkpoints are distinguished, and only stable ones resume |
| P07-AC-072 | CP-05 | PASS | test | 072: integrity information is recorded on the record itself |
| P07-AC-073 | CP-05 | PASS | test | 073: a corrupt tip does not block recovery from the valid parent, 073: a corrupted checkpoint is detected and  |
| P07-AC-074 | CP-05 | PASS | test | 074: a missing parent is detected as a broken chain |
| P07-AC-075 | CP-05 | PASS | test | 075: an interrupted capture is reported, and is not usable as a checkpoint |
| P07-AC-076 | CP-06 | PASS | test | 076: checkpoints survive restart — a new store instance reads the same chain, 076: published files are complet |
| P07-AC-077 | CP-06 | PASS | test | 077: storage growth is characterisable per mission and per kind |
| P07-AC-078 | CP-06 | PASS | test | 078/079/080/081/082: workspace, repository, worktree, branch and HEAD identity are captured from the actual re |
| P07-AC-079 | CP-06 | PASS | test | 078/079/080/081/082: workspace, repository, worktree, branch and HEAD identity are captured from the actual re |
| P07-AC-080 | CP-06 | PASS | test | 078/079/080/081/082: workspace, repository, worktree, branch and HEAD identity are captured from the actual re |
| P07-AC-081 | CP-06 | PASS | test | 078/079/080/081/082: workspace, repository, worktree, branch and HEAD identity are captured from the actual re |
| P07-AC-082 | CP-06 | PASS | test | 078/079/080/081/082: workspace, repository, worktree, branch and HEAD identity are captured from the actual re |
| P07-AC-083 | CP-06 | PASS | test | 083/084/085: staged, unstaged and untracked changes are represented separately and correctly classified |
| P07-AC-084 | CP-06 | PASS | test | 083/084/085: staged, unstaged and untracked changes are represented separately and correctly classified |
| P07-AC-085 | CP-06 | PASS | test | 083/084/085: staged, unstaged and untracked changes are represented separately and correctly classified |
| P07-AC-086 | CP-06 | PASS | test | 086: a real merge conflict is detected and reported as a blocker |
| P07-AC-087 | CP-06 | PASS | test | 087/094: a moved HEAD, branch or worktree is detected as an unexpected change and blocks continuation, 087: a  |
| P07-AC-088 | CP-06 | PASS | test | 088/089: user and partial-attempt modifications are recorded, and a path leaving the workspace is refused befo |
| P07-AC-089 | CP-06 | PASS | test | 088/089: user and partial-attempt modifications are recorded, and a path leaving the workspace is refused befo |
| P07-AC-090 | CP-06 | PASS | test | 090: the module provides no destructive Git recovery — the prohibition is structural, not a convention |
| P07-AC-091 | CP-07 | PASS | test | 091: a non-Git workspace is supported, with git state explicitly absent rather than fabricated, 091: an unknow |
| P07-AC-092 | CP-07 | PASS | test | 092: stale validation evidence is detected for the three distinct reasons it goes stale |
| P07-AC-093 | CP-07 | PASS | test | 093/091: an unreadable repository blocks continuation, while a non-repository workspace does not, 093: an unkn |
| P07-AC-094 | CP-07 | PASS | test | 087/094: a moved HEAD, branch or worktree is detected as an unexpected change and blocks continuation |
| P07-AC-095 | CP-07 | PASS | test | 095: reconstruction is a function of authoritative state alone — there is no parameter that could carry a conv |
| P07-AC-096 | CP-07 | PASS | test | 096/097: the objective and the current task appear, labelled with their source |
| P07-AC-097 | CP-07 | PASS | test | 096/097: the objective and the current task appear, labelled with their source |
| P07-AC-098 | CP-07 | PASS | test | 098/119: mandatory constraints are included, and an unmet acceptance criterion is treated as mandatory |
| P07-AC-099 | CP-07 | PASS | test | 099/100: acceptance criteria and effective decisions are present with their identifiers |
| P07-AC-100 | CP-07 | PASS | test | 099/100: acceptance criteria and effective decisions are present with their identifiers |
| P07-AC-101 | CP-07 | PASS | test | 101/102: workspace state and validation evidence are included, with cleanliness stated explicitly |
| P07-AC-102 | CP-07 | PASS | test | 101/102: workspace state and validation evidence are included, with cleanliness stated explicitly |
| P07-AC-103 | CP-07 | PASS | test | 103: remaining work is included, listing only open requirements |
| P07-AC-104 | CP-07 | PASS | test | 104/105: a lower-authority decision superseding a higher-authority one is reported, not silently applied |
| P07-AC-105 | CP-07 | PASS | test | 104/105: a lower-authority decision superseding a higher-authority one is reported, not silently applied |
| P07-AC-106 | CP-08 | PASS | test | 106: missing mandatory context is detected and blocks continuation, P07-AC-106: repository identity is establi |
| P07-AC-107 | CP-08 | PASS | test | 107: relevance selection is deterministic — identical input yields byte-identical output across instances, P07 |
| P07-AC-108 | CP-08 | PASS | test | 108/109: a manifest is generated and every exclusion carries a reason, P07-AC-108: concurrent writers receive  |
| P07-AC-109 | CP-08 | PASS | test | 108/109: a manifest is generated and every exclusion carries a reason, P07-AC-109: a second distinct holder ca |
| P07-AC-110 | CP-08 | PASS | test | 110: unauthorized context cannot enter — inferred claims are marked as such and never presented as verified, P |
| P07-AC-111 | CP-08 | PASS | test | 111/112: known and unknown capacity are both representable, and unknown is not treated as unlimited, P07-AC-11 |
| P07-AC-112 | CP-08 | PASS | test | 111/112: known and unknown capacity are both representable, and unknown is not treated as unlimited, P07-AC-11 |
| P07-AC-113 | CP-08 | PASS | test | 113: measured usage and estimated usage are never conflated in one field, P07-AC-113: the SAME attempt may re- |
| P07-AC-114 | CP-08 | PASS | test | 114: priorities are established — mandatory survives a budget that excludes everything optional, P07-AC-114: r |
| P07-AC-115 | CP-08 | PASS | test | 115: deduplication is deterministic and keeps the highest-priority occurrence, P07-AC-115: cleanup of one work |
| P07-AC-116 | CP-08 | PASS | test | 116: superseded context is excluded before budgeting, so it cannot consume capacity, P07-AC-116: a non-Git wor |
| P07-AC-117 | CP-08 | PASS | test | 117/118: large logs are bounded, and an artifact reference is inlined as a pointer rather than content, P07-AC |
| P07-AC-118 | CP-08 | PASS | test | 117/118: large logs are bounded, and an artifact reference is inlined as a pointer rather than content, P07-AC |
| P07-AC-119 | CP-08 | PASS | test | 098/119: mandatory constraints are included, and an unmet acceptance criterion is treated as mandatory, 119/12 |
| P07-AC-120 | CP-08 | PASS | test | 119/120: mandatory context is never truncated — an impossible budget is refused loudly, not satisfied cheaply, |
| P07-AC-121 | CP-09 | PASS | test | 121/122: summarisation respects policy, and when it is used the original is preserved by reference, distinguis |
| P07-AC-122 | CP-09 | PASS | test | 121/122: summarisation respects policy, and when it is used the original is preserved by reference, records a  |
| P07-AC-123 | CP-09 | PASS | test | 123: reduction is measured, not asserted, detects direct file overlap (P07-AC-123) |
| P07-AC-124 | CP-09 | PASS | test | 124: preparation operates with no external intelligence — no summariser, no counter, no network, detects a del |
| P07-AC-125 | CP-09 | PASS | test | 125/126: native session metadata is represented, and admissibility rests on the real documented capability cla |
| P07-AC-126 | CP-09 | PASS | test | 125/126: native session metadata is represented, and admissibility rests on the real documented capability cla |
| P07-AC-127 | CP-09 | PASS | test | 127: a session reference survives a JSON round-trip through disk with every field intact, treats shared config |
| P07-AC-128 | CP-09 | PASS | test | 128/130: workspace and harness compatibility are evaluated, and a mismatch is named precisely, THE COUNTERFACT |
| P07-AC-129 | CP-09 | PASS | test | 129: an unobservable account is neither assumed compatible nor refused on a guess, orders integration by depen |
| P07-AC-130 | CP-09 | PASS | test | 128/130: workspace and harness compatibility are evaluated, and a mismatch is named precisely, refuses a chang |
| P07-AC-131 | CP-09 | PASS | test | 126/131: a harness with no documented resume capability is refused, and the refusal names the reason, 126/131: |
| P07-AC-132 | CP-09 | PASS | test | 132: resource policy is consulted before any native attempt, and a refusal is explained as policy |
| P07-AC-133 | CP-09 | PASS | test | 133/134: a harness that answers without confirming the session is not counted as continued, 133: a failed nati |
| P07-AC-134 | CP-09 | PASS | test | 133/134: a harness that answers without confirming the session is not counted as continued |
| P07-AC-135 | CP-09 | PASS | test | 135: session ids are redacted wherever they are rendered, and the redaction is not reversible |
| P07-AC-136 | CP-10 | PASS | test | 136: controlled native continuation is demonstrated end to end, with confirmed identity, refuses competition w |
| P07-AC-137 | CP-10 | PASS | test | 137/138: a canonical package exists in a versioned schema and round-trips through JSON unchanged, bounds the c |
| P07-AC-138 | CP-10 | PASS | test | 137/138: a canonical package exists in a versioned schema and round-trips through JSON unchanged, gives every  |
| P07-AC-139 | CP-10 | PASS | test | 139/140: source attempt and source checkpoint are recorded verbatim |
| P07-AC-140 | CP-10 | PASS | test | 139/140: source attempt and source checkpoint are recorded verbatim, gives candidates distinct attempt identit |
| P07-AC-141 | CP-10 | PASS | test | 141: mandatory constraints are preserved as authoritative fenced values with their source |
| P07-AC-142 | CP-10 | PASS | test | 142/143/144: completed, partial and remaining work are partitioned from authoritative task state, not from har |
| P07-AC-143 | CP-10 | PASS | test | 142/143/144: completed, partial and remaining work are partitioned from authoritative task state, not from har |
| P07-AC-144 | CP-10 | PASS | test | 142/143/144: completed, partial and remaining work are partitioned from authoritative task state, not from har |
| P07-AC-145 | CP-10 | PASS | test | 145: an interruption reason is represented, and an unestablished cause is not dressed up as known, does not le |
| P07-AC-146 | CP-10 | PASS | test | 146: required approvals travel with the package and an ungranted one is visibly ungranted, reports an explicit |
| P07-AC-147 | CP-10 | PASS | test | 147: the canonical package and its rendering are distinguishable, and the rendering cannot become canonical, r |
| P07-AC-148 | CP-10 | PASS | test | 148: harness-compatible rendering is implemented for each target, and each states its canonical origin, preser |
| P07-AC-149 | CP-10 | PASS | test | 149/150: a fresh package is usable, and a stale one is reconciled rather than edited to look current |
| P07-AC-150 | CP-10 | PASS | test | 149/150: a fresh package is usable, and a stale one is reconciled rather than edited to look current, 150: a t |
| P07-AC-151 | CP-11 | PASS | test | 151: transport writes to the continuity directory with 0600 permissions, represents roles with objectives, exp |
| P07-AC-152 | CP-11 | PASS | test | 152: temporary artefacts are cleaned up, and a failure to clean is reported rather than hidden, keeps role ide |
| P07-AC-153 | CP-11 | PASS | test | 153: untrusted context stays distinguishable — fenced, labelled and never merged into instructions |
| P07-AC-154 | CP-11 | PASS | test | 154: authorization is checked — an authority that cannot authorize a handoff is refused, denies artifact submi |
| P07-AC-155 | CP-11 | PASS | test | 155/156/164: the lifecycle runs in order, the source attempt is preserved, and ownership transfers to a distin |
| P07-AC-156 | CP-11 | PASS | test | 155/156/164: the lifecycle runs in order, the source attempt is preserved, and ownership transfers to a distin |
| P07-AC-157 | CP-11 | PASS | test | 157: a timeout is not a termination — the handoff is refused and the refusal says what would establish it |
| P07-AC-158 | CP-11 | PASS | test | 158/159: an observational checkpoint, a failed checkpoint, or an unreconciled workspace each refuse the handof |
| P07-AC-159 | CP-11 | PASS | test | 158/159: an observational checkpoint, a failed checkpoint, or an unreconciled workspace each refuse the handof |
| P07-AC-160 | CP-11 | PASS | test + live | **MD-013 §12.** Previously PARTIAL because the missing piece was IMPLEMENTATION and not verification; that finding held. Now implemented: `selectCollaborativeMemory()` retrieves from the Phase 05 SQLite authority scoped by mission AND workspace (both required by `query()`, so another mission's memory is unreachable rather than filtered), excluding superseded records, carrying provenance and revision on every line, with a budget that REPORTS what it dropped. `buildCollaborativePrompt()` places mission, memory, then task. Wired into `mission workers coordinate --memory-dir`. **Demonstrated in separate OS processes:** `task-2 -> worker-A promptChars=536 memoryChars=481`, and the harness process wrote the prompt it received to disk — 3 prior records including `[verified_work] 4 tasks completed across 2 workers (observed_execution)`. Limits not claimed: no write-back from a worker's terminal state into the store (reuse is of memory that exists, not a closed loop) and no role-to-role handoff loop. |
| P07-AC-161 | CP-11 | PASS | test | 160/161/162: replacement eligibility, rechecked policy, and an existing reservation are all required, bounds t |
| P07-AC-162 | CP-11 | PASS | test | 160/161/162: replacement eligibility, rechecked policy, and an existing reservation are all required, represen |
| P07-AC-163 | CP-11 | PASS | test | 163: the replacement attempt identity must be distinct from the source, keeps artifacts from roles that succee |
| P07-AC-164 | CP-11 | PASS | test | 155/156/164: the lifecycle runs in order, the source attempt is preserved, and ownership transfers to a distin |
| P07-AC-165 | CP-11 | PASS | test | 164/165: an attempt without the current lease has no authority |
| P07-AC-166 | CP-12 | PASS | test | 166/167: a late result stays with the attempt that produced it, and does not become the new attempt’s work, gi |
| P07-AC-167 | CP-12 | PASS | test | 166/167: a late result stays with the attempt that produced it, and does not become the new attempt’s work |
| P07-AC-168 | CP-12 | PASS | test + live | **MD-013 §5.** Real Ed25519 challenge-response; `register()` refuses with `{ok:false, refusal}` for `unknown_worker` / `credential_expired` / `credential_revoked` / `challenge_replayed` / `challenge_identity_mismatch` / `signature_invalid`; worker metadata cannot set its own authenticated status; key file 0600, coordinator holds public key and key id only. Previously self-asserted. **Live:** two separate daemon PIDs each `{"authenticated":true}` after a real handshake. | 168: a partially completed handoff is recoverable, and the recovery action depends on where it stopped, 179/16 |
| P07-AC-169 | CP-12 | PASS | test | 169/170: a manual switch and a same-harness replacement both follow the same safety requirements, scopes autho |
| P07-AC-170 | CP-12 | PASS | test | 169/170: a manual switch and a same-harness replacement both follow the same safety requirements, refuses an i |
| P07-AC-171 | CP-12 | PASS | test | 171/172: interruption categories and recovery classifications are represented as closed sets, records runtime, |
| P07-AC-172 | CP-12 | PASS | test | 171/172: interruption categories and recovery classifications are represented as closed sets |
| P07-AC-173 | CP-12 | PASS | test | 173/174/178: real checkpoint, mission and attempt state drive the plan |
| P07-AC-174 | CP-12 | PASS | test | 173/174/178: real checkpoint, mission and attempt state drive the plan, does not place a harness on a DECLARAT |
| P07-AC-175 | CP-12 | PASS | test | 175/176/177: resource, waiting and reservation state are recovered, and expired reservations are released |
| P07-AC-176 | CP-12 | PASS | test | 175/176/177: resource, waiting and reservation state are recovered, and expired reservations are released |
| P07-AC-177 | CP-12 | PASS | test | 175/176/177: resource, waiting and reservation state are recovered, and expired reservations are released |
| P07-AC-178 | CP-12 | PASS | test | 173/174/178: real checkpoint, mission and attempt state drive the plan, 178: a corrupt or interrupted checkpoi |
| P07-AC-179 | CP-12 | PASS | test | 179/168: a handoff interrupted during ownership transfer with a corrupt checkpoint escalates instead of starti |
| P07-AC-180 | CP-12 | PASS | test | 180: unknown ownership blocks continuation, because two writers are not recoverable, registers facts reported  |
| P07-AC-181 | CP-13 | PASS | test | 181: an interrupted validation is re-run rather than trusted |
| P07-AC-182 | CP-13 | PASS | test | 182: cancelled tasks remain cancelled — recovery never reactivates them, requires sender, incarnation, mission |
| P07-AC-183 | CP-13 | PASS | test | 183: recovery is idempotent — the same evidence yields the same plan, and applying it twice is a no-op |
| P07-AC-184 | CP-13 | PASS | test | 184: restart does not create duplicate active attempts |
| P07-AC-185 | CP-13 | PASS | test | 185/186: a resource interruption invokes continuity handling, and ranking respects eligibility over preference |
| P07-AC-186 | CP-13 | PASS | test | 185/186: a resource interruption invokes continuity handling, and ranking respects eligibility over preference |
| P07-AC-187 | CP-13 | PASS | test | 187: repeated switching is supported — a second switch after a first is allowed within the window, applies a d |
| P07-AC-188 | CP-13 | PASS | test | 188/189: mission identity and mandatory constraints are verified preserved across a switch, refuses a stale me |
| P07-AC-189 | CP-13 | PASS | test | 188/189: mission identity and mandatory constraints are verified preserved across a switch, 189: a constraint  |
| P07-AC-190 | CP-13 | PASS | test | detects a missing sequence and reports it (P07-AC-190) |
| P07-AC-191 | CP-13 | PASS | test | 191: a context derived from another context is refused, so summary depth never exceeds one, replay reproduces  |
| P07-AC-192 | CP-13 | PASS | test | 192/193: waiting is preserved and a quota reset forces a recheck, 192: with nothing available, the mission wai |
| P07-AC-193 | CP-13 | PASS | test | 192/193: waiting is preserved and a quota reset forces a recheck, 193: a reset-aware decision rechecks state r |
| P07-AC-194 | CP-13 | PASS | test | 194: switching back to a harness we left, without recovery evidence, waits instead of looping, 194: unnecessar |
| P07-AC-195 | CP-13 | PASS | test | 195: usage measurements keep actual and estimated figures apart, and refuse to compare across bases, delivers  |
| P07-AC-196 | CP-14 | PASS | test | refuses a conflicting claim while the lease is active (P07-AC-196) |
| P07-AC-197 | CP-14 | PASS | test | validates lifecycle transitions rather than allowing arbitrary state (P07-AC-197) |
| P07-AC-198 | CP-14 | PASS | test | acquires a lease with attribution and an advancing fencing generation (P07-AC-198, 201) |
| P07-AC-199 | CP-14 | PASS | test | requires current ownership to renew (P07-AC-199) |
| P07-AC-200 | CP-14 | PASS | test | represents expiry separately from release (P07-AC-200) |
| P07-AC-201 | CP-14 | PARTIAL | code | FencedOwnership generation advance tested; "authoritative policy" for advance amounts not enumerated |
| P07-AC-202 | CP-14 | PASS | test | rejects a stale mutation after the task was reclaimed (P07-AC-202, 205) |
| P07-AC-203 | CP-14 | PARTIAL | code | stale completion/integration rejected by same fence; stale START specifically not isolated |
| P07-AC-204 | CP-14 | PASS | code | FencedOwnership — stale completion rejected |
| P07-AC-205 | CP-14 | PARTIAL | code | CognitiveGraph stale mutations rejected; distributed RESERVATION mutations not isolated |
| P07-AC-206 | CP-14 | PASS | code | FencedOwnership — stale integration request rejected |
| P07-AC-207 | CP-14 | PASS | test | 207/208: an instruction-shaped string in repository text cannot reach the objective or constraints, and is fen |
| P07-AC-208 | CP-14 | PASS | test | 207/208: an instruction-shaped string in repository text cannot reach the objective or constraints, and is fen |
| P07-AC-209 | CP-14 | PASS | test | 209: oversized secret-adjacent material is bounded rather than pasted whole into a prompt, 209: secret-bearing |
| P07-AC-210 | CP-14 | PASS | test | 210: unauthorized memory access is prevented — a query without a mission or workspace is refused by type |
| P07-AC-211 | CP-15 | PASS | test | 211: an unauthenticated worker is refused; a disabled one is refused, 211: an unauthorised worker is never sel |
| P07-AC-212 | CP-15 | PASS | test | 212: a capability the worker only DECLARED is not enough to place work, 212: workspace path restrictions are p |
| P07-AC-213 | CP-15 | PASS | test | 213: a worker drawing on a different resource pool is not used, 213: package integrity is validated — one chan |
| P07-AC-214 | CP-15 | PASS | test | 214: stale package replay is controlled — an old package cannot be used against a moved HEAD, 214: work is not |
| P07-AC-215 | CP-15 | PASS | test | 215: a capability withdrawn after placement is caught by the worker, not by luck, 215: a restarted worker does |
| P07-AC-216 | CP-15 | PASS | test | 216: dispatch without an executor is an error, not a silent in-process fallback, 216: resource policy cannot b |
| P07-AC-217 | CP-15 | PASS | test | 217: a required terminal backend that nobody offers blocks placement, 217: the production dependency security  |
| P07-AC-218 | CP-15 | PASS | test | 218: the lease names the worker incarnation, and the generation is the fence |
| P07-AC-219 | CP-15 | PASS | test | 219/220: an observation is refused by the worker when it will not run the harness, and the coordinator records |
| P07-AC-220 | CP-15 | PASS | test | 219/220: an observation is refused by the worker when it will not run the harness, and the coordinator records |
| P07-AC-221 | CP-15 | PASS | test | 221: a full worker is not a candidate, and the refusal states the capacity, 221: a full worker is reported as  |
| P07-AC-222 | CP-15 | PASS | test | 222: capacity is partitioned before placement, so no lease is taken for work that cannot run |
| P07-AC-223 | CP-15 | PASS | test | 223: a worker whose harness was never verified is refused rather than trusted |
| P07-AC-224 | CP-15 | PASS | test | 224: at least two separate worker processes execute coordinated work end to end, 224: executeMission places, r |
| P07-AC-225 | CP-15 | PASS | test | 225: the module contains no remote transport — a guard, so the boundary is not lost later, 225: the report sta |
| P07-AC-226 | CP-16 | PASS | test | 226/232: an observed termination does authorise a replacement generation, 226: a clean exit is reported as an  |
| P07-AC-227 | CP-16 | PASS | test | 227: an unobservable process is UNKNOWN, and a lease expiry does not make it terminated |
| P07-AC-228 | CP-16 | PASS | test | 228: a still-running holder blocks replacement even if its lease has expired, 228: an unobservable holder BLOC |
| P07-AC-229 | CP-16 | PASS | test | 229: partial work is preserved and named after the holder is gone |
| P07-AC-230 | CP-16 | PASS | test | 230: a checkpoint chain with a gap is NOT intact, and the gap is named, 230: a contiguous chain IS intact, and |
| P07-AC-231 | CP-16 | PASS | code | RestartRecovery 175/176/177 — resource, waiting and reservation state recovered |
| P07-AC-232 | CP-16 | PASS | test | 226/232: an observed termination does authorise a replacement generation, 232: a worker that became ineligible |
| P07-AC-233 | CP-16 | PASS | code | WorkspaceIsolationWiring — two attempts receive different workspaces through production |
| P07-AC-234 | CP-16 | PASS | test | 234: a killed worker’s context is delivered to a real replacement process |
| P07-AC-235 | CP-16 | PASS | test | 235: reconciliation classifies each assignment and launches nothing |
| P07-AC-236 | CP-16 | PASS | code | GitWorkspaceIsolator P07-AC-118 — ownership survives restart |
| P07-AC-237 | CP-16 | PASS | test | 237: a superseded worker cannot write progress into the replacement record, 237: begin() refuses to open a sec |
| P07-AC-238 | CP-16 | PASS | test | 238: cancelled work is not resurrected by recovery |
| P07-AC-239 | CP-16 | PARTIAL | code | TuiResourceRouting D-02a/D-02b route on resource authority; cross-WORKER exhaustion handoff not run multi-node |
| P07-AC-240 | CP-16 | PASS | code | RestartRecovery + IntegratedDemonstration 326 worker restart reconciliation |
| P07-AC-241 | CP-17 | PASS | test | 241/242: an admitted artifact names its task, attempt and mission, 241/247: inspectAndAdmit reads the branch t |
| P07-AC-242 | CP-17 | PASS | test | 241/242: an admitted artifact names its task, attempt and mission |
| P07-AC-243 | CP-17 | PASS | test | 243: a missing artifact is refused with its path, 243: content that does not match the declared digest is refu |
| P07-AC-244 | CP-17 | PASS | test | 244: a changeset from a different repository is refused as unrelated, not stale |
| P07-AC-245 | CP-17 | PASS | test | 245: a changeset whose attempt no longer owns its task is refused |
| P07-AC-246 | CP-17 | PASS | test | 246: a base revision that does not exist is refused rather than assumed, 246: a changeset cut from a base the  |
| P07-AC-247 | CP-17 | PASS | test | 241/247: inspectAndAdmit reads the branch that actually exists, 247: a changeset touching paths outside the pe |
| P07-AC-248 | CP-17 | PASS | test | 248/252/253: two real branches merge in dependency order and verification runs against the merge commit |
| P07-AC-249 | CP-17 | PARTIAL | code | ChangesetIntegration records conflict/approval policy; approval-policy branch not exercised end to end |
| P07-AC-250 | CP-17 | PASS | test | 250: concurrent integration into one target cannot interleave, 250: the lock timeout surfaces as target_busy s |
| P07-AC-251 | CP-17 | PASS | test | 251: a conflicting merge is refused and the candidate branch survives untouched |
| P07-AC-252 | CP-17 | PASS | test | 248/252/253: two real branches merge in dependency order and verification runs against the merge commit |
| P07-AC-253 | CP-17 | PASS | test | 248/252/253: two real branches merge in dependency order and verification runs against the merge commit, 253/2 |
| P07-AC-254 | CP-17 | PASS | test | 253/254: verification of the integrated revision can fail, and then the integration is NOT reported complete |
| P07-AC-255 | CP-17 | PASS | code | IntegratedDemonstration 328/329 — real Git commit, merge, ancestry verification |
| P07-AC-256 | CP-18 | PASS | test | 256: a cycle cannot hang the depth computation, 256: critical-path depth counts the dependency chain below a t |
| P07-AC-257 | CP-18 | PASS | test | 257: an unknown duration stays undefined and never becomes zero |
| P07-AC-258 | CP-18 | PASS | test | 258: a task that depends on a group member is not placed in the same group, 258: independent ready tasks are g |
| P07-AC-259 | CP-18 | PASS | test | 259: a newly ready short task starts while an unrelated long task is still running, 259: no free slots means n |
| P07-AC-260 | CP-18 | PASS | test | 260/261: user priority orders the default policy, and the default is the CP-06 ordering |
| P07-AC-261 | CP-18 | PASS | test | 260/261: user priority orders the default policy, and the default is the CP-06 ordering, 261/262: longest-wait |
| P07-AC-262 | CP-18 | PASS | test | 261/262: longest-waiting first, with unknown waiting ranked LAST rather than as zero |
| P07-AC-263 | CP-18 | PARTIAL | code | SchedulingOptimization ranks on locality inputs; locality influencing RANK measured only indirectly |
| P07-AC-264 | CP-18 | PASS | test | 264: locality promotes a warm task over an equal-priority cold one |
| P07-AC-265 | CP-18 | PASS | test | 265/266: a material resource or worker change justifies a replan, with the reason recorded |
| P07-AC-266 | CP-18 | PASS | test | 265/266: a material resource or worker change justifies a replan, with the reason recorded |
| P07-AC-267 | CP-18 | PASS | test | 267: replanning frequency is bounded, and a refusal says the budget ran out |
| P07-AC-268 | CP-18 | PASS | test | 268: ranking NEVER adds a task the graph did not consider ready |
| P07-AC-269 | CP-18 | PASS | test | 269: no ranking is ever described as optimal |
| P07-AC-270 | CP-18 | PASS | test | 270: two policies produce different makespans on the same dependency workload |
| P07-AC-271 | CP-19 | PASS | test | 271/272: run exposes concurrency policy and rejects a nonsensical value honestly |
| P07-AC-272 | CP-19 | PASS | test | 271/272: run exposes concurrency policy and rejects a nonsensical value honestly |
| P07-AC-273 | CP-19 | PASS | test | 273/274/275: status shows per-task readiness and the operator view, not only counts, 273: an unknown mission i |
| P07-AC-274 | CP-19 | PASS | test | 273/274/275: status shows per-task readiness and the operator view, not only counts |
| P07-AC-275 | CP-19 | PASS | test | 273/274/275: status shows per-task readiness and the operator view, not only counts |
| P07-AC-276 | CP-19 | PARTIAL | code | RestartRecovery recovers waiting state; user-facing waiting REASON not surfaced in the CLI view |
| P07-AC-277 | CP-19 | PARTIAL | code | conflict surfaced by isolator refusal; CLI visibility of workspace/integration conflicts not asserted |
| P07-AC-278 | CP-19 | PASS | code | CP-19 TerminalAssociation 13/13 + record-terminal validated against the real mission |
| P07-AC-279 | CP-19 | PASS | test | 279/280: recording a terminal association launches nothing and is reported by , 279: an association for a task |
| P07-AC-280 | CP-19 | PASS | test | 279/280: recording a terminal association launches nothing and is reported by  |
| P07-AC-281 | CP-19 | PASS | code | IntegratedDemonstration 322 — cancelTask via production dispatcher |
| P07-AC-282 | CP-19 | PARTIAL | code | recovery/continuation surfaced in status view; continuation info is decision-only (NativeSessionContinuation) |
| P07-AC-283 | CP-19 | PARTIAL | code | TUI commands invoke dispatch; not every user-facing control proven to reach the authoritative operation |
| P07-AC-284 | CP-19 | PASS | test | 284: headless JSON remains available and parseable for every view |
| P07-AC-285 | CP-19 | PASS | code | mission-execution-view.test.ts runs the PRODUCTION CLI binary, not a reducer |
| P07-AC-286 | CP-20 | PASS | test | 286: an unauthenticated worker is refused registration authority |
| P07-AC-287 | CP-20 | PASS | test | 287: a worker authorised for one mission cannot accept work for another |
| P07-AC-288 | CP-20 | PASS | test | 288: an unregistered worker is refused without being told which missions exist |
| P07-AC-289 | CP-20 | PASS | code | Phase20Security — not_authenticated before not_authorized; cancellation by stale generation refused |
| P07-AC-290 | CP-20 | PASS | code | Phase20Security replay refused; FencedOwnership stale generation tests |
| P07-AC-291 | CP-20 | PASS | test | 291: refuses a placeholder sender, which would let anyone forge attribution, 291: rejects malformed messages w |
| P07-AC-292 | CP-20 | PASS | test | 292: bounds an inbound line at the transport, before validation can run, 292: drops a peer that exceeds the bo |
| P07-AC-293 | CP-20 | **PASS** | code + behavioural test | detector is now INVOKED before spawn in `TerminalSessionManager.createSession` (guard `launchRefusal`), not merely present and unit-tested. Counterfactual: guard removed -> 1 test fails. **Scope limit, recorded:** POSIX construction verified behaviourally; the win32 re-interpretation *decision* is verified as a configuration decision only - no Windows execution has occurred (Linux host). The earlier appendix PASS was correct; the earlier prose PARTIAL described the pre-fix state. |
| P07-AC-294 | CP-20 | PASS | test | 294: accepts an ordinary relative path, so the refusals above are specific, 294: refuses a symlink that points |
| P07-AC-295 | CP-20 | PASS | test | 295: refuses a path into another workspace |
| P07-AC-296 | CP-20 | PARTIAL | code | CP-20 inventory + Phase20Boundaries + ContinuitySecurity 209: secret context excluded and never rendered; reda |
| P07-AC-297 | CP-20 | PASS | code | core/security/Phase20Boundaries.test.ts — 4 independent completion paths each fail to complete a task |
| P07-AC-298 | CP-20 | PASS | code | ContinuitySecurity 216 (recovery cannot bypass policy) + ResourceGateIntegration (no-bypass gate) |
| P07-AC-299 | CP-20 | PASS | doc | cited in programme record |
| P07-AC-300 | CP-20 | PASS | code | CP-20-counterfactuals.md: 4 counterfactuals (worker authz, size bound, symlink containment, fence generation)  |
| P07-AC-301 | CP-21 | PASS | test | 301: graph validation and readiness scale linearly, not quadratically |
| P07-AC-302 | CP-21 | PASS | test | 302: readiness is not recomputed by candidate selection |
| P07-AC-303 | CP-21 | PASS | test | 303: critical-path calculation over 1000 tasks stays bounded |
| P07-AC-304 | CP-21 | PASS | test | 304: state persistence cost grows linearly with task count |
| P07-AC-305 | CP-21 | PASS | test | 305: event log retention is bounded rather than growing forever |
| P07-AC-306 | CP-21 | PASS | test | 306: the oversize-line bound is enforced so a peer cannot grow the buffer |
| P07-AC-307 | CP-21 | PASS | test | 307: no process or handle leak across repeated dispatch cycles |
| P07-AC-308 | CP-21 | PARTIAL | measure | standalone probe: 17.5/3.27/2.25 kB per task at 100/1000/2000 — sublinear; heap delta not observable inside vi |
| P07-AC-309 | CP-21 | PASS | code | PerformanceBenchmarks 309 — real socket, 1.25 MB no-newline, 0 lines delivered, dropped at 1 MiB bound |
| P07-AC-310 | CP-21 | PARTIAL | code | ContinuityCheckpoint 077 characterises storage growth per mission/kind; artifact growth not measured |
| P07-AC-311 | CP-21 | PASS | code | MultiSession repeated cancellation safe; PerformanceBenchmarks 20 updates -> 5 events |
| P07-AC-312 | CP-21 | PARTIAL | code | RestartRecovery 171/172 interruption categories; repeated INTERRUPTION-and-recovery cycle across workers not r |
| P07-AC-313 | CP-21 | PASS | code | PerformanceBenchmarks 313 — in-flight returns to 0 after real dispatch; heap delta 4.75 MB |
| P07-AC-314 | CP-21 | PASS | doc | CP-21 performance report separates synthetic scheduler numbers from real execution numbers |
| P07-AC-315 | CP-21 | PASS | doc | CP-21 report lists unmeasured items explicitly (memory, cancellation latency, 16-way) |
| P07-AC-316 | CP-22 | PASS | test | 316/318/321: a SEQUENTIAL mission runs through the production stack with dependencies enforced |
| P07-AC-317 | CP-22 | PASS | test | 317/320/321: a PARALLEL mission overlaps in isolated worktrees |
| P07-AC-318 | CP-22 | PASS | test | 316/318/321: a SEQUENTIAL mission runs through the production stack with dependencies enforced |
| P07-AC-319 | CP-22 | PASS | test | 319: a failing prerequisite blocks its dependent task during ACTUAL execution |
| P07-AC-320 | CP-22 | PASS | test | 317/320/321: a PARALLEL mission overlaps in isolated worktrees |
| P07-AC-321 | CP-22 | PASS | test | 316/318/321: a SEQUENTIAL mission runs through the production stack with dependencies enforced, 317/320/321: a |
| P07-AC-322 | CP-22 | PASS | test | 322: EXACT cancellation stops one attempt and the other still completes |
| P07-AC-323 | CP-22 | PASS | test | 323: competitive execution runs candidates in independent workspaces and selects on evidence |
| P07-AC-324 | CP-22 | PASS | test | 324/327: produced work survives and is attributable after the attempt ends, 324: collaborative execution produ |
| P07-AC-325 | CP-22 | PASS | test | 325/326: separate worker processes take assignments; a dead worker does not corrupt state |
| P07-AC-326 | CP-22 | PASS | test | 325/326: separate worker processes take assignments; a dead worker does not corrupt state |
| P07-AC-327 | CP-22 | PASS | test | 324/327: produced work survives and is attributable after the attempt ends |
| P07-AC-328 | CP-22 | PASS | test | 328/329: real Git integration is verified independently against the integrated content |
| P07-AC-329 | CP-22 | PASS | test | 328/329: real Git integration is verified independently against the integrated content |
| P07-AC-330 | CP-22 | PASS | code | 5 counterfactuals |
| P07-AC-331 | CP-23 | PASS | doc | cited in programme record |
| P07-AC-332 | CP-23 | PASS | run | vitest run: 217 files / 1735 tests, 0 failed, 0 skipped |
| P07-AC-333 | CP-23 | PASS | doc | cited in programme record |
| P07-AC-334 | CP-23 | PASS | run | tsc -p tsconfig.build.json exit 0, 122 dist/*.js; TUI bundle 584.1 kB |
| P07-AC-335 | CP-23 | PASS | run | npm audit --omit=dev exit 0 / 0 findings (source and installed trees) |
| P07-AC-336 | CP-23 | PASS | doc | cited in programme record |
| P07-AC-337 | CP-23 | PARTIAL | run | Phase 03 regression covered by the single 217-file run, not a separately identified per-phase demonstration |
| P07-AC-338 | CP-23 | PARTIAL | run | Phase 04 regression covered by the single 217-file run, not separately identified |
| P07-AC-339 | CP-23 | PARTIAL | run | Phase 05 regression covered by the single 217-file run, not separately identified |
| P07-AC-340 | CP-23 | PARTIAL | run | Phase 06 regression covered by the single 217-file run, not separately identified |
| P07-AC-341 | CP-23 | PASS | run | npm pack: eamilos-cli-1.9.0.tgz, 1 365 651 bytes, 1328 files |
| P07-AC-342 | CP-23 | PASS | run | npm install into /tmp/p07installed; readlink -f proves outside source tree |
| P07-AC-343 | CP-23 | PARTIAL | run | installed --version/create/status/terminals executed; a PARALLEL workload was not run from the installed entry |
| P07-AC-344 | CP-23 | PARTIAL | run | installed record-terminal refused unknown task (exit 1); ownership expiry exercised in-process, not from the i |
| P07-AC-345 | CP-23 | PASS | doc | cited in programme record |
| P07-AC-346 | CP-24 | PASS | doc | cited in programme record |
| P07-AC-347 | CP-24 | PASS | doc | cited in programme record |
| P07-AC-348 | CP-24 | PASS | doc | weights total 101 normalised x100/101; correction recorded |
| P07-AC-349 | CP-24 | PASS | doc | CP-22 report distinguishes integrated production evidence from component tests |
| P07-AC-350 | CP-24 | PASS | doc | EXECUTION-LEDGER defects D-01…D-33; CP-24 report records open items |
| P07-AC-351 | CP-24 | PASS | doc | Founder-deferred external verification recorded separately (this report §6) |
| P07-AC-352 | CP-24 | **PARTIAL** | doc | planned 51/9, earned 43/0, accepted 0, withheld - the row is accurate but PASS overstated it. Phase 07 earned 0 of 9 because no founder acceptance has occurred. |
| P07-AC-353 | CP-24 | PASS | run | final commit and branch recorded in EXECUTION-LEDGER §14 |
| P07-AC-354 | CP-24 | PASS | run | ancestry and working-tree status verified at close |
| P07-AC-355 | CP-24 | PASS | doc | cited in programme record |
| P07-AC-356 | CP-24 | PASS | run | cumulative bundle restore-verified |
| P07-AC-357 | CP-24 | PARTIAL | doc | archives are same-host; external retrievability classified as NOT ESTABLISHED |
| P07-AC-358 | CP-24 | BLOCKED | doc | no Phase 08 specification exists (MD-008 absent) — handoff cannot be addressed to a specification that does no |
| P07-AC-359 | CP-24 | PASS | doc | submitted without self-granted acceptance; acceptance withheld |
| P07-AC-360 | CP-24 | PASS | doc | no Phase 08 implementation begun; no production release made |

---

# MD-012 — Final Remediation Record (appended this cycle)

This section supersedes every earlier count in this report. It is a **submission**, not an acceptance.

## Corrected evidence baseline

| Quantity | Previously reported | Verified this cycle |
|---|---|---|
| Test files | 217 | **220** |
| Tests | 1 738 | **1 775** |
| Failed / skipped | not stated | **0 / 0** |
| tsc `--noEmit` | 0 errors | **0 errors** |
| Reported PASS / PARTIAL / BLOCKED | 335 / 24 / 1 | **RETRACTED** (see adjudication note) |

The 217/1 738 figure was already stale when quoted: three CP-21 tests were added after the CP-23 record.
The 335 PASS figure was contaminated by numeric test-name matching and by counting PARTIAL as PASS; it is
withdrawn in full rather than adjusted. Strict content-match citation stands at **179 of 360**, with **181**
requirements still awaiting content-match adjudication. CP-01, CP-02, CP-03, CP-05, CP-06, CP-07, CP-23 and
CP-24 currently have **zero** strict citations.

## Installed-product verification (exit-gate: installed parallel execution)

Performed against a package installed **outside the source tree** (`/home/user/p07installed`,
resolved path verified), not against the repository build.

| Check | Result |
|---|---|
| Package resolves outside source tree | ✅ `/home/user/p07installed/node_modules/@eamilos/cli` |
| `--version` | ✅ 1.9.0 |
| Single-task mission end to end | ✅ `EXECUTED_COMPLETED` → `VALIDATION_PASSED` → `VERIFIED_COMPLETE`, `completed: true` |
| Real file produced by the harness and verified by criterion | ✅ `file_exists:probe-out.txt` passed |
| Parallel dispatch, 4 tasks at concurrency 4 | ✅ 4 dispatched, 0 skipped, all `COMPLETED` |
| Genuine process overlap | ✅ **peak 4 simultaneous harness processes**; 2.04 s of harness work in 0.52 s wall time |
| Per-attempt workspace isolation | ✅ 4 distinct git worktrees, one per execution |

The harness was a **controlled executable fixture** standing in for the vendor `opencode` binary (F-02
permits controlled executable harness fixtures). The real adapter, discovery probe, capability translation,
resource policy, scheduler, concurrency and validation were all exercised; only the vendor process was
substituted, with no network and no external inference.

## Five production defects found by installed verification, and fixed

None of these was reachable from the existing suite, which had no test driving a directly-created task from
selection through resource eligibility to a real process.

| # | Defect | Effect | Fix |
|---|---|---|---|
| 1 | `CAPABILITY_ALIASES` had no fine-grained §K.4 names | `nonInteractiveExecution` resolved to `undefined`; **every** harness rejected; single-task missions could not dispatch at all | map §K.4 names onto descriptor axes |
| 2 | The same table existed twice, with a comment asserting they were identical | the copies had drifted; widening one left the other rejecting | one shared `execution/CapabilityAliases.ts`, imported by both gates |
| 3 | `ResourceFactSource.capabilitiesFor` never supplied | router saw `{}`; capability stage rejected every candidate | sourced from `HarnessRegistry`, the single authority |
| 4 | `MissionControl.driverFor()` attached discovery signals but never passed them on | `authentication` stayed `not_probed`; every resource refused | forward `this.discoverySignals` to the authority |
| 5 | `DecisionApplier` re-transitioned an already-`COMPLETED` task | `Cannot transition task from COMPLETED to COMPLETED` took the whole loop down; verified missions reported FAILED | idempotence guard in the applier, not the engine |

Commit `1d8d22a`. Defects 2 and 4 are the same failure mode named twice in the standing constraints — a
second authority for a fact that already had one — and both were resolved by consolidation, not by patch.

## Counterfactual battery (Workstream P.4)

Every protection below **fails** when its protection is removed and passes when restored. "Green" means the
counterfactual did not discriminate; no row is green.

| Protection | Counterfactual result |
|---|---|
| Worker eligibility (mandatory) | ✅ 4 failed |
| Liveness identity | ✅ 1 failed |
| P07-D-12 ownership projection | ✅ 2 failed |
| Workspace isolation | ✅ 2 failed |
| Stale START / stale generation fencing | ✅ 1 failed |
| Protocol size bound | ✅ 1 failed |
| Command-safety guard | ✅ 1 failed |
| Completion verification | ✅ 6 failed |
| Path traversal (`PATH_TRAVERSAL`) | ✅ 2 failed |
| Decision-applier idempotence | ✅ 1 failed |
| Capability translation | ✅ 1 failed |

Two rows in the previous revision were recorded as defective and are now genuinely verified. The
completion-verification fix had been **lost to a `git checkout --`** that reverted an uncommitted edit while
restoring a different counterfactual; the commit that claimed the fix did not contain it. Re-verified against
the committed tree before being claimed here.

## Honest limits on this cycle

- **Worker authentication is still a self-asserted boolean.** `mission workers register` sets
  `authenticated: true` for a local registration. There is no credential, signature or challenge. The exit
  gate item "real worker auth" is **not met**; this is missing implementation.
- **No multi-node transport.** Every worker is local; same-host processes are not distributed execution and
  are not described as such here.
- **P07-AC-160 memory reuse** is now recorded PARTIAL, not PASS. Missing implementation.
- **P07-D-33 (`hc interrupt` → `unknown` after 10 022 ms)** remains BLOCKED_ENVIRONMENT against upstream
  herdr 0.1.23. No further repair attempts were made, per the standing instruction not to repeat them.
- **P07-AC-357** external archive retrievability remains NOT ESTABLISHED; archives are same-host only.
- **P07-AC-358** Phase 08 handoff is BLOCKED on the absent authentic MD-008.
- **No Windows execution** has occurred. P07-AC-293 verifies the win32 decision as a configuration decision
  on a Linux host and says so.
- **Founder acceptance has not occurred.** Phase 07 allocation is **9** points; earned **0**; accepted **0**.

## Outcome

`NOT_READY_MANDATORY_IMPLEMENTATION_REMAINS`

Two exit-gate conditions are unmet by implementation, not by environment: real worker authentication, and
multi-node transport. A further two are unmet by verification scope: installed verification is complete only
for a controlled harness fixture, and no Windows run exists. P07-AC-160 is missing implementation. The
programme also still has 181 requirements without content-match adjudication. None of these is a genuine
external blocker, and none may be reported as PASS.
