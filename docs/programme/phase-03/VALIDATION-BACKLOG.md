# Final Real-Environment Validation Backlog

**Directive:** EAMILOS-MD-003 §AA, §S.5, §U.171.
**Status:** every item here is **founder-executed after Phase 12**. None may be executed in this
environment (F-02, §C.1).

---

## 1. Inherited from Phases 01 and 02 (§AA.1)

| ID | Phase | Requirement | Missing evidence | Status |
|---|---|---|---|---|
| VB-01-01 | 01 | Real coding task completed via an installed harness | Any real harness execution | DEFERRED |
| VB-02-01 | 02 | Real AI harness driven through the mission runtime | Any real harness execution | DEFERRED |
| VB-02-02 | 02 | Cancellation of a *real* harness process | Real process termination | DEFERRED |
| VB-02-03 | 02 | Native session continuation on a real harness | Real session resume | DEFERRED |

## 2. Phase 03 per-harness procedures (§AA.2)

Applicable only to the six documented harnesses. Each row assumes a **safe, disposable test workspace**
containing a git repository and a single failing test.

### claude-code — `claude -p`

| Field | Value |
|---|---|
| Install | `npm install -g @anthropic-ai/claude-code` |
| Supported version | Not pinned by Phase 03; record `claude --version` |
| Authentication | Claude Code subscription login **or** API key — state which, they bill differently |
| Authorisation needed | Permission to run one non-interactive Claude Code invocation |
| Test objective | `Read CLAUDE.md if present; create NOTES.md containing the line "eamilos validation"` |
| Expected invocation | `claude -p "<objective>"` |
| Expected output | Final assistant text on stdout |
| Expected file change | `NOTES.md` created |
| Expected validation | `file_exists:NOTES.md` passes |
| Cancellation test | Start with a long objective, cancel after 2s, confirm process gone via `ps` |
| Native session | Re-run with `--output-format json`, capture `session_id`, then `claude -p --resume <id> "summarise"` |
| Failure test | Set an invalid API key, expect exit ≠ 0 and `AUTHENTICATION_FAILED` |
| Resource observation | Record any `total_cost_usd` from json output — this is the only usage evidence available |

### codex-cli — `codex exec`

| Field | Value |
|---|---|
| Install | `npm install -g @openai/codex` |
| Authentication | Saved CLI login or `CODEX_API_KEY` for one invocation only |
| Test objective | Create `NOTES.md` with `eamilos validation` |
| Expected invocation | `codex exec "<objective>" --sandbox workspace-write` — **read-only is the default and will refuse the write** |
| Expected validation | `file_exists:NOTES.md` |
| Native session | `--json`, capture `thread_id` from `thread.started`, then `codex exec resume <id> "summarise"` |
| Failure test | `--sandbox read-only` with a write objective → expect failure, not success |

### gemini-cli — `gemini -p`

| Field | Value |
|---|---|
| Install | `npm install -g @google/gemini-cli` |
| Authentication | Gemini API key **or** Vertex **or** ADC — record which |
| Expected invocation | `gemini -p "<objective>" --output-format json` |
| Expected validation | `file_exists:NOTES.md`; `stats` present in json |
| Failure test | No credentials → expect **exit 41**, classified `AUTHENTICATION_FAILED` |
| Exit-code check | Verify 42/52/53 map as documented |

### opencode — `opencode run`

| Field | Value |
|---|---|
| Install | `npm install -g opencode-ai` |
| Authentication | `opencode auth list --format json` (safe, non-secret) |
| Expected invocation | `opencode run "<objective>" --model <provider>/<model>` — **`-m` is required; the default model fails** |
| Expected validation | `file_exists:NOTES.md` |
| Structured output | `--format json`; final reply is `{"type":"text", part:{text}}`, each event carries `sessionID` |
| Cancellation | Send SIGINT; confirm process gone |

### aider — `aider --message`

| Field | Value |
|---|---|
| Install | `python -m pip install aider-chat` |
| Prerequisite | **Must be a git repository** |
| Expected invocation | `aider --message "<objective>"` |
| Expected validation | `file_exists:NOTES.md` and a new git commit |
| Note | No structured output or resume documented — do not expect either |

### goose — `goose run -t`

| Field | Value |
|---|---|
| Install | `brew install block-goose-cli` (Rust binary; the pip package is retired) |
| Expected invocation | `goose run -t "<objective>" --no-session` |
| Expected validation | `file_exists:NOTES.md` |
| **Safety** | Default mode is **fully autonomous** — set `GOOSE_MODE=approve` for this test |
| Provider | `--provider` / `--model` decide billing entirely |

## 3. Required fields per §AA.3

Every row above records: requirement, phase, harness, supported version, platform (Linux only verified
here), account authorisation, permissions, existing controlled evidence (the Phase 03 demonstration's
synthetic fixtures), missing external evidence, procedure, expected result, failure criteria, security
considerations and current status.

## 4. What is NOT deferred

These are implementation gaps, not external-verification gaps, and must not be filed here:

- `deepseek-harness` identity disambiguation (needs founder or upstream information)
- Custom harness registration
- Declarative adapter for the 23 `CATALOG_ONLY` entries
- TUI execution path
- Capability, risk and decision register updates
