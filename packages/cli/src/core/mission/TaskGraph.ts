import { randomUUID } from 'crypto';
import {
  TaskNodeSchema,
  type MissionEvent,
  type TaskNode,
  type TaskState,
  type TaskPriority,
} from './types.js';

const TERMINAL: ReadonlySet<TaskState> = new Set(['COMPLETED', 'SKIPPED', 'CANCELLED']);
const FAILED: ReadonlySet<TaskState> = new Set(['FAILED', 'RECOVERABLE', 'BLOCKED', 'ESCALATED']);

const TRANSITIONS: Record<TaskState, readonly TaskState[]> = {
  PENDING: ['READY', 'BLOCKED', 'SKIPPED', 'CANCELLED'],
  READY: ['CLAIMED', 'BLOCKED', 'SKIPPED', 'CANCELLED'],
  CLAIMED: ['RUNNING', 'READY', 'RECOVERABLE', 'BLOCKED', 'CANCELLED'],
  RUNNING: ['CHECKPOINTED', 'VALIDATING', 'FAILED', 'RECOVERABLE', 'BLOCKED', 'ESCALATED', 'CANCELLED'],
  CHECKPOINTED: ['READY', 'RUNNING', 'VALIDATING', 'FAILED', 'RECOVERABLE', 'BLOCKED', 'CANCELLED'],
  VALIDATING: ['COMPLETED', 'FAILED', 'RECOVERABLE', 'BLOCKED', 'ESCALATED'],
  COMPLETED: [],
  SKIPPED: [],
  FAILED: ['READY', 'RECOVERABLE', 'CANCELLED'],
  RECOVERABLE: ['READY', 'CLAIMED', 'CANCELLED', 'ESCALATED'],
  BLOCKED: ['READY', 'CANCELLED'],
  ESCALATED: ['READY', 'CANCELLED'],
  CANCELLED: [],
};

export class TaskGraph {
  /**
   * Highest graph revision present. New tasks are stamped with it (P07-AC-058).
   *
   * Derived from the graph rather than supplied by the caller: a caller that had to remember to bump
   * it would eventually forget, and a stale scheduling decision would then go unrecognised
   * (P07-AC-059).
   */
  currentRevision = 0;

  constructor(private readonly tasks: TaskNode[] = []) {
    for (const task of tasks) TaskNodeSchema.parse(task);
    this.assertAcyclic();
    this.currentRevision = tasks.reduce(
      (highest, task) => Math.max(highest, task.graphRevision ?? 0),
      0,
    );
  }

  /** The revision a scheduling decision is valid for. */
  revisionOf(): number {
    return this.currentRevision;
  }

  all(): TaskNode[] {
    return [...this.tasks];
  }

  get(id: string): TaskNode | undefined {
    return this.tasks.find((task) => task.id === id);
  }

  add(input: {
    missionId: string;
    title: string;
    description: string;
    dependencies?: string[];
    dependencyPolicy?: 'all_succeeded' | 'all_settled';
    parentTaskId?: string;
    priority?: TaskPriority;
    requiredCapabilities?: string[];
    acceptanceCriteria?: string[];
    inputs?: Record<string, unknown>;
    maxAttempts?: number;
    id?: string;
    idempotencyKey?: string;
  }): TaskNode {
    const now = new Date().toISOString();
    const id = input.id ?? `task_${randomUUID()}`;
    const task: TaskNode = {
      id,
      missionId: input.missionId,
      parentTaskId: input.parentTaskId,
      title: input.title,
      description: input.description,
      state: 'PENDING',
      priority: input.priority ?? 'MEDIUM',
      dependencies: [...new Set(input.dependencies ?? [])],
      ...(input.dependencyPolicy === undefined ? {} : { dependencyPolicy: input.dependencyPolicy }),
      requiredCapabilities: [...new Set(input.requiredCapabilities ?? [])],
      acceptanceCriteria: [...input.acceptanceCriteria ?? []],
      inputs: input.inputs ?? {},
      outputs: {},
      artifacts: [],
      evidenceIds: [],
      attempt: 0,
      maxAttempts: input.maxAttempts ?? 3,
      idempotencyKey: input.idempotencyKey ?? `${input.missionId}:${id}`,
      graphRevision: this.currentRevision,
      createdAt: now,
      updatedAt: now,
    };

    if (this.get(id)) throw new Error(`Task already exists: ${id}`);
    for (const dependency of task.dependencies) {
      if (!this.get(dependency)) throw new Error(`Unknown task dependency: ${dependency}`);
    }

    this.tasks.push(task);
    try {
      this.assertAcyclic();
    } catch (error) {
      this.tasks.pop();
      throw error;
    }
    this.refreshReadiness();
    return task;
  }

