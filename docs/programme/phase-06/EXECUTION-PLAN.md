# Phase 06 — Execution Plan

**Date:** 2026-12-10 · **Directive:** `EAMILOS-MD-006` + Rev 002 · **Allocation:** 8.00 pp planned
**Branch:** `engineering/phase-06-herdr-terminal-integration` from `e2af512`

---

## 1. Objective

Make EamilOS run coding agents on **real Herdr-native terminals** — real processes, real filesystem and
Git effects, real observation, real recovery — reachable through production entry points, and able to
survive exhaustion, reattachment and interruption without inventing state.

The test of the phase is not "an adapter exists". It is the §AL chain, end to end, on all 30 §AC
workloads.

---

## 2. The §AL chain as the plan's spine

```
objective → task → resource policy → eligible harness → authoritative attempt
   → Herdr-native terminal session → automatic accessibility
   → native agent AND process observations → interactive session
   → authoritative memory and checkpoints → safe continuation on exhaustion
   → reattach → reconcile interruptions → exact-target cancellation
   → independent verification → durable result
```

Every checkpoint is judged by **how far along this chain it demonstrably reaches**. A checkpoint that
adds a component but does not move a workload further down the chain has not progressed.

---

## 3. Checkpoint plan

| CP | W | Deliverable | Reaches on the chain |
|---|---|---|---|
| **CP-01** | 7 | Directive records, provenance, Phase 05 reconciliation, founder progression record, **verified upstream assessment** | Preparation; establishes the backend |
| **CP-02** | 4 | Existing terminal architecture audit — every subsystem confirmed against the filesystem, not historical names | Entry surfaces identified |
| **CP-03** | 5 | `hc` contract deep-dive: socket path, `hello` negotiation, framing, auth, **OSC 7501 encoding**, `events` wire format | Transport understood |
| **CP-04** | 6 | Backend contract in TypeScript: `address` identity, `status:null`, `screen:inexact`, `missed` gaps, typed error kinds | Native session |
| **CP-05** | 4 | Discovery and configuration: `hc` present/absent, version/generation, capabilities, honest `not_installed` | Automatic accessibility |
| **CP-06** | 7 | Adapter and transport: JSON-RPC client, lifecycle, **record-based termination assertion (§G-31)** | Native session |
| **CP-07** | 6 | Workspace and pane: cwd, labels, sizes, multi-pane, workspace reconciliation | Native session |
| **CP-08** | 7 | Process and session lifecycle: run/get/kill/rm/keep; **timeout and closure never establish termination** | Observations |
| **CP-09** | 7 | Input/output/steering: read, send, keys, interrupt; draft-aware sends; no `--force` past `blocked` | Interactive session |
| **CP-10** | 5 | Attach/detach/reconnect: attach, detach without loss, reattach **without creating a second process** (§G-23) | Reattach |
| **CP-11** | 6 | Runtime/resource: resource policy still authoritative; **terminal preferences cannot override it** (§G-27) | Resource policy holds |
| **CP-12** | 6 | Continuity/recovery: reuse the **existing** continuity layer (§D.4); handoff coordinator finally has a caller | Authoritative memory |
| **CP-13** | 4 | Multi-session and children: parent/child, `--outlive-parent`, honest ownership (§G-24) | Reconciling interruptions |
| **CP-14** | 6 | Persistence/restoration: `--keep`, resume, `restore_screen`, `screen:exact|inexact`; **startup recovery wired** | Safe continuation |
| **CP-15** | 3 | CLI surface | Exact-target cancellation |
| **CP-16** | 4 | Headless/platform: no TTY required; CI-suitable | All chains reachable headlessly |
| **CP-17** | 4 | TUI surface: continuity panel renders real events (closes Phase 05 `PARTIAL`) | Interactive session |
| **CP-18** | 3 | Security: socket trust, advisory-only native status (§C.4), no credential handling | — |
| **CP-19** | 4 | Performance and legacy migration: no legacy removal before parity (§G-39) | — |
| **CP-20** | 2 | Integrated verification: 30 §AC workloads + independent verification + closure | Full chain |

