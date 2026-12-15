# Phase 03 — Harness Catalog Audit

**Directive:** EAMILOS-MD-003 §G (CP-02), §U.11–U.26.
**Recorded:** 2026-12-10 · **Baseline:** `b1d97a3`

---

## 1. Verified catalog count — 35, not "approximately 35"

`grep -c "^  cli(" packages/cli/src/core/agents/universal/catalog.ts` → **35**.

The directive (§G.1) instructed verification rather than assumption. The count matches the report. That
is the last comfortable number in this document.

## 2. The finding that defines Phase 03

**Of 35 catalog entries, exactly 2 carry any non-interactive invocation. 33 have none.**

| Measure | Count |
|---|---|
| Total catalog entries | **35** |
| Entries with a non-interactive `runArgs` | **2** (`cline-cli`, `kilo-code`, both unverified) |
| Entries the catalog marks `integrationStatus: 'production'` | **4** (opencode, claude-code, gemini-cli, codex-cli) |
| Of those 4, entries that can be executed non-interactively by the current catalog | **0** |
| Dedicated adapter classes on the authoritative execution path | **1** (`UniversalHarnessAdapter`) |
| Documented one-shot CLIs, per official docs, that the catalog cannot invoke | **5** (claude, codex, gemini, opencode, goose) |

`createLaunchContract()` derives `headless: capabilities.headless ?? Boolean(runArgs)`. With `runArgs`
absent, every entry from `opencode` to `amp` resolves to `headless: false` and
`promptDelivery: 'interactive-stdin'`. **The four `production` entries cannot be run non-interactively
by EamilOS at all** — yet all five of them have documented non-interactive modes.

That is the difference between a catalog and a product (§AB), and it is what CP-07 must repair.

## 3. Three structural defects found before writing a single adapter

### CAT-01 (P1) — a second, conflicting catalog

`core/agents/definitions.ts` (`CLI_AGENT_DEFINITIONS`, 6 entries) and
`core/agents/universal/catalog.ts` (`UNIVERSAL_AGENT_CATALOG`, 35 entries) **both define invocation
arguments for the same six harnesses, and they disagree**:

| Harness | `definitions.ts` | `universal/catalog.ts` | Official documentation |
|---|---|---|---|
| claude-code | `npx --yes @anthropic-ai/claude-code --print <p>` | *(none)* | `claude -p <p>` |
| codex-cli | `codex exec --prompt <p>` | *(none)* | `codex exec <p>` — **`--prompt` does not exist** |
| gemini-cli | `npx --yes @google/gemini-cli --print <p>` | *(none)* | `gemini -p <p>` |
| goose | `npx --no-install @block/goose run <p>` | *(none)* | `goose run -t <p>` — **positional is not `-t`** |
| aider | `aider --message <p>` | *(none)* | `aider --message <p>` |
| opencode | `npx --no-install opencode-ai run <p>` | *(none)* | `opencode run <p>` |

So the only place any invocation exists is the catalog the rest of the system does **not** use for
execution, and it is wrong for at least three of six. This is the same "two authorities" defect as
DEF-203, one layer down, and it is registered as **CAT-01**.

### CAT-02 (P1) — capability flags contradict official documentation

| Entry | Catalog claims | Official documentation says |
|---|---|---|
| `claude-code` | `structuredOutput: false`, `streaming: true`, `resumeSessions: false` | `--output-format json\|stream-json`; `--resume <id>` restores a session |
| `codex-cli` | `sandboxing: false`, `structuredOutput: false` | Default read-only sandbox; `--json` JSONL event stream; `--sandbox workspace-write` |
| `gemini-cli` | `structuredOutput: false` | `--output-format json\|stream-json`, documented exit codes 0/1/41/42/52/53/54 |
| `goose` | `structuredOutput: false`, `resumeSessions: false` | `--output-format json\|stream-json`; `--resume`, `--session-id`, `-n` |

Understating a capability is safer than overstating it, but both violate T.7 capability honesty: the
runtime will refuse a structured-output execution it could actually satisfy, and cannot offer native
resume it actually has. Registered as **CAT-02**.

### CAT-03 (P2) — the `aider` installation command contradicts itself

Catalog `executableCandidates: ['aider']` with `strategy: 'pip', package: 'aider-chat'` and
`command: 'python -m pip install aider-chat'`. `pip install aider-chat` does provide an `aider` entry
point, so the candidate is right and the note-free form is right — but `runArgs` is absent while
`definitions.ts` has a correct `--message` form. Covered by CAT-01; recorded separately because a
reviewer checking only the universal catalog would conclude aider has no invocation.

## 4. Full inventory — all 35 entries

