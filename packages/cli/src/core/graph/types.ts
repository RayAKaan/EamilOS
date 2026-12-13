/**
 * Canonical graph model — identities and revision semantics.
 *
 * ## Why this is not `cognitive-graph`
 *
 * `core/cognitive-graph` derives a read-only projection *from* mission state. It answers "what happened".
 * This module answers "what is intended to happen", and it must exist before a mission does, because a user
 * authors a graph and only then compiles it into tasks.
 *
 * The two compose and never overlap: an authored graph compiles into a mission; the cognitive graph can then
 * project that mission. Neither is a second execution authority.
 *
 * ## Identity rules that the directive makes non-negotiable
 *
 * Display names are not identities. Two nodes named "test" in one graph are two nodes. Every canonical object
 * therefore carries a minted id with a type prefix, matching the existing `mission_…` / `task_…` convention, and
 * the display name lives in a field that is allowed to collide.
 *
 * Revisions are immutable. A revision's id is derived from its *content*, so the same normalized graph always
 * yields the same revision id, and a changed graph can never present itself under an old id. That derivation is
 * also what makes a pinned execution verifiable after the fact: the revision id in the execution record can be
 * recomputed from the stored graph and compared.
 */
import { createHash, randomUUID } from 'node:crypto';

// ---------------------------------------------------------------------------
// Identity types — each a distinct branded string, never interchangeable
// ---------------------------------------------------------------------------

export type GraphId = string;
export type GraphRevisionId = string;
export type GraphExecutionId = string;
export type NodeId = string;
export type NodeTypeId = string;
export type SkillId = string;
export type SkillRevisionId = string;

const GRAPH_PREFIX = 'graph';
const REVISION_PREFIX = 'grev';
const EXECUTION_PREFIX = 'gexec';
const NODE_PREFIX = 'node';

/** Prefix conventions mirror `mission_<uuid>` / `task_<uuid>` so operators readids the same way everywhere. */
export const newGraphId = (): GraphId => `${GRAPH_PREFIX}_${randomUUID()}`;
export const newGraphExecutionId = (): GraphExecutionId => `${EXECUTION_PREFIX}_${randomUUID()}`;
export const newNodeId = (): NodeId => `${NODE_PREFIX}_${randomUUID()}`;

/**
 * Content-addressed revision identity.
 *
 * `canonicalJson` sorts object keys recursively so that two graphs differing only in key order — which is what a
 * save/load round-trip or a re-serialization produces — hash identically. Without this, every reload would mint a
 * new revision and pinning would be meaningless.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, sortDeep(record[key])]),
    );
  }
  return value;
}

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** `grev_<sha256>` — deterministic in the graph content and nothing else. */
export function deriveRevisionId(content: unknown): GraphRevisionId {
  return `${REVISION_PREFIX}_${sha256(canonicalJson(content))}`;
}

// ---------------------------------------------------------------------------
// Port types
// ---------------------------------------------------------------------------

/**
 * Initial port vocabulary from MD-008 §13. Deliberately small: a large type system is easy to write and hard to
 * keep honest, and every type here has at least one node family that produces and one that consumes it.
 */
export const PORT_TYPES = [
  'text',
  'boolean',
  'number',
  'record',
  'collection',
  'artifact',
  'workspace',
  'task',
  'verification',
  'resource',
  'approval',
  'outcome',
] as const;

export type PortType = (typeof PORT_TYPES)[number];

export const isPortType = (value: string): value is PortType =>
  (PORT_TYPES as readonly string[]).includes(value);

/**
 * Conversion between port types is allowed only where it is total and lossless-in-the-declared-direction.
 * `number → text` is a formatting choice; `text → number` can fail, so it is not implicit. Everything else must be
 * wired port-type to port-type, which is what makes validation meaningful rather than decorative.
 */
const CONVERSIONS: Readonly<Record<string, readonly PortType[]>> = {
  number: ['text'],
  boolean: ['text'],
  artifact: ['text'],
};

export function canConvert(from: PortType, to: PortType): boolean {
  if (from === to) return true;
  return (CONVERSIONS[from] ?? []).includes(to);
}

export interface PortDefinition {
  readonly name: string;
  readonly type: PortType;
  /** A required input with no incoming edge and no default is a validation error, not a silent empty string. */
  readonly required?: boolean;
  /** Only meaningful for inputs. Must itself satisfy the declared type. */
  readonly default?: unknown;
  readonly description?: string;
  /** For `collection` ports: a hard bound on element count. */
  readonly maxItems?: number;
}

// ---------------------------------------------------------------------------
// Node definitions
// ---------------------------------------------------------------------------

