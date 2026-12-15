import { describe, expect, it } from 'vitest';
import {
  decideDirectExecution,
  directTaskInput,
  acceptanceCriteriaForDirectTask,
  type DirectExecutionInput,
} from './DirectExecution.js';

/**
 * EAM-P03 CP-11 §P.3 — deterministic direct execution.
 *
 * The counterfactual: at b1d97a3 every one of these inputs produced AWAITING_PLANNING and
 * executed nothing, because the only path to execution needed an intelligence provider.
 */
const input = (over: Partial<DirectExecutionInput> = {}): DirectExecutionInput => ({
  goal: 'add a health check endpoint',
  existingTaskCount: 0,
  planningIntent: 'unspecified',
  plannerAvailable: false,
  harnessAvailable: true,
  ...over,
});

describe('EAM-P03 CP-11: direct execution decision', () => {
  it('a goal with no planner becomes a single executable task', () => {
    const decision = decideDirectExecution(input());
    expect(decision.create).toBe(true);
    expect(decision.reason).toBe('no_planner_configured');
  });

  it('an explicit direct request creates a task even when a planner exists', () => {
    const decision = decideDirectExecution(input({ planningIntent: 'direct', plannerAvailable: true }));
    expect(decision.create).toBe(true);
    expect(decision.reason).toBe('requested');
  });

  it('an explicitly planned mission is NOT silently turned into a single task', () => {
    const decision = decideDirectExecution(input({ planningIntent: 'explicit' }));
    expect(decision.create).toBe(false);
    expect(decision.reason).toBe('planning_explicitly_requested');
    expect(decision.message).toMatch(/intelligence provider/i);
  });

  it('a mission that already has tasks never gets an extra direct task', () => {
    const decision = decideDirectExecution(input({ existingTaskCount: 3 }));
    expect(decision.create).toBe(false);
    expect(decision.reason).toBe('mission_already_has_tasks');
  });

  it('an empty goal is refused', () => {
    expect(decideDirectExecution(input({ goal: '   ' })).reason).toBe('goal_invalid');
  });

  it('with no harness, the task is still created and the reason is actionable', () => {
    const decision = decideDirectExecution(input({ harnessAvailable: false }));
    expect(decision.create).toBe(true);
    // The message must tell the user what to do, not just that nothing is available.
    expect(decision.message).toMatch(/install, enable or authenticate/i);
  });

  it('when a planner exists and nothing was requested, the planner is left to plan', () => {
    const decision = decideDirectExecution(input({ plannerAvailable: true }));
    expect(decision.create).toBe(false);
  });
});

describe('EAM-P03 CP-11: direct task shape', () => {
  it('carries the acceptance criteria the caller supplied', () => {
    const task = directTaskInput('fix the failing test', ['file_exists:out.txt']);
    expect(task.acceptanceCriteria).toEqual(['file_exists:out.txt']);
  });

  it('criteria are passed through as the verifier understands them', () => {
    const criteria = acceptanceCriteriaForDirectTask(['file_exists:out.txt', 'command_succeeds:true']);
    expect(criteria).toEqual(['file_exists:out.txt', 'command_succeeds:true']);
  });

  it('never invents an unevaluable criterion such as the old process_exit_success', () => {
    // The first implementation emitted process_exit_success / workspace_modified, which the
    // verifier reports as inconclusive, making the task permanently uncompletable.
    expect(acceptanceCriteriaForDirectTask([])).toEqual([]);
    expect(acceptanceCriteriaForDirectTask(['  ', ''])).toEqual([]);
  });

  it('requires a non-interactive capability so a TUI-only harness is not chosen', () => {
    expect(directTaskInput('x').requiredCapabilities).toContain('nonInteractiveExecution');
  });

  it('truncates a very long title but keeps the full description', () => {
    const goal = 'a'.repeat(300);
    const task = directTaskInput(goal);
    expect(task.title.length).toBeLessThanOrEqual(80);
    expect(task.description).toHaveLength(300);
  });
});
