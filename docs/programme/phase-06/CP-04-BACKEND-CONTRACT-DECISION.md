# CP-04 — Backend Seam and Reuse Decision

**Date:** 2026-12-10 · **Weight:** 6 · **Requirement area:** §AE 053–068 (backend contracts and authority)
**Resolves:** CP-02 F-06-01 (`core/pty/` reuse-vs-retire) and F-06-02 (which path to attach to)

> This checkpoint answers the three questions CP-02 raised, in writing, **before** any adapter is written:
> *where* the backend attaches, *what* it must express, and *whether* the dead PTY layer is reused.
> Writing it first is the point: these are architecture decisions, and an adapter written without them
> would settle them by accident.

---

## 1. Decision D-06-01 — the seam is `SessionConfig`, and it carries a `TerminalBackend`

**Adopted.** The Herdr backend attaches at the established `SessionConfig` wiring seam
(`core/agents/types.ts:99`), exactly as `resourceGate` (CP-01, Phase 05) and `continuity` (CP-11,
Phase 05) do:

```ts
export interface SessionConfig {
  // … existing fields …
  resourceGate?: ResourceGate;              // Phase 05 CP-01 — advisory ranking → authoritative gate
  continuity?: SessionContinuity;           // Phase 05 CP-11 — durable state across a replacement
  /** EAM-P06 CP-04 — the terminal backend. Absent ⇒ inherited behaviour, preserved deliberately. */
  terminalBackend?: TerminalBackend;
}
```

**Why this seam and not a new one.** §G-37/38 require reuse of existing infrastructure and forbid
duplication without justification. A third injection point would be a second composition path, which is
the `D-05-03` failure (`loadResourceAuthority()` was made the *only* construction site for exactly this
reason). The seam already exists, is already typed, and already means "when present, behaviour changes;
when absent, the previous phase's behaviour is preserved deliberately."

**Absent-equals-Phase-05 is deliberate and must be proven, not assumed.** The inherited suite has to keep
proving something true; it may not be rewritten to accommodate the new path. That is the same discipline
Phase 05 used for `continuity`, and it is what makes this a non-breaking addition.

---

## 2. Decision D-06-02 — attach below the `AgentFactory`/`UniversalAgentRuntime` fork

CP-02 F-06-02 established the problem precisely:

```
commands/run.ts → SessionOrchestrator → AgentFactory → BaseAgent → spawn()      ← production
                                       → UniversalAgentRuntime → TerminalSessionManager   ← not reached from run
```

Attaching a backend to either **harness** layer leaves the other path unaffected, and the *wrong one is
the one that ships*. Therefore the backend is expressed at a level **both** paths must traverse to start a
process: the terminal/session layer, not the harness layer.

**Adopted shape.** `TerminalBackend` is a small interface with one job: given a start request, produce a
session handle that reports **facts**, not optimism.

```ts
export interface TerminalBackend {
  /** What this core actually offers, negotiated — never assumed from a schema. */
  capabilities(): Promise<TerminalBackendCapabilities>;

  start(request: TerminalStartRequest): Promise<TerminalHandle>;
}

export interface TerminalBackendCapabilities {
  readonly available: boolean;
  /** Why it is unavailable, in words a user can act on. Absent when available. */
  readonly reason?: string;
  readonly version?: string;
  /** Protocol generation, for refusing an unknown core rather than guessing. */
  readonly generation?: number;
  /** Methods the running core advertises (`hello.methods`), not the published schema. */
  readonly methods: readonly string[];
  /** Native agent status channel present? */
  readonly nativeStatus: boolean;
  /** Cross-restart keep/restore present? */
  readonly keep: boolean;
}
```

Three properties are load-bearing and each comes from a verified finding:

1. **`capabilities()` negotiates.** CP-03 P06-D-04: schema says 44 methods, core offers 36. A backend that
   trusts the schema attempts methods the core lacks.
