/**
 * Node registry — the single source of node capabilities and configuration schemas.
 *
 * The visual editor and the CLI both read this registry. A node type that is not registered cannot be authored,
 * validated or compiled, and a registered type that is not implemented reports `available: false` so the editor
 * shows it accurately as unsupported rather than pretending.
 *
 * ## Why configuration is validated here, not per call site
 *
 * A node becomes executable by passing this validator. If each consumer validated its own way, "valid in the
 * editor, rejected at compile time" would be a normal Tuesday. One schema, one error shape, one place to fix.
 */
import type { NodeTypeId, PortDefinition, SideEffect } from './types.js';

export type NodeFamily =
  | 'input'
  | 'intelligence'
  | 'resource'
  | 'agent'
  | 'command'
  | 'data'
  | 'control'
  | 'parallel'
  | 'git'
  | 'verification'
  | 'human'
  | 'artifact'
  | 'subworkflow'
  | 'output';

export interface ConfigField {
  readonly name: string;
  readonly type: 'string' | 'number' | 'boolean' | 'enum' | 'string[]' | 'record';
  readonly required: boolean;
  readonly description: string;
  readonly options?: readonly string[];
  readonly default?: unknown;
}

export interface NodeTypeDefinition {
  readonly type: NodeTypeId;
  readonly version: number;
  readonly family: NodeFamily;
  readonly displayName: string;
  readonly description: string;
  /**
   * `false` means the type is declared for schema completeness but has no production implementation yet. The
   * editor must render it as unavailable and validation must refuse a graph that places one.
   */
  readonly available: boolean;
  readonly configuration: readonly ConfigField[];
  readonly inputs: readonly PortDefinition[];
  readonly outputs: readonly PortDefinition[];
  readonly sideEffects: readonly SideEffect[];
  readonly supportsSkills: boolean;
  /** Capability axes this node demands of the harness, from the universal adapter vocabulary. */
  readonly requiredCapabilities: readonly string[];
  readonly executionMode: 'deterministic' | 'harness' | 'runtime';
}

const port = (
  name: string,
  type: PortDefinition['type'],
  required = false,
  description?: string,
): PortDefinition => ({ name, type, required, ...(description === undefined ? {} : { description }) });

/**
 * Node types are deliberately few and configurable. MD-008 §16 warns against one hard-coded node per language or
 * activity; testing, coding and review are *configurations* of `harness.execute`, differing in objective and
 * attached skills, not in type.
 */