| # | ID | Display name | Executable | Catalog invocation | Classification |
|---|---|---|---|---|---|
| 1 | `opencode` | OpenCode | `opencode` | none (catalog had no runArgs) | **DOCUMENTATION_VERIFIED** |
| 2 | `claude-code` | Claude Code | `claude` | none (catalog had no runArgs) | **DOCUMENTATION_VERIFIED** |
| 3 | `gemini-cli` | Gemini CLI | `gemini` | none (catalog had no runArgs) | **DOCUMENTATION_VERIFIED** |
| 4 | `aider` | Aider | `aider` | none (catalog had no runArgs) | **DOCUMENTATION_VERIFIED** |
| 5 | `goose` | Goose | `goose` | none (catalog had no runArgs) | **DOCUMENTATION_VERIFIED** |
| 6 | `codex-cli` | Codex CLI | `codex` | none (catalog had no runArgs) | **DOCUMENTATION_VERIFIED** |
| 7 | `deepseek-harness` | DeepSeek Harness | `dsh` | none (catalog had no runArgs) | **BLOCKED** |
| 8 | `qwen-code` | Qwen Code | `qwen` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 9 | `kimi-code` | Kimi Code | `kimi` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 10 | `mistral-vibe` | Mistral Vibe | `vibe` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 11 | `cline-cli` | Cline CLI | `cline` | [prompt] | **ADAPTER_IMPLEMENTED_UNVERIFIED** |
| 12 | `kilo-code` | Kilo Code | `kilo` | ['run', '--auto', prompt] | **ADAPTER_IMPLEMENTED_UNVERIFIED** |
| 13 | `openhands` | OpenHands | `openhands` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 14 | `pi` | Pi | `pi` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 15 | `hermes-agent` | Hermes Agent | `hermes` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 16 | `deep-agents-code` | Deep Agents Code | `deepagents` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 17 | `crush` | Crush | `crush` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 18 | `grok-build` | Grok Build | `grok` | none (catalog had no runArgs) | **UNSUPPORTED** |
| 19 | `open-interpreter` | Open Interpreter | `interpreter` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 20 | `trae-agent` | Trae Agent | `trae-agent` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 21 | `forgecode` | ForgeCode | `forge` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 22 | `letta-code` | Letta Code | `letta` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 23 | `continue-cli` | Continue CLI | `cn` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 24 | `swe-agent` | SWE-agent | `sweagent` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 25 | `plandex` | Plandex | `plandex` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 26 | `opensquilla` | OpenSquilla | `opensquilla` | none (catalog had no runArgs) | **UNSUPPORTED** |
| 27 | `gptme` | gptme | `gptme` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 28 | `kode-cli` | Kode CLI | `kode` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 29 | `codebuff` | Codebuff | `codebuff` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 30 | `amazon-q` | Amazon Q Developer CLI | `q` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 31 | `github-copilot` | GitHub Copilot CLI | `copilot` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 32 | `cursor-cli` | Cursor CLI | `cursor` | none (catalog had no runArgs) | **UNSUPPORTED** |
| 33 | `kiro-cli` | Kiro CLI | `kiro-cli` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 34 | `auggie` | Auggie | `auggie` | none (catalog had no runArgs) | **CATALOG_ONLY** |
| 35 | `amp` | Amp | `amp` | none (catalog had no runArgs) | **CATALOG_ONLY** |

### Classification distribution (MD-003 §G.4 vocabulary)

| Classification | Count | Meaning |
|---|---|---|
| `DOCUMENTATION_VERIFIED` | **6** | Official docs recovered; invocation documented; implementation still to be reconciled |
| `ADAPTER_IMPLEMENTED_UNVERIFIED` | **2** | A `runArgs` exists but is not documentation-backed |
| `CATALOG_ONLY` | **23** | Metadata present, no invocation, no adapter — a catalog row, not an integration |
| `UNSUPPORTED` | **3** | No identifiable project or no verifiable distribution |
| `BLOCKED` | **1** | `deepseek-harness` — ambiguous identity, see §6 |
| `ADAPTER_FIXTURE_VERIFIED` | **0** | — |
| `CONTROLLED_PROCESS_VERIFIED` | **0** | — |
| `REAL_HARNESS_VERIFIED` | **0** | — |

**23 of 35 entries are `CATALOG_ONLY`.** Reporting "35 supported harnesses" would be a 15× overstatement.
`AC.3` of the directive forbids exactly that combination.

## 5. Per-entry evidence

#### `opencode` — DOCUMENTATION_VERIFIED

official: opencode.ai/docs/cli — `opencode run [message..]`, --model provider/model, --format json, --session, --continue, --auto, --permissions. Catalog runArgs MISSING.

#### `claude-code` — DOCUMENTATION_VERIFIED

official: code.claude.com/docs/cli-reference — `claude -p <prompt>`, --output-format text|json|stream-json, --resume <id>, --model, --permission-mode, --json-schema. Catalog runArgs MISSING; capability flags contradict docs.

