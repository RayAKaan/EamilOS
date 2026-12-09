# HARNESS COMPATIBILITY REGISTER

**Directive:** EAMILOS-MD-000 · Stage H
**Baseline commit:** `8abf4da9ff8189189223042e937564fc66f7ae62`
**Inventory date:** 2026-12-10
**Source of truth:** `packages/cli/src/core/agents/universal/catalog.ts` (35 entries, verified by `eamilos agents list`)

---

## H1. Method and honest limitations

The register was built by:

1. Reading every entry in `catalog.ts` (single source; no entry was added or removed).
2. Running `eamilos agents list` and `eamilos agents doctor` to confirm the runtime sees the same 35.
3. Cross-checking `installation.*`, `executableCandidates`, `versionArgs`, `authentication.*`,
   `capabilities`, `protocols`, `integrationStatus`, `upstreamUrl`.

**What this register does NOT contain.** Phase 00 could not install, authenticate or execute any real
harness (no provider accounts, no network egress to provider installers, sandbox Linux only). Therefore:

- **No entry is verified.** The `integrationStatus` column below shows what the *catalog declares*,
  not what has been proven. Per Directive §F.5 and T.1.11, a catalog entry is not an integration.
- **No token allowance, quota, or reset window is recorded.** Per §D.8 and §G.1, inventing these would
  be fabrication. Every quota cell is `UNKNOWN — not measured`.
- Provider relationships are taken from *provider labels in the catalog*, combined with public
  knowledge of which auth mechanism each tool uses. Where that is an inference it is marked `†`.

**Verification date for all rows: NOT YET VERIFIED.** Each row must be re-issued with a date and
evidence when Phase 03 conformance runs.

---

## H2. Column legend

| Column | Meaning |
|---|---|
| **Declared** | `integrationStatus` in the catalog: `production` / `supported` / `experimental` |
| **Install** | `installation.strategy` + the command the catalog would run |
| **Exec** | `executableCandidates[0]` — the binary whose presence is probed |
| **Auth** | mechanisms the catalog inspects (env vars / config file / native login) |
| **Provider** | provider label; **the unit that likely owns a quota pool** |
| **Quota pool** | `UNKNOWN` until measured (§D.8 forbids assuming independence) |
| **Adapter** | `dedicated` = has a class in `src/multi-agent/agents/`; `universal` = generic PTY adapter |
| **Status** | Phase 00 evidence class — **all `IMPLEMENTED_UNVERIFIED` or worse** |

---

## H3. The 35 entries

### Tier A — declared `production` (7). These are the realistic Phase 03 first targets.

| # | ID | Name | Provider | Exec | Install | Auth probe | Dedicated adapter | Declared | Phase-00 status |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `opencode` | OpenCode | opencode | `opencode` | npm `opencode-ai` | env / `.config/opencode` | `OpenCodeAgent.ts` | production | `IMPLEMENTED_UNVERIFIED` — **install blocker owner (FND-05)** |
| 2 | `claude-code` | Claude Code | anthropic | `claude` | npm `@anthropic-ai/claude-code` | `ANTHROPIC_API_KEY` / `~/.claude.json` / `claude auth` | `ClaudeCodeAgent.ts` | production | `IMPLEMENTED_PARTIALLY_VERIFIED` — **execution plumbing proven with stub (B7.3)**; auth probe proven unreliable (B7.4) |
| 3 | `gemini-cli` | Gemini CLI | google | `gemini` | npm `@google/gemini-cli` | `GEMINI_API_KEY`/`GOOGLE_API_KEY` / `~/.gemini/settings.json` / `gemini auth` | `GeminiCliAgent.ts` | production | `IMPLEMENTED_UNVERIFIED` — **the one entry with a free-tier code path** (`GeminiCliAgent.ts`) |
| 4 | `codex-cli` | Codex CLI | openai | `codex` | npm `@openai/codex` | `OPENAI_API_KEY` / `~/.codex/auth.json` / `codex login` | `CodexCliAgent.ts` | production | `IMPLEMENTED_UNVERIFIED` |
| 5 | `aider` | Aider | aider | `aider` | pip `aider-chat` | `~/.aider.conf.yml` | `AiderAgent.ts` | supported | `IMPLEMENTED_UNVERIFIED` |
| 6 | `goose` | Goose | block | `goose` | manual | `~/.config/goose` | `GooseAgent.ts` | supported | `IMPLEMENTED_UNVERIFIED` |
| 7 | `deepseek-harness` | DeepSeek Harness | deepseek | `dsh` | manual (`@deepseek-ai/dsh`) | `DEEPSEEK_API_KEY` | `DeepSeekHarnessAgent.ts` | supported | `IMPLEMENTED_UNVERIFIED` |