---

## 4. The 30 §AC workloads — the phase's real acceptance

Each must run through a **production entry point**, on **real local processes**, producing **real
filesystem and Git changes**. Composition-by-import does not count.

Planned coverage shape (final set determined in CP-20, against the directive text when available):

| Group | Workloads | Proves |
|---|---|---|
| Terminal lifecycle | ~5 | run/get/kill/rm/keep on real processes |
| Observation | ~5 | process facts vs native status vs neither |
| Interaction | ~4 | send/keys/interrupt to a genuinely blocking program |
| Reattach | ~3 | detach/reattach, no silent second process |
| Recovery | ~4 | keep, resume, interruption reconciliation |
| Continuity | ~4 | checkpoints and memory across a replacement |
| Cancellation | ~2 | exact target, not a class of targets |
| Verification | ~3 | independent verification of a durable result |

---

## 5. Standing rules that shape execution

| Rule | Effect on the plan |
|---|---|
| **§AO** | Run all 20 checkpoints. No stopping at CP-01, at the adapter, at green tests, or at a demo. |
| **§D.4** | **Reuse** `core/continuity/*`. Do not create a second recovery authority. Phase 06 *wires* what exists. |
| **§D.5** | report planned / earned / accepted separately; never self-release |
| **§G-31** | assert on the record, never on call success — `hc kill` returns success on a finished terminal |
| **§G-19/20/21** | timeout, disconnect and pane closure are not termination |
| **§G-23** | reattach must not create a second process |
| **§G-24** | unknown ownership blocks replacement; identity is `address`, not name |
| **§G-35** | no successful no-ops for unsupported operations |
| **§G-37/38** | reuse `hc`; justify any duplication |
| **§G-41/42** | label evidence by kind: real-harness ≠ controlled-process ≠ protocol-fixture |
| **§AG** | never PASS because a class exists, a mock responds or a demo bypasses production |
| **§AH** | F-02 binds AI harnesses, **not** terminal infrastructure — do not defer Herdr verification behind it |
| **§AK** | local only; no push; bundles never overwrite |
| **§AM.12** | do not begin Phase 07; do not self-release allocation |

---

## 6. Known open items at plan time

Carried openly rather than discovered late:

| # | Item | Handling |
|---|---|---|
| 1 | **OSC 7501 wire encoding unverified** | CP-03. Until established, **no requirement claims native-status verification.** |
| 2 | **Cross-reboot recovery unexercised** | CP-14, via explicit core-restart experiment if no init system. Report honestly if impossible. |
| 3 | **Requirement texts unheld** | `DIRECTIVE-PROVENANCE.md`. Report by capability; do not fabricate a matrix. |
| 4 | Sandbox has no systemd; `~/.config` unwritable | Scratch `HOME` used by probes; disclosure is part of the evidence. |
| 5 | Upstream is v0.1.x and moving | `hello`-based negotiation; typed `incompatible` / `unsupported_generation` handling. |
| 6 | Phase 05 inherited: 3 `NOT_WIRED` + 1 `PARTIAL` | Handoff → CP-12; native resume → CP-06/14; startup recovery → CP-14; TUI panel → CP-17. |

---

## 7. Definition of phase completion

Phase 06 is complete when, for the §AC workloads:

1. Each runs through a **production entry point** with real processes and real filesystem/Git effects.
2. The **full §AL chain** holds — including recovery, reattachment, cancellation and independent
   verification, not just the happy path.
3. The four inherited Phase 05 gaps are **closed with a production caller each**, or reported as still
   open with reasons.
4. Evidence is **labelled by kind** and does not exceed what was executed.
5. Allocation is reported **planned / earned / accepted**, with acceptance **left to the founder**.

Phase 06 is **not** complete because tests pass, an adapter exists, or a demo imports the right modules.
