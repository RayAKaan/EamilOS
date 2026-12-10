import type { ExecutionStrategy, AgentMode, AgentResponse, ProposedFileChange } from '../agents/types.js';
import type { FileChange } from '../changes/ChangeCollector.js';

export type SessionEventType =
  | 'session.started'
  | 'agent.started'
  | 'agent.output'
  | 'agent.fallback'
  | 'resource.routed'
  | 'resource.reserved'
  | 'resource.unreserved'
  | 'agent.completed'
  | 'agent.error'
  | 'agent.cancelled'
  | 'session.cancelled'
  | 'file.proposed'
  | 'validation.started'
  | 'validation.passed'
  | 'validation.failed'
  | 'changes.collected'
  | 'changes.applied'
  | 'staging.cleaned'
  | 'session.completed'
  | 'session.error'
  | 'permission.requested'
  | 'budget.updated'
  // EAM-P05 CP-11 — continuity layer activity. Observable, so a TUI can show that a checkpoint was
  // taken and what was skipped; and so a missing checkpoint is visible rather than silent.
  | 'continuity.captured'
  | 'continuity.recorded'
  | 'continuity.failed';

export type SessionEvent = {
  type: SessionEventType;
  data: Record<string, unknown>;
};

export interface SessionEventMap {
  'session.started': { goal: string; strategy: ExecutionStrategy; mode: AgentMode };
  'agent.started': { agentId: string };
  'agent.output': { agentId: string; content: string };
  'agent.fallback': { from: string; to: string; reason: string };
  /** EAM-P05 CP-01 — which harness the resource authority permitted, and why. */
  'resource.routed': { harnessId: string; reason: string; preferenceOverridden: boolean };
  'resource.reserved': { reservationId: string; harnessId: string };
  'resource.unreserved': { harnessId: string; reason: string };
  'agent.completed': { agentId: string; result: AgentResponse };
  'agent.error': { agentId: string; error: string; errorType?: string };
  'agent.cancelled': { agentId: string; reason?: string };
  'file.proposed': { file: ProposedFileChange };
  'validation.started': {};
  'validation.passed': {};
  'validation.failed': { errors: string[] };
  'changes.collected': { changes: FileChange[] };
  'changes.applied': { applied: string[]; failed: { path: string; error: string }[] };
  'staging.cleaned': { sessionId: string };
  'session.completed': { success: boolean; duration: number };
  'session.error': { error: string };
  'session.cancelled': { reason: string };
  'permission.requested': { agentId: string; action: string; details: string; requestId?: string };
  'budget.updated': { tokensUsed: number; cost: number };
  'continuity.captured': { checkpointId: string | null; resumedFrom: string | null; gaps?: string[] };
  'continuity.recorded': {
    checkpointId: string | null;
    memoryWrites: Array<{ kind: string; status: 'inserted' | 'duplicate' | 'corrected' }>;
    gaps: string[];
  };
  'continuity.failed': { stage: 'begin' | 'end'; error: string };
}