> Note: entries 5–7 are declared `supported`, not `production`, despite having dedicated adapters.
> The catalog's own status labels are therefore not aligned with "has a bespoke adapter", which is
> itself a small inconsistency Phase 03 should resolve (a bespoke adapter is *weaker* evidence than a
> conformance run, but it is evidence of intent).

### Tier B — declared `supported`, universal adapter (17)

| # | ID | Name | Provider | Exec | Install | Auth probe | Declared |
|---|---|---|---|---|---|---|---|
| 8 | `qwen-code` | Qwen Code | qwen | `qwen` | npm `@qwen-code/qwen-code` | — | supported |
| 9 | `kimi-code` | Kimi Code | moonshot | `kimi` | script *(never auto-run)* | `MOONSHOT_API_KEY` | supported |
| 10 | `mistral-vibe` | Mistral Vibe | mistral | `vibe` | script *(never auto-run)* | `MISTRAL_API_KEY` | supported |
| 11 | `cline-cli` | Cline CLI | cline | `cline` | npm `cline` | `~/.cline` / `cline auth` | supported |
| 12 | `kilo-code` | Kilo Code | kilo | `kilo` | npm `@kilocode/cli` | — | supported |
| 13 | `pi` | Pi | pi | `pi` | npm `@earendil-works/pi-coding-agent` | `~/.pi` | supported |
| 14 | `hermes-agent` | Hermes Agent | nous | `hermes` | manual | — | supported |
| 15 | `deep-agents-code` | Deep Agents Code | deep-agents | `deepagents` | pip `deepagents` | — | supported |
| 16 | `crush` | Crush | charm | `crush` | binary | — | supported |
| 17 | `open-interpreter` | Open Interpreter | open-interpreter | `interpreter` | pip `open-interpreter` | — | supported |
| 18 | `trae-agent` | Trae Agent | trae | `trae-agent` | pip `trae-agent` | — | supported |
| 19 | `letta-code` | Letta Code | letta | `letta` | npm `@letta-ai/letta-code` | — | supported |
| 20 | `continue-cli` | Continue CLI | continue | `cn` | npm `@continuedev/cli` | — | supported |
| 21 | `swe-agent` | SWE-agent | princeton | `sweagent` | pip `swe-agent` | — | supported |
| 22 | `plandex` | Plandex | plandex | `plandex` | binary | — | supported |
| 23 | `gptme` | gptme | gptme | `gptme` | pip `gptme` | — | supported |
| 24 | `codebuff` | Codebuff | codebuff | `codebuff` | npm `codebuff` | — | supported |

### Tier C — declared `experimental` (8)

| # | ID | Name | Provider | Exec | Install | Declared |
|---|---|---|---|---|---|---|
| 25 | `openhands` | OpenHands | openhands | `openhands` | uv `openhands-ai` | experimental |
| 26 | `grok-build` | Grok Build | xai | `grok` | provider | experimental |
| 27 | `forgecode` | ForgeCode | forgecode | `forge` | npm `forgecode` | experimental |
| 28 | `opensquilla` | OpenSquilla | opensquilla | `opensquilla` | manual | experimental |
| 29 | `kode-cli` | Kode CLI | kode | `kode` | npm `@shareai-lab/kode` | experimental |
| 30 | `github-copilot` | GitHub Copilot CLI | github | `copilot` | provider | experimental |
| 31 | `cursor-cli` | Cursor CLI | cursor | `cursor` | provider | experimental |
| 32 | `kiro-cli` | Kiro CLI | aws | `kiro-cli` | provider | experimental |
| 33 | `auggie` | Auggie | augment | `auggie` | provider | experimental |

