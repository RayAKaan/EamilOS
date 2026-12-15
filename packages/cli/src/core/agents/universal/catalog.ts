import type { UniversalAgentDefinition, UniversalCapabilities } from './types.js';

const base = (overrides: Partial<UniversalCapabilities> = {}): UniversalCapabilities => ({
  codeGeneration: true, fileEditing: true, commandExecution: true, webResearch: false,
  browser: false, longContext: false, multimodal: false, planning: true, testing: true,
  debugging: true, refactoring: true, git: true, mcp: false, acp: false, a2a: false,
  subagents: false, interactive: true, nativeTui: true, headless: false, local: true,
  cloud: true, persistentSessions: false, resumeSessions: false, streaming: true,
  structuredOutput: false, sandboxing: false, remoteExecution: false, ...overrides,
});

const cli = (
  id: string, name: string, provider: string, executable: string,
  installation: UniversalAgentDefinition['installation'],
  capabilities: Partial<UniversalCapabilities> = {},
  extra: Partial<UniversalAgentDefinition> = {},
): UniversalAgentDefinition => ({
  id, name, provider, kind: 'cli', integrationStatus: 'supported',
  protocols: ['pty', 'stdio'], platforms: ['darwin', 'linux', 'win32'],
  capabilities: base({ ...capabilities, headless: capabilities.headless ?? Boolean(extra.runArgs) }), installation, executableCandidates: [executable],
  versionArgs: ['--version'], promptDelivery: extra.runArgs ? 'argv' : 'interactive-stdin', authentication: { methods: ['environment', 'api-key', 'oauth'], environmentVariables: provider === 'openai' ? ['OPENAI_API_KEY'] : provider === 'anthropic' ? ['ANTHROPIC_API_KEY'] : provider === 'google' ? ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] : provider === 'mistral' ? ['MISTRAL_API_KEY'] : provider === 'moonshot' ? ['MOONSHOT_API_KEY'] : provider === 'deepseek' ? ['DEEPSEEK_API_KEY'] : [] },
  ...extra,
});

