# Phase 03 — Harness Compatibility Matrix

**Directive:** EAMILOS-MD-003 §Y.5, §AC.4.
**Legend:** ✅ documented+implemented · ⚠️ documented, unverified · ➖ unknown (not established) · ❌ unsupported · 🚫 catalog-only · ⛔ blocked

**Read this first:** ✅ means *a documented invocation exists and EamilOS constructs it*. It does **not**
mean the harness was run. **No harness here has been verified against a real installation** (§T.20).

| Harness | Strategy | Discovery | Version | Auth readiness | Non-interactive | Interactive | Structured output | Streaming | Native session | Resume | Cancel | Errors | Evidence class | Limitation |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **claude-code** | dedicated | ✅ | ✅ | ➖ | ✅ `-p` | ✅ | ✅ json | ✅ stream-json | ✅ | ✅ `--resume` | ✅ | ➖ | documentation + controlled fixture | No real harness run. Subscription vs API billing not distinguished. |
| **codex-cli** | dedicated | ✅ | ✅ | ➖ | ✅ `exec` | ✅ | ✅ `--json` | ✅ JSONL | ✅ thread_id | ✅ `exec resume` | ✅ | ✅ typed events | documentation + controlled fixture | Read-only sandbox is the default; write needs `--sandbox workspace-write`. |
| **gemini-cli** | dedicated | ✅ | ✅ | ➖ | ✅ `-p` | ✅ | ✅ json | ✅ stream-json | ✅ | ✅ `--resume` | ✅ | ✅ documented exit codes | documentation + controlled fixture | Three auth modes with different billing. |
| **opencode** | dedicated | ✅ | ✅ | ✅ `auth list` | ✅ `run` | ✅ | ✅ `--format json` | ✅ | ✅ sessionID | ✅ `--session` | ✅ | ➖ | documentation + controlled fixture | `--format`, not `--output-format`. |
| **aider** | dedicated | ✅ | ✅ | ➖ | ✅ `--message` | ✅ | ➖ | ➖ | ➖ | ➖ | ✅ | ➖ | documentation | Requires a git repo. No structured output documented. |
| **goose** | dedicated | ✅ | ✅ | ➖ | ✅ `run -t` | ✅ | ✅ json | ✅ stream-json | ✅ | ✅ `--resume` | ✅ | ➖ | documentation | Default mode is fully autonomous — policy must constrain it. |
| **deepseek-harness** | ⛔ BLOCKED | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Two unrelated projects ship `dsh`; upstream URL points at the model provider. |
| cline-cli | 🚫 catalog-only | ➖ | ➖ | ➖ | ⚠️ unverified `[prompt]` | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Invocation never verified against an official source. |
| kilo-code | 🚫 catalog-only | ➖ | ➖ | ➖ | ⚠️ unverified `run --auto` | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | As above. |
| qwen-code | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Metadata only. |
| kimi-code | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Script install; not executed by EamilOS. |
| mistral-vibe | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Metadata only. |
| openhands | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Metadata only. |
| pi | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Metadata only. |
| hermes-agent | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Manual install. |
| deep-agents-code | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | PyPI `deepagents` is a library; identity questionable. |
| crush | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Binary release. |
| grok-build | ❌ UNSUPPORTED | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | No upstream project recorded. |
| open-interpreter | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Not a coding-agent CLI in the same sense. |
| trae-agent | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Metadata only. |
| forgecode | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | No upstream project recorded. |
| letta-code | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Metadata only. |
| continue-cli | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | `headless: true` claim withdrawn in this phase — it had no invocation. |
| swe-agent | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Research harness. |
| plandex | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Binary release. |
| opensquilla | ❌ UNSUPPORTED | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | No upstream project, package or executable evidence. |
| gptme | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Metadata only. |
| kode-cli | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Metadata only. |
| codebuff | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Metadata only. |
| amazon-q | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Binary; 1-character executable name is a collision risk. |
| github-copilot | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Distribution unverified. |
| cursor-cli | ❌ UNSUPPORTED | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | No upstream project recorded. |
| kiro-cli | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Distribution unverified. |
| auggie | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Distribution unverified. |
| amp | 🚫 catalog-only | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | none | Distribution unverified. |

## Summary

| Class | Count |
|---|---|
| Documented + implemented + controlled-fixture exercised | **6** |
| Catalog-only | **23** |
| Unsupported (no identifiable project) | **3** |
| Blocked (ambiguous identity) | **1** |
| **Real-harness verified** | **0** |

**6 of 35.** Not 35. The catalog is not the product (MD-003 §AB).
