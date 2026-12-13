# MD-013 — FINAL CONSOLIDATED REPORT (30 items)

**Branch:** `engineering/phase-07-parallel-distributed-execution`
**Baseline tag:** `md013-baseline` = `552db44`
**Candidate:** HEAD (12 commits after baseline)
**Date:** 2026-12-10
**Status:** `NOT_READY_MANDATORY_IMPLEMENTATION_REMAINS` — see item 29. Founder acceptance **NOT GRANTED**.

This report replaces the MD-012 arithmetic it must not contradict. It claims no new scoring method, no
founder acceptance, and no release readiness.

---

## 1. What MD-013 set out to do
Close the Phase 07 gaps named at the end of MD-012 — worker authentication, distributed transport, separate
worker execution, durable replication, liveness safety, Free Only orchestration, collaborative memory — and
adjudicate the remaining requirements, without substituting documentation for implementation.

## 2. Constraints honoured
- **MD-012 improvements preserved, not rewritten.** No completed work was replaced. The one MD-012 claim that
  was re-opened (P07-AC-160 PARTIAL) was re-opened *by MD-012 itself*, and its stated cause — missing
  IMPLEMENTATION — was correct.
- **No substitutions.** Every claim below names a behaviour observed in a real process, not a suite-level
  PASS. Where only a unit-level result exists, the item says so.
- **No invented crypto.** Ed25519 via Node's maintained `crypto`; no proprietary protocol.
- **No auto-trust.** Worker metadata cannot set its own authenticated status; admissibility comes from what
  the coordinator observed.
- **No unauthenticated listener.** The transport refuses pre-auth frames *and drops the connection*; remote
  command execution does not exist (a worker runs only harnesses in its own configuration).
- **No competing runtime.** New stores are per-worker, attempt-keyed and never decide mission state.
- **No weakened Free Only.** Not one policy rule was relaxed for any demonstration.
- **Unknown termination blocks replacement** (§9), including cancellation, lease expiry, disconnect and a
  missing terminal.
- **No Windows claim** from Linux tests.
- **No Herdr repair claim.** P07-D-33 remains `BLOCKED_ENVIRONMENT` (upstream 0.1.23).
- **Arithmetic unchanged:** checkpoint weights total 101, normalised 100, **Phase 07 = 9 programme points**,
  cumulative planned after P07 = 60%.
- **F-02 respected.** No external harness installed/authenticated, no paid inference, no provider
  credentials. Local processes, separate workers, authenticated loopback, controlled Git ops and Herdr
  probes were used as authorised.

## 3. Candidate preservation (§4)
- Tag `md013-baseline` created at `552db44` before any modification.
- **31 recovery bundles** in `/home/user/eamilos-archive/`, written at each stage boundary.
- **Every counterfactual ran in a disposable worktree cut from `md013-baseline`**, with `node_modules`
  symlinks, then removed. After each removal the candidate identity, the primary tree and the committed
  fixes were re-verified. No broad restoration command was run against the active workspace.

## 4. Worker authentication — IMPLEMENTED
Real Ed25519 challenge–response (`WorkerIdentity.ts`, 15 tests).
Refusal codes, each exercised: `unknown_worker`, `credential_expired`, `credential_revoked`,
`challenge_replayed`, `challenge_identity_mismatch`, `challenge_unknown`, `signature_invalid`.
The coordinator stores the **public** key and key id only; the worker key file is `0600`.
A worker cannot set its own authenticated status (`authenticated` is not a valid key anywhere).
**Live:** two daemons in separate PIDs each reached `authenticated: true` after a real handshake.

## 5. Distributed transport — IMPLEMENTED (loopback)
`WorkerTransport.ts`, 17 tests over **real sockets**. Refusal codes: `unauthenticated`,
`protocol_incompatible`, `malformed`, `oversize`, `sequence_gap`, `stale_incarnation`, `stale_generation`,
`not_owner`, `unknown_assignment`, `duplicate`, `queue_full`, `backpressured`, `unauthorized_mission`.
A 2 MiB unterminated frame is refused as `oversize` **before** buffer growth. A pre-auth frame is refused
*and* the connection dropped. Two connections on one incarnation yield one authority.
**Not claimed:** multi-machine. The socket binds loopback; there is no TLS and no remote shell.

## 6. Separate worker execution — IMPLEMENTED (same host)
`mission workers serve` / `mission workers coordinate`. The harness list is the **worker's** configuration;
the coordinator names a harness id and never supplies a command.
**Live, three separate OS processes:** coordinator 89071, worker-A 89084, worker-B 89085. Four tasks, four
**distinct harness PIDs** (89107/89106/89109/89108), four distinct workspace directories under `ws/A` and
`ws/B`, all `COMPLETED` with exit codes observed from the OS. Wall 0.608 s carrying 2.422 s of harness time
⇒ **peak 4 concurrent harness processes** — concurrency, not serialisation.

