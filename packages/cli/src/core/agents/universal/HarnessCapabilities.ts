import {
  unknownCapabilities,
  type AdapterCapabilities,
  type CapabilityClaim,
} from '../../execution/UniversalAdapterContract.js';

/**
 * EAM-P03 CP-07 — capability declarations for the documented harnesses.
 *
 * Every claim here is `evidence: 'documentation'` and carries the source URL in
 * `verifiedAgainst`, because MD-003 §K.5 forbids inferring a capability from another
 * harness supporting it. If a capability is not documented, it stays `unknown` — NOT
 * `unsupported`, and NOT `supported`.
 *
 * Sources are recorded in docs/programme/phase-03/HARNESS-CATALOG-AUDIT.md §8.
 * Access date for all of them: 2026-12-10.
 */

const doc = (verifiedAgainst: string, note?: string): CapabilityClaim => ({
  support: 'supported',
  evidence: 'documentation',
  verifiedAgainst,
  note,
});

const NO = (note: string): CapabilityClaim => ({
  support: 'unsupported',
  evidence: 'documentation',
  note,
});

const CLAUDE = 'code.claude.com/docs/en/cli-reference';
const CODEX = 'developers.openai.com/codex/noninteractive';
const GEMINI = 'github.com/google-gemini/gemini-cli docs/cli/headless.md';
const OPENCODE = 'opencode.ai/docs/cli';
const AIDER = 'aider.chat/docs';
const GOOSE = 'goose-docs.ai/docs/guides/running-tasks';

function build(
  claims: Partial<Record<keyof AdapterCapabilities, CapabilityClaim>>,
): AdapterCapabilities {
  const base = unknownCapabilities();
  for (const [key, claim] of Object.entries(claims)) {
    base[key as keyof AdapterCapabilities] = claim as CapabilityClaim;
  }
  return base;
}

/** Claude Code — `claude -p`, `--output-format text|json|stream-json`, `--resume <id>`. */
export const CLAUDE_CODE_CAPABILITIES = build({
  nonInteractiveExecution: doc(CLAUDE, 'print/SDK mode via -p'),
  interactiveExecution: doc(CLAUDE, 'interactive TUI is the default mode'),
  oneShotPrompt: doc(CLAUDE),
  persistentConversation: doc(CLAUDE, 'session persistence disabled by default in print mode'),
  structuredOutput: doc(CLAUDE, '--output-format json, --json-schema'),
  streamingOutput: doc(CLAUDE, '--output-format stream-json --include-partial-messages'),
  toolExecution: doc(CLAUDE),
  workspaceModification: doc(CLAUDE),
  userInput: doc(CLAUDE, 'interactive mode only; print mode is non-interactive'),
  approvalInteraction: doc(CLAUDE, '--permission-mode'),
  sessionAttachment: doc(CLAUDE, '--resume'),
  nativeSessionResume: doc(CLAUDE, '--resume <session-id>; requires a persisted session'),
  cancellation: doc(CLAUDE),
  pause: { support: 'unknown', evidence: 'unknown' },
  modelSelection: doc(CLAUDE, '--model'),
  providerSelection: NO('single provider: Anthropic'),
  workspaceSelection: doc(CLAUDE, 'operates on the current working directory'),
  permissionControls: doc(CLAUDE, '--permission-mode, --dangerously-skip-permissions'),
  outputFormatSelection: doc(CLAUDE, '--output-format'),
  versionInspection: doc(CLAUDE, '--version'),
  authenticationInspection: { support: 'unknown', evidence: 'unknown' },
  nativeSessionIdentifiers: doc(CLAUDE, 'session id in --output-format json payload'),
  usageReporting: doc(CLAUDE, 'total_cost_usd and per-model cost breakdown in json output'),
  errorClassification: { support: 'unknown', evidence: 'unknown' },
  resourceConditionReporting: { support: 'unknown', evidence: 'unknown' },
});

