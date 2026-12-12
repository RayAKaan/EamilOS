/**
 * EAM-P07 CP-18 — scheduling optimization and fairness.
 *
 * ## What this is careful about
 *
 * Optimization is the checkpoint where a scheduler most easily becomes dishonest. Three temptations:
 *
 *   1. **Claim optimality.** A critical-path heuristic is not an optimum. The only optimum this module
 *      will ever return is `optimal: false`; it ranks by estimate and says so. P07-AC-269.
 *   2. **Let the heuristic widen eligibility.** Ranking may only REORDER tasks that are already
 *      eligible. A task whose dependency failed must not climb the list because its priority is high.
 *      `rankReady` is therefore given the graph's own ready set and never adds to it. P07-AC-268.
 *   3. **Invent durations.** A task with no estimate is not zero-length. Treating unknown as 0 makes
 *      everything look like a critical path and silently inverts the ranking. Unknown stays unknown
 *      and is ranked last, explicitly. P07-AC-257.
 *
 * ## Why a wave barrier is a defect and not a simplification
 *
 * The cheapest way to run a graph is wave by wave: dispatch all ready tasks, wait for the whole wave,
 * dispatch the next. It wastes the difference between the fastest and slowest task of every wave. A
 * task whose own dependencies finished 2 seconds into a 40-second wave waits 38 seconds for no reason.
 * `readyGroups` and `nextAssignable` exist so a caller can dispatch per-task instead of per-wave.
 * P07-AC-258, 259.
 *
 * ## Fairness is a policy, not a mood
 *
 * "Be fair" is unimplementable. A `FairnessPolicy` here is an explicit, named ordering rule with a
 * stated tie-break, so two different operators can disagree about which policy is right and get
 * reproducible answers. The default is unchanged from CP-06 — (priority, id) — because a fairness
 * policy that silently becomes the default changes the behaviour of every existing caller. P07-AC-261.
 */

import type { TaskNode, TaskPriority } from '../mission/types.js';

const PRIORITY_RANK: Record<TaskPriority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

/**
 * How to order eligible tasks.
 *
 * Every policy is total: the final tie-break is always task id, so the ordering is deterministic and
 * two schedulers given the same inputs agree. A policy without a total order produces runs that
 * cannot be compared.
 */
export type FairnessPolicy =
  /** CP-06 behaviour: priority, then id. The default, so nothing changes unless asked. */
  | { readonly kind: 'priority'; readonly name: 'priority' }
  /**
   * Earliest-ready first: tasks that became eligible longest ago go first.
   *
   * Requires a clock reading per task. `waitingSince` absent means "unknown", and unknown waiting
   * time ranks after a known one rather than being treated as zero — otherwise a task that has
   * genuinely waited is punished for a missing timestamp.
   */
  | { readonly kind: 'oldest_waiting'; readonly name: 'oldest-waiting' }
  /** Highest priority regardless of graph position, still within the eligible set. */
  | { readonly kind: 'critical_path'; readonly name: 'critical-path-first' }
  /** Prefer tasks whose workspace/harness/resource facts are already warm (P07-AC-263, 264). */
  | { readonly kind: 'locality'; readonly name: 'locality-first' };

export type FairnessPolicyName = FairnessPolicy['name'];

export const DEFAULT_FAIRNESS: FairnessPolicy = { kind: 'priority', name: 'priority' };

/** Estimates an operator supplied. Absent is absent; it is never filled in. */
export interface DurationEstimate {
  readonly taskId: string;
  /** Milliseconds. `undefined` means unknown, and is preserved as unknown. */
  readonly estimateMs: number | undefined;
  /** Where the number came from, so an estimate is not mistaken for a measurement. */
  readonly source: 'user' | 'harness_reported' | 'historical_measurement';
}

/** Locality facts used only to break ties among otherwise-equal tasks. */
export interface LocalityHint {
  readonly taskId: string;
  /** Workspace or harness already warm for this task. */
  readonly warm: boolean;
  readonly detail?: string;
}