  /**
   * Insert many tasks, paying each validation ONCE instead of once per insert.
   *
   * ## Why this exists
   *
   * `add()` runs `assertAcyclic()` and `refreshReadiness()` on every insertion. That is correct for a
   * single insert and quadratic for a batch: building 1000 tasks performed 1000 acyclicity walks over a
   * growing graph. A standalone benchmark (MD-012 K) measured 100 -> 1000 tasks at 303x.
   *
   * ## What is NOT skipped
   *
   * Duplicate ids and unknown dependencies are still checked per task (cheap, local). The acyclicity
   * check and the readiness refresh are the expensive whole-graph passes, and they run ONCE over the
   * final graph — which is strictly stronger than the incremental version, because an intermediate state
   * cannot mask a cycle that the complete graph contains.
   *
   * On failure the graph is restored exactly: every task added by this call is removed, so a rejected
   * batch leaves nothing behind.
   */
  addMany(inputs: ReadonlyArray<Parameters<TaskGraph['add']>[0]>): TaskNode[] {
    const startLength = this.tasks.length;
    const byId = new Map(this.tasks.map((task) => [task.id, task]));
    const created: TaskNode[] = [];
    const now = new Date().toISOString();

    try {
      for (const input of inputs) {
        const id = input.id ?? `task_${randomUUID()}`;
        if (byId.has(id)) throw new Error(`Task already exists: ${id}`);
        const task: TaskNode = {
          id,
          missionId: input.missionId,
          parentTaskId: input.parentTaskId,
          title: input.title,
          description: input.description,
          state: 'PENDING',
          priority: input.priority ?? 'MEDIUM',
          dependencies: [...new Set(input.dependencies ?? [])],
          ...(input.dependencyPolicy === undefined ? {} : { dependencyPolicy: input.dependencyPolicy }),
          requiredCapabilities: [...new Set(input.requiredCapabilities ?? [])],
          acceptanceCriteria: [...input.acceptanceCriteria ?? []],
          inputs: input.inputs ?? {},
          outputs: {},
          artifacts: [],
          evidenceIds: [],
          attempt: 0,
          maxAttempts: input.maxAttempts ?? 3,
          idempotencyKey: input.idempotencyKey ?? `${input.missionId}:${id}`,
          graphRevision: this.currentRevision,
          createdAt: now,
          updatedAt: now,
        };
        for (const dependency of task.dependencies) {
          if (!byId.has(dependency)) throw new Error(`Unknown task dependency: ${dependency}`);
        }
        this.tasks.push(task);
        byId.set(id, task);
        created.push(task);
      }

      // ONE whole-graph pass over the complete result.
      this.assertAcyclic();
      this.refreshReadiness();
      return created;
    } catch (error) {
      // Restore exactly: a rejected batch must leave the graph as it was found.
      this.tasks.length = startLength;
      throw error;
    }
  }

  transition(id: string, to: TaskState): TaskNode {
    const task = this.require(id);
    const allowed = TRANSITIONS[task.state];
    if (!allowed.includes(to)) {
      throw new Error(`Cannot transition task ${id} from ${task.state} to ${to}`);
    }
    task.state = to;
    task.updatedAt = new Date().toISOString();
    if (to === 'RUNNING' && !task.startedAt) task.startedAt = task.updatedAt;
    if (to === 'COMPLETED') task.completedAt = task.updatedAt;
    this.refreshReadiness();
    return task;
  }

