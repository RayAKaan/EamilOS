# Real-Harness Verification — Limitations (P05-AC-250, -259, -260)

**Date:** 2026-12-10 · **Status:** unchanged from Phase 03/04

## What is constrained

§C.1 / F-02, active until after Phase 12: no installing harnesses, no external credentials, no provider
authentication, no unauthorized provider requests, no AI usage charges, no consuming founder
allowances, and no fixtures represented as real provider verification.

## What Phase 05 therefore did not verify

| Not verified | Consequence |
|---|---|
| A real Claude Code process resuming via `--resume` | `P05-AC-136` demonstrates only a controlled process |
| A real Codex/Gemini/Goose/OpenCode/Aider agent receiving a rendered package | rendering is exercised; harness ingestion is not |
| Real provider quota exhaustion producing a genuine interruption | CP-13 exercises the *decision* from a supplied interruption |
| Real account identity for `P05-AC-129` | the check reports "not observable", which is the honest outcome |
| Real harness session id formats beyond documentation | documentation-derived only |

## What this phase verified instead, and why it is still worth something

Real child processes executing, writing files, reporting usage, being terminated by signal with exit
observed, and a replacement process doing the same. That covers the *mechanics* of continuation —
execution, termination, workspace mutation, handoff, replacement — which is where the danger lives. It
does not cover *harness-specific protocol behaviour*, which cannot be established without the harnesses.

## What would change this

Installing a harness and authenticating it with the founder's own allowance, under an explicit founder
decision. Not done, not requested, not simulated.

## Standing claims

- **Real-harness verified: 0.**
- **Real-provider verified: 0.**
- **Fixtures presented as real verification: 0.**