const REGISTRY: readonly NodeTypeDefinition[] = [
  {
    type: 'input.objective',
    version: 1,
    family: 'input',
    displayName: 'Objective input',
    description: 'Supplies the objective text and structured inputs for the workflow.',
    available: true,
    configuration: [
      { name: 'objective', type: 'string', required: true, description: 'What this workflow is for.' },
      { name: 'variables', type: 'record', required: false, description: 'Named graph input defaults.' },
    ],
    inputs: [],
    outputs: [port('objective', 'text', true), port('variables', 'record')],
    sideEffects: ['none'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'deterministic',
  },
  {
    type: 'harness.execute',
    version: 1,
    family: 'agent',
    displayName: 'Agent execution',
    description:
      'Runs an engineering objective through an eligible harness. Attach skills to define its methodology.',
    available: true,
    configuration: [
      { name: 'objective', type: 'string', required: true, description: 'The engineering objective for this node.' },
      {
        name: 'role',
        type: 'enum',
        required: false,
        description: 'Role this node plays for collaborative memory.',
        options: ['implementation', 'review', 'remediation', 'verification'],
        default: 'implementation',
      },
      { name: 'expectedOutputs', type: 'string[]', required: false, description: 'Named outputs this node must produce.' },
    ],
    inputs: [port('context', 'record'), port('objective', 'text')],
    outputs: [port('result', 'record', true), port('outcome', 'outcome', true)],
    sideEffects: ['write', 'execute'],
    supportsSkills: true,
    requiredCapabilities: ['nonInteractiveExecution'],
    executionMode: 'harness',
  },
  {
    type: 'command.run',
    version: 1,
    family: 'command',
    displayName: 'Authorized command',
    description: 'Runs one permitted deterministic command through the existing command-execution authority.',
    available: true,
    configuration: [
      { name: 'command', type: 'string', required: true, description: 'Executable to run.' },
      { name: 'args', type: 'string[]', required: false, description: 'Arguments, in order.' },
      { name: 'expectExitCode', type: 'number', required: false, description: 'Exit code that counts as success.', default: 0 },
      { name: 'timeoutMs', type: 'number', required: false, description: 'Maximum process runtime in milliseconds (1–300000).', default: 30000 },
    ],
    inputs: [port('workspace', 'workspace')],
    outputs: [port('exitCode', 'number', true), port('stdout', 'text'), port('result', 'record', true)],
    sideEffects: ['execute'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'runtime',
  },
  {
    type: 'verification.check',
    version: 1,
    family: 'verification',
    displayName: 'Verification',
    description:
      'Runs deterministic checks and decides the node outcome. A harness claim cannot override a failing check.',
    available: true,
    configuration: [
      { name: 'checks', type: 'string[]', required: true, description: 'Commands that must all exit 0.' },
      { name: 'requireIndependent', type: 'boolean', required: false, description: 'Require independent verification evidence.', default: true },
    ],
    inputs: [port('subject', 'artifact'), port('workspace', 'workspace'), port('context', 'record')],
    outputs: [port('verified', 'verification', true), port('result', 'record', true)],
    sideEffects: ['read', 'execute'],
    supportsSkills: true,
    requiredCapabilities: [],
    executionMode: 'runtime',
  },
  {
    type: 'control.condition',
    version: 1,
    family: 'control',
    displayName: 'Condition',
    description: 'Evaluates one restricted boolean expression and selects an output branch.',
    available: true,
    configuration: [
      { name: 'expression', type: 'string', required: true, description: 'Restricted expression, e.g. exitCode == 0.' },
    ],
    inputs: [port('value', 'record', true)],
    outputs: [port('true', 'boolean', true), port('false', 'boolean', true)],
    sideEffects: ['none'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'deterministic',
  },
  {
    type: 'control.join',
    version: 1,
    family: 'control',
    displayName: 'Join',
    description: 'Wait for declared predecessor semantics: all succeeded, or all settled.',
    available: true,
    configuration: [
      {
        name: 'mode',
        type: 'enum',
        required: true,
        description: 'Completion semantics. There is no implicit default.',
        options: ['all_succeeded', 'all_settled', 'required_subset'],
      },
      { name: 'required', type: 'string[]', required: false, description: 'For required_subset: which inputs must succeed.' },
    ],
    inputs: [port('in', 'record', true)],
    outputs: [port('joined', 'record', true)],
    sideEffects: ['none'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'deterministic',
  },
  {
    type: 'human.approval',
    version: 1,
    family: 'human',
    displayName: 'Approval',
    description: 'Requests a scoped human approval and blocks until it is granted or refused.',
    available: true,
    configuration: [
      { name: 'action', type: 'string', required: true, description: 'The protected action being approved.' },
      { name: 'scope', type: 'string', required: true, description: 'What exactly is being approved.' },
    ],
    inputs: [port('subject', 'artifact')],
    outputs: [port('approval', 'approval', true)],
    sideEffects: ['none'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'runtime',
  },
  {
    type: 'git.integrate',
    version: 1,
    family: 'git',
    displayName: 'Git integration',
    description: 'Integrates an authorized changeset through the existing Git authority and approval gate.',
    available: true,
    configuration: [
      { name: 'strategy', type: 'enum', required: true, description: 'Integration strategy.', options: ['merge', 'squash'] },
      { name: 'targetBranch', type: 'string', required: false, description: 'Protected branch receiving verified task changesets.', default: 'main' },
      { name: 'requireApproval', type: 'boolean', required: false, description: 'Require a target-scoped approval node first.', default: true },
    ],
    inputs: [port('approval', 'approval'), port('workspace', 'workspace')],
    outputs: [port('revision', 'record', true)],
    sideEffects: ['write'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'runtime',
  },
  {
    type: 'control.wait',
    version: 1,
    family: 'control',
    displayName: 'Wait for resume',
    description: 'Durably pauses this node until an explicit operator resume action is recorded.',
    available: true,
    configuration: [
      { name: 'resumeKey', type: 'string', required: true, description: 'Stable resume key identifying this wait gate.' },
      { name: 'delayMs', type: 'number', required: false, description: 'Optional durable minimum delay before explicit resume (0–86400000 ms).' },
    ],
    inputs: [port('subject', 'artifact')],
    outputs: [port('resumed', 'record', true)],
    sideEffects: ['none'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'runtime',
  },
  {
    type: 'data.transform',
    version: 1,
    family: 'data',
    displayName: 'Data transformation',
    description: 'Applies a bounded set of scalar expressions to an incoming record.',
    available: true,
    configuration: [{ name: 'mapping', type: 'record', required: true, description: 'Output field to restricted expression mappings.' }],
    inputs: [port('value', 'record', true)],
    outputs: [port('result', 'record', true)],
    sideEffects: ['none'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'deterministic',
  },
  {
    type: 'artifact.publish',
    version: 1,
    family: 'artifact',
    displayName: 'Publish artifact reference',
    description: 'Admits one workspace-relative file against an actual producer task and emits a digest-pinned typed artifact.',
    available: true,
    configuration: [{ name: 'path', type: 'string', required: true, description: 'Workspace-relative regular file path to admit.' }],
    inputs: [port('source', 'record', true)],
    outputs: [port('artifact', 'artifact', true)],
    sideEffects: ['read'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'deterministic',
  },
  {
    type: 'output.result',
    version: 1,
    family: 'output',
    displayName: 'Output',
    description: 'Produces the workflow result. Does not by itself establish verified completion.',
    available: true,
    configuration: [
      { name: 'format', type: 'enum', required: false, description: 'Result shape.', options: ['record', 'text'], default: 'record' },
    ],
    inputs: [port('value', 'record'), port('decision', 'boolean'), port('items', 'collection')],
    outputs: [port('result', 'record', true)],
    sideEffects: ['none'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'deterministic',
  },
  // --- Declared but not yet implemented. Present so the editor shows them honestly as unavailable. ---
  {
    type: 'intelligence.plan',
    version: 1,
    family: 'intelligence',
    displayName: 'Planning (unavailable)',
    description: 'Optional AI planning assistance. Not implemented in Phase 08.',
    available: false,
    configuration: [],
    inputs: [port('objective', 'text', true)],
    outputs: [port('plan', 'record')],
    sideEffects: ['network'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'harness',
  },
  {
    type: 'input.collection',
    version: 1,
    family: 'input',
    displayName: 'Finite collection input',
    description: 'Supplies a bounded structured collection for finite parallel expansion.',
    available: true,
    configuration: [{ name: 'values', type: 'record', required: false, description: 'Default finite collection; caller may override with graph input collection.' }],
    inputs: [],
    outputs: [port('items', 'collection', true)],
    sideEffects: ['none'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'deterministic',
  },
  {
    type: 'parallel.fanout',
    version: 1,
    family: 'parallel',
    displayName: 'Bounded fan-out',
    description: 'Expands one validated finite collection into stable, bounded harness tasks.',
    available: true,
    configuration: [
      { name: 'maxItems', type: 'number', required: true, description: 'Maximum expanded items (1–100).', default: 25 },
      { name: 'objectiveTemplate', type: 'string', required: true, description: 'Per-item task objective; {item} is replaced with the canonical item JSON.' },
      { name: 'checks', type: 'string[]', required: true, description: 'Independent acceptance criteria required for each expanded task.' },
      { name: 'maxConcurrency', type: 'number', required: false, description: 'Maximum concurrent expanded tasks (1–16).', default: 4 },
    ],
    inputs: [port('collection', 'collection', true)],
    outputs: [port('results', 'collection', true)],
    sideEffects: ['execute'],
    supportsSkills: true,
    requiredCapabilities: ['nonInteractiveExecution'],
    executionMode: 'runtime',
  },
  {
    type: 'subworkflow.invoke',
    version: 1,
    family: 'subworkflow',
    displayName: 'Pinned subworkflow',
    description: 'Invokes one immutable, pinned workflow revision through the existing graph runtime.',
    available: true,
    configuration: [
      { name: 'revisionId', type: 'string', required: true, description: 'Immutable published graph revision id to invoke.' },
      { name: 'inputMapping', type: 'record', required: false, description: 'Child declared input name to parent incoming input field mapping.' },
      { name: 'outputMapping', type: 'record', required: false, description: 'Parent output field to immutable child output node id mapping.' },
    ],
    inputs: [port('inputs', 'record')],
    outputs: [port('outputs', 'record')],
    sideEffects: ['execute'],
    supportsSkills: false,
    requiredCapabilities: [],
    executionMode: 'deterministic',
  },
];

export class NodeRegistry {
  private readonly byType = new Map<string, NodeTypeDefinition>(REGISTRY.map((d) => [d.type, d]));

  get(type: string): NodeTypeDefinition | undefined {
    return this.byType.get(type);
  }

  has(type: string): boolean {
    return this.byType.has(type);
  }

  list(): NodeTypeDefinition[] {
    return [...this.byType.values()].sort((a, b) => a.type.localeCompare(b.type));
  }

  /** Only types with a production implementation. Used by the compiler to refuse unavailable nodes. */
  available(): NodeTypeDefinition[] {
    return this.list().filter((d) => d.available);
  }

  byFamily(family: NodeFamily): NodeTypeDefinition[] {
    return this.list().filter((d) => d.family === family);
  }

  /**
   * Validate a node's configuration against its declared schema.
   *
   * Returns every problem rather than the first: an author fixing one field at a time because the validator stops
   * at the first error is a poor experience and a slow one.
   */
  validateConfiguration(
    type: string,
    configuration: Readonly<Record<string, unknown>>,
  ): { ok: boolean; errors: string[] } {
    const definition = this.byType.get(type);
    if (definition === undefined) return { ok: false, errors: [`unknown node type '${type}'`] };
    const errors: string[] = [];

    const declared = new Set(definition.configuration.map((f) => f.name));
    for (const key of Object.keys(configuration)) {
      if (!declared.has(key)) errors.push(`unknown configuration field '${key}' for type '${type}'`);
    }

    for (const field of definition.configuration) {
      const value = configuration[field.name];
      if (value === undefined || value === null) {
        if (field.required) errors.push(`missing required configuration field '${field.name}'`);
        continue;
      }
      const kind = Array.isArray(value) ? 'array' : typeof value;
      switch (field.type) {
        case 'string':
          if (kind !== 'string') errors.push(`field '${field.name}' must be a string`);
          break;
        case 'number':
          if (kind !== 'number') errors.push(`field '${field.name}' must be a number`);
          break;
        case 'boolean':
          if (kind !== 'boolean') errors.push(`field '${field.name}' must be a boolean`);
          break;
        case 'string[]':
          if (kind !== 'array' || !(value as unknown[]).every((v) => typeof v === 'string')) {
            errors.push(`field '${field.name}' must be an array of strings`);
          }
          break;
        case 'record':
          if (kind !== 'object' || Array.isArray(value)) errors.push(`field '${field.name}' must be a record`);
          break;
        case 'enum':
          if (kind !== 'string' || !(field.options ?? []).includes(value as string)) {
            errors.push(`field '${field.name}' must be one of: ${(field.options ?? []).join(', ')}`);
          }
          break;
      }
    }
    return { ok: errors.length === 0, errors };
  }
}

/** Shared instance: the editor and CLI must not each construct a divergent registry. */
export const NODE_REGISTRY = new NodeRegistry();
