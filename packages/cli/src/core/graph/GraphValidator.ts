/**
 * Graph validation.
 *
 * Validation is the gate between an editable draft and an executable revision. It runs before execution and on
 * every change, and it returns **every** diagnostic it can find in one pass, each naming the affected node, field
 * or edge and saying what to do about it. MD-008 §14 forbids an unexplained generic failure, and the reason is
 * practical: an author who has to fix errors one per save will make more mistakes, not fewer.
 *
 * Codes are stable strings so tests and the editor can assert on them without matching prose.
 */
import { NODE_REGISTRY, type NodeRegistry } from './NodeRegistry.js';
import { canConvert, isPortType, type GraphDocument, type NodeDefinition, type PortType } from './types.js';
import { validateExpression } from './expression.js';

export type DiagnosticSeverity = 'error' | 'warning';

export interface Diagnostic {
  readonly code: string;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly nodeId?: string;
  readonly edgeId?: string;
  readonly field?: string;
  /** What the author should do. Every error carries one. */
  readonly corrective?: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly diagnostics: readonly Diagnostic[];
  readonly errors: number;
  readonly warnings: number;
}

/**
 * Limits that make "unbounded" impossible. Conservative by design and not user-raisable, per §69.
 */
export const GRAPH_LIMITS = {
  maxNodes: 500,
  maxEdges: 2000,
  maxSubworkflowDepth: 3,
  maxRetryAttempts: 10,
} as const;

function error(code: string, message: string, extra: Partial<Diagnostic> = {}): Diagnostic {
  return { code, severity: 'error', message, ...extra };
}

function warn(code: string, message: string, extra: Partial<Diagnostic> = {}): Diagnostic {
  return { code, severity: 'warning', message, ...extra };
}