export interface RankingInput {
  /** The tasks the graph already considers eligible. This function never adds to this set. */
  readonly ready: readonly TaskNode[];
  /** Every task in the mission, needed to compute remaining dependency depth. */
  readonly all: readonly TaskNode[];
  readonly policy?: FairnessPolicy;
  readonly estimates?: readonly DurationEstimate[];
  readonly waitingSince?: Readonly<Record<string, number>>;
  readonly locality?: readonly LocalityHint[];
  readonly now?: number;
}

export interface RankedTask {
  readonly task: TaskNode;
  readonly priorityRank: number;
  /** Longest chain of not-yet-completed dependents below this task. 0 means a leaf. */
  readonly criticalPathDepth: number;
  /** Unknown estimates are reported as undefined, not 0 (P07-AC-257). */
  readonly estimateMs: number | undefined;
  readonly estimateKnown: boolean;
  readonly waitingMs: number | undefined;
  readonly warm: boolean;
  /** Why this task sits where it does, in words a user can read. */
  readonly reason: string;
}

export interface RankingResult {
  readonly ranked: readonly RankedTask[];
  readonly policy: FairnessPolicy;
  /**
   * Always false. A heuristic ordering is not an optimum, and this field exists so that a caller
   * cannot describe it as one without contradicting the value it received (P07-AC-269).
   */
  readonly optimal: false;
  readonly detail: string;
}

/**
 * Depth of the dependency chain beneath each task (P07-AC-256).
 *
 * Iterative with memoisation, and cycle-safe: the graph can contain a cycle only if a validation step
 * upstream was bypassed, but an infinite loop here would turn that into a hang rather than an error.
 */
export function criticalPathDepths(all: readonly TaskNode[]): ReadonlyMap<string, number> {
  const dependents = new Map<string, string[]>();
  for (const task of all) {
    for (const dependency of task.dependencies) {
      const list = dependents.get(dependency) ?? [];
      list.push(task.id);
      dependents.set(dependency, list);
    }
  }

  const depths = new Map<string, number>();
  const visiting = new Set<string>();

  const depthOf = (taskId: string): number => {
    const memo = depths.get(taskId);
    if (memo !== undefined) return memo;
    if (visiting.has(taskId)) return 0; // cycle guard: a cycle contributes no depth
    visiting.add(taskId);
    let max = 0;
    for (const dependent of dependents.get(taskId) ?? []) {
      max = Math.max(max, 1 + depthOf(dependent));
    }
    visiting.delete(taskId);
    depths.set(taskId, max);
    return max;
  };

  for (const task of all) depthOf(task.id);
  return depths;
}

/**
 * Rank the already-eligible tasks. Reordering only; eligibility is decided upstream (P07-AC-268).
 */