## 7. Durable replication — IMPLEMENTED (same host)
`ReplicationLedger.ts`, 10 tests. One file per attempt, written to a temporary name and `rename`d into
place, so a record is whole or absent. Digest over a canonical field order. Committed **before** the
terminal message is relied upon.
A redelivered terminal returns the **original** record (original `618 ms` preserved against a redelivery
claiming `9999 ms`). A tampered record is refused. A corrupt record is **not** overwritten. An attempt id
that could escape the state directory is rejected.
**Live:** each worker's own state dir held only the attempts *it* ran, with its own digests.

## 8. Ownership and liveness safety — IMPLEMENTED
`ReplacementGate.ts`, 14 tests. Reissue requires **positive evidence the previous attempt ended** — a
replication record written by the worker whose harness exited. Refused, each with its reason and what would
resolve it: `connection_lost`, `heartbeat_missed`, `terminal_missing`, `cancellation_requested`,
`cancellation_not_supported`, `lease_expired`, `incarnation_superseded`, and a **claimed** OS exit without a
record. A recorded exit permits reissue even if the connection was also lost. A record for a different
attempt does not authorise this one.

## 9. Free Only orchestration — IMPLEMENTED (same host)
`FreeOnlyDispatch.ts`, 11 tests. **No rule added, none relaxed**; the existing `freeOnlyPolicy` now governs
a distributed dispatch. Refused: metered, unknown billing, subscription-included, exhausted allowance, and a
`local` claim whose evidence is only `asserted` — a controlled fixture is **not** recorded as a provider
observation. If every worker is refused, the dispatch is refused; no silent switch to Local Only.
**Live:** `free_only is the only policy in force`, admitted `[worker-B, worker-A]`, four tasks completed.