export const UNIVERSAL_AGENT_CATALOG: UniversalAgentDefinition[] = [
  cli('opencode', 'OpenCode', 'opencode', 'opencode',
    { strategy: 'npm', package: 'opencode-ai', command: 'npm install -g opencode-ai' },
    { webResearch: true, longContext: true, local: true, cloud: true, structuredOutput: true, persistentSessions: true, resumeSessions: true },
    {
      integrationStatus: 'production', upstreamUrl: 'https://opencode.ai',
      // Verified against https://opencode.ai/docs/cli (accessed 2026-12-10):
      //   `opencode run [message..]` runs one turn non-interactively.
      //   --format json emits JSONL events (NOT --output-format).
      //   --session <id> continues a specific session; --continue the last one.
      runArgs: (prompt: string) => ['run', prompt],
      promptDelivery: 'argv',
    }),
  cli('claude-code', 'Claude Code', 'anthropic', 'claude',
    { strategy: 'npm', package: '@anthropic-ai/claude-code', command: 'npm install -g @anthropic-ai/claude-code' },
    { webResearch: true, longContext: true, local: false, cloud: true, structuredOutput: true, resumeSessions: true, persistentSessions: true },
    {
      integrationStatus: 'production', upstreamUrl: 'https://code.claude.com/docs/en/cli-reference',
      // Verified against https://code.claude.com/docs/en/cli-reference and /headless
      // (accessed 2026-12-10): `claude -p <prompt>` is print/SDK mode; session
      // persistence is disabled by default in print mode, so a session id is only
      // available via --output-format json. `--resume <id>` restores a session.
      runArgs: (prompt: string) => ['-p', prompt],
      promptDelivery: 'argv',
    }),
  cli('gemini-cli', 'Gemini CLI', 'google', 'gemini',
    { strategy: 'npm', package: '@google/gemini-cli', command: 'npm install -g @google/gemini-cli' },
    { webResearch: true, longContext: true, multimodal: true, local: false, cloud: true, structuredOutput: true, resumeSessions: true },
    {
      integrationStatus: 'production', upstreamUrl: 'https://github.com/google-gemini/gemini-cli',
      // Verified against docs/cli/headless.md (accessed 2026-12-10): `gemini -p`
      // forces non-interactive mode; --output-format text|json|stream-json.
      // Documented exit codes: 0 success, 1 general, 41 auth, 42 input,
      // 52 cancelled, 53 max turns, 54 tool error. These are classified in
      // core/execution/errorTaxonomy.ts, not guessed here.
      runArgs: (prompt: string) => ['-p', prompt],
      promptDelivery: 'argv',
    }),
  cli('aider', 'Aider', 'aider', 'aider',
    { strategy: 'pip', package: 'aider-chat', command: 'python -m pip install aider-chat' },
    { webResearch: false, longContext: false, local: true, cloud: true, git: true },
    {
      upstreamUrl: 'https://aider.chat',
      // Verified against https://aider.chat/docs (accessed 2026-12-10):
      // `aider --message <text>` is the documented single-shot form; aider
      // requires a git repository unless --no-git is passed. EamilOS does not
      // pass --no-git: the workspace must be a repo or the user is told.
      runArgs: (prompt: string) => ['--message', prompt],
      promptDelivery: 'argv',
    }),
  cli('goose', 'Goose', 'block', 'goose',
    { strategy: 'manual', notes: 'Install the official Goose CLI (a Rust binary; brew install block-goose-cli on macOS/Linux).' },
    { mcp: true, structuredOutput: true, resumeSessions: true, persistentSessions: true },
    {
      upstreamUrl: 'https://goose-docs.ai/docs/guides/running-tasks/',
      // Verified against goose-docs.ai and the goose-run(1) manpage (accessed
      // 2026-12-10): `goose run -t "<text>"` is headless; the prompt is NOT a
      // positional argument. --no-session avoids writing a session file.
      // The previous catalog form (npx @block/goose run <prompt>) invoked the
      // retired Python package and passed the prompt positionally — wrong twice.
      runArgs: (prompt: string) => ['run', '-t', prompt],
      promptDelivery: 'argv',
    }),
  cli('codex-cli', 'Codex CLI', 'openai', 'codex',
    { strategy: 'npm', package: '@openai/codex', command: 'npm install -g @openai/codex' },
    { longContext: true, cloud: true, structuredOutput: true, resumeSessions: true, sandboxing: true },
    {
      integrationStatus: 'production', upstreamUrl: 'https://developers.openai.com/codex/noninteractive',
      // Verified against developers.openai.com/codex/noninteractive (accessed
      // 2026-12-10): the prompt is a POSITIONAL argument to `codex exec`;
      // there is no --prompt flag. Runs read-only sandbox by default.
      // `codex exec resume <id>` continues a thread; the thread id arrives in
      // the first --json event (thread.started). --full-auto is deprecated.
      runArgs: (prompt: string) => ['exec', prompt],
      promptDelivery: 'argv',
    }),
  cli('deepseek-harness', 'DeepSeek Harness', 'deepseek', 'dsh',
    { strategy: 'manual', package: '@deepseek-ai/dsh', notes: 'Install the DeepSeek harness/provider separately.' },
    { webResearch: true, longContext: true },
    { kind: 'harness', upstreamUrl: 'https://www.deepseek.com' }),

  cli('qwen-code', 'Qwen Code', 'qwen', 'qwen',
    { strategy: 'npm', package: '@qwen-code/qwen-code', command: 'npm install -g @qwen-code/qwen-code' },
    { webResearch: true, longContext: true },
    { upstreamUrl: 'https://github.com/QwenLM/qwen-code' }),
  cli('kimi-code', 'Kimi Code', 'moonshot', 'kimi',
    { strategy: 'script', notes: 'Use the official Kimi Code installer for the target platform; EamilOS will not execute remote scripts automatically.' },
    { longContext: true, nativeTui: true },
    { upstreamUrl: 'https://github.com/MoonshotAI/kimi-cli' }),
  cli('mistral-vibe', 'Mistral Vibe', 'mistral', 'vibe',
    { strategy: 'script', notes: 'Use the official Mistral Vibe installer for the target platform; EamilOS will not execute remote scripts automatically.' },
    { longContext: true, acp: true },
    { upstreamUrl: 'https://github.com/mistralai/mistral-vibe' }),
  cli('cline-cli', 'Cline CLI', 'cline', 'cline',
    { strategy: 'npm', package: 'cline', command: 'npm install -g cline' },
    { mcp: true },
    { upstreamUrl: 'https://github.com/cline/cline', runArgs: (prompt: string) => [prompt], promptDelivery: 'argv' }),
  cli('kilo-code', 'Kilo Code', 'kilo', 'kilo',
    { strategy: 'npm', package: '@kilocode/cli', command: 'npm install -g @kilocode/cli' },
    { mcp: true },
    { upstreamUrl: 'https://github.com/Kilo-Org/kilocode', runArgs: (prompt: string) => ['run', '--auto', prompt], promptDelivery: 'argv' }),
  cli('openhands', 'OpenHands', 'openhands', 'openhands',
    { strategy: 'uv', package: 'openhands-ai', command: 'uv tool install openhands-ai' },
    { browser: true, webResearch: true, subagents: true, mcp: true },
    { integrationStatus: 'experimental', upstreamUrl: 'https://github.com/All-Hands-AI/OpenHands' }),
  cli('pi', 'Pi', 'pi', 'pi',
    { strategy: 'npm', package: '@earendil-works/pi-coding-agent', command: 'npm install -g --ignore-scripts @earendil-works/pi-coding-agent' },
    { mcp: true },
    { upstreamUrl: 'https://github.com/badlogic/pi-mono' }),
  cli('hermes-agent', 'Hermes Agent', 'nous', 'hermes',
    { strategy: 'manual', notes: 'Use the upstream Hermes Agent installer/release.' },
    { webResearch: true, browser: true, subagents: true },
    { upstreamUrl: 'https://github.com/NousResearch/hermes-agent' }),
  cli('deep-agents-code', 'Deep Agents Code', 'deep-agents', 'deepagents',
    { strategy: 'pip', package: 'deepagents', command: 'python -m pip install deepagents' },
    { subagents: true, planning: true },
    { upstreamUrl: 'https://github.com/langchain-ai/deepagents' }),
  cli('crush', 'Crush', 'charm', 'crush',
    { strategy: 'binary', notes: 'Install the official Crush binary/release.' },
    { mcp: true },
    { upstreamUrl: 'https://github.com/charmbracelet/crush' }),
  cli('grok-build', 'Grok Build', 'xai', 'grok',
    { strategy: 'provider', notes: 'Provider availability/install mechanism is environment dependent.' },
    { cloud: true, local: false },
    { integrationStatus: 'experimental' }),
  cli('open-interpreter', 'Open Interpreter', 'open-interpreter', 'interpreter',
    { strategy: 'pip', package: 'open-interpreter', command: 'python -m pip install open-interpreter' },
    { webResearch: true, multimodal: true },
    { upstreamUrl: 'https://github.com/OpenInterpreter/open-interpreter' }),
  cli('trae-agent', 'Trae Agent', 'trae', 'trae-agent',
    { strategy: 'pip', package: 'trae-agent', command: 'python -m pip install trae-agent' },
    { webResearch: true },
    { upstreamUrl: 'https://github.com/bytedance/trae-agent' }),
  cli('forgecode', 'ForgeCode', 'forgecode', 'forge',
    { strategy: 'npm', package: 'forgecode', command: 'npm install -g forgecode' },
    { mcp: true },
    { integrationStatus: 'experimental' }),
  cli('letta-code', 'Letta Code', 'letta', 'letta',
    { strategy: 'npm', package: '@letta-ai/letta-code', command: 'npm install -g @letta-ai/letta-code' },
    { persistentSessions: true, resumeSessions: true, mcp: true },
    { upstreamUrl: 'https://github.com/letta-ai/letta-code' }),
  cli('continue-cli', 'Continue CLI', 'continue', 'cn',
    { strategy: 'npm', package: '@continuedev/cli', command: 'npm install -g @continuedev/cli' },
    { mcp: true },
    {
      upstreamUrl: 'https://github.com/continuedev/continue',
      // CAT-02 correction: this entry asserted headless: true while carrying no
      // invocation at all. Continue's CLI is documented at docs.continue.dev but
      // its headless one-shot form was not verified in this phase, so the claim
      // is withdrawn rather than guessed. Classified CATALOG_ONLY in the audit.
    }),
  cli('swe-agent', 'SWE-agent', 'princeton', 'sweagent',
    { strategy: 'pip', package: 'swe-agent', command: 'python -m pip install sweagent' },
    { planning: true, testing: true },
    { upstreamUrl: 'https://github.com/SWE-agent/SWE-agent' }),
  cli('plandex', 'Plandex', 'plandex', 'plandex',
    { strategy: 'binary', notes: 'Install the official Plandex binary.' },
    { longContext: true, planning: true },
    { upstreamUrl: 'https://github.com/plandex-ai/plandex' }),
  cli('opensquilla', 'OpenSquilla', 'opensquilla', 'opensquilla',
    { strategy: 'manual', notes: 'Install from the upstream project release.' },
    {},
    { integrationStatus: 'experimental' }),
  cli('gptme', 'gptme', 'gptme', 'gptme',
    { strategy: 'pip', package: 'gptme', command: 'python -m pip install gptme' },
    { webResearch: true, mcp: true },
    { upstreamUrl: 'https://github.com/gptme/gptme' }),
  cli('kode-cli', 'Kode CLI', 'kode', 'kode',
    { strategy: 'npm', package: '@shareai-lab/kode', command: 'npm install -g @shareai-lab/kode' },
    { mcp: true },
    { integrationStatus: 'experimental' }),
  cli('codebuff', 'Codebuff', 'codebuff', 'codebuff',
    { strategy: 'npm', package: 'codebuff', command: 'npm install -g codebuff' },
    { subagents: true },
    { upstreamUrl: 'https://github.com/CodebuffAI/codebuff' }),
  cli('amazon-q', 'Amazon Q Developer CLI', 'aws', 'q',
    { strategy: 'binary', notes: 'Install the official Amazon Q Developer CLI.' },
    { webResearch: true, cloud: true },
    { upstreamUrl: 'https://docs.aws.amazon.com/amazonq/latest/qdeveloper-ug/command-line.html' }),
  cli('github-copilot', 'GitHub Copilot CLI', 'github', 'copilot',
    { strategy: 'provider', notes: 'Install using the current official GitHub Copilot CLI distribution.' },
    { cloud: true },
    { integrationStatus: 'experimental', upstreamUrl: 'https://github.com/github/copilot-cli' }),
  cli('cursor-cli', 'Cursor CLI', 'cursor', 'cursor',
    { strategy: 'provider', notes: 'Install the current Cursor CLI distribution when available for the platform.' },
    { cloud: true },
    { integrationStatus: 'experimental' }),
  cli('kiro-cli', 'Kiro CLI', 'aws', 'kiro-cli',
    { strategy: 'provider', notes: 'Install the official Kiro CLI distribution.' },
    { cloud: true },
    { integrationStatus: 'experimental' }),
  cli('auggie', 'Auggie', 'augment', 'auggie',
    { strategy: 'provider', notes: 'Install the official Augment/Auggie CLI distribution.' },
    { cloud: true, longContext: true },
    { integrationStatus: 'experimental' }),
  cli('amp', 'Amp', 'sourcegraph', 'amp',
    { strategy: 'provider', notes: 'Install the official Amp CLI distribution.' },
    { cloud: true, subagents: true },
    { upstreamUrl: 'https://ampcode.com' }),
];

export function getUniversalAgentDefinition(id: string): UniversalAgentDefinition | undefined {
  return UNIVERSAL_AGENT_CATALOG.find((agent) => agent.id === id);
}
