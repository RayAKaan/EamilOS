import { randomUUID } from 'crypto';
import { CompletionEngine } from './CompletionEngine.js';
import { LeaseManager } from './LeaseManager.js';
import { MissionStore } from './MissionStore.js';
import type { MissionSnapshot } from './types.js';
import { TaskGraph } from './TaskGraph.js';
import {
  EvidenceSchema,
  type CompletionCriterion,
  type Mission,
  type MissionConstraints,
  type MissionEvent,
  type MissionEvidence,
  type MissionRequirements,
  type TaskCheckpoint,
  type TaskNode,
  type TaskPriority,
  type MissionStatus,
  type TaskState,
} from './types.js';

export class MissionEngine {
  readonly store: MissionStore;
  private readonly completion = new CompletionEngine();
  private readonly snapshots = new Map<string, MissionSnapshot>();
  private readonly leases = new Map<string, LeaseManager>();

  constructor(store?: MissionStore) {
    this.store = store ?? new MissionStore();
  }

  createMission(input: {
    goal: string;
    workingDir: string;
    projectId?: string;
    requirements?: Partial<MissionRequirements>;
    constraints?: Partial<MissionConstraints>;
    metadata?: Record<string, unknown>;
    id?: string;
  }): Mission {
    const now = new Date().toISOString();
    const mission: Mission = {
      id: input.id ?? `mission_${randomUUID()}`,
      goal: input.goal,
      status: 'created',
      projectId: input.projectId,
      workingDir: input.workingDir,
      requirements: {
        acceptanceCriteria: input.requirements?.acceptanceCriteria ?? [],
        completionCriteria: input.requirements?.completionCriteria ?? [],
        requiredArtifacts: input.requirements?.requiredArtifacts ?? [],
        requiredCapabilities: input.requirements?.requiredCapabilities ?? [],
      },
      constraints: {
        maxConcurrentTasks: input.constraints?.maxConcurrentTasks ?? 3,
        maxTaskAttempts: input.constraints?.maxTaskAttempts ?? 3,
        allowedPaths: input.constraints?.allowedPaths ?? [],
        deniedPaths: input.constraints?.deniedPaths ?? [],
        requireValidation: input.constraints?.requireValidation ?? true,
        requireEvidence: input.constraints?.requireEvidence ?? true,
      },
      taskIds: [],
      evidenceIds: [],
      checkpointIds: [],
      createdAt: now,
      updatedAt: now,
      metadata: input.metadata ?? {},
    };
    this.store.create(mission);
    this.snapshots.set(mission.id, this.store.get(mission.id)!);
    this.leases.set(mission.id, new LeaseManager(new TaskGraph()));
    this.emit(mission.id, 'MISSION_CREATED', { goal: mission.goal });
    return mission;
  }

  load(missionId: string): MissionSnapshot {
    const snapshot = this.store.get(missionId);
    if (!snapshot) throw new Error(`Mission not found: ${missionId}`);
    this.snapshots.set(missionId, snapshot);
    this.leases.set(missionId, new LeaseManager(new TaskGraph(snapshot.tasks)));
    return snapshot;
  }

  start(missionId: string): Mission {
    const snapshot = this.load(missionId);
    if (!['created', 'paused'].includes(snapshot.mission.status)) {
      throw new Error(`Mission ${missionId} cannot start from ${snapshot.mission.status}`);
    }
    snapshot.mission.status = 'active';
    this.touch(snapshot);
    this.emitIn(snapshot, 'MISSION_STARTED', {});
    this.persist(snapshot);
    return snapshot.mission;
  }

  pause(missionId: string): Mission {
    const snapshot = this.load(missionId);
    if (snapshot.mission.status !== 'active') {
      throw new Error(`Mission ${missionId} cannot pause from ${snapshot.mission.status}`);
    }
    snapshot.mission.status = 'paused';
    this.touch(snapshot);
    this.emitIn(snapshot, 'MISSION_PAUSED', {});
    this.persist(snapshot);
    return snapshot.mission;
  }