## 10. Collaborative memory — P07-AC-160 IMPLEMENTED
`CollaborativeMemoryContext.ts` + `CollaborativePrompt.ts`, 10 tests. Retrieval is scoped by mission **and**
workspace (both required by `query()`, so another mission's memory is *unreachable*, not filtered),
excludes superseded records, carries provenance and revision on every line, and **reports** what it dropped
for size.
**Live:** `task-2 -> worker-A promptChars=536 memoryChars=481`, and the harness process wrote the prompt it
received to disk — 3 prior records including `[verified_work] … (observed_execution)`.
**Not claimed:** no write-back from a worker's terminal state into the store; no role-to-role loop.

## 11. Cross-worker continuation — IMPLEMENTED (portable context)
`DistributedContinuation.ts`, 10 tests. **Native session continuation is not attempted and not claimed**
(`nativeContinuation: 'not_attempted'`; reading a package that claims otherwise throws).
Refuses when the source termination is unknown — reusing the §9 gate rather than re-deciding it. Refuses a
"continuation" onto the same worker *and* incarnation (that is a retry). Preserves the source attempt id and
its artifacts as the source worker saw them; keeps harness claims advisory.
**Live:** worker-A's record `att-…-1` continued onto worker-B in a different process (`pid 131384`), which
read the package and produced work in its own workspace root.
**Not done:** continuation onto a different *harness executable*; no CLI subcommand yet.

## 12. Integration safety — PARTIAL
Integration approval paths (`ArtifactAdmission`, `ChangesetIntegration`) exist and are tested from earlier
phases. MD-013 added no new integration surface and did not weaken any. A fresh end-to-end approval
demonstration was **not** performed for this directive.

## 13. Installed-product verification — DONE
Compiled binary from `80e130a`, not the source tree: coordinator `131134`, worker-A `131147`,
worker-B `131148`, both authenticated; Free Only governing; 4 tasks, harness PIDs 131169/131171/131172/131173,
`runs=4 wall=0.411s work=1.620s PEAK=4`; durable replication records in each worker's own state dir.
Evidence: `docs/programme/phase-07/MD-013-INSTALLED-EVIDENCE.md`.

## 14. Evidence quality (§14.2)
No numeric-identifier similarity, keyword overlap, filename similarity, doc reference, module existence,
suite-level PASS or test name without behavioural assertion is used as evidence. New tests assert behaviour
observed across process boundaries (real PIDs, real exit codes, real sockets, real files). No redundant test
was added to inflate a citation count. **PARTIAL is not reported as PASS.**

## 15. Counterfactual results (§4) — no green rows
| # | Counterfactual | Result |
|---|---|---|
| 1 | Authentication rubber-stamps its own verdict | 14 of 15 fail |
| 2 | Remove the pre-auth refusal gate | 1 of 45 assertions fail |
| 3 | Replacement gate permits everything | 11 of 14 fail |
| 4 | Replacement accepts any record regardless of attempt | 1 of 14 fails |
| 5 | A claimed OS exit is trusted with no record | 2 of 14 fail |
| 6 | Admit every worker unconditionally | 8 of 11 fail |
| 7 | Record a declaration as observed evidence (§10.5 forge) | 1 of 11 fails |

## 16. Suite
**228 files / 1870 tests**, 0 failed. Baseline was 220/1775; MD-013 added 8 files and 95 tests.
`tsc --noEmit` clean; `tsc -p tsconfig.build.json` clean.

## 17. Requirements adjudicated
P07-AC-168 (worker registration requires authentication) and P07-AC-160 (memory reuse) moved from
self-asserted/PARTIAL to **PASS on implemented, demonstrated evidence**. Rows for peer auth and CP-11 memory
reuse updated to say closed, and to state exactly how far (loopback, same-host).
**181 requirements remain unaudited** — unchanged from MD-012, and this directive did not audit them.

## 18. Defects found during MD-013
- Coordinator crashed on a missing mission instead of refusing — fixed before `1676718`.
- Enrolment wrote to `$dir/state/worker-auth` while the coordinator read `$EAMILOS_STATE_DIR/worker-auth`:
  both workers reported `unknown_worker` after enrolment appeared to succeed. Documented; the CLI derives
  the store from the state root by design.
- Two of my own test assertions were wrong in a way that would have hidden a real behaviour (a document-wide
  regex matching a later section; an axis mapping that short-circuited the evidence check). Both were
  corrected so the *intended* guard is what gets exercised.

## 19. Open defects
`P07-D-12` (OPEN, P1 — `mission run` liveness always `unknown`), `P07-D-33` (BLOCKED_ENVIRONMENT, upstream
0.1.23), win32 detector written but not applied, duplicate-mission-title crash, `NetworkManager` still lacks
TLS and uses one shared key, herdr socket auth unproven.

## 20. What is still NOT implemented
Multi-machine transport and peer auth across hosts · TLS · remote command execution (deliberately absent) ·
memory write-back and a role-to-role loop · continuation onto a different harness executable · installed
Windows verification · 181 unaudited requirements · P07-AC-358 (blocked, no MD-008).

## 21. Concurrency evidence detail
`start`/`end` timestamps from the harness processes themselves, not from the coordinator:
4 runs, wall span 0.608 s (later 0.512 s and 0.411 s in the installed run), summed harness time 2.422 s.
Peak concurrent harness processes **4** computed by sweeping start/end events. Four distinct PIDs.

## 22. Security posture
No unauthenticated listener. No plaintext credentials in logs, mission events or recovery exports. Key files
`0600`; coordinator holds public keys only. Pre-auth messages refused *and* the connection dropped. Oversize
frames bounded before allocation. Attempt ids validated as path components. Records digest-verified before
being trusted.

## 23. Reproducibility
`docs/programme/phase-07/MD-013-INSTALLED-EVIDENCE.md` records the exact commands, PIDs and outputs.
Failing demonstration stages are recorded there too, not omitted.

## 24. Honest limits of the whole increment
**Everything distributed in MD-013 is same-host.** "Four separate worker processes" is not "four distributed
workers". The transport binds loopback, there is no TLS, no cross-machine handshake was performed, and no
provider-backed Free Only path exists because there are no provider credentials (F-02).

## 25. Installed vs controlled vs external
- Implemented: §§4–11 modules.
- Controlled-verified: 95 new tests + 7 counterfactual batteries.
- Installed-verified: the compiled binary's full distributed run (§13).
- Earned: **0**.
- Founder-accepted: **0** — not grantable by me.
- External verification: none.
- Release-ready: **no**.

## 26. Phase points
Phase 07 = **9 programme points**, earned 0, accepted 0. Cumulative planned after P07 = 60%. Arithmetic
unchanged from MD-012.

## 27. Next actions (not started)
Audit the 181 unaudited requirements; multi-machine transport with TLS; memory write-back; harness-to-harness
continuation; P07-D-12; installed Windows verification. **Phase 08 not begun.**

## 28. Repository state
12 commits after `md013-baseline`; working tree clean; 31 recovery bundles; no push, no merge to a remote, no
history rewrite.

## 29. Final status
`NOT_READY_MANDATORY_IMPLEMENTATION_REMAINS`.
Mandatory implementation remains: multi-machine transport, memory write-back, harness-to-harness
continuation, P07-D-12, and the 181 unaudited requirements.

## 30. Founder acceptance
**NOT GRANTED, AND NOT GRANTABLE BY ME.** Development completion: yes for §§4–11 + §13. Controlled
verification: yes. Installed-product verification: yes for the same-host distributed demonstration.
External verification: not performed. Independent validation: none. Founder acceptance: **withheld**.
