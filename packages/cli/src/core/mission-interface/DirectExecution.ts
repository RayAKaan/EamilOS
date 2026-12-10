import type { TaskNode } from '../mission/types.js';

/**
 * EAM-P03 CP-11 §P.3 — the deterministic direct-execution path.
 *
 * Phase 02 closed with `eamilos run --mission "<goal>"` returning AWAITING_PLANNING for
 * every goal, because a goal alone produced no task graph and planning required an
 * intelligence provider (Jev/Laya). A user with a valid objective and an installed harness
 * could not get anything executed.
 *
 * §P.3 requires a deterministic single-task path that does not depend on an intelligence
 * provider. This is it — and it is deliberately narrow:
 *
 *   - It runs when the caller explicitly asks for direct execution (`--direct`), or does
 *     not ask for planning.
 *   - It NEVER runs on a mission that already has tasks (§P.5: do not silently transform
 *     every mission into a single task).
 *   - It NEVER runs when the caller explicitly requested planning (§P.5, §U.131).
 *   - The task it creates carries an acceptance criterion derived from the objective, so
 *     the Phase 02 verification authority still has something to verify. Creating a task
 *     with no acceptance criteria would let it complete on a harness's say-so, which is
 *     exactly what DEF-202 taught us not to do.
 *
 * What this is NOT: a planner. It does not decompose anything. Decomposition is Phase 03's
 * explicitly out-of-scope work; a goal that genuinely needs planning still gets
 * AWAITING_PLANNING and an actionable message.
 */

export type PlanningIntent = 'explicit' | 'unspecified' | 'direct';

export interface DirectExecutionDecision {
  /** True when a single task should be created. */
  create: boolean;
  /** Why, in terms the user can act on. */
  reason:
    | 'requested'
    | 'no_planner_configured'
    | 'mission_already_has_tasks'
    | 'planning_explicitly_requested'
    | 'goal_invalid';
  message: string;
}

export interface DirectExecutionInput {
  goal: string;
  /** The mission's current task count. */
  existingTaskCount: number;
  /** Whether the caller explicitly asked for planning. */
  planningIntent: PlanningIntent;
  /** Whether an intelligence provider/planner is available. */
  plannerAvailable: boolean;
  /** Whether at least one harness is eligible to run work. */
  harnessAvailable: boolean;
}

/**
 * Decide whether to create the single deterministic task.
 *
 * Order matters: an invalid goal fails first, then an existing graph wins over everything
 * (never add a task to a mission that was already planned), then explicit planning wins.
 */
export function decideDirectExecution(input: DirectExecutionInput): DirectExecutionDecision {
  if (!input.goal?.trim()) {
    return {
      create: false,
      reason: 'goal_invalid',
      message: 'The objective is empty. Provide a goal describing the work to perform.',
    };
  }

  if (input.existingTaskCount > 0) {
    return {
      create: false,
      reason: 'mission_already_has_tasks',
      message:
        `This mission already has ${input.existingTaskCount} task(s). ` +
        'Direct execution only applies to a mission with no plan; add work through the planner or mission commands.',
    };
  }

  if (input.planningIntent === 'explicit') {
    return {
      create: false,
      reason: 'planning_explicitly_requested',
      message:
        'Planning was explicitly requested. Configure an intelligence provider to decompose this goal, ' +
        'or re-run with direct execution to submit it as a single task.',
    };
  }

  if (!input.harnessAvailable) {
    // The task is still created: the failure is a resource condition with an actionable
    // message (§P.3 step 4, §J.6), not a reason to refuse the objective.
    return {
      create: true,
      reason: 'no_planner_configured',
      message:
        'No intelligence provider is configured, so the objective will run as a single task. ' +
        'No eligible harness is currently available — install, enable or authenticate one before work can start.',
    };
  }

  if (input.planningIntent === 'direct' || !input.plannerAvailable) {
    return {
      create: true,
      reason: input.planningIntent === 'direct' ? 'requested' : 'no_planner_configured',
      message:
        input.planningIntent === 'direct'
          ? 'Submitting the objective as a single directly-executable task.'
          : 'No intelligence provider is configured, so the objective will run as a single task.',
    };
  }

  // A planner is available and the caller did not choose: let the planner plan.
  return {
    create: false,
    reason: 'planning_explicitly_requested',
    message: 'A planner is available and direct execution was not requested.',
  };
}

/**
 * The acceptance criteria for a directly-created task.
 *
 * A first attempt at this returned `process_exit_success`, `workspace_modified` and a
 * free-text objective marker. The Phase 03 demonstration proved that was useless: the
 * verification authority understands `<check>:<argument>` (file_exists, file_contains,
 * command_succeeds, …) and returned `inconclusive` for all three. A direct task would then
 * have been permanently unverifiable — created, executed, and never completable.
 *
 * The honest resolution: EamilOS cannot invent acceptance criteria for an arbitrary goal
 * without pretending to understand its semantics. So the caller supplies them with
 * `--accept`, and when none are supplied the task runs but its validation is inconclusive,
 * which MD-002 defines as a non-success outcome. That is a truthful dead end with an
 * obvious exit, rather than a silent one.
 */
export function acceptanceCriteriaForDirectTask(supplied: readonly string[] = []): string[] {
  return supplied.map((criterion) => criterion.trim()).filter(Boolean);
}

/** Build the single task for a direct execution (§P.3 steps 3–5). */
export function directTaskInput(goal: string, suppliedCriteria: readonly string[] = []): {
  title: string;
  description: string;
  acceptanceCriteria: string[];
  requiredCapabilities: string[];
} {
  const trimmed = goal.trim();
  const title = trimmed.length > 80 ? `${trimmed.slice(0, 77)}...` : trimmed;
  return {
    title,
    description: trimmed,
    acceptanceCriteria: acceptanceCriteriaForDirectTask(suppliedCriteria),
    requiredCapabilities: ['nonInteractiveExecution'],
  };
}

/**
 * Guidance returned when a direct task was created without acceptance criteria.
 * §U.133 — a missing eligible harness produces an actionable status; so does a missing
 * verification criterion.
 */
export const NO_CRITERIA_GUIDANCE =
  'This objective has no acceptance criteria, so its result cannot be independently verified and ' +
  'will be reported as inconclusive rather than complete. Supply criteria with --accept, for example ' +
  '--accept file_exists:out.txt or --accept "command_succeeds:npm test".';

/** Convenience for callers that only need the task count check. */
export function shouldCreateDirectTask(
  tasks: readonly Pick<TaskNode, 'id'>[],
  goal: string,
  planningIntent: PlanningIntent,
  plannerAvailable: boolean,
  harnessAvailable: boolean,
): DirectExecutionDecision {
  return decideDirectExecution({
    goal,
    existingTaskCount: tasks.length,
    planningIntent,
    plannerAvailable,
    harnessAvailable,
  });
}
