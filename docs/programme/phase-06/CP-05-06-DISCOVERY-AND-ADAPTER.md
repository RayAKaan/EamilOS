# CP-05 & CP-06 — Discovery and the Herdr Adapter

**Date:** 2026-12-10 · **Weights:** 4 + 7 · **Requirement areas:** §AE 069–082 (discovery/config),
083–098 (adapter/transport)
**Branch:** `engineering/phase-06-herdr-terminal-integration`

> Everything here ran against a **real herdr-core 0.1.23** with **real processes**. Where something is
> a unit test rather than a real-process test, it says so in the §G-41/42 evidence class column.

---

## 1. What was built

| File | Purpose | Evidence class |
|---|---|---|
| `core/terminal/herdr/HcRpcClient.ts` | JSON-RPC 2.0 over the `hc` unix socket, one request per connection, with a real timeout | exercised live |
| `core/terminal/herdr/HerdrDiscovery.ts` | Locate `hc`, locate the socket, negotiate via `hello`, classify absence | 14 unit + live |
| `core/terminal/herdr/HerdrTerminalBackend.ts` | `TerminalBackend` over the verified contract | 9 real-process tests |
| `core/terminal/backend/TerminalBackendContract.ts` | Types + guards (CP-04) | 20 unit |

Wired into production at `SessionConfig.terminalBackend` (D-06-01), supplied by `commands/run.ts`
(D-06-02).

---

## 2. Discovery is honest in three distinguishable ways

§G-35 forbids a successful no-op. The tempting shape — `if (!herdr) return { ok: true, sessions: [] }` —
renders "not installed" identically to "no terminals", and teaches the operator that the feature
silently does nothing. Discovery therefore returns a discriminated result:

| Stage | When | What the user sees |
|---|---|---|
| `binary_missing` | `hc` not on PATH and no `HC_BIN` | *"herdr-core (hc) is not installed or not on PATH. Install it with: curl -fsSL https://releases.herdr.dev/core/install.sh \| sh — … nothing was silently skipped."* |
| `core_unreachable` | binary present, no core answering | *"herdr-core is installed at `<path>` but no core answered on `<socket>`. Start one by running any hc command. Cause: connect ENOENT …"* |
| `protocol_unexpected` | core answers with generation ≠ 1, or without `terminal.run`/`terminal.get` | Names the generation and refuses rather than guessing at a protocol it has not seen |

**All three verified in production output.** From `node dist/index.js run "list files"` with `hc` absent:

```
ℹ Herdr terminals unavailable: herdr-core (hc) is not installed or not on PATH. …
```

and with a live core, no such line — the backend is supplied. The distinction between "install it" and
"start it" is the difference between a user fixing the problem in one step and a user flailing.

`HC_SOCKET`, `HC_SESSION`, `XDG_STATE_HOME` and `HC_BIN` are all honoured, so a test run never touches
the operator's real core — which the upstream manual explicitly requires.

---

## 3. What was discovered by executing, not by reading

Five corrections, each of which would have shipped as a defect:

| # | Assumption | Reality | Consequence had it shipped |
|---|---|---|---|
| 1 | `terminal.read` returns text | Returns `{text, complete, how, why}`; `complete` can be **false** | Partial output presented as the whole truth |
| 2 | RPC errors carry `error.kind` | Carried at **`error.data.kind`** | `kind: undefined` — every typed error lost its type |
| 3 | Params are `target` / `data` | Params are **`terminal`** / **`text`** / **`lines`** | Every call rejected |
| 4 | Addresses look like `t7` | Real addresses are `t1v`, `t1w`, `t1x` — **opaque** | A format-validating parser breaks on real input |
| 5 | `kill` success means killed | `kill` succeeds on an already-finished terminal | False termination accepted (§G-31) |

\#5 was already known from CP-01 and is handled structurally (below). \#1–#4 were found *by running*.

### The fifth one, handled where it bites

```
stop(#1) → {terminated:true, alreadyExited:false, reason:"killed", signal:1}
stop(#2) → {terminated:true, alreadyExited:true,  reason:"killed", signal:1}   ← same finish record
```

