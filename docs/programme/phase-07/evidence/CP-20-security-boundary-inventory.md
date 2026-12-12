# CP-20 §4.1 — security boundary inventory

Every production entry point that can change execution state, its authorization mechanism, and the
authoritative component downstream. Compiled by reading the code, not from the design intent.

| Entry point | Where | Authorization mechanism | Authoritative downstream | Bypass status |
|---|---|---|---|---|
| Create mission | `MissionControl.create` / `mission create` | operator CLI; no remote auth (same-user) | `MissionStore.create` | open by design: local single-user tool |
| Create task | `MissionEngine.addTask` | mission ownership claim (`claimMissionOwnership`) | `MissionStore` | — |
| Dispatch tasks | `MissionTaskDispatcher.dispatchReadyTasks` | `HarnessScheduler` eligibility + `OwnershipRegistry` fence | `HarnessScheduler` | — |
| Register worker | `WorkerRegistry.register` | `authenticated` flag; local registration is self-asserted | `WorkerRegistry` (state dir) | **local only** — a worker may claim `authenticated: true`; there is no credential |
| Assign worker | `HarnessScheduler` candidate selection | `WorkerRegistry.canAccept` (auth→scope→protocol→lifecycle) | `HarnessScheduler` | — |
| Launch process | `AgentRuntime.start` → `TerminalSessionManager.createSession` | none beyond the caller; command comes from the registry | `HerdrTerminalBackend` / PTY | **Windows shell:true** — args are re-interpreted (CP-20 §4.6) |
| Terminal input | `HerdrTerminalBackend.send` | refused when the terminal reports `blocked` (§C.4) | herdr core | — |
| Cancel attempt | `HerdrTerminalBackend.interrupt` | none; cancellation is unrestricted by design (an operator must be able to stop work) | herdr core | see P07-D-33 |
| Release ownership | `OwnershipRegistry.release` | lease id **and generation** must match | `OwnershipRegistry` | — |
| Reserve resource | `ResourceGate` / resource router | policy (`Free Only` etc.) + pool capacity | router decision | see §4.8 notes |
| Admit artifact | `ArtifactAdmission` | provenance vs authoritative attempt record + content digest | `AdmissionRegistry` | — |
| Integrate git | `integrateChangesets` | ownership revalidated at integration time, under `withFileLockAsync` | target branch | — |
| Record verification | `VerificationEngine` | independent verifier run against the revision | mission evidence | — |
| Authorize completion | `engine.transitionTask(…, 'COMPLETED')` | verifier must have produced evidence; state machine refuses illegal jumps | `MissionStore` | — |

## Bypasses found, and their disposition

1. **Windows shell re-interpretation at process launch.** `spawn(..., shell: platform === 'win32')` means
   task text delivered as `argv` can become command syntax on Windows. Addressed by CP-20 §4.6:
   `inspectArguments` identifies it and `quoteForCmdExe` mitigates it, reporting the `%NAME%` residual
   risk that quoting cannot remove. **Not a POSIX issue** — no shell is involved there.
2. **Worker `authenticated` is self-asserted.** There is no credential in the registration path, so any
   process able to write the worker state directory can register an "authenticated" worker. This is a
   real limitation of same-host trust, not a bug to fix in this cycle: transport-level peer
   authentication does not exist in this system. Recorded as an external verification backlog item.
3. **Cancellation is not authorization-gated.** Anyone who can reach the core's socket can stop any
   terminal. Consistent with operator intent, and noted so it is not mistaken for a protected operation.
4. **`PathValidator` refuses rather than sanitises**, so there is no path-rewriting bypass to reason
   about; the refusal surface is the contract.

## Subsystems reviewed with no bypass found

- `WorkerRegistry.canAccept` ordering: authentication → authorisation → protocol → lifecycle. Asserted by
  CP-20 tests; the ordering matters because reporting `not_authorized` to an unauthenticated caller would
  confirm mission existence.
- `OwnershipRegistry`: generation-fenced, lock-protected, atomic rename; every acquisition advances the
  fence, so a replay cannot restore stale authority.
- `ArtifactAdmission`: provenance is checked against the attempt record with content digests, not against
  non-empty strings.
- Locking: every synchronous caller uses `withFileLock`, the async integration path uses
  `withFileLockAsync`. No async callback is passed to a synchronous primitive.