2. **`available: false` with a `reason` is a first-class result.** §G-35: an unsupported operation must not
   report a successful no-op. "Herdr is not installed" must be visible, not a silent degrade that looks
   like success.
3. **`nativeStatus` and `keep` are advertised, not assumed.** Both are optional in practice (`status: null`
   is normal; `--keep` is opt-in), and Phase 06 must be able to say *which* it got.

---

## 3. Decision D-06-03 — `core/pty/` is **not** adopted now, and not deleted

CP-02 F-06-01 found a complete, 27-test, `PtyBackend` abstraction with **zero production importers**.

**(a) Adopt it** — implement Herdr as a `PtyBackend` and finally wire `PtyManager` into production.
**(b) Do not adopt it now.** Attach at `SessionConfig` per D-06-01.

**Decision: (b), with the reason recorded and a route back to (a).**

Why not (a), despite it looking like reuse:

- `PtyManager` carries a **ten-state** lifecycle (`created, starting, running, idle, attached, orphaned,
  lost, completed, failed, terminated`). `hc` carries `live | finished` plus an *advisory* program-reported
  `status`. Mapping ten states onto those two — where five of the ten (`orphaned`, `lost`, `idle`,
  `attached`, `terminated`) have **no** authoritative counterpart in `hc` — requires inventing distinctions
  the backend cannot actually observe.
- Inventing observable-sounding states the backend cannot substantiate is precisely the §G-19/20/21 failure
  (a connection loss is not a termination) and the §D.4 failure (a second recovery authority). A second
  state machine layered over `hc`'s would be **the second continuity system §D.4 forbids**.
- `PtyManager` is untested *in situ* — 27 tests against no production caller (§G-45). Wiring it and Herdr
  simultaneously would make any failure ambiguous between two unproven layers.

Why this is not "ignoring existing infrastructure" (§G-37/38):

- The reuse that matters is at the **runtime** layer: `hc` supplies terminals, panes, I/O, lifecycle,
  events and recovery. Reusing *it* is the requirement, and it is being reused wholesale.
- The interface being reused for the seam is `SessionConfig`, the programme's own established pattern.
- `core/pty/` is **retained, untouched, not deleted** — §G-39 forbids removal before verified parity, and
  parity cannot be claimed for something with no production caller. It is also the natural home for an
  in-process PTY backend if `hc` proves unsuitable.

**Route back to (a):** if CP-06/08 show that `hc` cannot express a distinction production needs, `PtyManager`
is the ready-made vehicle. The decision is revisitable on evidence, and this paragraph is how it gets
revisited rather than silently reversed.

---

## 4. What the backend must express — the fact model

Derived entirely from CP-03's verified observations. Each field exists because a probe showed a naive
adapter getting it wrong.

```ts
export interface TerminalFacts {
  /** Stable identity: hc `address` (`t7`). NOT the name — names collide (CP-01 hazard 6.2). */
  readonly address: string;
  readonly name: string | null;
  readonly state: 'live' | 'finished';
  readonly pid: number | null;

  /** Termination is a RECORD PREDICATE, never a call result (§G-31). */
  readonly termination: TerminationObservation;

  /** Native agent self-report, or an explicit absence. Never inferred from screen text. */
  readonly nativeStatus: NativeStatusObservation;

  /** Screen fidelity — `inexact` after a core crash must propagate, not be hidden. */
  readonly screenFidelity: 'exact' | 'inexact';
}

export type TerminationObservation =
  | { readonly kind: 'running' }
  | { readonly kind: 'ended'; readonly reason: string; readonly exitCode: number | null;
      readonly signal: number | null; readonly finishedMs: number }
  | { readonly kind: 'unknown'; readonly why: string };

export type NativeStatusObservation =
  | { readonly kind: 'reported'; readonly state: 'idle'|'working'|'done'|'blocked'|'error';
      readonly kindOf?: 'permission'|'question'|'auth'; readonly title?: string; readonly msg?: string;
      readonly progress?: number; readonly reportedAt: number; readonly turn: number;
      readonly advisory: true }
  | { readonly kind: 'none'; readonly why: string };   // plain program: reported:false
```

