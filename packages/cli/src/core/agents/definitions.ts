/**
 * Legacy CLI install/probe metadata.
 *
 * NOTE (Phase 04, CP-01 / inherited I-02): this table no longer carries argv.
 *
 * Argv is defined in exactly one place — `UNIVERSAL_AGENT_CATALOG` → `createLaunchContract()`,
 * verified against upstream documentation. This table previously carried its own `runArgs`,
 * which had **drifted**: it launched `codex-cli` as `exec --prompt <prompt>` while the audited
 * catalog correctly uses the positional form. Two argv sources meant the harness the router
 * evaluated was not necessarily the argv that ran.
 */
export interface CliAgentDefinition {
  id: string;
  name: string;
  command: string;
  baseArgs: string[];
  versionArgs: string[];
  installCheck: string[];
}

export const CLI_AGENT_DEFINITIONS: CliAgentDefinition[] = [
  {
    id: 'opencode',
    name: 'OpenCode AI',
    command: 'npx',
    baseArgs: ['--no-install', 'opencode-ai'],
    versionArgs: ['--no-install', 'opencode-ai', '--version'],
    installCheck: ['npx', '--no-install', 'opencode-ai', '--version'],
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    command: 'npx',
    baseArgs: ['--yes', '@anthropic-ai/claude-code'],
    versionArgs: ['--no-install', '@anthropic-ai/claude-code', '--version'],
    installCheck: ['npx', '--no-install', '@anthropic-ai/claude-code', '--version'],
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    command: 'npx',
    baseArgs: ['--yes', '@google/gemini-cli'],
    versionArgs: ['--no-install', '@google/gemini-cli', '--version'],
    installCheck: ['npx', '--no-install', '@google/gemini-cli', '--version'],
  },
  {
    id: 'aider',
    name: 'Aider',
    command: 'aider',
    baseArgs: [],
    versionArgs: ['--version'],
    installCheck: ['aider', '--version'],
  },
  {
    id: 'goose',
    name: 'Goose',
    command: 'npx',
    baseArgs: ['--no-install', '@block/goose'],
    versionArgs: ['--no-install', '@block/goose', '--version'],
    installCheck: ['npx', '--no-install', '@block/goose', '--version'],
  },
  {
    id: 'codex-cli',
    name: 'Codex CLI',
    command: 'codex',
    baseArgs: [],
    versionArgs: ['--version'],
    installCheck: ['codex', '--version'],
  },
];

export function getAgentDefinition(agentId: string): CliAgentDefinition | undefined {
  return CLI_AGENT_DEFINITIONS.find(d => d.id === agentId);
}
