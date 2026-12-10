# CP-15 — Native Session Continuation Across Harnesses

**Date:** 2026-12-10 · **Weight:** 3 · **§Y.9, P05-AC-125…135** · **Branch:** `engineering/phase-06-herdr-terminal-integration`

---

## 1. What can and cannot be established under F-02

`NativeSessionContinuation` is complete and tested. It remains **`NOT_WIRED` into an execution path**,
and this document does not claim otherwise: no harness is authenticated, so no session exists to
resume, so the *confirmation* step that makes resume safe cannot run.

The harmful failure is not "resume failed". It is **"EamilOS started a fresh session and told the user
their work continued."** That decision is made entirely from capability evidence, which the product
already holds. So CP-15 wires *the decision*.

---

## 2. Delivered — `eamilos continuity resume`

Real output from the built binary:

```
Native session resume, per harness

  yes  claude-code
        resume documented against code.claude.com/docs/en/cli-reference
  yes  codex-cli
        resume documented against developers.openai.com/codex/noninteractive
  yes  gemini-cli
        resume documented against github.com/google-gemini/gemini-cli docs/cli/headless.md
  yes  opencode
        resume documented against opencode.ai/docs/cli
  no   aider
        native session resume is not evidenced; unknown is not support
  yes  goose
        resume documented against goose-docs.ai/docs/guides/running-tasks

1 harness(es) will NOT be resumed natively. Their continuation falls back to the portable
package — context rebuilt from records, no new process presented as the old one.

This command starts nothing and resumes nothing. It reports evidence.
```

The report is **derived** from `DOCUMENTED_CAPABILITIES`, so it cannot drift from the adapters: adding
a harness to the registry adds it to the report without touching the command.

---

## 3. The rules the evidence enforces

| Rule | Behaviour |
|---|---|
| Resume documented but **identifiers** unproven | refused `refused_undocumented` — *"cannot be confirmed"* |
| `support: 'supported'` with `evidence: 'unknown'` | refused — **a claim without evidence is not a claim** |
| Harness entirely undocumented | refused `refused_unknown` |
| Resource gate permits, capability refuses | still **portable fallback**, `invocation: null` |

The last row is the one worth naming: a permit from the resource side cannot manufacture a capability
that does not exist.

---

## 4. Harness switching is not session continuation

A handoff to a *different* harness cannot be a native resume — the session id belongs to the old
harness. CP-14 exercised the handoff path with one harness identity; CP-15 pins the structural fact
that resume admissibility is a property of the harness, so the two strategies are mutually exclusive.
That is asserted, not assumed.

---

## 5. Honest limits

| Item | Status |
|---|---|
| A real session captured and resumed end-to-end | **NOT DONE** — requires an authenticated harness (F-02) |
| `NativeSessionContinuation` in an execution path | **Still `NOT_WIRED`** |
| Two different harnesses in one handoff (claude → codex) | **NOT DONE** — requires two authenticated harnesses |
| Allowance accounting transferred across a harness switch | **NOT DONE** — needs a live exhaustion event |
| Cross-reboot `--keep` / OSC 7577 | **NOT EXERCISED** — OS reboot DEFERRED (Decision C) |

**Not claimed:** that a user's interrupted Claude session resumed on Codex. The *decision* layer is
wired and reports honestly; the *handshake* layer requires credentials this programme is not permitted
to use.

---

## 6. Suite

```
tsc --noEmit                          0 errors
NativeContinuationHarnesses.test.ts   7 passed
continuity-resume.test.ts             3 passed
full suite                          180 files / 1349 tests PASS   (baseline 173/1300)
```
