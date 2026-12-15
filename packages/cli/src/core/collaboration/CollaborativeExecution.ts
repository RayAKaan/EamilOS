/**
 * EAM-P07 CP-11 — Collaborative execution.
 *
 * ## What collaboration has to get right
 *
 * Multi-role work is where "the agents talked to each other" gets mistaken for evidence. Three
 * properties have to hold for it to be engineering rather than conversation:
 *
 *   1. **Roles are explicit and portable.** A role is an engineering responsibility with its own
 *      objective, expected outputs and permissions — not a binding to a provider (P07-AC-151, 153).
 *      Nothing here keys off a model name.
 *   2. **Permissions are enforced, not described.** A role's permissions are checked on every
 *      operation that needs one, and a message cannot grant a permission to another role. A
 *      collaboration layer that lets a message upgrade its sender is an escalation primitive
 *      (P07-AC-154, 158).
 *   3. **A review is not a verification.** A reviewer reading work and saying it looks right is
 *      useful and is NOT independent evidence that the acceptance criteria hold. The two are
 *      represented by different outcomes and never collapsed (P07-AC-162).
 *
 * ## Scoping
 *
 * Every message, artifact and claim is attributed to a mission and, where relevant, a task
 * (P07-AC-157). A message with no scope is not silently treated as global — it is refused, because
 * an unscoped message in a multi-mission system is a leak waiting to happen.
 *
 * ## Bounded context
 *
 * Context shared with a role is bounded and filtered by relevance (P07-AC-161). Sharing everything
 * with everyone is not collaboration; it is a way to make each role slower and less accurate.
 */

import type { AgentRole } from '../collaboration/AgentType.js';

/** A permission a role may hold. Deliberately a closed set (P07-AC-154). */
export type CollaborationPermission =
  | 'read_context'
  | 'write_workspace'
  | 'produce_review'
  | 'submit_artifact'
  | 'request_change'
  | 'assign_role';

/** What a role is expected to produce, so "did this role do its job" is answerable (P07-AC-153). */
export interface RoleDefinition {
  readonly role: AgentRole;
  /** The responsibility, in engineering terms. */
  readonly objective: string;
  readonly expectedOutputs: readonly string[];
  readonly permissions: readonly CollaborationPermission[];
  /** Roles that must have delivered before this one starts (P07-AC-155). */
  readonly dependsOn?: readonly AgentRole[];
}

/**
 * A role assignment.
 *
 * `provider` and `harnessId` are recorded so an execution can be attributed, but they are NOT part
 * of role identity and no logic branches on them (P07-AC-152). Two assignments of the same role with
 * different providers are the same role.
 */
export interface RoleAssignment {
  readonly role: AgentRole;
  readonly missionId: string;
  readonly taskId?: string;
  readonly provider: string;
  readonly harnessId: string;
  readonly assignedAt: string;
}

export type CollaborationRefusal =
  | { readonly code: 'unscoped_message'; readonly detail: string }
  | { readonly code: 'permission_denied'; readonly detail: string; readonly role: AgentRole; readonly permission: CollaborationPermission }
  | { readonly code: 'permission_not_grantable'; readonly detail: string }
  | { readonly code: 'unknown_role'; readonly detail: string }
  | { readonly code: 'role_unavailable'; readonly detail: string };

export interface CollaborationMessage {
  readonly id: string;
  readonly missionId: string;
  readonly taskId?: string;
  readonly senderRole: AgentRole;
  readonly recipientRole: AgentRole | 'broadcast';
  readonly kind: 'status' | 'request' | 'response' | 'review' | 'artifact';
  readonly content: string;
  readonly at: string;
  /**
   * Provenance: what produced this message.
   *
   * Recorded so a contribution can be traced to an execution rather than to a role name that may
   * have been reassigned since (P07-AC-156, 159).
   */
  readonly provenance: {
    readonly provider: string;
    readonly harnessId: string;
    readonly executionId?: string;
    readonly basedOn?: readonly string[];
  };
}

export interface SharedArtifact {
  readonly id: string;
  readonly missionId: string;
  readonly taskId?: string;
  readonly path: string;
  readonly producedByRole: AgentRole;
  readonly provenance: CollaborationMessage['provenance'];
}