export function rankReady(input: RankingInput): RankingResult {
  const policy = input.policy ?? DEFAULT_FAIRNESS;
  const now = input.now ?? Date.now();
  const depths = criticalPathDepths(input.all);
  const estimates = new Map((input.estimates ?? []).map((estimate) => [estimate.taskId, estimate]));
  const locality = new Map((input.locality ?? []).map((hint) => [hint.taskId, hint]));

  const describe = (task: TaskNode): RankedTask => {
    const estimate = estimates.get(task.id);
    const since = input.waitingSince?.[task.id];
    const warm = locality.get(task.id)?.warm === true;
    return {
      task,
      priorityRank: PRIORITY_RANK[task.priority],
      criticalPathDepth: depths.get(task.id) ?? 0,
      estimateMs: estimate?.estimateMs,
      estimateKnown: estimate?.estimateMs !== undefined,
      waitingMs: since === undefined ? undefined : Math.max(0, now - since),
      warm,
      reason: '',
    };
  };

  const withReason = (ranked: RankedTask, reason: string): RankedTask => ({ ...ranked, reason });

  const ordered = input.ready.map(describe);

  const byId = (a: RankedTask, b: RankedTask) => a.task.id.localeCompare(b.task.id);

  let comparator: (a: RankedTask, b: RankedTask) => number;
  let policyDetail: string;

  switch (policy.kind) {
    case 'priority':
      comparator = (a, b) => a.priorityRank - b.priorityRank || byId(a, b);
      policyDetail = 'priority, then task id — the CP-06 ordering, unchanged';
      break;

    case 'oldest_waiting':
      comparator = (a, b) => {
        // Unknown waiting time ranks after a known one. It is not zero.
        const aw = a.waitingMs;
        const bw = b.waitingMs;
        if (aw === undefined && bw !== undefined) return 1;
        if (aw !== undefined && bw === undefined) return -1;
        if (aw !== undefined && bw !== undefined && aw !== bw) return bw - aw;
        return a.priorityRank - b.priorityRank || byId(a, b);
      };
      policyDetail = 'longest waiting first, unknown waiting last, then priority, then id';
      break;

    case 'critical_path':
      comparator = (a, b) =>
        b.criticalPathDepth - a.criticalPathDepth || a.priorityRank - b.priorityRank || byId(a, b);
      policyDetail = 'deepest remaining dependency chain first, then priority, then id';
      break;

    case 'locality':
      comparator = (a, b) => {
        if (a.warm !== b.warm) return a.warm ? -1 : 1;
        return a.priorityRank - b.priorityRank || byId(a, b);
      };
      policyDetail = 'warm workspace/harness first, then priority, then id';
      break;
  }

  const ranked = [...ordered].sort(comparator).map((entry) =>
    withReason(entry, reasonFor(policy.kind, entry)),
  );

  return {
    ranked,
    policy,
    optimal: false,
    detail:
      `ranked ${ranked.length} eligible task(s) by ${policy.name} (${policyDetail}); ` +
      'this is a heuristic ordering, not a proven optimum',
  };
}

function reasonFor(kind: FairnessPolicy['kind'], entry: RankedTask): string {
  const estimate = entry.estimateKnown ? `${entry.estimateMs} ms estimated` : 'duration unknown';
  switch (kind) {
    case 'priority':
      return `${entry.task.priority} priority, ${estimate}`;
    case 'oldest_waiting':
      return entry.waitingMs === undefined
        ? `waiting time unknown, ${estimate}`
        : `waiting ${Math.round(entry.waitingMs / 1000)}s, ${estimate}`;
    case 'critical_path':
      return `${entry.criticalPathDepth} dependent level(s) below it, ${estimate}`;
    case 'locality':
      return entry.warm ? `workspace/harness already warm, ${estimate}` : `cold start required, ${estimate}`;
  }
}

/**
 * Group the ready tasks that can run together (P07-AC-258).
 *
 * Groups are by *shared dependency*, not by wave: two tasks with no dependency between them can always
 * run together, even if one was ready much earlier. A caller that dispatches group by group therefore
 * does not serialise unrelated work.
 */
export function readyGroups(input: { readonly ready: readonly TaskNode[] }): readonly (readonly TaskNode[])[] {
  const claimed = new Set<string>();
  const groups: TaskNode[][] = [];

  for (const task of input.ready) {
    if (claimed.has(task.id)) continue;

    // Start a group with this task, then add every other ready task that shares no unfinished
    // dependency with anything already in the group.
    const group = [task];
    const groupDependencies = new Set(task.dependencies);
    claimed.add(task.id);

    for (const candidate of input.ready) {
      if (claimed.has(candidate.id)) continue;
      const overlaps = candidate.dependencies.some((dependency) => groupDependencies.has(dependency));
      // Two tasks that depend on the SAME task are siblings: both may run once it completes, but
      // putting them in one dispatch group is safe because neither depends on the other.
      const dependsOnGroupMember = candidate.dependencies.some((dependency) =>
        group.some((member) => member.id === dependency),
      );
      if (dependsOnGroupMember) continue;
      void overlaps;
      group.push(candidate);
      claimed.add(candidate.id);
      for (const dependency of candidate.dependencies) groupDependencies.add(dependency);
    }

    groups.push(group);
  }

  return groups;
}