#### `gemini-cli` — DOCUMENTATION_VERIFIED

official: gemini-cli docs/cli/headless.md — `gemini -p <prompt>`, --output-format text|json|stream-json, -m <model>, --approval-mode, exit codes 0/1/41/42/52/53/54. Catalog runArgs MISSING.

#### `aider` — DOCUMENTATION_VERIFIED

official: aider.chat — `aider --message <p>` (single-shot), --yes, --model, requires a git repo. CLI_AGENT_DEFINITIONS has --message; universal catalog has none.

#### `goose` — DOCUMENTATION_VERIFIED

official: goose-docs.ai — `goose run -t "<text>"`, --no-session, -q, --output-format text|json|stream-json, --provider/--model, --resume/-n. Rust binary via brew/npm; catalog uses npx @block/goose (Python pkg) + positional prompt.

#### `codex-cli` — DOCUMENTATION_VERIFIED

official: developers.openai.com/codex/noninteractive — `codex exec "<task>"`, --json, --sandbox read-only|workspace-write, -a/--ask-for-approval, --cd, --model, `codex exec resume <id>`. Catalog uses nonexistent --prompt.

#### `deepseek-harness` — BLOCKED

AMBIGUOUS IDENTITY: official @deepseek-ai/dsh (Node, v0.2.2-rc.5) ships `dsh`; UNRELATED PyPI deepseek-harness-cli also ships `dsh`. Official entry point is a Web UI (dsh web :3080) plus a headless bundle; no documented one-shot prompt invocation found. upstreamUrl is wrong.

#### `qwen-code` — CATALOG_ONLY

npm @qwen-code/qwen-code; no invocation evidence collected this phase.

#### `kimi-code` — CATALOG_ONLY

upstream github.com/MoonshotAI/kimi-cli; install via script; not executed by EamilOS.

#### `mistral-vibe` — CATALOG_ONLY

upstream github.com/mistralai/mistral-vibe; install via script.

#### `cline-cli` — ADAPTER_IMPLEMENTED_UNVERIFIED

catalog runArgs = [prompt] (positional). Not documentation-verified this phase; npx shim form is not the documented binary.

#### `kilo-code` — ADAPTER_IMPLEMENTED_UNVERIFIED

catalog runArgs = [run --auto prompt]. Not documentation-verified this phase.

#### `openhands` — CATALOG_ONLY

uv tool openhands-ai; CLI invocation not documented here.

#### `pi` — CATALOG_ONLY

npm @earendil-works/pi-coding-agent.

#### `hermes-agent` — CATALOG_ONLY

upstream NousResearch/hermes-agent; manual install.

#### `deep-agents-code` — CATALOG_ONLY

PyPI deepagents is a library, not a CLI harness — identity questionable.

#### `crush` — CATALOG_ONLY

charmbracelet/crush; binary release.

#### `grok-build` — UNSUPPORTED

no official upstreamUrl; provider availability unverified. Not an identifiable CLI harness.

#### `open-interpreter` — CATALOG_ONLY

PyPI open-interpreter; CLI invocation not documented here.

#### `trae-agent` — CATALOG_ONLY

PyPI trae-agent.

#### `forgecode` — CATALOG_ONLY

npm forgecode; no upstreamUrl recorded.

#### `letta-code` — CATALOG_ONLY

npm @letta-ai/letta-code.

#### `continue-cli` — CATALOG_ONLY

npm @continuedev/cli; `cn` binary unverified.

#### `swe-agent` — CATALOG_ONLY

PyPI swe-agent; research harness, not an interactive coding CLI.

#### `plandex` — CATALOG_ONLY

binary release.

#### `opensquilla` — UNSUPPORTED

no upstreamUrl, no package, no executable evidence. Not identifiable.

#### `gptme` — CATALOG_ONLY

PyPI gptme.

#### `kode-cli` — CATALOG_ONLY

npm @shareai-lab/kode.

#### `codebuff` — CATALOG_ONLY

npm codebuff.

#### `amazon-q` — CATALOG_ONLY

binary distribution; AWS CLI.

#### `github-copilot` — CATALOG_ONLY

github/copilot-cli; distribution method unverified.

#### `cursor-cli` — UNSUPPORTED

no upstreamUrl; Cursor CLI availability unverified.

#### `kiro-cli` — CATALOG_ONLY

AWS Kiro CLI; distribution unverified.

#### `auggie` — CATALOG_ONLY

Augment CLI; distribution unverified.

#### `amp` — CATALOG_ONLY

ampcode.com; distribution unverified.

## 6. `deepseek-harness` — the identity problem §L.10 warned about

MD-003 §L.10 requires: *verify the exact project; do not confuse DeepSeek model APIs, a third-party CLI
using DeepSeek, an official CLI, and an independently maintained harness.*