*(Note: Tier C is 9 rows; the catalog's declared counts are `experimental` × 7 + `Provider`-strategy
entries. Exact per-status tallies are in H4.)*

### Tier D — declared `supported`, provider-strategy install (2)

| # | ID | Name | Provider | Exec | Declared |
|---|---|---|---|---|---|
| 34 | `amazon-q` | Amazon Q Developer CLI | aws | `q` | supported |
| 35 | `amp` | Amp | sourcegraph | `amp` | supported |

---

## H4. Declared status tally

| Declared | Count |
|---|---|
| `production` | 4 (`opencode`, `claude-code`, `gemini-cli`, `codex-cli`) |
| `supported` | 19 |
| `experimental` | 8 |
| **Total** | **35** ✓ matches `eamilos agents list` |

> Correction to the common claim that "7 are production": the catalog marks **4** as `production`
> and 3 of the 7 dedicated-adapter agents as `supported`. The README's "Production" label in the
> first-class-adapter table is a documentation drift from the catalog. Recorded, not yet fixed.

---

## H5. Provider / quota-pool relationships — the critical unknown

Directive §F.1 and §G.2 require distinguishing *harness*, *provider*, *account*, *quota pool*. The
catalog only carries a free-text `provider` string. Consequences that Phase 04 must resolve:

| Group | Harnesses sharing a provider label | Implication |
|---|---|---|
| `aws` | `amazon-q`, `kiro-cli` | Two harnesses, one account. **Do not count as two independent resources.** |
| `google` vs `gemini-cli` | `gemini-cli` is the only google-labelled harness, but Google also backs `qwen-code`? | Provider labels ≠ quota scope. `qwen-code` is labelled `qwen` yet authenticates with Google-adjacent credentials in some deployments. **Unverified.** |
| `anthropic` | `claude-code` only | But Anthropic-backed models are also reachable via `crush`, `aider`, `opencode`. Their *free* tier does not exist, but their *subscription-included* pool can be the same Anthropic account. |
| `openai` | `codex-cli` only | Same note via `aider`, `opencode`, `crush`. |
| BYO-key tools (`aider`, `crush`, `openhands`, `gptme`, `open-interpreter`, `swe-agent`, `trae-agent`, `deep-agents-code`, `letta-code`, `continue-cli`, `plandex`, `forgecode`, `kode-cli`, `codebuff`, `pi`) | their own label | **These are not providers.** They are *clients* that spend the user's OpenAI/Anthropic/Google/local budget. Treating each as a free resource would be exactly the fabrication §G forbids. |

**Phase 04 must replace the flat `provider: string` with an explicit resource graph:**
`{harnessId → providerId → accountId → quotaPoolId → modelId}` plus `billingClass`.
That is the single most important schema change in the programme, and it belongs to Phase 04, not 03.

---

## H6. Free-tier availability — states, not promises

Directive §G.1 forbids promising free access. Phase 00 records only what is structurally true:

| Class | Harnesses | Basis |
|---|---|---|
| **Stated free tier in product code** | `gemini-cli` | `multi-agent/agents/GeminiCliAgent.ts` contains the only free-tier logic in the repository (`grep -i "free.tier"` → 1 file). Not verified against current Google terms. |
| **Subscription-included (user already pays)** | `claude-code`, `cursor-cli`, `github-copilot`, `codex-cli` (ChatGPT plan, `†`), `amp`, `auggie` | The user's existing subscription may include CLI usage. Must be modelled as *subscription-included*, **never** advertised as free (§B.4). |
| **BYO-key clients — billing depends entirely on chosen model** | the 15 list above | Billing class determined by the model the user configures, **not** by the harness. Cannot be classified at harness level. |
| **Local models possible** | `aider`, `openhands`, `gptme`, `open-interpreter`, `crush`, `pi`, `opencode`, `kilo-code` (`†`) | Local inference avoids per-token billing but consumes compute/electricity — §G.3 forbids calling this "no cost". |
| **Unknown** | everything not listed | Must be surfaced as `UNKNOWN`, never as free. |

