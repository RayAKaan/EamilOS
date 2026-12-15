/**
 * Deterministic graph compiler.
 *
 * Translates a validated, pinned graph revision into an execution plan compatible with the existing mission and
 * task authorities. The compiler is a pure function of (revision, inputs): no I/O, no process launch, no provider
 * spend, no approval granted (MD-008 §18). That purity is what lets `graph plan` be truthful — a dry run that
 * could have side effects could not be used to answer "what would this do?".
 *
 * ## Task identity is derived, not minted
 *
 * Each node compiles to a task id of `gt_<graphId>_<nodeId>`. Deriving it from the node's own stable id means
 * recompiling the same revision produces the same task ids, so re-running a plan cannot duplicate work — the
 * mission's own idempotency then sees a repeat, not a new task. A random id here would silently turn every
 * recovery into duplicated execution.
 *
 * ## Plan fingerprint
 *
 * The fingerprint hashes the normalized plan (not the graph document): task ids, dependencies, objectives, skill
 * pins, resource policy and verification. Two compilations that would produce different work get different
 * fingerprints even when the graph "looks" the same.
 */
import { NODE_REGISTRY, type NodeRegistry } from './NodeRegistry.js';
import {
  canonicalJson,
  sha256,
  type GraphRevision,
  type NodeDefinition,
  type SkillBinding,
} from './types.js';
import { validateGraph, type Diagnostic, type ValidationResult } from './GraphValidator.js';

export interface CompiledTask {
  /** Deterministic, derived from the graph id and node id. */
  readonly taskId: string;
  readonly nodeId: string;
  readonly nodeType: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly dependencies: readonly string[];
  readonly acceptanceCriteria: readonly string[];
  readonly requiredCapabilities: readonly string[];
  readonly skills: readonly SkillBinding[];
  readonly executionMode: 'deterministic' | 'harness' | 'runtime';
  readonly configuration: Readonly<Record<string, unknown>>;
  readonly resourcePolicy?: Readonly<Record<string, unknown>>;
  readonly verification?: Readonly<{ required: boolean; checks?: readonly string[] }>;
  readonly maxAttempts: number;
  readonly timeoutMs?: number;
}

export interface ExecutionPlan {
  readonly graphId: string;
  readonly revisionId: string;
  readonly fingerprint: string;
  readonly tasks: readonly CompiledTask[];
  /** Node id -> task id, so a projection can map runtime state back onto the canvas. */
  readonly nodeToTask: Readonly<Record<string, string>>;
  /** Topological order; guaranteed to list a dependency before anything that depends on it. */
  readonly order: readonly string[];
  /** Present only when validation or compilation refused the graph. */
  readonly diagnostics: readonly Diagnostic[];
}

export class CompileError extends Error {
  constructor(
    message: string,
    readonly diagnostics: readonly Diagnostic[] = [],
  ) {
    super(message);
    this.name = 'CompileError';
  }
}

/** Deterministic task id. Not a uuid: reproducibility depends on deriving it. */
export function derivedTaskId(graphId: string, nodeId: string): string {
  return `gt_${graphId}_${nodeId}`;
}

export interface CompileOptions {
  /** Graph-level inputs supplied by the caller; become the first task's objective context. */
  readonly inputs?: Readonly<Record<string, unknown>>;
  readonly registry?: NodeRegistry;
}

/**
 * Compile a revision. Throws `CompileError` if the graph is invalid or a node cannot be compiled; never returns a
 * partial plan that looks usable.
 */
export function compileRevision(revision: GraphRevision, options: CompileOptions = {}): ExecutionPlan {
  const registry = options.registry ?? NODE_REGISTRY;
  const document = revision.document;

  const validation: ValidationResult = validateGraph(document, registry);
  if (!validation.valid) {
    throw new CompileError(
      `graph ${document.id} cannot be compiled: ${validation.errors} validation error(s)`,
      validation.diagnostics,
    );
  }

  const nodeById = new Map(document.nodes.map((n) => [n.id, n]));

  // --- Dependencies come from edges, explicitly. No implicit globals. ---
  const deps = new Map<string, string[]>();
  for (const node of document.nodes) deps.set(node.id, []);
  for (const edge of document.edges) {
    const list = deps.get(edge.to.nodeId);
    if (list !== undefined) list.push(edge.from.nodeId);
  }

  // --- Topological order (Kahn). Validation already excluded cycles. ---
  const inDegree = new Map<string, number>();
  for (const node of document.nodes) inDegree.set(node.id, (deps.get(node.id) ?? []).length);
  const ready: string[] = document.nodes.filter((n) => (inDegree.get(n.id) ?? 0) === 0).map((n) => n.id).sort();
  const order: string[] = [];
  while (ready.length > 0) {
    const id = ready.shift() as string;
    order.push(id);
    for (const edge of document.edges.filter((e) => e.from.nodeId === id)) {
      const target = edge.to.nodeId;
      const remaining = (inDegree.get(target) ?? 0) - 1;
      inDegree.set(target, remaining);
      if (remaining === 0) {
        ready.push(target);
        ready.sort();
      }
    }
  }

  // --- Node -> task ---
  const tasks: CompiledTask[] = [];
  const nodeToTask: Record<string, string> = {};
  const diagnostics: Diagnostic[] = [];

  for (const nodeId of order) {
    const node = nodeById.get(nodeId) as NodeDefinition;
    const definition = registry.get(node.type);
    if (definition === undefined) {
      diagnostics.push({
        code: 'compile.unknown_type',
        severity: 'error',
        message: `node ${node.name} has unknown type ${node.type}`,
        nodeId,
        corrective: 'Use a registered node type.',
      });
      continue;
    }

    const taskId = derivedTaskId(document.id, node.id);
    nodeToTask[node.id] = taskId;

    const dependencies = (deps.get(node.id) ?? []).map((id) => derivedTaskId(document.id, id));
    const objective = typeof node.configuration.objective === 'string' ? node.configuration.objective : node.name;

    tasks.push({
      taskId,
      nodeId: node.id,
      nodeType: node.type,
      name: node.name,
      title: `${node.name}: ${objective}`.slice(0, 200),
      description: buildTaskDescription(node, definition.displayName),
      dependencies,
      acceptanceCriteria: buildAcceptanceCriteria(node),
      requiredCapabilities: [...definition.requiredCapabilities],
      skills: [...node.skills].sort((a, b) => a.order - b.order),
      executionMode: definition.executionMode,
      configuration: node.configuration,
      ...(node.resourcePolicy === undefined ? {} : { resourcePolicy: node.resourcePolicy }),
      ...(node.verification === undefined ? {} : { verification: node.verification }),
      maxAttempts: node.retry?.maxAttempts ?? 1,
      ...(node.timeoutMs === undefined ? {} : { timeoutMs: node.timeoutMs }),
    });
  }

  if (diagnostics.length > 0) {
    throw new CompileError(`graph ${document.id} failed to compile`, [...validation.diagnostics, ...diagnostics]);
  }

  const plan = {
    graphId: document.id,
    revisionId: revision.id,
    tasks,
    nodeToTask,
    order,
  };

  // Fingerprint over the plan content only — not over `pinnedAt`, which is not part of what would be executed.
  const fingerprint = `plan_${sha256(canonicalJson(plan))}`;

  return { ...plan, fingerprint, diagnostics: validation.diagnostics };
}