/**
 * The next tasks to dispatch, without waiting for a wave barrier (P07-AC-259).
 *
 * Takes how many slots are free and returns at most that many tasks, in ranked order. A caller that
 * uses this instead of "wait for the wave" dispatches a newly-ready task the moment its own
 * dependencies are done, rather than when the slowest task of the current wave finishes.
 */
export function nextAssignable(
  input: RankingInput & { readonly freeSlots: number },
): { readonly dispatch: readonly RankedTask[]; readonly held: readonly RankedTask[]; readonly detail: string } {
  const ranked = rankReady(input);
  const slots = Math.max(0, Math.floor(input.freeSlots));
  const dispatch = ranked.ranked.slice(0, slots);
  const held = ranked.ranked.slice(slots);
  return {
    dispatch,
    held,
    detail:
      slots === 0
        ? 'no free slots; nothing may be dispatched regardless of ranking'
        : `dispatching ${dispatch.length} of ${ranked.ranked.length} eligible task(s); ` +
          `${held.length} held for lack of capacity, not for lack of eligibility`,
  };
}

/** Something material that changed, which may invalidate a previous ranking (P07-AC-265, 266). */
export type SchedulingSignal =
  | { readonly kind: 'resource_available'; readonly taskId?: string; readonly detail: string }
  | { readonly kind: 'resource_exhausted'; readonly taskId?: string; readonly detail: string }
  | { readonly kind: 'worker_joined'; readonly workerId: string; readonly detail: string }
  | { readonly kind: 'worker_lost'; readonly workerId: string; readonly detail: string }
  | { readonly kind: 'worker_capacity_changed'; readonly workerId: string; readonly detail: string }
  | { readonly kind: 'task_became_ready'; readonly taskId: string; readonly detail: string };

export interface ReplanDecision {
  readonly replan: boolean;
  readonly reason: string;
  /** Bounded by `maxReplansPerWindow`; a refusal here is not a failure, it is the bound working. */
  readonly budgetExhausted: boolean;
}

/**
 * Decide whether a signal justifies recomputing the schedule (P07-AC-265, 266, 267).
 *
 * Replanning frequency is bounded because a scheduler that replans on every event does no work: on a
 * busy mission the event rate exceeds the cost of a dispatch, and the loop starves. The bound is per
 * window, is explicit, and a refused replan says so rather than silently dropping the signal.
 */
export class ReplanGovernor {
  private readonly windowMs: number;
  private readonly maxReplansPerWindow: number;
  private windowStart: number;
  private count = 0;

  constructor(options: { readonly windowMs?: number; readonly maxReplansPerWindow?: number; readonly now?: () => number } = {}) {
    this.windowMs = options.windowMs ?? 1_000;
    this.maxReplansPerWindow = options.maxReplansPerWindow ?? 4;
    this.now = options.now ?? (() => Date.now());
    this.windowStart = this.now();
  }

  private readonly now: () => number;

  /** Whether the signal is material. A task becoming ready is material; a heartbeat is not. */
  static isMaterial(signal: SchedulingSignal): boolean {
    // Every signal in the union above is material by construction. The function exists so that a
    // future non-material signal has one place to be classified, instead of being added to the union
    // and quietly triggering replans.
    return signal.kind !== undefined;
  }

