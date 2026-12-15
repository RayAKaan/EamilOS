import { z } from 'zod';
import type { MissionStatus } from '../mission/types.js';
import type { AutonomousLoopState, AutonomousLoopResult, LoopEvent } from '../loop/types.js';

export const MissionAutonomySchema = z.enum(['ASSISTED', 'PLANNED', 'AUTONOMOUS']);
export type MissionAutonomy = z.infer<typeof MissionAutonomySchema>;

export const MissionControlActionSchema = z.enum([
  'START','PLAN','EXECUTE','RETRY','REASSIGN','REPLAN','VERIFY','COMPLETE',
  'ESCALATE','ABORT','PUSH','DEPLOY',
]);
export type MissionControlAction = z.infer<typeof MissionControlActionSchema>;

export const ApprovalStatusSchema = z.enum(['PENDING', 'APPROVED', 'DENIED', 'EXPIRED', 'CONSUMED']);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const MissionPolicySchema = z.object({
  autonomy: MissionAutonomySchema.default('AUTONOMOUS'),
  requireApprovalFor: z.array(MissionControlActionSchema).default([]),
  allowExecution: z.boolean().default(true),
  allowReplanning: z.boolean().default(true),
  allowTaskCreation: z.boolean().default(true),
  allowTaskCancellation: z.boolean().default(true),
  maxIterations: z.number().int().positive().default(100),
  maxExecutions: z.number().int().positive().default(100),
  maxValidations: z.number().int().positive().default(100),
  maxRecoveries: z.number().int().nonnegative().default(10),
  maxReplans: z.number().int().nonnegative().default(10),
  maxWallTimeMs: z.number().int().positive().optional(),
  stagnationThreshold: z.number().int().positive().default(5),
});
export type MissionPolicy = z.infer<typeof MissionPolicySchema>;

export const ApprovalRequestSchema = z.object({
  id: z.string().min(1),
  missionId: z.string().min(1),
  action: MissionControlActionSchema,
  status: ApprovalStatusSchema,
  reason: z.string().min(1),
  taskId: z.string().optional(),
  requestedAt: z.string().datetime(),
  resolvedAt: z.string().datetime().optional(),
  resolvedBy: z.string().optional(),
  consumedAt: z.string().datetime().optional(),
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

export interface MissionStatusView {
  missionId: string;
  goal: string;
  status: MissionStatus;
  autonomy: MissionAutonomy;
  progress: {
    totalTasks: number;
    completedTasks: number;
    runningTasks: number;
    readyTasks: number;
    blockedTasks: number;
    failedTasks: number;
    completionRatio: number;
  };
  loop?: AutonomousLoopState;
  graph: {
    version: number;
    stateHash: string;
    consistent: boolean;
    nodes: number;
    edges: number;
  };
  approvals: ApprovalRequest[];
}

export interface MissionStartResult {
  started: boolean;
  missionId: string;
  approval?: ApprovalRequest;
  result?: MissionRunResult;
}

/** One step of the bounded mission lifecycle, recorded for the operator. */
export interface MissionLifecycleRecord {
  step: number;
  /** e.g. EXECUTED_COMPLETED, VALIDATION_PASSED, VALIDATION_FAILED, NOTHING_SCHEDULABLE */
  outcome: string;
  taskId?: string;
  detail?: string;
}

export interface MissionRunResult {
  missionId: string;
  status: MissionStatus;
  /** Present when the mission ran through the autonomous loop. */
  loop?: AutonomousLoopResult;
  /**
   * Present when mission work was dispatched deterministically to harnesses
   * (EAM-P02-DEF-202). One entry per dispatch pass.
   */
  dispatch?: import('../execution/MissionTaskDispatcher.js').DispatchSummary[];
  /** True when at least one harness attempt completed during dispatch. */
  completed?: boolean;
  /** True when ready work exists but no eligible harness could perform it. */
  blocked?: boolean;
  /** True when the mission has no executable work (see MissionTaskDispatcher). */
  idle?: boolean;
  /** Actionable explanation when `blocked` is true. */
  blockedReason?: string;
  /**
   * Bounded record of the lifecycle steps actually taken (CP-03). Lets a caller see
   * that execution happened and whether verification passed, rather than inferring
   * it from a status string.
   */
  lifecycle?: MissionLifecycleRecord[];
  /** Classified readiness at the end of the run (see MissionReadinessClassifier). */
  readiness?: string;
  /**
   * True when acceptance verification failed or was inconclusive. Distinct from
   * `completed: false`: the work ran, but it was not accepted.
   */
  verificationFailed?: boolean;
}

export interface MissionHistoryEntry {
  timestamp: string;
  source: 'MISSION' | 'LOOP';
  type: string;
  id: string;
  taskId?: string;
  iteration?: number;
  phase?: string;
  data?: Record<string, unknown>;
}

export interface MissionWhyResult {
  missionId: string;
  taskId: string;
  task: unknown;
  dependencies: unknown[];
  blockers: unknown[];
  failures: unknown[];
  executions: unknown[];
  decisions: unknown[];
}

export type MissionAskIntent =
  | 'STATUS' | 'PAUSE' | 'RESUME' | 'CANCEL' | 'REPLAN' | 'VERIFY'
  | 'APPROVE' | 'DENY' | 'BLOCKERS' | 'REPORT' | 'HISTORY' | 'WHY' | 'HELP' | 'UNKNOWN';

export interface MissionAskResult {
  intent: MissionAskIntent;
  message: string;
  data?: unknown;
}