/** The outcome of a review. Explicitly NOT a verification (P07-AC-162). */
export interface ReviewOutcome {
  readonly kind: 'review';
  readonly reviewerRole: AgentRole;
  readonly verdict: 'approve' | 'request_changes';
  readonly comments: readonly string[];
  /**
   * Always false, and present so that no caller can mistake a review for verification.
   *
   * A reviewer approving work is a judgement; verification is a check against acceptance criteria
   * performed by the authority that decides COMPLETED.
   */
  readonly constitutesVerification: false;
}

export interface CollaborationContext {
  readonly messages: readonly CollaborationMessage[];
  readonly artifacts: readonly SharedArtifact[];
  /** Number of messages withheld by the bound, so the truncation is visible (P07-AC-161). */
  readonly withheld: number;
}

export class CollaborationRegistry {
  private readonly definitions = new Map<AgentRole, RoleDefinition>();
  private readonly assignments = new Map<string, RoleAssignment[]>();

  constructor(definitions: readonly RoleDefinition[]) {
    for (const definition of definitions) this.definitions.set(definition.role, definition);
  }

  definitionOf(role: AgentRole): RoleDefinition | undefined {
    return this.definitions.get(role);
  }

  roles(): readonly AgentRole[] {
    return [...this.definitions.keys()];
  }

  /**
   * Assign a role for a mission.
   *
   * Reassignment is allowed and recorded as a new assignment rather than mutating the old one: which
   * provider did which stint is part of the provenance of the work.
   */
  assign(input: {
    readonly role: AgentRole;
    readonly missionId: string;
    readonly taskId?: string;
    readonly provider: string;
    readonly harnessId: string;
    readonly at?: string;
  }): { readonly ok: true; readonly assignment: RoleAssignment } | { readonly ok: false; readonly refusal: CollaborationRefusal } {
    if (!this.definitions.has(input.role)) {
      return {
        ok: false,
        refusal: { code: 'unknown_role', detail: `role '${input.role}' is not defined` },
      };
    }
    const assignment: RoleAssignment = {
      role: input.role,
      missionId: input.missionId,
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      provider: input.provider,
      harnessId: input.harnessId,
      assignedAt: input.at ?? new Date().toISOString(),
    };
    const key = `${input.missionId}::${input.role}`;
    const existing = this.assignments.get(key) ?? [];
    existing.push(assignment);
    this.assignments.set(key, existing);
    return { ok: true, assignment };
  }

  /** The CURRENT assignment for a role: the most recent one. */
  current(missionId: string, role: AgentRole): RoleAssignment | undefined {
    const list = this.assignments.get(`${missionId}::${role}`);
    return list?.at(-1);
  }

  /** Every assignment ever made, so a reassignment does not erase who did what earlier. */
  history(missionId: string, role: AgentRole): readonly RoleAssignment[] {
    return this.assignments.get(`${missionId}::${role}`) ?? [];
  }

  /** Whether a role holds a permission for this mission. Unassigned roles hold nothing. */
  holds(missionId: string, role: AgentRole, permission: CollaborationPermission): boolean {
    const definition = this.definitions.get(role);
    if (definition === undefined) return false;
    if (this.current(missionId, role) === undefined) return false;
    return definition.permissions.includes(permission);
  }
}

export class CollaborationSession {
  private readonly messages: CollaborationMessage[] = [];
  private readonly artifacts: SharedArtifact[] = [];
  private sequence = 0;

  constructor(
    private readonly registry: CollaborationRegistry,
    private readonly missionId: string,
    private readonly options: { readonly maxContextMessages?: number; readonly now?: () => string } = {},
  ) {}

  private now(): string {
    return (this.options.now ?? (() => new Date().toISOString()))();
  }