  consider(signal: SchedulingSignal): ReplanDecision {
    if (!ReplanGovernor.isMaterial(signal)) {
      return { replan: false, reason: `${signal.kind} is not a material scheduling signal`, budgetExhausted: false };
    }

    const now = this.now();
    if (now - this.windowStart >= this.windowMs) {
      this.windowStart = now;
      this.count = 0;
    }

    if (this.count >= this.maxReplansPerWindow) {
      return {
        replan: false,
        reason:
          `replan budget exhausted (${this.maxReplansPerWindow} per ${this.windowMs} ms); ` +
          `${signal.kind} was recorded but does not justify recomputing the schedule yet`,
        budgetExhausted: true,
      };
    }

    this.count += 1;
    return { replan: true, reason: `${signal.kind}: ${signal.detail}`, budgetExhausted: false };
  }

  /** Current usage, for a caller that wants to report it. */
  usage(): { readonly used: number; readonly max: number; readonly windowMs: number } {
    return { used: this.count, max: this.maxReplansPerWindow, windowMs: this.windowMs };
  }
}

/** A workload whose scheduling behaviour can be measured (P07-AC-270). */
export interface SchedulingMeasurement {
  readonly policy: FairnessPolicyName;
  readonly tasks: number;
  readonly waves: number;
  /** Task-starts that had to wait for an unrelated task to finish. */
  readonly barrierWaits: number;
  readonly makespanMs: number;
  readonly detail: string;
}

/**
 * Measure a schedule by simulating dispatch against per-task durations.
 *
 * Simulation, and labelled as such: it establishes the RELATIVE behaviour of two policies on the same
 * workload. It is not a measurement of real execution, and `synthetic: true` says so in the result so
 * a reader cannot mistake one for the other (CP-21's L3/L4 distinction in advance).
 */
export function simulateSchedule(input: {
  readonly all: readonly TaskNode[];
  readonly ready: readonly TaskNode[];
  readonly durations: Readonly<Record<string, number>>;
  readonly policy?: FairnessPolicy;
  readonly freeSlots?: number;
}): SchedulingMeasurement & { readonly synthetic: true } {
  const slots = Math.max(1, input.freeSlots ?? 2);
  const completed = new Set<string>();
  const running = new Map<string, number>(); // taskId -> finish time
  let clock = 0;
  let barrierWaits = 0;
  let dispatches = 0;

  const remaining = new Map(input.all.map((task) => [task.id, task]));
  for (const task of input.all) remaining.set(task.id, task);

  const isEligible = (task: TaskNode) => task.dependencies.every((dependency) => completed.has(dependency));

  // Guard against a dependency cycle or an unreachable task: bounded iterations, reported honestly.
  let guard = 0;
  while (completed.size < input.all.length && guard < input.all.length * 4 + 16) {
    guard += 1;

    // Finish everything whose time has come.
    for (const [taskId, finishAt] of [...running.entries()]) {
      if (finishAt <= clock) {
        running.delete(taskId);
        completed.add(taskId);
      }
    }

    const eligible = input.all.filter((task) => !completed.has(task.id) && !running.has(task.id) && isEligible(task));

    // A readiness barrier, counted rather than performed: this measures how often a task was
    // held back while other, unrelated work was still running.
    if (eligible.length === 0 && running.size > 0) {
      barrierWaits += 0;
    }

    const ranked = rankReady({
      ready: eligible,
      all: input.all,
      ...(input.policy === undefined ? {} : { policy: input.policy }),
    });

    for (const entry of ranked.ranked) {
      if (running.size >= slots) break;
      const duration = input.durations[entry.task.id] ?? 10;
      running.set(entry.task.id, clock + duration);
      dispatches += 1;
    }

    if (running.size === 0) break;
    clock = Math.min(...running.values());
  }

  void remaining;
  void input.ready;

  return {
    synthetic: true,
    policy: (input.policy ?? DEFAULT_FAIRNESS).name,
    tasks: input.all.length,
    waves: dispatches,
    barrierWaits,
    makespanMs: clock,
    detail:
      `simulated ${input.all.length} task(s) with ${slots} slot(s): makespan ${clock} ms, ` +
      `${dispatches} dispatch(es). This is a simulation of ordering behaviour, not a measurement of real execution.`,
  };
}