/** Codex CLI — `codex exec <prompt>`, `--json` JSONL, `--sandbox`, read-only default. */
export const CODEX_CAPABILITIES = build({
  nonInteractiveExecution: doc(CODEX, 'codex exec'),
  interactiveExecution: doc(CODEX, 'TUI is the default entry point'),
  oneShotPrompt: doc(CODEX),
  persistentConversation: doc(CODEX, 'threads; codex exec resume <id>'),
  structuredOutput: doc(CODEX, '--json emits JSONL event stream'),
  streamingOutput: doc(CODEX, 'JSONL events while running'),
  toolExecution: doc(CODEX),
  workspaceModification: doc(CODEX, 'requires --sandbox workspace-write; read-only is the default'),
  userInput: { support: 'unknown', evidence: 'unknown' },
  approvalInteraction: doc(CODEX, '--ask-for-approval on-request|never'),
  sessionAttachment: doc(CODEX, 'exec resume'),
  nativeSessionResume: doc(CODEX, 'codex exec resume <thread_id>'),
  cancellation: doc(CODEX),
  pause: { support: 'unknown', evidence: 'unknown' },
  modelSelection: doc(CODEX, '--model / -m'),
  providerSelection: { support: 'unknown', evidence: 'unknown' },
  workspaceSelection: doc(CODEX, '--cd / -C'),
  permissionControls: doc(CODEX, '--sandbox read-only|workspace-write; --yolo is documented as dangerous'),
  outputFormatSelection: doc(CODEX, '--json, -o/--output-last-message'),
  versionInspection: doc(CODEX, '--version'),
  authenticationInspection: { support: 'unknown', evidence: 'unknown' },
  nativeSessionIdentifiers: doc(CODEX, 'thread.started event carries thread_id'),
  usageReporting: { support: 'unknown', evidence: 'unknown' },
  errorClassification: doc(CODEX, 'documented event types include error and turn.failed'),
  resourceConditionReporting: { support: 'unknown', evidence: 'unknown' },
});

/** Gemini CLI — `gemini -p`, `--output-format`, documented exit codes. */
export const GEMINI_CAPABILITIES = build({
  nonInteractiveExecution: doc(GEMINI, '-p / --prompt forces headless'),
  interactiveExecution: doc(GEMINI),
  oneShotPrompt: doc(GEMINI),
  persistentConversation: doc(GEMINI, 'sessions recorded to ~/.gemini/sessions'),
  structuredOutput: doc(GEMINI, '--output-format json'),
  streamingOutput: doc(GEMINI, '--output-format stream-json'),
  toolExecution: doc(GEMINI),
  workspaceModification: doc(GEMINI, '--approval-mode governs this'),
  userInput: { support: 'unknown', evidence: 'unknown' },
  approvalInteraction: doc(GEMINI, '--approval-mode, --yolo'),
  sessionAttachment: doc(GEMINI, '--resume'),
  nativeSessionResume: doc(GEMINI, '--resume'),
  cancellation: doc(GEMINI, 'exit code 52 on cancellation'),
  pause: { support: 'unknown', evidence: 'unknown' },
  modelSelection: doc(GEMINI, '-m / --model'),
  providerSelection: doc(GEMINI, 'Gemini API key, Vertex AI, ADC'),
  workspaceSelection: doc(GEMINI, '--include-directories for extra context'),
  permissionControls: doc(GEMINI, '--approval-mode'),
  outputFormatSelection: doc(GEMINI, '--output-format text|json|stream-json'),
  versionInspection: doc(GEMINI),
  authenticationInspection: { support: 'unknown', evidence: 'unknown' },
  nativeSessionIdentifiers: doc(GEMINI, 'session id in init event'),
  usageReporting: doc(GEMINI, 'stats block with per-model token usage'),
  errorClassification: doc(GEMINI, 'documented exit codes 0/1/41/42/52/53/54 and typed error object'),
  resourceConditionReporting: { support: 'unknown', evidence: 'unknown' },
});

/** OpenCode — `opencode run`, `--format json`, `--session`, `--model provider/model`. */
export const OPENCODE_CAPABILITIES = build({
  nonInteractiveExecution: doc(OPENCODE, 'opencode run'),
  interactiveExecution: doc(OPENCODE, 'TUI by default'),
  oneShotPrompt: doc(OPENCODE),
  persistentConversation: doc(OPENCODE, 'sessions; --session, --continue'),
  structuredOutput: doc(OPENCODE, '--format json emits JSONL events'),
  streamingOutput: doc(OPENCODE, 'raw JSON events as they occur'),
  toolExecution: doc(OPENCODE),
  workspaceModification: doc(OPENCODE),
  userInput: { support: 'unknown', evidence: 'unknown' },
  approvalInteraction: doc(OPENCODE, '--permissions list; --auto for unattended'),
  sessionAttachment: doc(OPENCODE, '--session <id>'),
  nativeSessionResume: doc(OPENCODE, '--session / --continue'),
  cancellation: doc(OPENCODE),
  pause: { support: 'unknown', evidence: 'unknown' },
  modelSelection: doc(OPENCODE, '--model provider/model'),
  providerSelection: doc(OPENCODE, 'provider is encoded in the model id'),
  workspaceSelection: doc(OPENCODE, '--dir'),
  permissionControls: doc(OPENCODE, '--permissions / --tools: anything omitted is denied'),
  outputFormatSelection: doc(OPENCODE, '--format default|json'),
  versionInspection: doc(OPENCODE),
  authenticationInspection: doc(OPENCODE, 'opencode auth list --format json'),
  nativeSessionIdentifiers: doc(OPENCODE, 'sessionID on every event'),
  usageReporting: doc(OPENCODE, 'opencode stats --json'),
  errorClassification: { support: 'unknown', evidence: 'unknown' },
  resourceConditionReporting: { support: 'unknown', evidence: 'unknown' },
});