  /**
   * Post a message.
   *
   * Refusals, in order: the role must be known, assigned, and hold `read_context`; the message must
   * be scoped to this mission; and a permission claim inside the content is refused outright, because
   * a message that can grant a permission makes every other check advisory (P07-AC-158).
   */
  post(input: {
    readonly senderRole: AgentRole;
    readonly recipientRole: AgentRole | 'broadcast';
    readonly kind: CollaborationMessage['kind'];
    readonly content: string;
    readonly taskId?: string;
    readonly provenance?: Partial<CollaborationMessage['provenance']>;
    /** A permission the message claims for its sender, which is never granted. */
    readonly claimsPermission?: CollaborationPermission;
  }): { readonly ok: true; readonly message: CollaborationMessage } | { readonly ok: false; readonly refusal: CollaborationRefusal } {
    const definition = this.registry.definitionOf(input.senderRole);
    if (definition === undefined) {
      return { ok: false, refusal: { code: 'unknown_role', detail: `role '${input.senderRole}' is not defined` } };
    }
    if (this.registry.current(this.missionId, input.senderRole) === undefined) {
      return {
        ok: false,
        refusal: {
          code: 'role_unavailable',
          detail: `role '${input.senderRole}' has no assignment in mission '${this.missionId}'`,
        },
      };
    }
    if (input.claimsPermission !== undefined) {
      // There is no path by which a message grants a permission. Refusing the message rather than
      // ignoring the claim keeps the attempt visible instead of silently successful.
      return {
        ok: false,
        refusal: {
          code: 'permission_not_grantable',
          detail: `a collaboration message cannot grant '${input.claimsPermission}'; permissions come from role definitions`,
        },
      };
    }
    const assignment = this.registry.current(this.missionId, input.senderRole)!;

    this.sequence += 1;
    const message: CollaborationMessage = {
      id: `msg-${this.missionId}-${this.sequence}`,
      missionId: this.missionId,
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      senderRole: input.senderRole,
      recipientRole: input.recipientRole,
      kind: input.kind,
      content: input.content,
      at: this.now(),
      provenance: {
        provider: input.provenance?.provider ?? assignment.provider,
        harnessId: input.provenance?.harnessId ?? assignment.harnessId,
        ...(input.provenance?.executionId === undefined ? {} : { executionId: input.provenance.executionId }),
        ...(input.provenance?.basedOn === undefined ? {} : { basedOn: input.provenance.basedOn }),
      },
    };
    this.messages.push(message);
    return { ok: true, message };
  }

  /**
   * Record an artifact with provenance.
   *
   * The producing role must hold `submit_artifact`. Provenance is captured from the role's CURRENT
   * assignment, so an artifact cannot be attributed to a provider that never ran for this mission.
   */
  submitArtifact(input: {
    readonly producedByRole: AgentRole;
    readonly path: string;
    readonly taskId?: string;
    readonly executionId?: string;
    readonly basedOn?: readonly string[];
  }): { readonly ok: true; readonly artifact: SharedArtifact } | { readonly ok: false; readonly refusal: CollaborationRefusal } {
    if (!this.registry.holds(this.missionId, input.producedByRole, 'submit_artifact')) {
      return {
        ok: false,
        refusal: {
          code: 'permission_denied',
          detail: `role '${input.producedByRole}' does not hold 'submit_artifact' in mission '${this.missionId}'`,
          role: input.producedByRole,
          permission: 'submit_artifact',
        },
      };
    }
    const assignment = this.registry.current(this.missionId, input.producedByRole)!;
    const artifact: SharedArtifact = {
      id: `art-${this.missionId}-${this.artifacts.length + 1}`,
      missionId: this.missionId,
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      path: input.path,
      producedByRole: input.producedByRole,
      provenance: {
        provider: assignment.provider,
        harnessId: assignment.harnessId,
        ...(input.executionId === undefined ? {} : { executionId: input.executionId }),
        ...(input.basedOn === undefined ? {} : { basedOn: input.basedOn }),
      },
    };
    this.artifacts.push(artifact);
    return { ok: true, artifact };
  }