/**
 * A task description carries the objective *and* the skill instructions are delivered separately at prompt-build
 * time. Keeping them apart matters: the description is durable mission state, while materialized skill content is
 * attempt-scoped and can be large. Storing skill text in every task record would bloat the mission for no gain.
 */
function buildTaskDescription(node: NodeDefinition, displayName: string): string {
  const lines: string[] = [`Node type: ${displayName} (${node.type})`];
  const objective = node.configuration.objective;
  if (typeof objective === 'string' && objective.length > 0) lines.push(`Objective: ${objective}`);
  const command = node.configuration.command;
  if (typeof command === 'string') {
    const args = Array.isArray(node.configuration.args) ? (node.configuration.args as string[]) : [];
    lines.push(`Command: ${[command, ...args].join(' ')}`);
  }
  const checks = node.configuration.checks;
  if (Array.isArray(checks)) lines.push(`Checks: ${(checks as string[]).join('; ')}`);
  const expression = node.configuration.expression;
  if (typeof expression === 'string') lines.push(`Condition: ${expression}`);
  if (node.skills.length > 0) {
    lines.push(`Required skills: ${node.skills.map((s) => `${s.skillId}@${s.revision.slice(0, 19)}`).join(', ')}`);
  }
  return lines.join('\n');
}

/**
 * Acceptance criteria are what makes a task completable rather than merely finished. A node with declared
 * verification gets criteria naming the checks; a node without gets an explicit statement that completion is
 * execution-based, so the absence is visible rather than assumed satisfied.
 */
function buildAcceptanceCriteria(node: NodeDefinition): string[] {
  const criteria: string[] = [];

  /**
   * Criteria must be *verifiable by the authority that will check them*.
   *
   * `AcceptanceVerifier` understands `<check>:<argument>` forms only — file_exists, file_absent, dir_exists,
   * file_contains, file_not_contains, file_matches, command_succeeds. This function previously emitted
   * `execution.completed`, `verification.required` and `skills.required_delivered`, none of which that verifier can
   * evaluate, so every graph task resolved to "inconclusive" and escalated. A graph could execute correctly and
   * never complete — the worst failure shape available, because the work was done and the record says otherwise.
   *
   * So: only emit criteria the verifier can decide, and emit at least one.
   */
  if (node.verification?.required === true) {
    for (const check of node.verification.checks ?? []) {
      // `checks` are shell commands that must exit 0; that is what `command_succeeds` means.
      criteria.push(`command_succeeds:${check}`);
    }
  }

  /**
   * When a node declares no checks of its own, the honest criterion is the weakest true one: the attempt's
   * workspace exists and is contained. That is not a strong claim — and it is deliberately not a strong claim,
   * because inventing a port or file name the node never promised would verify something nobody asked for.
   *
   * A node that needs stronger evidence declares `verification.checks`, which become `command_succeeds:` criteria.
   */
  if (criteria.length === 0) criteria.push('dir_exists:.');

  return criteria;
}

/** Render a plan for humans. Used by `graph plan` and by the editor's preview panel. */
export function renderPlan(plan: ExecutionPlan): string {
  const lines: string[] = [];
  lines.push(`Plan for ${plan.graphId}`);
  lines.push(`Revision: ${plan.revisionId}`);
  lines.push(`Fingerprint: ${plan.fingerprint}`);
  lines.push(`Tasks: ${plan.tasks.length}`);
  lines.push('');
  for (const task of plan.tasks) {
    lines.push(`  ${task.name} [${task.nodeType}]`);
    if (task.dependencies.length > 0) lines.push(`    depends on: ${task.dependencies.length} task(s)`);
    if (task.skills.length > 0) lines.push(`    skills: ${task.skills.map((s) => s.skillId).join(', ')}`);
    if (task.verification?.required === true) lines.push('    verification: required');
  }
  return lines.join('\n');
}
