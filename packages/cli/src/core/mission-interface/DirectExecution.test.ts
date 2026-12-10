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
  it('carries acceptance criteria so verification still has something to check', () => {
    const task = directTaskInput('fix the failing test');
    expect(task.acceptanceCriteria.length).toBeGreaterThan(0);
    expect(task.acceptanceCriteria).toContain('workspace_modified');
    expect(task.acceptanceCriteria).toContain('process_exit_success');
  });

  it('does not accept a bare exit code as evidence of completion', () => {
    const criteria = acceptanceCriteriaForDirectTask('do the thing');
    // process_exit_success alone would let a harness that did nothing succeed.
    expect(criteria).toContain('workspace_modified');
    expect(criteria.length).toBeGreaterThan(1);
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