  setOwner(id: string, owner: string): TaskNode {
    const task = this.require(id);
    if (!['READY', 'CLAIMED', 'RECOVERABLE'].includes(task.state)) {
      throw new Error(`Task ${id} cannot be claimed from state ${task.state}`);
    }
    if (task.attempt >= task.maxAttempts) {
      throw new Error(`Task ${id} has exhausted its attempt budget (${task.attempt}/${task.maxAttempts})`);
    }
    task.owner = owner;
    task.attempt += 1;
    task.updatedAt = new Date().toISOString();
    return task;
  }

  releaseOwner(id: string): TaskNode {
    const task = this.require(id);
    task.owner = undefined;
    task.leaseId = undefined;
    task.leaseExpiresAt = undefined;
    task.updatedAt = new Date().toISOString();
    return task;
  }

  update(id: string, updates: Partial<Pick<TaskNode, 'outputs' | 'artifacts' | 'evidenceIds' | 'error' | 'inputs'>>): TaskNode {
    const task = this.require(id);
    Object.assign(task, updates);
    task.updatedAt = new Date().toISOString();
    return task;
  }

  /**
   * Tasks currently ready to run, in a DETERMINISTIC order.
   *
   * Sorted by priority then id. The previous version returned storage order, so which tasks were
   * admitted when a concurrency limit applied depended on insertion order — the same graph could
   * schedule differently between runs, and a limit would silently favour whichever task was declared
   * first rather than the most important one (P07-AC-055, CP-06 admission determinism).
   */
  ready(): TaskNode[] {
    this.refreshReadiness();
    const priorityRank: Record<TaskPriority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return this.tasks
      .filter((t) => t.state === 'READY')
      .sort(
        (a, b) =>
          priorityRank[a.priority] - priorityRank[b.priority] || a.id.localeCompare(b.id),
      );
  }

  isDependencySatisfied(task: TaskNode): boolean {
    // Conditional route SKIPPED is settled. Join nodes may explicitly opt into all_settled so a failed
    // predecessor is observed as data instead of poisoning the join's readiness.
    const settled = task.dependencyPolicy === 'all_settled'
      ? ['COMPLETED', 'SKIPPED', 'FAILED', 'BLOCKED', 'ESCALATED', 'CANCELLED']
      : ['COMPLETED', 'SKIPPED'];
    return task.dependencies.every((id) => settled.includes(this.get(id)?.state ?? ''));
  }

  hasFailedDependency(task: TaskNode): boolean {
    if (task.dependencyPolicy === 'all_settled') return false;
    return task.dependencies.some((id) => FAILED.has(this.get(id)?.state as TaskState));
  }

  /**
   * Recompute readiness from dependency state.
   *
   * ## Defect fixed here (P07-D-15, P1)
   *
   * The failed-dependency branch only acted when `task.state !== 'BLOCKED'`, and the satisfied
   * branch only promoted from `PENDING`/`BLOCKED`. A task already in `READY` therefore matched
   * NEITHER branch when a prerequisite later failed: it stayed `READY`, `ready()` returned it, and
   * the scheduler dispatched it — **a failed prerequisite silently unblocked its dependent**, which
   * P07-AC-054 forbids outright.
   *
   * The corrected rule is a function of dependency state alone, so it is deterministic and cannot
   * depend on the order tasks happen to be stored in:
   *
   *   any prerequisite failed      → BLOCKED   (from any non-terminal, non-running state)
   *   all prerequisites COMPLETED  → READY     (from PENDING/BLOCKED)
   *   otherwise                    → left alone (waiting, or already executing)
   *
   * `CLAIMED`/`RUNNING`/`VALIDATING` are never rewritten here: an attempt in flight is not
   * un-scheduled by a graph recomputation. Its dependency failure is caught at validation.
   */
  refreshReadiness(): void {
    for (const task of this.tasks) {
      if (TERMINAL.has(task.state)) continue;

      if (this.hasFailedDependency(task)) {
        // Executing states are left to the running attempt; everything else is blocked.
        if (['PENDING', 'READY', 'BLOCKED', 'RECOVERABLE'].includes(task.state)) {
          task.state = 'BLOCKED';
          task.blockedBy = this.failedDependencies(task);
          task.updatedAt = new Date().toISOString();
        }
        continue;
      }

      if (!this.isDependencySatisfied(task)) continue;

      // PENDING with satisfied dependencies is ready work. Straightforward.
      if (task.state === 'PENDING') {
        task.state = 'READY';
        task.blockedBy = undefined;
        task.updatedAt = new Date().toISOString();
        continue;
      }

      // BLOCKED is OVERLOADED, and promoting it unconditionally is a hazard (P07-D-16).
      //
      // It means both "waiting on a dependency" and "stopped for a reason that is not a dependency":
      // failed verification, an exhausted resource, an escalated decision. The old code promoted any
      // BLOCKED task whose dependencies happened to be satisfied, which silently re-ran work whose
      // verification had already been judged inconclusive - over and over, with no operator involved.
      //
      // `blockedBy` distinguishes the two. A dependency block records its cause; anything else does
      // not. Only a task that was blocked BY ITS DEPENDENCIES is re-queued by dependency satisfaction.
      if (task.state === 'BLOCKED') {
        if (task.blockedBy === undefined) continue; // blocked for a non-dependency reason: leave it
        task.state = 'READY';
        task.blockedBy = undefined;
        task.updatedAt = new Date().toISOString();
      }
    }
  }