`stop()` reads the record **before** and **after**. A repeat kill returns the *same* `finishedMs` and is
reported as `alreadyExited`, so it can never be counted as a second termination.

---

## 4. Native observation, working end to end

A real `sh` emitting a real OSC 7501 report, read back through our own backend:

```
{"state":"working","app":"eamilos","progress":7} → {kind:'reported', state:'working', progress:7, advisory:true}
```
```
plain `sh -c 'sleep 30'`                          → {kind:'none', why:'The program never sent a status report…'}
```

That second line is the phase's most load-bearing observation. Most §AC controlled workloads are plain
processes, and they report **nothing**. An adapter that synthesised `idle` from silence would be
inventing state; this one returns an explicit `none` with a reason.

`done` is never translated into "task complete" — §AL lists *"harness claims completion"* among the
things that are not completion.

---

## 5. Production wiring — and what it does *not* yet claim

`commands/run.ts` now:

```ts
const herdr = await discoverHerdr();
if (!herdr.available) info(`Herdr terminals unavailable: ${herdr.reason}`);
...
...(herdr.available ? { terminalBackend: new HerdrTerminalBackend({ discovery: herdr }) } : {}),
```

`SessionOrchestrator` accepts and holds it. **It does not yet launch harnesses on it.** That is
deliberate and it is the honest line:

- D-06-02 says the seam must sit where both harness paths can reach it. It does.
- **Routing execution onto the backend is CP-08/CP-09 work.** Presenting "the backend is injected" as
  "agents now run on Herdr terminals" would be precisely the *"adapter class exists"* completion that
  §AL rejects. The distinction is recorded here so CP-08 is measured against it.

So at CP-06 the §AL chain reaches: objective → task → resource policy → eligible harness →
**authoritative attempt observable on a real terminal** … and stops before the harness launch itself
uses it. Stated plainly rather than implied.

---

## 6. A defect in my own tests, found by testing the tests

With `hc` removed from PATH, the integration file reported **"23 passed" in 6 ms**. The skip helper was:

```ts
if (skip) return expect(skip).toContain('herdr-core unavailable');   // ← passes
```

That is a **silent pass dressed as evidence** — exactly the §AG failure this phase exists to avoid, and
it would have put "23 tests passing" into a report with no core installed.

Fixed with `ctx.skip(reason)`. Verified both ways:

| Environment | Result |
|---|---|
| `hc` absent | **14 passed \| 9 skipped** |
| `hc` present | **23 passed, 0 skipped** |

A skip is honest. A pass without execution is not. This is recorded as **P06-D-06** because the same
pattern was latent in the whole repository's gating habit, not just this file.

---

## 7. Full-suite status

```
tsc --noEmit        0 errors
171 test files      1294 tests   (was 168 / 1251 at Phase 05 close)
                    0 failed, 0 skipped with a live core
```

The +3 files / +43 tests are CP-04 contract (20), CP-05 discovery (14) and CP-06 integration (9).

---

## 8. Defects raised

| ID | Severity | Title |
|---|---|---|
| **P06-D-05** | P3 | OSC 7501 requires `:` separators, ST terminator and base64 `title`/`msg`; a plain-text or BEL-terminated report is silently discarded | 
| **P06-D-06** | P2 | A conditional-skip helper that returns a passing expectation reports green with nothing executed. Found in CP-06's own suite; the habit is repository-wide. |
| **P06-D-07** | P3 | Terminal addresses are opaque (`t1v`), not the `t\d+` shape the documentation illustrates. Identity must never be format-validated. |

---

## 9. Open, carried

| Item | Owner |
|---|---|
| Harness execution not yet routed onto the backend | CP-08/CP-09 |
| Framed mode not exercised (line mode only) | CP-06 residual; only if volume demands |
| Cross-reboot `--keep` recovery not exercised | CP-14 |
| Socket authentication / `docs/security.md` not read | CP-18 |
| `events.subscribe` consumer not yet built | CP-12/CP-13 |

---

*Every behavioural claim in this document was observed against herdr-core 0.1.23 on 2026-12-10. The
assertions that were wrong and the tests that lied are both recorded, because a checkpoint that only
reports its successes is not evidence.*