/** Aider — `aider --message`, git-repo requirement. */
export const AIDER_CAPABILITIES = build({
  nonInteractiveExecution: doc(AIDER, '--message runs one instruction and exits'),
  interactiveExecution: doc(AIDER),
  oneShotPrompt: doc(AIDER),
  persistentConversation: { support: 'unknown', evidence: 'unknown' },
  structuredOutput: { support: 'unknown', evidence: 'unknown' },
  streamingOutput: { support: 'unknown', evidence: 'unknown' },
  toolExecution: doc(AIDER, 'edits files directly rather than via tool calls'),
  workspaceModification: doc(AIDER),
  userInput: { support: 'unknown', evidence: 'unknown' },
  approvalInteraction: doc(AIDER, '--yes skips confirmations'),
  sessionAttachment: { support: 'unknown', evidence: 'unknown' },
  nativeSessionResume: { support: 'unknown', evidence: 'unknown' },
  cancellation: doc(AIDER),
  pause: { support: 'unknown', evidence: 'unknown' },
  modelSelection: doc(AIDER, '--model'),
  providerSelection: doc(AIDER, 'many providers via --model / env keys'),
  workspaceSelection: doc(AIDER, 'runs against the current git repository'),
  permissionControls: { support: 'unknown', evidence: 'unknown' },
  outputFormatSelection: { support: 'unknown', evidence: 'unknown' },
  versionInspection: doc(AIDER, '--version'),
  authenticationInspection: { support: 'unknown', evidence: 'unknown' },
  nativeSessionIdentifiers: { support: 'unknown', evidence: 'unknown' },
  usageReporting: doc(AIDER, '/tokens and cost reporting in session'),
  errorClassification: { support: 'unknown', evidence: 'unknown' },
  resourceConditionReporting: { support: 'unknown', evidence: 'unknown' },
});

/** Goose — `goose run -t`, `--output-format`, `--resume`, `--provider`/`--model`. */
export const GOOSE_CAPABILITIES = build({
  nonInteractiveExecution: doc(GOOSE, 'goose run -t'),
  interactiveExecution: doc(GOOSE, 'goose session'),
  oneShotPrompt: doc(GOOSE),
  persistentConversation: doc(GOOSE, 'sessions in SQLite sessions.db'),
  structuredOutput: doc(GOOSE, '--output-format json'),
  streamingOutput: doc(GOOSE, '--output-format stream-json'),
  toolExecution: doc(GOOSE, 'extensions: developer, computercontroller, MCP'),
  workspaceModification: doc(GOOSE),
  userInput: { support: 'unknown', evidence: 'unknown' },
  approvalInteraction: doc(GOOSE, 'GOOSE_MODE approve|auto|chat|smart_approve'),
  sessionAttachment: doc(GOOSE, '--resume, --session-id, -n'),
  nativeSessionResume: doc(GOOSE, '--resume with --session-id'),
  cancellation: doc(GOOSE),
  pause: { support: 'unknown', evidence: 'unknown' },
  modelSelection: doc(GOOSE, '--model'),
  providerSelection: doc(GOOSE, '--provider'),
  workspaceSelection: doc(GOOSE, 'operates on the current directory'),
  permissionControls: doc(GOOSE, 'GOOSE_MODE; default is fully autonomous'),
  outputFormatSelection: doc(GOOSE, '--output-format text|json|stream-json'),
  versionInspection: doc(GOOSE, 'goose --version'),
  authenticationInspection: { support: 'unknown', evidence: 'unknown' },
  nativeSessionIdentifiers: doc(GOOSE, 'session id via -n/--session-id'),
  usageReporting: doc(GOOSE, 'token usage stored per session'),
  errorClassification: { support: 'unknown', evidence: 'unknown' },
  resourceConditionReporting: { support: 'unknown', evidence: 'unknown' },
});

/**
 * Harnesses with no documentation-backed invocation this phase.
 * Deliberately left entirely `unknown` — including `cline-cli` and `kilo-code`, which do
 * carry a `runArgs` in the catalog but whose invocation was never verified against an
 * official source. A guessed argument is not evidence.
 */
export const UNDOCUMENTED_CAPABILITIES = unknownCapabilities();

export const DOCUMENTED_CAPABILITIES: Record<string, AdapterCapabilities> = {
  'claude-code': CLAUDE_CODE_CAPABILITIES,
  'codex-cli': CODEX_CAPABILITIES,
  'gemini-cli': GEMINI_CAPABILITIES,
  opencode: OPENCODE_CAPABILITIES,
  aider: AIDER_CAPABILITIES,
  goose: GOOSE_CAPABILITIES,
};

export function capabilitiesFor(harnessId: string): AdapterCapabilities {
  return DOCUMENTED_CAPABILITIES[harnessId] ?? UNDOCUMENTED_CAPABILITIES;
}