  /**
   * The specific dependencies that failed, so a block can state WHY.
   *
   * `P07-AC-053` requires execution completion to be distinguished from verified dependency
   * satisfaction: a dependency in `RECOVERABLE` or `ESCALATED` did not complete, and saying so is
   * different from saying it failed outright.
   */
  failedDependencies(task: TaskNode): string[] {
    return task.dependencies
      .filter((id) => {
        const dependency = this.get(id);
        return dependency === undefined || FAILED.has(dependency.state as TaskState);
      })
      .sort();
  }

  topologicalOrder(): string[] {
    this.assertAcyclic();
    const indegree = new Map(this.tasks.map((t) => [t.id, 0]));
    const outgoing = new Map<string, string[]>();
    for (const task of this.tasks) {
      outgoing.set(task.id, []);
      for (const dep of task.dependencies) {
        indegree.set(task.id, (indegree.get(task.id) ?? 0) + 1);
        outgoing.get(dep)?.push(task.id);
      }
    }
    const queue = [...this.tasks.filter((t) => indegree.get(t.id) === 0).map((t) => t.id)];
    const result: string[] = [];
    while (queue.length) {
      const id = queue.shift()!;
      result.push(id);
      for (const next of outgoing.get(id) ?? []) {
        const nextDegree = (indegree.get(next) ?? 0) - 1;
        indegree.set(next, nextDegree);
        if (nextDegree === 0) queue.push(next);
      }
    }
    return result;
  }

  private require(id: string): TaskNode {
    const task = this.get(id);
    if (!task) throw new Error(`Task not found: ${id}`);
    return task;
  }

  private assertAcyclic(): void {
    const visiting = new Set<string>();
    const visited = new Set<string>();
    /**
     * EAM-P07 MD-012 Workstream K — a Map, not `this.get()`.
     *
     * `get()` is a linear `find`, so the walk below was O(N) per node and O(N x depth) overall. Called
     * once per INSERT by `add()`, that made building an N-task graph quadratic — and a standalone
     * benchmark measured it: 100 -> 1000 tasks grew 303x for 10x the work. The same build was reported as
     * "3.6x, linear" in CP-21 because that measurement mixed persistence cost with graph cost and never
     * exercised a batch large enough to expose it.
     */
    const byId = new Map(this.tasks.map((task) => [task.id, task]));
    const visit = (id: string): void => {
      if (visiting.has(id)) throw new Error(`Task dependency cycle detected at ${id}`);
      if (visited.has(id)) return;
      visiting.add(id);
      const task = byId.get(id);
      if (!task) throw new Error(`Unknown dependency: ${id}`);
      for (const dep of task.dependencies) visit(dep);
      visiting.delete(id);
      visited.add(id);
    };
    for (const task of this.tasks) visit(task.id);
  }
}

export { randomUUID };