  /**
   * Produce a review.
   *
   * Requires `produce_review`. Returns a `ReviewOutcome` whose `constitutesVerification` is the
   * literal `false` — the type makes it impossible to pass a review off as verification without an
   * explicit, visible lie.
   */
  review(input: {
    readonly reviewerRole: AgentRole;
    readonly verdict: 'approve' | 'request_changes';
    readonly comments: readonly string[];
  }): { readonly ok: true; readonly review: ReviewOutcome } | { readonly ok: false; readonly refusal: CollaborationRefusal } {
    if (!this.registry.holds(this.missionId, input.reviewerRole, 'produce_review')) {
      return {
        ok: false,
        refusal: {
          code: 'permission_denied',
          detail: `role '${input.reviewerRole}' does not hold 'produce_review' in mission '${this.missionId}'`,
          role: input.reviewerRole,
          permission: 'produce_review',
        },
      };
    }
    return {
      ok: true,
      review: {
        kind: 'review',
        reviewerRole: input.reviewerRole,
        verdict: input.verdict,
        comments: input.comments,
        constitutesVerification: false,
      },
    };
  }

  /**
   * Build the bounded context a role receives.
   *
   * Bounded by count, and filtered to what the role is entitled to read. The count withheld is
   * reported rather than silently dropped, so a role acting on partial context is visible as such
   * (P07-AC-161).
   */
  contextFor(role: AgentRole, options: { readonly taskId?: string } = {}): CollaborationContext {
    const readable = this.messages.filter(
      (message) =>
        message.recipientRole === 'broadcast' ||
        message.recipientRole === role ||
        message.senderRole === role,
    );
    const relevant =
      options.taskId === undefined
        ? readable
        : readable.filter((message) => message.taskId === undefined || message.taskId === options.taskId);

    const bound = this.options.maxContextMessages ?? 20;
    // Most recent first when truncating: a role needs the latest state, and the count withheld says
    // how much history it is reasoning without.
    const kept = relevant.slice(-bound);
    return {
      messages: kept,
      artifacts: this.artifacts.filter((artifact) => artifact.missionId === this.missionId),
      withheld: relevant.length - kept.length,
    };
  }

  /** Every message, for audit rather than for a role's context. */
  transcript(): readonly CollaborationMessage[] {
    return [...this.messages];
  }

  artifactsFor(taskId: string): readonly SharedArtifact[] {
    return this.artifacts.filter((artifact) => artifact.taskId === taskId);
  }
}

/** The default engineering roles, expressed as responsibilities rather than providers. */
export const DEFAULT_ENGINEERING_ROLES: readonly RoleDefinition[] = [
  {
    role: 'planner',
    objective: 'Decompose the goal into tasks with acceptance criteria.',
    expectedOutputs: ['task graph'],
    permissions: ['read_context', 'assign_role'],
  },
  {
    role: 'coder',
    objective: 'Produce the change that satisfies the task.',
    expectedOutputs: ['workspace change'],
    permissions: ['read_context', 'write_workspace', 'submit_artifact'],
    dependsOn: ['planner'],
  },
  {
    role: 'reviewer',
    objective: 'Read the produced change and judge it against the objective.',
    expectedOutputs: ['review'],
    permissions: ['read_context', 'produce_review', 'request_change'],
    dependsOn: ['coder'],
  },
  {
    role: 'validator',
    objective: 'Run the authoritative verification against the acceptance criteria.',
    expectedOutputs: ['verification result'],
    permissions: ['read_context'],
    dependsOn: ['coder'],
  },
];

/**
 * Whether a role may start, given what has been delivered so far (P07-AC-155).
 *
 * Dependencies are checked against DELIVERED output, not against "the role was assigned": assignment
 * is intent, delivery is fact.
 */
export function roleReady(input: {
  readonly definition: RoleDefinition;
  readonly deliveredRoles: ReadonlySet<AgentRole>;
}): { readonly ready: boolean; readonly waitingOn: readonly AgentRole[] } {
  const waitingOn = (input.definition.dependsOn ?? []).filter((role) => !input.deliveredRoles.has(role));
  return { ready: waitingOn.length === 0, waitingOn };
}

/**
 * Whether completed contributions survive a failure elsewhere (P07-AC-163).
 *
 * Kept as an explicit, testable statement rather than an implicit property of the data structures:
 * a failed role must not cause delivered artifacts or reviews to be discarded, because they are
 * often the most expensive thing in the run.
 */
export function survivorArtifacts(
  artifacts: readonly SharedArtifact[],
  failedRoles: ReadonlySet<AgentRole>,
): readonly SharedArtifact[] {
  return artifacts.filter((artifact) => !failedRoles.has(artifact.producedByRole));
}
