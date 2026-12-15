export type AgentKind = 'cli' | 'api' | 'local' | 'plugin' | 'harness';

export type AgentMode = 'communication' | 'execution';

export type AgentStatus =
  | 'available'
  | 'not_installed'
  | 'auth_missing'
  | 'auth_failed'
  | 'quota_limited'
  | 'unavailable';

export interface AgentCapabilities {
  codeGeneration: boolean;
  fileEditing: boolean;
  commandExecution: boolean;
  webResearch: boolean;
  longContext: boolean;
  local: boolean;
  cloud: boolean;
  multimodal: boolean;
}

export interface RegisteredAgent {
  id: string;
  name: string;
  kind: AgentKind;
  provider: string;
  status: AgentStatus;
  version?: string;
  capabilities: AgentCapabilities;
  supportedModes: AgentMode[];
  priority: number;
  error?: string;
}

export type AgentErrorType =
  | 'not_installed'
  | 'auth_missing'
  | 'auth_failed'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'token_limit'
  | 'timeout'
  | 'invalid_output'
  | 'permission_denied'
  | 'crash'
  | 'unknown';

export interface AgentRequest {
  id: string;
  sessionId: string;
  prompt: string;
  systemPrompt: string;
  mode: AgentMode;
  workingDir: string;
  timeoutMs: number;
  context?: Record<string, unknown>;
  onOutput?: (chunk: string) => void;
  signal?: AbortSignal;
}

export interface ProposedFileChange {
  path: string;
  action: 'create' | 'modify' | 'delete';
  content?: string;
  diff?: string;
  sourceAgentId: string;
}

export interface AgentResponse {
  agentId: string;
  success: boolean;
  content: string;
  fileChanges: ProposedFileChange[];
  rawOutput?: string;
  error?: string;
  errorType?: AgentErrorType;
  tokensUsed?: number;
  costUsd?: number;
  durationMs: number;
}

export interface EamilOSAgent {
  id: string;
  name: string;
  kind: AgentKind;
  capabilities: AgentCapabilities;

  checkStatus(): Promise<RegisteredAgent>;
  run(request: AgentRequest): Promise<AgentResponse>;
  stop?(): Promise<void>;
}

export type ExecutionStrategy = 'single' | 'single-fallback' | 'fallback' | 'swarm' | 'manual';

import type { ExecutionPolicy } from '../policy/ExecutionPolicy.js';

export interface SessionConfig {
  goal: string;
  projectId: string;
  strategy: ExecutionStrategy;
  mode: AgentMode;
  policy?: ExecutionPolicy;
  workingDir: string;
  outputDir?: string;
  preferredAgent?: string;
  preferredProvider?: string;
  preferredModel?: string;
  maxRetries?: number;
  timeoutMs?: number;
  registry?: import('./AgentRegistry.js').AgentRegistry;
  signal?: AbortSignal;
  /**
   * EAM-P05 CP-01 (P04-D-02) — the resource authority for this session.
   *
   * When present, the session may only execute the harness the gate names; `preferredAgent` and
   * `routeTask`'s ranking become advisory and cannot dispatch anything the gate refused. Absent
   * means Phase 03 behaviour, preserved deliberately.
   */
  resourceGate?: import('../execution/ResourceGate.js').ResourceGate;
  /**
   * EAM-P05 CP-11 (§R) — the continuity layer for this session.
   *
   * When present, the orchestrator captures engineering state and a checkpoint before execution and
   * records the outcome as durable memory afterwards, so a replacement harness can reconstruct the
   * mission from authoritative state instead of a summary of a summary (§X.30).
   *
   * Absent means Phase 03 behaviour, preserved deliberately: the inherited suite must keep proving
   * something true, not be rewritten to accommodate the new path.
   */
  continuity?: import('../continuity/SessionContinuity.js').SessionContinuity;
  /**
   * EAM-P06 CP-06 (D-06-01) — the terminal backend for this session.
   *
   * When present, agent sessions are run on a real Herdr-native terminal (herdr-core over JSON-RPC),
   * so the process is addressable, observable, attachable and recoverable rather than a bare child
   * of this process. Absent means the inherited spawn path, preserved deliberately: the suite that
   * proves Phase 05 behaviour must keep proving something true, not be rewritten around the new path.
   *
   * D-06-02: this seam sits below the harness fork so that BOTH the AgentFactory/BaseAgent path and
   * the UniversalAgentRuntime path can reach it. The production `run` command goes through the
   * former, and a backend wired only to the latter would leave the shipped command unchanged.
   */
  terminalBackend?: import('../terminal/backend/TerminalBackendContract.js').TerminalBackend;
  /**
   * EAM-P06 CP-08 — the authoritative execution runtime composed for this session.
   *
   * This is the single place an authorised attempt becomes a real operating-system process. It is
   * passed down to harness adapters so that **one** launch path exists for the attempt, whichever
   * backend produced it. Absent means the inherited spawn path, preserved deliberately.
   */
  executionRuntime?: import('../execution/authoritative/AuthoritativeExecutionRuntime.js').AuthoritativeExecutionRuntime;
}