export function validateGraph(document: GraphDocument, registry: NodeRegistry = NODE_REGISTRY): ValidationResult {
  const diagnostics: Diagnostic[] = [];

  // --- Structural identity -------------------------------------------------
  if (!document.id || document.id.trim().length === 0) {
    diagnostics.push(error('graph.missing_id', 'Graph has no identity.', { corrective: 'Assign a graph id before saving.' }));
  }
  if (!document.name || document.name.trim().length === 0) {
    diagnostics.push(error('graph.missing_name', 'Graph has no name.', { field: 'name', corrective: 'Give the graph a display name.' }));
  }

  if (document.nodes.length === 0) {
    diagnostics.push(error('graph.empty', 'Graph has no nodes.', { corrective: 'Add at least one node.' }));
  }
  if (document.nodes.length > GRAPH_LIMITS.maxNodes) {
    diagnostics.push(
      error('graph.too_many_nodes', `Graph has ${document.nodes.length} nodes; the limit is ${GRAPH_LIMITS.maxNodes}.`, {
        corrective: 'Split the workflow into subworkflows or reduce node count.',
      }),
    );
  }
  if (document.edges.length > GRAPH_LIMITS.maxEdges) {
    diagnostics.push(
      error('graph.too_many_edges', `Graph has ${document.edges.length} edges; the limit is ${GRAPH_LIMITS.maxEdges}.`, {
        corrective: 'Reduce edge count.',
      }),
    );
  }

  // --- Duplicate identities ------------------------------------------------
  const seenNodeIds = new Map<string, number>();
  for (const node of document.nodes) {
    seenNodeIds.set(node.id, (seenNodeIds.get(node.id) ?? 0) + 1);
  }
  for (const [id, count] of seenNodeIds) {
    if (count > 1) {
      diagnostics.push(
        error('graph.duplicate_node_id', `Node id '${id}' appears ${count} times.`, {
          nodeId: id,
          corrective: 'Node ids must be unique. This is a structural bug, not a naming choice.',
        }),
      );
    }
  }

  // Display names may collide — MD-008 §11 says so explicitly — but the author should know.
  const byName = new Map<string, string[]>();
  for (const node of document.nodes) {
    byName.set(node.name, [...(byName.get(node.name) ?? []), node.id]);
  }
  for (const [name, ids] of byName) {
    if (ids.length > 1) {
      diagnostics.push(
        warn('graph.duplicate_display_name', `Display name '${name}' is used by ${ids.length} nodes.`, {
          corrective: 'This is allowed — identities are distinct — but rename if it confuses readers.',
        }),
      );
    }
  }

  const nodeById = new Map<string, NodeDefinition>(document.nodes.map((n) => [n.id, n]));

  // --- Per-node validation -------------------------------------------------
  for (const node of document.nodes) {
    const definition = registry.get(node.type);
    if (definition === undefined) {
      diagnostics.push(
        error('node.unknown_type', `Node '${node.name}' has unknown type '${node.type}'.`, {
          nodeId: node.id,
          field: 'type',
          corrective: `Use a registered type. Known types: ${registry.list().map((d) => d.type).join(', ')}.`,
        }),
      );
      continue;
    }
    if (definition.version !== node.schemaVersion) {
      diagnostics.push(
        error(
          'node.schema_version',
          `Node '${node.name}' declares schema version ${node.schemaVersion}; type '${node.type}' is version ${definition.version}.`,
          { nodeId: node.id, field: 'schemaVersion', corrective: 'Migrate the node to the supported schema version.' },
        ),
      );
    }
    if (!definition.available) {
      diagnostics.push(
        error('node.unavailable', `Node '${node.name}' uses type '${node.type}', which has no implementation.`, {
          nodeId: node.id,
          corrective: 'Remove the node or replace it with an available type. The editor shows it as unavailable for this reason.',
        }),
      );
    }

    const config = registry.validateConfiguration(node.type, node.configuration);
    for (const message of config.errors) {
      diagnostics.push(
        error('node.configuration', `Node '${node.name}': ${message}`, {
          nodeId: node.id,
          field: 'configuration',
          corrective: 'Correct the configuration field named in the message.',
        }),
      );
    }

    // Declared ports must match the registry exactly. A node cannot invent an input out of thin air.
    for (const port of node.inputs) {
      if (!isPortType(port.type)) {
        diagnostics.push(
          error('node.port_type', `Node '${node.name}' input '${port.name}' has unknown type '${port.type}'.`, {
            nodeId: node.id,
            field: port.name,
            corrective: `Use one of the defined port types.`,
          }),
        );
      }
      if (port.type === 'collection' && port.maxItems !== undefined && port.maxItems <= 0) {
        diagnostics.push(
          error('node.collection_bound', `Node '${node.name}' input '${port.name}' has a non-positive maxItems.`, {
            nodeId: node.id,
            field: port.name,
            corrective: 'Collection bounds must be positive, or omitted for a safe default.',
          }),
        );
      }
    }

    if (node.retry !== undefined) {
      if (node.retry.maxAttempts < 1 || node.retry.maxAttempts > GRAPH_LIMITS.maxRetryAttempts) {
        diagnostics.push(
          error(
            'node.retry_bound',
            `Node '${node.name}' declares maxAttempts ${node.retry.maxAttempts}; allowed range is 1..${GRAPH_LIMITS.maxRetryAttempts}.`,
            { nodeId: node.id, field: 'retry', corrective: 'Set a bounded retry count.' },
          ),
        );
      }
    }

    if (node.skills.length > 0 && !definition.supportsSkills) {
      diagnostics.push(
        error('node.skills_unsupported', `Node '${node.name}' (${node.type}) cannot accept skills.`, {
          nodeId: node.id,
          field: 'skills',
          corrective: 'Remove the skill bindings or use a node type that supports them.',
        }),
      );
    }

    // Skill bindings must pin a revision. "Latest" is not a valid revision and would break reproducibility.
    for (const binding of node.skills) {
      if (!binding.revision || binding.revision.trim().length === 0) {
        diagnostics.push(
          error('node.skill_unpinned', `Node '${node.name}' skill '${binding.skillId}' has no pinned revision.`, {
            nodeId: node.id,
            field: 'skills',
            corrective: 'Pin an exact skill revision. A graph execution must remain reproducible.',
          }),
        );
      }
    }

    // Condition nodes carry an expression; validate it now, not at runtime.
    if (node.type === 'control.condition') {
      const expression = node.configuration.expression;
      if (typeof expression === 'string') {
        const problem = validateExpression(expression);
        if (problem !== undefined) {
          diagnostics.push(
            error('node.invalid_expression', `Node '${node.name}' has an invalid expression: ${problem}`, {
              nodeId: node.id,
              field: 'expression',
              corrective: 'Correct the expression syntax.',
            }),
          );
        }
      }
    }
  }

  // --- Edge validation -----------------------------------------------------
  const seenEdgeIds = new Set<string>();
  for (const edge of document.edges) {
    if (seenEdgeIds.has(edge.id)) {
      diagnostics.push(
        error('edge.duplicate_id', `Edge id '${edge.id}' appears more than once.`, {
          edgeId: edge.id,
          corrective: 'Edge ids must be unique.',
        }),
      );
    }
    seenEdgeIds.add(edge.id);

    const from = nodeById.get(edge.from.nodeId);
    const to = nodeById.get(edge.to.nodeId);
    if (from === undefined) {
      diagnostics.push(
        error('edge.missing_source', `Edge '${edge.id}' references missing source node '${edge.from.nodeId}'.`, {
          edgeId: edge.id,
          corrective: 'Remove the edge or restore the node it points from.',
        }),
      );
      continue;
    }
    if (to === undefined) {
      diagnostics.push(
        error('edge.missing_target', `Edge '${edge.id}' references missing target node '${edge.to.nodeId}'.`, {
          edgeId: edge.id,
          corrective: 'Remove the edge or restore the node it points to.',
        }),
      );
      continue;
    }

    const outPort = from.outputs.find((p) => p.name === edge.from.port);
    const inPort = to.inputs.find((p) => p.name === edge.to.port);
    if (outPort === undefined) {
      diagnostics.push(
        error(
          'edge.missing_output_port',
          `Edge '${edge.id}' reads output '${edge.from.port}' which node '${from.name}' does not declare.`,
          {
            edgeId: edge.id,
            nodeId: from.id,
            corrective: `Available outputs: ${from.outputs.map((p) => p.name).join(', ') || 'none'}.`,
          },
        ),
      );
      continue;
    }
    if (inPort === undefined) {
      diagnostics.push(
        error(
          'edge.missing_input_port',
          `Edge '${edge.id}' writes input '${edge.to.port}' which node '${to.name}' does not declare.`,
          {
            edgeId: edge.id,
            nodeId: to.id,
            corrective: `Available inputs: ${to.inputs.map((p) => p.name).join(', ') || 'none'}.`,
          },
        ),
      );
      continue;
    }

    if (!canConvert(outPort.type, inPort.type)) {
      diagnostics.push(
        error(
          'edge.incompatible_ports',
          `Edge '${edge.id}' connects ${outPort.type} output '${outPort.name}' to ${inPort.type} input '${inPort.name}'.`,
          {
            edgeId: edge.id,
            corrective: 'Insert an explicit conversion node, or connect ports of compatible types.',
          },
        ),
      );
    }

    if (edge.condition !== undefined) {
      const problem = validateExpression(edge.condition);
      if (problem !== undefined) {
        diagnostics.push(
          error('edge.invalid_condition', `Edge '${edge.id}' has an invalid condition: ${problem}`, {
            edgeId: edge.id,
            field: 'condition',
            corrective: 'Correct the condition expression.',
          }),
        );
      }
    }
  }

  // --- Missing mandatory inputs -------------------------------------------
  for (const node of document.nodes) {
    for (const input of node.inputs) {
      if (!input.required) continue;
      if (input.default !== undefined) continue;
      const connected = document.edges.some((e) => e.to.nodeId === node.id && e.to.port === input.name);
      if (!connected) {
        diagnostics.push(
          error(
            'node.missing_required_input',
            `Node '${node.name}' requires input '${input.name}' but nothing is connected to it.`,
            {
              nodeId: node.id,
              field: input.name,
              corrective: 'Connect a compatible output, or set a default value for optional operation.',
            },
          ),
        );
      }
    }
  }

  // --- Cycles --------------------------------------------------------------
  // A cycle among dependency edges would make readiness unsatisfiable forever. Data cycles are equally fatal.
  const adjacency = new Map<string, string[]>();
  for (const node of document.nodes) adjacency.set(node.id, []);
  for (const edge of document.edges) {
    adjacency.get(edge.from.nodeId)?.push(edge.to.nodeId);
  }
  const cycle = findCycle(adjacency);
  if (cycle !== undefined) {
    diagnostics.push(
      error('graph.cycle', `Graph contains a cycle: ${cycle.join(' → ')}.`, {
        corrective: 'Break the cycle. Unbounded cycles are excluded from Phase 08.',
      }),
    );
  }

  // --- Unreachable nodes ---------------------------------------------------
  const roots = document.nodes.filter(
    (n) => !document.edges.some((e) => e.to.nodeId === n.id),
  );
  const reachable = new Set<string>();
  const queue = roots.map((n) => n.id);
  while (queue.length > 0) {
    const id = queue.shift() as string;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const next of adjacency.get(id) ?? []) queue.push(next);
  }
  for (const node of document.nodes) {
    if (!reachable.has(node.id) && cycle === undefined) {
      diagnostics.push(
        warn('node.unreachable', `Node '${node.name}' is not reachable from any root.`, {
          nodeId: node.id,
          corrective: 'Connect it to the workflow or remove it.',
        }),
      );
    }
  }

  // --- Output definitions --------------------------------------------------
  const terminalNodes = document.nodes.filter((n) => !document.edges.some((e) => e.from.nodeId === n.id));
  if (document.nodes.length > 0 && terminalNodes.length === 0 && cycle === undefined) {
    diagnostics.push(
      error('graph.no_terminal', 'Graph has no terminal node; every node has an outgoing edge.', {
        corrective: 'Add an output node so the workflow has a defined result.',
      }),
    );
  }

  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.filter((d) => d.severity === 'warning').length;
  return { valid: errors === 0, diagnostics, errors, warnings };
}

function findCycle(adjacency: ReadonlyMap<string, readonly string[]>): string[] | undefined {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();
  for (const id of adjacency.keys()) color.set(id, WHITE);
  const stack: string[] = [];

  const visit = (id: string): string[] | undefined => {
    color.set(id, GRAY);
    stack.push(id);
    for (const next of adjacency.get(id) ?? []) {
      const state = color.get(next) ?? WHITE;
      if (state === GRAY) {
        const start = stack.indexOf(next);
        return [...stack.slice(start), next];
      }
      if (state === WHITE) {
        const found = visit(next);
        if (found !== undefined) return found;
      }
    }
    stack.pop();
    color.set(id, BLACK);
    return undefined;
  };

  for (const id of adjacency.keys()) {
    if ((color.get(id) ?? WHITE) === WHITE) {
      const found = visit(id);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/** Type-level helper so callers can describe a port without importing PortType everywhere. */
export type { PortType };