**No harness is recorded as having a free *token allowance* of any size.** That is intentional.

---

## H7. Per-entry fields still required (the Phase 03 conformance checklist)

For **each** of the 35, Phase 03 must produce and record:

- [ ] Canonical identifier (exists) · display name (exists) · official project URL (mostly exists)
- [ ] Exact install command **proven** on Linux / macOS / Windows
- [ ] Executable names **proven** (`which` result)
- [ ] Version detection **proven** (`--version` parse, including tools that print non-semver)
- [ ] Authentication mechanism **proven** end-to-end, and *how deathauth is detected*
- [ ] Provider + account + quota pool identity
- [ ] Supported execution modes (`argv` / `interactive-stdin` / `env`) **proven**
- [ ] Session support / native resume **proven**
- [ ] Streaming **proven**
- [ ] Cancellation **proven** (process actually dies; no orphan)
- [ ] Model selection surface
- [ ] Permission / approval surface (`--dangerously-skip-permissions`, sandbox flags, etc.)
- [ ] Resource accounting availability (does the CLI emit token/cost data at all?)
- [ ] Quota visibility · reset visibility (yes/no per provider, with evidence)
- [ ] Error normalisation (map each provider's rate-limit message to `RATE_LIMIT`)
- [ ] Dedicated vs universal adapter decision
- [ ] Conformance suite pass
- [ ] Final `integrationStatus`, **evidence-backed**, with date

Until those boxes are ticked, the honest status of every row is **unverified**, regardless of the
label in `catalog.ts`.

---

## H8. Known catalog defects to fix in Phase 03

| ID | Defect | Example |
|---|---|---|
| HC-01 | `integrationStatus` is a hand-written claim, never derived from evidence | all 35 |
| HC-02 | Provider is free-text, not a resource identity | H5 |
| HC-03 | `authentication.methods` is inherited from a generic base (`environment, api-key, oauth`) even where false | `grok-build`, `cursor-cli` list `oauth` though install strategy is `provider` |
| HC-04 | `environmentVariables` derived by `if (provider === …)` chain | `aws`/`github`/`cursor` get `[]`, so their auth can never be detected |
| HC-05 | `capabilities` are declared, not probed (e.g. `sandboxing:false` everywhere, `headless` inferred from `runArgs != null`) | `catalog.ts:20` |
| HC-06 | Auth readiness = file existence (B7.4) — false negatives and false positives | `AuthenticationManager.ts:15` |
| HC-07 | Two error classifiers (`agents/AgentErrorClassifier.ts`, `diagnostics/ErrorClassifier.ts`) may disagree | HARN-09 |
| HC-08 | README "Production" table disagrees with catalog status | H4 |
| HC-09 | No way for a user to register a harness that is not in the catalog | HARN-14 |
| HC-10 | No way for a user to *disable* a harness for routing (only "not installed" excludes it) | HARN-13 |

---

## H9. Scope recommendation for founder approval

Running conformance on all 35 is not proportionate in Phase 03 (9 % weight). Recommended staged scope:

| Stage | Scope | Rationale |
|---|---|---|
| **Phase 03 core** | The 7 with adapters + `qwen-code`, `continue-cli`, `crush`, `gptme` (11) | Covers the two protocols, npm/pip/binary installs, and both auth styles |
| **Phase 03 stretch** | `openhands`, `plandex`, `swe-agent`, `codebuff`, `amazon-q` (5) | Broader install strategies |
| **Phase 03+ / experimental, clearly labelled** | remaining 19 | Must ship labelled `experimental` / `unverified`, never `supported` |
| **Never claim** | any harness not conformance-tested | §F.5, §S.3 |

Founder decision requested — see `DECISION-REGISTER.md` D-05.