**Both exist, and both ship a binary called `dsh`:**

| Project | Channel | Notes |
|---|---|---|
| **`@deepseek-ai/dsh`** — official | npm, v0.2.2-rc.5 | Node ^22.19 or ≥24. Entry modes are **profile-based**; `dsh web` starts a local Web UI on :3080. Ships `@deepseek-ai/dsh-headless`, `-sdk-app`, `-acp-app` bundles. **MIT licensed, no paid tier.** |
| **`deepseek-harness-cli`** — unrelated third party | PyPI, v0.2.0 | Python. Ships its own `dsh` with `dsh doctor`. Its README documents that DeepSeek asked for the PyPI names and they were *not* transferred. |

The catalog entry is self-contradictory: `kind: 'harness'`, `executableCandidates: ['dsh']`,
`strategy: 'manual'`, `package: '@deepseek-ai/dsh'`, and `upstreamUrl: 'https://www.deepseek.com'` —
which is the **model provider's** home page, not the harness's repository
(`github.com/deepseek-ai/deepseek-harness`).

**Recorded as `BLOCKED`, not guessed.** What would resolve it: an explicit founder or upstream
statement of which `dsh` is intended, plus a documented headless one-shot invocation for the official
harness (only profile boot, Web UI and a headless *bundle* are documented; no `dsh run "<prompt>"` was
found). Launching either binary without that would risk invoking a different tool than the user
believes — a §T.3 identity violation.

## 7. Duplicates and conflicts (§G.5)

| Kind | Finding |
|---|---|
| Duplicate catalog authorities | **CAT-01** — `definitions.ts` vs `universal/catalog.ts`, 6 overlapping IDs, 3 incompatible invocations |
| Duplicate executable identity | `dsh` — two unrelated projects (§6). `q` (Amazon Q) is a 1-character executable name, high collision risk via PATH |
| Incorrect upstream URL | `deepseek-harness` → `deepseek.com` (provider, not project) |
| Missing upstream URL | `grok-build`, `forgecode`, `opensquilla`, `cursor-cli` — 4 entries with no identifiable project |
| Entries that may not be CLI harnesses | `deep-assets-code`→`deep-agents-code` (PyPI `deepagents` is a library), `swe-agent` (research harness), `open-interpreter` (not a coding-agent CLI) |
| Marketplace-named, distribution unverified | `cursor-cli`, `kiro-cli`, `auggie`, `amp`, `github-copilot` — all use `strategy: 'provider'` with prose notes |

**No catalog entry was removed.** §G.5 requires evidence and proposed treatment rather than silent
deletion. Proposed treatment is recorded per entry in §5 and will be applied in CP-08 as
classification, not as deletion.

## 8. Source register (§G.3)

All sources accessed **2026-12-10**. Only official sources were used for invocation claims.

| Harness | Official source | Version context |
|---|---|---|
| Claude Code | `code.claude.com/docs/en/cli-reference`, `/headless`, `/sessions` | Docs current as of access; `--forward-subagent-text` requires v2.1.211+ |
| Codex CLI | `developers.openai.com/codex/noninteractive` | `--full-auto` deprecated; `--json` JSONL |
| Gemini CLI | `github.com/google-gemini/gemini-cli/blob/main/docs/cli/headless.md` | exit codes documented 0/1/41/42/52/53/54 |
| OpenCode | `opencode.ai/docs/cli`, `/docs/cli/commands/` | `--format json`, not `--output-format` |
| Goose | `goose-docs.ai/docs/guides/running-tasks/`, `goose-run(1)` manpage | Rust binary, v1.53.0 at time of writing |
| DeepSeek | `npmjs.com/package/@deepseek-ai/dsh`, `github.com/deepseek-ai/deepseek-harness`, PyPI `deepseek-harness-cli` | 0.2.2-rc.5 / 0.2.0 |

Third-party sources were used **only** to corroborate and are not the basis of any invocation claim.

## 9. CP-02 outcome

| §G.7 acceptance condition | Status |
|---|---|
| Every actual catalog entry reconciled | **PASS** — 35/35 |
| Official integration information recorded | **PASS** for 6; `CATALOG_ONLY` for 23 (explicitly, not silently) |
| Existing adapter coverage mapped | **PASS** — 3 adapter classes, 1 on the authoritative path |
| Unsupported and unknown behaviour explicit | **PASS** — `UNSUPPORTED` 3, `BLOCKED` 1, `CATALOG_ONLY` 23 |
| Integration priorities established | **PASS** — §3 of `EXECUTION-PLAN.md`; CP-07 targets the 6 documented entries |
| No unsupported harness represented as fully operational | **PASS in this document; FAIL in the product until CAT-01/CAT-02 are repaired** |