Three non-negotiables encoded in the type:

1. **`termination` has an `unknown` variant.** CP-03: a lost connection is not a death. A type that could
   only say `running | ended` would force a lie at exactly the moment honesty matters.
2. **`nativeStatus` has a `none` variant, and `advisory: true` on the real one.** `status: null` is the
   normal case for plain programs; and under §C.4 an agent's own claim is advisory and can never grant
   permission or mark anything verified.
3. **`screenFidelity` is not optional.** `hc` reports `exact|inexact`; a reconstruction built on an
   `inexact` screen is not authoritative, and silently treating it as exact is the §G-23 failure.

`TerminationObservation.ended` mirrors the existing `StopResult` discipline (CP-02 F-06-03): the code
already refuses to report a termination it did not observe. The new backend must meet that standard, not
fall below it.

---

## 5. Decision D-06-04 — `blocked` is surfaced, never bypassed

From CP-03 §3 (verified): `hc send` to a blocked terminal is **refused** with `kind=blocked`; `--force`
types anyway. `Automatic accessibility` in the §AL chain means *reachable without manual setup*, **not**
*able to answer its own security prompts*.

**Adopted:** the backend exposes a blocked terminal as a **human decision point** carrying
`kindOf: permission|question|auth`, and never issues `--force`. §C.4 is explicit that neither an agent's
output nor infrastructure may grant permission. This is a security constraint, not a convenience setting,
and it will be tested adversarially (CP-18), not merely documented.

---

## 6. Contract tests — what CP-04 proves, and what it deliberately does not

**Proves (pure, no `hc` required):**

1. `TerminalBackendCapabilities` renders an *actionable* reason when unavailable, and `available:false`
   never masquerades as success.
2. A termination observation is only `ended` when a record carries a finish time; every other combination
   — including `state:'finished'` without `finished_ms`, and a successful call with no record — yields
   `unknown` or `running`.
3. A native status with no `state` yields `none`; a `done` status is never treated as task completion.
4. `screenFidelity: 'inexact'` propagates and is never silently upgraded to `exact`.
5. Identity is the `address`; a name that resolves to a different address is an ownership conflict, not a
   match (§G-24).

**Does NOT prove (and must not be reported as progress):**

- That any of this runs against a real `hc`. That is CP-06 and requires a real process (§G-41/42).
- That the production `run` path uses it. That is CP-06's integration gate.
- That recovery works. That is CP-14.

The contract tests are **protocol-shaped unit tests**. Under §G-41/42 they are the *weakest* evidence
class, and they will be labelled as such wherever cited.

---

## 7. Defects / decisions ledger

| ID | Kind | Statement |
|---|---|---|
| **D-06-01** | decision | Backend attaches at `SessionConfig.terminalBackend`; absent ⇒ Phase 05 behaviour, preserved and proven by the inherited suite. |
| **D-06-02** | decision | Seam sits at the terminal layer, not the harness layer, so both the `AgentFactory`/`BaseAgent` path and the `UniversalAgentRuntime` path can reach it. The production path is the one that must demonstrably change. |
| **D-06-03** | decision | `core/pty/` retained but **not** adopted. Two state machines over one runtime would be the second continuity system §D.4 forbids. Route back recorded. |
| **D-06-04** | decision | `blocked` is a human decision point; `--force` is never used. |

---

## 8. What the next checkpoint must show

CP-05 must discover whether `hc` is present, at what version and generation, with which features — and
must render "not installed" as an actionable state rather than an empty success. CP-06 must then produce a
**real** `hc` terminal from the production path, because D-06-02 is only a claim until a real process
appears on the other side of `eamilos run`.

---

*Decisions recorded before implementation, with the rejected option and its reasons preserved. The
rejected option is the hardware-store for a future reversal on evidence.*