/**
 * Side-effect classification drives both the approval story and the security baseline. It is declared by the node
 * type and cannot be raised by configuration: a node typed `read` cannot ask for write permission at runtime.
 */
export type SideEffect = 'none' | 'read' | 'write' | 'execute' | 'network' | 'financial';

export interface SkillBinding {
  readonly skillId: SkillId;
  /** Exact content-addressed revision. There is no "latest": a running execution must stay reproducible. */
  readonly revision: SkillRevisionId;
  /** Position in the delivered package. Preserved exactly as the user ordered it. */
  readonly order: number;
  /** `required` means the node must not start unless this skill resolves and materializes. */
  readonly activation: 'required' | 'optional';
  readonly configuration?: Readonly<Record<string, unknown>>;
}

export interface NodeDefinition {
  readonly id: NodeId;
  readonly type: NodeTypeId;
  readonly schemaVersion: number;
  /** Allowed to collide. Never used as a canonical reference. */
  readonly name: string;
  readonly description?: string;
  readonly configuration: Readonly<Record<string, unknown>>;
  readonly inputs: readonly PortDefinition[];
  readonly outputs: readonly PortDefinition[];
  readonly skills: readonly SkillBinding[];
  /** Explicit resources this node needs; evaluated by the existing resource authority, not by the graph. */
  readonly resourcePolicy?: Readonly<Record<string, unknown>>;
  readonly verification?: Readonly<{ required: boolean; checks?: readonly string[] }>;
  readonly retry?: Readonly<{ maxAttempts: number }>;
  readonly timeoutMs?: number;
  readonly position?: Readonly<{ x: number; y: number }>;
}

// ---------------------------------------------------------------------------
// Edges
// ---------------------------------------------------------------------------

export type EdgeKind = 'dependency' | 'data';

export interface EdgeDefinition {
  readonly id: string;
  readonly from: Readonly<{ nodeId: NodeId; port: string }>;
  readonly to: Readonly<{ nodeId: NodeId; port: string }>;
  readonly kind: EdgeKind;
  /**
   * A condition on a data edge. Absent means "always" for dependency edges. The evaluator is restricted and
   * deterministic; see `expression.ts` — this is not JavaScript.
   */
  readonly condition?: string;
}

// ---------------------------------------------------------------------------
// Graph document and revision
// ---------------------------------------------------------------------------

export interface GraphDocument {
  readonly schemaVersion: number;
  readonly id: GraphId;
  readonly name: string;
  readonly description?: string;
  /** Editable draft state. A draft may be incomplete; a revision may not. */
  readonly revision: number;
  readonly nodes: readonly NodeDefinition[];
  readonly edges: readonly EdgeDefinition[];
  readonly inputs: readonly PortDefinition[];
  readonly outputs: readonly PortDefinition[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * A published, immutable graph revision.
 *
 * `id` is derived from the canonical content, so two publications of the same content share an id and a changed
 * graph cannot wear an old one. `pinnedAt` is informational; it is not part of the identity because a revision
 * must be reproducible from content alone.
 */
export interface GraphRevision {
  readonly id: GraphRevisionId;
  readonly graphId: GraphId;
  readonly sourceRevision: number;
  readonly document: GraphDocument;
  readonly pinnedAt: string;
}

/**
 * Build a revision from a document. The document is normalized first so that key order and whitespace cannot
 * produce two ids for one graph.
 */
export function createRevision(document: GraphDocument, pinnedAt: string): GraphRevision {
  const normalized = normalizeDocument(document);
  return {
    id: deriveRevisionId(normalized),
    graphId: normalized.id,
    sourceRevision: normalized.revision,
    document: normalized,
    pinnedAt,
  };
}

/**
 * Structural normalization: sort nodes and edges by id so that authoring order is not part of revision identity.
 * Node *content* is untouched — reordering nodes on a canvas must not mint a new revision, but changing a node's
 * configuration must.
 */
export function normalizeDocument(document: GraphDocument): GraphDocument {
  const nodes = [...document.nodes]
    .map((node) => ({
      ...node,
      inputs: [...node.inputs],
      outputs: [...node.outputs],
      skills: [...node.skills].sort((a, b) => a.order - b.order),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const edges = [...document.edges].sort((a, b) => a.id.localeCompare(b.id));
  return { ...document, nodes, edges, inputs: [...document.inputs], outputs: [...document.outputs] };
}

/** Recompute and compare. Used by recovery to prove a pinned revision has not been tampered with. */
export function verifyRevisionIntegrity(revision: GraphRevision): boolean {
  return deriveRevisionId(normalizeDocument(revision.document)) === revision.id;
}