  resume(missionId: string): Mission {
    const snapshot = this.load(missionId);
    if (snapshot.mission.status !== 'paused') {
      throw new Error(`Mission ${missionId} cannot resume from ${snapshot.mission.status}`);
    }
    snapshot.mission.status = 'active';
    this.touch(snapshot);
    this.emitIn(snapshot, 'MISSION_RESUMED', {});
    this.persist(snapshot);
    return snapshot.mission;
  }


  /**
   * MD-014 WP-07 — idempotent task creation that does not silently lose work.
   *
   * `addTask` returned any task bearing the same `idempotencyKey` and discarded the caller's input, so a
   * planner that re-entered a mission with the same key was told its task existed while its new title and
   * description were thrown away — the returned object was the OLD task. `addTasks` did the opposite and did
   * not dedupe within the batch at all, so the same key meant two different things on two paths.
   *
   * The rule is now one rule: a repeated key returns the existing task, and a repeated key whose request
   * DIFFERS is reported rather than quietly resolved. A repeated key with identical content is a genuine
   * retry and stays silent, because that is what idempotency is for.
   */
  /** A stand-in carrying the requested values, so divergence can be computed before the task exists. */
  private static placeholderFor(key: string, input: { title?: string; description?: string }): TaskNode {
    return { id: `pending:${key}`, title: input.title, description: input.description } as TaskNode;
  }

  private static describeDivergence(existing: TaskNode, input: { title?: string; description?: string }): string | undefined {
    const changed: string[] = [];
    if (input.title !== undefined && existing.title !== input.title) {
      changed.push(`title '${existing.title}' -> '${input.title}'`);
    }
    if (input.description !== undefined && existing.description !== input.description) {
      changed.push('description');
    }
    return changed.length === 0 ? undefined : changed.join(', ');
  }

