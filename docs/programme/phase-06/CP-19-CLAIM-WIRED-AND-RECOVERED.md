# CP-19 — The Claim Path Reaches Production; Recovery After the Mount Failure

**Date:** 2026-12-10 · **Weight:** 4 · **§D.4, §G-24, §AO** · **Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. Provenance: this work was nearly lost

CP-19's changes were written, `tsc`-clean and suite-green, and **never committed** when the workspace
mount failed with `ENOTCONN`. This document and commit `d3d0e53` reconstruct nothing — the diff was
verified intact on recovery:

```
 M packages/cli/src/commands/run.ts    1 file changed, 59 insertions(+), 1 deletion(-)
```

Verified after recovery: `tsc` 0 errors, **183 files / 1370 tests passed**. No reconstruction was
required, so none is claimed. This is recorded because Directive MD-007 §B.2 requires lost work and
recovered work to be distinguished, and a reader cannot tell from a clean commit which happened.

---

## 2. What was wired

The claim path now runs on the ordinary `eamilos run` path, before anything executes:

```ts
const claim = claimMissionAttempt(
  { missionId: project.id, attemptId, livenessOf: () => 'unknown' },
  { memory: claimMemory, durable: claimDurable },
);
if (!claim.accepted) { printError(...); process.exitCode = 1; return; }
```

`livenessOf: () => 'unknown'` is deliberate and is not a placeholder. This CLI cannot observe the
process behind a persisted attempt it did not start. Answering `unknown` means the claim **refuses**,
which is the correct outcome — the alternative, answering `'ended'` because it is convenient, is the
duplicate-execution hole.

---

## 3. P06-D-22 (P1, fixed) — an open claim becomes a permanent block

The first version claimed an attempt and never closed it. The durable record therefore stayed
`running` forever, so the next `eamilos run` for that mission was refused as `ownership_unknown` —
**by a record this process itself wrote and abandoned**.

Observed in the built binary: `.eamilos/tasks.json` retained
`eamilos.attempt.<id>.attempt-<id> → running` after the run had ended. Fixed by closing the claim in
`finally`, and re-verified: the record now closes to `completed`.

Closing is not a claim that the work succeeded. It states that **this process is no longer running
it**. Success and failure are both ends. A crash, `SIGKILL` or power loss still leaves the record open
**on purpose** — that is the case the durable guard exists for, and a `finally` block that cannot run
must not be simulated.

---

## 4. The unresolved finding, recorded plainly

**`eamilos run` mints a fresh project id on every invocation.** Measured: two consecutive runs created
projects `tLEQ5E-…` and `rlfHYFc-…`. So as wired, **this call site can never refuse** — each run
claims a different mission, and the durable guard, while real and tested at the store layer, protects
nothing here.

This is exactly the predecessor defect MD-007 §B.4 elevates to a Phase 07 prerequisite. It is **not**
fixed by this checkpoint and is not claimed to be. The guard is correct; the identity it is keyed on
is not stable, so the guard is inert at this entry point.

Demonstrated both directions:

| Scenario | Result |
|---|---|
| Run, then re-run in the same directory | record closed to `completed`; second run proceeded normally (different project id) |
| Simulated stale `running` record, then run | proceeded — **because the new project id is different**, not because the guard passed |

---

## 5. Installed-package verification — BLOCKED, not passed

`npm pack` produced `eamilos-cli-1.9.0.tgz`. Installation into an isolated environment then failed
repeatedly with `ENOTCONN` against `/home/user`, immediately before the mount dropped. **No installed
entry point was ever executed.** CP-19's installed-package requirement is **BLOCKED**, and this
document does not describe it as verified.

---

## 6. Suite

```
tsc --noEmit                 0 errors
full suite                 183 files / 1370 tests PASS, 0 skipped
```

Note on the skip count: an intermediate run showed 31 skipped tests because the herdr core had died
with the mount. Restarting the core restored all 31 to passing. A skipped integration test is not a
passing one, and the difference was checked rather than assumed.
