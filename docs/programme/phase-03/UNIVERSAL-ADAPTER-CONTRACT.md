# Phase 03 — Universal Adapter Contract

**Directive:** EAMILOS-MD-003 §H (CP-03), §U.27–U.36.
**Implementation:** `packages/cli/src/core/execution/UniversalAdapterContract.ts`
**Tests:** `UniversalAdapterContract.test.ts` — **12 passing**
**Contract version:** `1.0.0`

---

## 1. What already existed, and what was missing

§H.2 says: recover existing contracts, reuse compatible abstractions, do not create a competing
framework. So the first step was reading what is there.

`HarnessAdapter` (`core/execution/HarnessAdapter.ts`) is already the authoritative boundary:

```ts
interface HarnessAdapter {
  readonly descriptor: HarnessDescriptor;
  detect(): Promise<HarnessAvailability>;
  start(request, onOutput?): Promise<HarnessExecutionResult>;
  cancel(executionId: string): Promise<void>;
  checkpoint(executionId: string): Promise<ExecutionCheckpoint>;
  resume(checkpoint, request, onOutput?): Promise<HarnessExecutionResult>;
  health(): Promise<HarnessHealth>;
}
```

It is consumed by `HarnessScheduler`, `MissionTaskDispatcher`, `HarnessRegistry` and the mission
runtime. **It is not replaced.** Two things it cannot express, and those are what CP-03 adds:

| Gap | Why it matters | MD-003 |
|---|---|---|
| No way to say "this harness cannot do that" | The only options today are succeed or throw, so an unimplementable capability becomes either a lie or a crash | §H.8, §T.7 |
| No representation of *readiness* or *capability evidence* | `HarnessAvailability` is 4 booleans; readiness has 11 dimensions and evidence has 5 grades | §J.5, §K.5 |

## 2. The contract

### Capability honesty

Every capability is one of `supported` / `unsupported` / `unknown`, **and always carries its evidence
class** (`documentation` / `fixture` / `controlled_process` / `real_harness` / `unknown`).

`unknownCapabilities()` returns all 25 capability keys as `unknown`. An adapter must opt *in* to every
claim. This inverts the default so that silence means "not established", not "works".

**This is the direct test of §T.7.** A capability cannot be claimed to work merely because another
harness works that way (§K.5).

### Unsupported operations

```ts
type OperationOutcome =
  | { supported: true }
  | { supported: false; reason: UnsupportedReason; detail: string }
```

There is deliberately **no variant that means "succeeded while doing nothing"**. A test asserts
exactly that: parsing `{ supported: true, didNothing: true }` returns `{ supported: true }` and the
extra key is stripped, so an adapter cannot smuggle a no-op success through the type.

Reasons are constrained: `not_documented` · `not_implemented` · `harness_does_not_support` ·
`version_does_not_support` · `configuration_required`. Each requires a `detail` string, so "no" is
always explained.

### Invocation (§H.6, §T.11, §Q.3)

```ts
interface Invocation {
  executable: string;
  argv: string[];        // ALWAYS an array, never a shell string
  cwd: string;
  env?: Record<string,string>;   // additions only; inheritance is the supervisor's call
  promptDelivery: 'argv' | 'stdin' | 'env' | 'none';
  promptEnvVar?: string;
  requiresTty: boolean;
}
```

**No code path in EamilOS joins `argv` into a shell string.** A test feeds the objective
`summarise the diff; rm -rf /` and asserts it remains exactly one `argv` element. That is the
argument-injection boundary §T.11 and §U.139–140 require.

### Observations (§H.7, §T.15)

Fifteen observation kinds: startup, output, native session identified, input required, authentication
required, permission denied, rate limit, resource exhausted, provider unavailable, exit observed,
cancellation requested, termination observed, usage, **agent completion claim**, unknown external state.

The set is closed. Tests assert that `{kind:'completed'}` and `{kind:'verified'}` do **not** parse.
An adapter literally cannot express "this is done". Only the Phase 02 verification authority can.

### Readiness (§J.5, §J.6)

Eleven separate dimensions — never one boolean: catalog presence, installation, version compatibility,
adapter availability, user enablement, authentication, required capabilities, runtime dependencies,
temporary availability, resource eligibility, verification evidence.

`deriveReadiness()` applies explicit rules and returns **all** applicable reasons as stable codes.
Ordering is deliberate: a disabled harness is not ready regardless of health; `unknown` authentication
is *not* ready — installation is not authentication (§T.6); `unknown` required capabilities are *not*
silently treated as satisfied.

## 3. What the adapter may not do (§H.3)

The contract has **no** `complete()`, no `markSucceeded()`, no verdict method, and no lifecycle
transition. Its operations are: detect, version, readiness, capabilities, prepare, session, resume,
classify, release.

Reserved to the authoritative runtime: execution authorization, execution identity, attempt ownership,
lifecycle transitions, policy enforcement, durable state, final verification, retry authorization,
recovery authority.

**This is structural, not documentary.** A dedicated adapter author cannot mark work complete because
no such method exists to call.

## 4. Mapping existing adapters (§H.2)

| Adapter | Path | Strategy | Contract status |
|---|---|---|---|
| `UniversalHarnessAdapter` | `core/execution/` | dedicated (data-driven over catalog) | **On the authoritative path.** Implements `HarnessAdapter`; capability/readiness shape to be adopted in CP-06/07 |
| `AgentFactoryHarnessAdapter` | `core/execution/` | dedicated | **Second path** — uses `CLI_AGENT_DEFINITIONS` (CAT-01). To be reconciled in CP-07 |
| `OpenDotsHarnessAdapter` | `core/execution/` | dedicated | Separate product surface; audited in CP-07 |

## 5. Versioning (§H.9)

`ADAPTER_CONTRACT_VERSION = '1.0.0'`, asserted by a test to be a semver triple.

Versioned: adapter interface, custom harness definitions (CP-08), persisted capability information,
observations, native session metadata. **Not** versioned: private helpers, internal parsers, anything
not crossing a module boundary.

## 6. CP-03 acceptance

| §H.10 condition | Status | Evidence |
|---|---|---|
| One authoritative adapter contract exists | **PASS** | `UniversalAdapterContract.ts` extends `HarnessAdapter`; no competing runtime |
| Existing adapters mapped to it | **PASS** | §4, three adapters classified |
| Adapter responsibilities explicit | **PASS** | 11 operations, 5 of which may report unsupported |
| Runtime responsibilities remain authoritative | **PASS** | No verdict/complete/transition method exists — asserted by test |
| Unsupported capabilities represented | **PASS** | `OperationOutcome` union; no silent no-op |
| Contract tests pass | **PASS** | 12/12 |
| No second execution engine introduced | **PASS** | `HarnessAdapter` retained; scheduler/dispatcher untouched |

## 7. Known limitation

The capability schema is defined and tested, but **no adapter populates it yet**. CP-06 and CP-07
populate it from the evidence gathered in `HARNESS-CATALOG-AUDIT.md`. Until then every harness is
`unknown` across all 25 keys — which is the honest state, not a passing one.