  addTask(missionId: string, input: {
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
    const snapshot = this.load(missionId);
    const existing = input.idempotencyKey
      ? snapshot.tasks.find((candidate) => candidate.idempotencyKey === input.idempotencyKey)
      : input.id
        ? snapshot.tasks.find((candidate) => candidate.id === input.id)
        : undefined;
    if (existing) {
      /**
       * The existing task is returned — the caller's work is NOT re-created, because a repeated key is by
       * definition the same unit of work. But when the request differs, that difference is reported on the
       * returned value instead of being lost, so a planner cannot believe it added something it did not.
       */
      const divergence = MissionEngine.describeDivergence(existing, input);
      return divergence === undefined
        ? existing
        : Object.assign(existing, { idempotencyDivergence: divergence });
    }

    const graph = new TaskGraph(snapshot.tasks);
    const task = graph.add({ missionId, ...input });
    snapshot.tasks = graph.all();
    snapshot.mission.taskIds.push(task.id);
    this.touch(snapshot);
    this.emitIn(snapshot, 'TASK_CREATED', { title: task.title });
    this.refreshAndEmitReady(snapshot);
    this.persist(snapshot);
    return task;
  }

  /**
   * EAM-P07 CP-21 (P07-AC-304) — add many tasks with ONE persist.
   *
   * `addTask` loads, validates a graph, and rewrites the whole mission file. Called in a loop that is
   * O(N) writes of an O(N) document — quadratic in bytes written, which is what the benchmark measured
   * after the schema-validation fix (49.9x cost for 10x tasks).
   *
   * This batches: the graph is built once, tasks are appended, readiness is recomputed once, and the
   * snapshot is persisted once. It is not a "fast path" that skips checks — each task still goes through
   * `graph.add`, and `get()` still validates the file on the way back in.
   */
  addTasks(
    missionId: string,
    inputs: ReadonlyArray<{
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
    }>,
  ): TaskNode[] {
    const snapshot = this.load(missionId);
    const graph = new TaskGraph(snapshot.tasks);
    const created: TaskNode[] = [];
    const pending: Parameters<TaskGraph['add']>[0][] = [];
    /**
     * Dedupe within the batch as well as against persisted tasks. Without the in-batch pass, two inputs
     * carrying one key in a single call created two tasks, so the batch path and the single path disagreed
     * about what a key means.
     */
    /**
     * Entries are resolved AFTER the graph accepts the batch, so a duplicate key inside one call returns the
     * real created task — not a placeholder the caller cannot act on.
     */
    const firstIndexOfKey = new Map<string, number>();
    // The FIRST input for each key, so a duplicate is compared against what was actually requested first.
    const firstInputOfKey = new Map<string, { title?: string; description?: string }>();
    const duplicatesOfIndex = new Map<number, Array<{ index: number; divergence?: string }>>();

    for (const input of inputs) {
      const existing = input.idempotencyKey
        ? snapshot.tasks.find((candidate) => candidate.idempotencyKey === input.idempotencyKey)
        : input.id
          ? snapshot.tasks.find((candidate) => candidate.id === input.id)
          : undefined;
      if (existing) {
        created.push(existing);
        continue;
      }
      const key = input.idempotencyKey ?? (input.id === undefined ? undefined : `id:${input.id}`);
      if (key !== undefined) {
        const already = firstIndexOfKey.get(key);
        if (already !== undefined) {
          const list = duplicatesOfIndex.get(already) ?? [];
          const firstInput = firstInputOfKey.get(key) ?? {};
          list.push({
            index: created.length,
            divergence: MissionEngine.describeDivergence(MissionEngine.placeholderFor(key, firstInput), input),
          });
          duplicatesOfIndex.set(already, list);
          // Reserve the slot now; it is filled with the real task after the graph runs.
          created.push(undefined as unknown as TaskNode);
            continue;
        }
        firstIndexOfKey.set(key, created.length);
        firstInputOfKey.set(key, { title: input.title, description: input.description });
      }
      created.push(undefined as unknown as TaskNode);
      pending.push({ missionId, ...input });
    }

    // ONE whole-graph validation for the whole batch instead of one per task.
    const added = graph.addMany(pending);
    // `pending` order is the order of the slots that are still empty in `created`.
    const emptySlots: number[] = [];
    for (let index = 0; index < created.length; index += 1) {
      if (created[index] === undefined) emptySlots.push(index);
    }
    for (let index = 0; index < added.length; index += 1) {
      const task = added[index] as TaskNode;
      snapshot.mission.taskIds.push(task.id);
      const slot = emptySlots[index];
      if (slot !== undefined) created[slot] = task;
    }
    // Now the duplicates can point at the real task, with the divergence that was computed earlier.
    for (const [firstIndex, duplicates] of duplicatesOfIndex) {
      const real = created[firstIndex];
      if (real === undefined) continue;
      for (const duplicate of duplicates) {
        created[duplicate.index] = duplicate.divergence === undefined
          ? real
          : ({ ...real, idempotencyDivergence: duplicate.divergence } as TaskNode);
      }
    }
    snapshot.tasks = graph.all();
    this.touch(snapshot);
    this.emitIn(snapshot, 'TASK_CREATED', { count: created.length });
    this.refreshAndEmitReady(snapshot);
    this.persist(snapshot);
    return created;
  }

  transitionTask(missionId: string, taskId: string, state: TaskState): TaskNode {
    const snapshot = this.load(missionId);
    const graph = new TaskGraph(snapshot.tasks);
    const task = graph.transition(taskId, state);
    snapshot.tasks = graph.all();
    this.touch(snapshot);
    this.emitIn(snapshot, this.eventForTaskState(state), { state }, taskId);
    this.persist(snapshot);
    return task;
  }

  /** Requeue a failed attempt only when its durable attempt budget permits it. */
  retryTask(missionId: string, taskId: string): TaskNode | undefined {
    const snapshot = this.load(missionId);
    const graph = new TaskGraph(snapshot.tasks);
    const current = graph.get(taskId);
    if (current === undefined || !['RECOVERABLE', 'FAILED'].includes(current.state)) return undefined;
    // `LeaseManager.acquire()` owns the attempt counter and increments it when the next claim
    // actually happens. Do not pre-increment here: doing so consumed the final allowed attempt before
    // the retry was dispatched (maxAttempts=2 allowed only one real process launch).
    if (current.attempt >= current.maxAttempts) return undefined;
    const task = graph.transition(taskId, 'READY');
    task.outputs = {};
    task.error = undefined;
    task.updatedAt = new Date().toISOString();
    snapshot.tasks = graph.all();
    this.touch(snapshot);
    this.emitIn(snapshot, 'TASK_READY', { state: 'READY', retry: task.attempt, maxAttempts: task.maxAttempts }, taskId);
    this.persist(snapshot);
    return task;
  }

  acquireLease(missionId: string, taskId: string, owner: string, ttlMs?: number) {
    const snapshot = this.load(missionId);
    const graph = new TaskGraph(snapshot.tasks);
    const manager = new LeaseManager(graph);
    const lease = manager.acquire(taskId, owner, ttlMs);
    snapshot.tasks = graph.all();
    this.touch(snapshot);
    this.emitIn(snapshot, 'TASK_CLAIMED', { owner, leaseId: lease.id }, taskId);
    this.emitIn(snapshot, 'LEASE_ACQUIRED', { owner, leaseId: lease.id, expiresAt: lease.expiresAt }, taskId);
    this.persist(snapshot);
    this.leases.set(missionId, manager);
    return lease;
  }

  renewLease(missionId: string, leaseId: string, ttlMs?: number) {
    const snapshot = this.load(missionId);
    const graph = new TaskGraph(snapshot.tasks);
    const manager = new LeaseManager(graph);
    const lease = manager.renew(leaseId, ttlMs);
    snapshot.tasks = graph.all();
    this.touch(snapshot);
    this.persist(snapshot);
    this.leases.set(missionId, manager);
    return lease;
  }

  releaseLease(missionId: string, leaseId: string): void {
    const snapshot = this.load(missionId);
    const graph = new TaskGraph(snapshot.tasks);
    const manager = new LeaseManager(graph);
    const task = graph.all().find((item) => item.leaseId === leaseId);
    manager.release(leaseId);
    snapshot.tasks = graph.all();
    this.touch(snapshot);
    this.emitIn(snapshot, 'LEASE_RELEASED', {}, task?.id);
    this.persist(snapshot);
  }

  expireLeases(missionId: string, now = Date.now()): string[] {
    const snapshot = this.load(missionId);
    const graph = new TaskGraph(snapshot.tasks);
    const manager = new LeaseManager(graph);
    const expired = manager.expire(now);
    snapshot.tasks = graph.all();
    this.touch(snapshot);
    for (const taskId of expired) this.emitIn(snapshot, 'LEASE_EXPIRED', {}, taskId);
    this.persist(snapshot);
    return expired;
  }

  checkpoint(missionId: string, checkpoint: Omit<TaskCheckpoint, 'createdAt'> & { createdAt?: string }): TaskCheckpoint {
    const snapshot = this.load(missionId);
    const value: TaskCheckpoint = {
      ...checkpoint,
      createdAt: checkpoint.createdAt ?? new Date().toISOString(),
    };
    snapshot.checkpoints.push(value);
    snapshot.mission.checkpointIds.push(value.id);
    this.touch(snapshot);
    this.emitIn(snapshot, 'CHECKPOINT_CREATED', { checkpointId: value.id }, value.taskId);
    this.persist(snapshot);
    return value;
  }

  recordEvidence(missionId: string, evidence: Omit<MissionEvidence, 'createdAt'> & { createdAt?: string }): MissionEvidence {
    const snapshot = this.load(missionId);
    const value = EvidenceSchema.parse({
      ...evidence,
      createdAt: evidence.createdAt ?? new Date().toISOString(),
    });
    snapshot.evidence.push(value);
    snapshot.mission.evidenceIds.push(value.id);
    this.touch(snapshot);
    this.emitIn(snapshot, 'EVIDENCE_RECORDED', { evidenceId: value.id }, undefined);
    this.persist(snapshot);
    return value;
  }

  updateTask(missionId: string, taskId: string, updates: Partial<Pick<TaskNode, 'outputs' | 'artifacts' | 'evidenceIds' | 'error' | 'inputs' | 'dependencies'>>): TaskNode {
    const snapshot = this.load(missionId);
    const graph = new TaskGraph(snapshot.tasks);
    const task = graph.update(taskId, updates);
    snapshot.tasks = graph.all();
    this.touch(snapshot);
    this.persist(snapshot);
    return task;
  }

  readyTasks(missionId: string): TaskNode[] {
    const snapshot = this.load(missionId);
    const graph = new TaskGraph(snapshot.tasks);
    graph.refreshReadiness();
    return graph.ready();
  }

  cancel(missionId: string): Mission {
    const snapshot = this.load(missionId);
    snapshot.mission.status = 'cancelled';
    for (const task of snapshot.tasks) {
      if (!['COMPLETED', 'CANCELLED'].includes(task.state)) {
        const graph = new TaskGraph(snapshot.tasks);
        graph.transition(task.id, 'CANCELLED');
        snapshot.tasks = graph.all();
      }
    }
    this.touch(snapshot);
    this.emitIn(snapshot, 'MISSION_CANCELLED', {});
    this.persist(snapshot);
    return snapshot.mission;
  }

  evaluateCompletion(missionId: string) {
    const snapshot = this.load(missionId);
    const result = this.completion.evaluate(snapshot.mission, snapshot.tasks, snapshot.evidence);
    if (result.complete && snapshot.mission.status !== 'completed') {
      snapshot.mission.status = 'completed';
      snapshot.mission.completedAt = new Date().toISOString();
      this.touch(snapshot);
      this.emitIn(snapshot, 'MISSION_COMPLETED', { reasons: result.reasons });
      this.persist(snapshot);
    } else if (result.blocked && snapshot.mission.status === 'active') {
      snapshot.mission.status = 'blocked';
      this.touch(snapshot);
      this.emitIn(snapshot, 'MISSION_BLOCKED', { reasons: result.reasons });
      this.persist(snapshot);
    }
    return result;
  }

  snapshot(missionId: string): MissionSnapshot {
    return this.load(missionId);
  }

  private refreshAndEmitReady(snapshot: MissionSnapshot): void {
    const graph = new TaskGraph(snapshot.tasks);
    const ready = graph.ready();
    snapshot.tasks = graph.all();
    for (const task of ready) {
      if (task.state === 'READY') this.emitIn(snapshot, 'TASK_READY', {}, task.id);
    }
  }

  private persist(snapshot: MissionSnapshot): void {
    this.store.save(snapshot);
    this.snapshots.set(snapshot.mission.id, snapshot);
  }

  private touch(snapshot: MissionSnapshot): void {
    snapshot.mission.updatedAt = new Date().toISOString();
  }

  private emit(missionId: string, type: MissionEvent['type'], data: Record<string, unknown>, taskId?: string): void {
    const snapshot = this.snapshots.get(missionId);
    if (!snapshot) return;
    this.emitIn(snapshot, type, data, taskId);
    this.persist(snapshot);
  }

  private emitIn(snapshot: MissionSnapshot, type: MissionEvent['type'], data: Record<string, unknown>, taskId?: string): void {
    snapshot.events.push({
      id: `event_${randomUUID()}`,
      missionId: snapshot.mission.id,
      type,
      taskId,
      timestamp: new Date().toISOString(),
      data,
    });
  }

  private eventForTaskState(state: TaskState): MissionEvent['type'] {
    const map: Partial<Record<TaskState, MissionEvent['type']>> = {
      CLAIMED: 'TASK_CLAIMED',
      RUNNING: 'TASK_STARTED',
      CHECKPOINTED: 'CHECKPOINT_CREATED',
      VALIDATING: 'TASK_VALIDATING',
      COMPLETED: 'TASK_COMPLETED',
      SKIPPED: 'TASK_SKIPPED',
      FAILED: 'TASK_FAILED',
      RECOVERABLE: 'TASK_RECOVERABLE',
      BLOCKED: 'TASK_BLOCKED',
      ESCALATED: 'TASK_FAILED',
      CANCELLED: 'TASK_CANCELLED',
    };
    return map[state] ?? 'TASK_CREATED';
  }
}
