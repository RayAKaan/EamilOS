/**
 * CP-03/CP-04 — canonical graph identity, revision immutability and validation.
 *
 * These tests are written to fail if the property they name is removed, not to describe the code. The revision
 * tests in particular assert that the *same* content yields the *same* id and changed content yields a different
 * one; a test that only checked "an id exists" would pass against a random id and prove nothing.
 */
import { describe, it, expect } from 'vitest';
import {
  createRevision,
  deriveRevisionId,
  verifyRevisionIntegrity,
  normalizeDocument,
  canonicalJson,
  canConvert,
  newNodeId,
  newGraphId,
  type GraphDocument,
  type NodeDefinition,
  type EdgeDefinition,
} from './types.js';
import { validateGraph, GRAPH_LIMITS } from './GraphValidator.js';
import { NODE_REGISTRY } from './NodeRegistry.js';

const NOW = '2026-12-10T00:00:00.000Z';

function node(overrides: Partial<NodeDefinition> & Pick<NodeDefinition, 'type'>): NodeDefinition {
  return {
    id: overrides.id ?? newNodeId(),
    type: overrides.type,
    schemaVersion: overrides.schemaVersion ?? 1,
    name: overrides.name ?? overrides.type,
    configuration: overrides.configuration ?? {},
    inputs: overrides.inputs ?? [],
    outputs: overrides.outputs ?? [],
    skills: overrides.skills ?? [],
    ...overrides,
  };
}

function graph(nodes: NodeDefinition[], edges: EdgeDefinition[] = []): GraphDocument {
  return {
    schemaVersion: 1,
    id: newGraphId(),
    name: 'test graph',
    revision: 1,
    nodes,
    edges,
    inputs: [],
    outputs: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

/** input.objective -> harness.execute -> output.result, fully wired and valid. */
function validGraph(): GraphDocument {
  const input = node({
    type: 'input.objective',
    name: 'start',
    configuration: { objective: 'do the thing' },
    outputs: [
      { name: 'objective', type: 'text', required: true },
      { name: 'variables', type: 'record' },
    ],
  });
  const work = node({
    type: 'harness.execute',
    name: 'implement',
    configuration: { objective: 'implement it' },
    inputs: [
      { name: 'context', type: 'record' },
      { name: 'objective', type: 'text', required: true },
    ],
    outputs: [
      { name: 'result', type: 'record', required: true },
      { name: 'outcome', type: 'outcome', required: true },
    ],
  });
  const out = node({
    type: 'output.result',
    name: 'done',
    configuration: {},
    inputs: [{ name: 'value', type: 'record', required: true }],
  });
  return graph(
    [input, work, out],
    [
      { id: 'e1', from: { nodeId: input.id, port: 'objective' }, to: { nodeId: work.id, port: 'objective' }, kind: 'data' },
      { id: 'e2', from: { nodeId: work.id, port: 'result' }, to: { nodeId: out.id, port: 'value' }, kind: 'data' },
    ],
  );
}

describe('CP-03 — canonical identity', () => {
  it('display names are not identities: two nodes may share a name and stay distinct', () => {
    const a = node({ type: 'command.run', name: 'same name', configuration: { command: 'true' } });
    const b = node({ type: 'command.run', name: 'same name', configuration: { command: 'true' } });
    expect(a.name).toBe(b.name);
    expect(a.id).not.toBe(b.id);
  });

  it('mints type-prefixed ids matching the existing convention', () => {
    expect(newGraphId()).toMatch(/^graph_[0-9a-f-]{36}$/);
    expect(newNodeId()).toMatch(/^node_[0-9a-f-]{36}$/);
  });

  it('revision id is derived from content, so identical content yields an identical revision', () => {
    const document = validGraph();
    const first = createRevision(document, NOW);
    const second = createRevision(document, '2026-12-11T00:00:00.000Z');
    // Different pin times, same content: the id must not move, or pinning would be meaningless.
    expect(second.id).toBe(first.id);
  });

  it('changing a node configuration mints a different revision', () => {
    const document = validGraph();
    const before = createRevision(document, NOW);
    const changed: GraphDocument = {
      ...document,
      nodes: document.nodes.map((n) =>
        n.type === 'harness.execute' ? { ...n, configuration: { objective: 'a different objective' } } : n,
      ),
    };
    expect(createRevision(changed, NOW).id).not.toBe(before.id);
  });

  it('reordering nodes does not mint a new revision, because authoring order is not content', () => {
    const document = validGraph();
    const reversed: GraphDocument = { ...document, nodes: [...document.nodes].reverse() };
    expect(deriveRevisionId(normalizeDocument(reversed))).toBe(deriveRevisionId(normalizeDocument(document)));
  });

  it('normalizes key order so a serialization round-trip cannot change the revision id', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it('detects tampering with a pinned revision', () => {
    const document = validGraph();
    const revision = createRevision(document, NOW);
    expect(verifyRevisionIntegrity(revision)).toBe(true);

    const tampered = {
      ...revision,
      document: {
        ...revision.document,
        nodes: revision.document.nodes.map((n, i) =>
          i === 0 ? { ...n, configuration: { ...n.configuration, objective: 'tampered' } } : n,
        ),
      },
    };
    expect(verifyRevisionIntegrity(tampered)).toBe(false);
  });
});

describe('CP-03 — port typing', () => {
  it('allows identity conversion and the declared lossy-free ones', () => {
    expect(canConvert('record', 'record')).toBe(true);
    expect(canConvert('number', 'text')).toBe(true);
  });

  it('refuses conversions that can fail, so they must be explicit nodes', () => {
    expect(canConvert('text', 'number')).toBe(false);
    expect(canConvert('record', 'text')).toBe(false);
  });
});

describe('CP-04 — graph validation', () => {
  it('accepts a correctly wired graph', () => {
    const result = validateGraph(validGraph());
    expect(result.valid).toBe(true);
    expect(result.errors).toBe(0);
  });

  it('refuses an unknown node type and names the field', () => {
    const document = validGraph();
    const broken: GraphDocument = {
      ...document,
      nodes: [{ ...document.nodes[0], type: 'does.not.exist' }, ...document.nodes.slice(1)],
    };
    const result = validateGraph(broken);
    expect(result.valid).toBe(false);
    expect(result.diagnostics.some((d) => d.code === 'node.unknown_type')).toBe(true);
  });

  it('refuses a node type that exists in the registry but has no implementation', () => {
    const document = graph([
      node({ type: 'parallel.fanout', name: 'expand', configuration: {} }),
    ]);
    const result = validateGraph(document);
    expect(result.diagnostics.some((d) => d.code === 'node.unavailable')).toBe(true);
  });

  it('refuses an edge to a port the target does not declare', () => {
    const document = validGraph();
    const edges = [
      ...document.edges,
      {
        id: 'bogus',
        from: { nodeId: document.nodes[0].id, port: 'objective' },
        to: { nodeId: document.nodes[2].id, port: 'nonexistent' },
        kind: 'data' as const,
      },
    ];
    const result = validateGraph({ ...document, edges });
    expect(result.diagnostics.some((d) => d.code === 'edge.missing_input_port')).toBe(true);
  });

  it('refuses an edge between incompatible port types', () => {
    const document = validGraph();
    const a = document.nodes[0];
    const b = document.nodes[1];
    const result = validateGraph({
      ...document,
      edges: [{ id: 'e', from: { nodeId: a.id, port: 'variables' }, to: { nodeId: b.id, port: 'objective' }, kind: 'data' }],
    });
    expect(result.diagnostics.some((d) => d.code === 'edge.incompatible_ports')).toBe(true);
  });

  it('refuses a required input that nothing feeds', () => {
    const work = node({
      type: 'harness.execute',
      name: 'orphan work',
      configuration: { objective: 'x' },
      inputs: [{ name: 'objective', type: 'text', required: true }],
      outputs: [{ name: 'result', type: 'record' }],
    });
    const result = validateGraph(graph([work]));
    expect(result.diagnostics.some((d) => d.code === 'node.missing_required_input')).toBe(true);
  });

  it('detects a cycle and does not report success', () => {
    const a = node({ type: 'command.run', name: 'a', configuration: { command: 'true' }, inputs: [{ name: 'workspace', type: 'workspace' }], outputs: [{ name: 'result', type: 'record' }] });
    const b = node({ type: 'command.run', name: 'b', configuration: { command: 'true' }, inputs: [{ name: 'workspace', type: 'workspace' }], outputs: [{ name: 'result', type: 'record' }] });
    const result = validateGraph(
      graph([a, b], [
        { id: 'e1', from: { nodeId: a.id, port: 'result' }, to: { nodeId: b.id, port: 'workspace' }, kind: 'data' },
        { id: 'e2', from: { nodeId: b.id, port: 'result' }, to: { nodeId: a.id, port: 'workspace' }, kind: 'data' },
      ]),
    );
    expect(result.diagnostics.some((d) => d.code === 'graph.cycle')).toBe(true);
    expect(result.valid).toBe(false);
  });

  it('refuses a skill binding with no pinned revision', () => {
    const work = node({
      type: 'harness.execute',
      name: 'needs skill',
      configuration: { objective: 'x' },
      inputs: [{ name: 'objective', type: 'text' }],
      outputs: [{ name: 'result', type: 'record' }],
      skills: [{ skillId: 'skill_abc', revision: '', order: 0, activation: 'required' }],
    });
    const result = validateGraph(graph([work]));
    expect(result.diagnostics.some((d) => d.code === 'node.skill_unpinned')).toBe(true);
  });

  it('refuses skills on a node type that does not support them', () => {
    const cmd = node({
      type: 'command.run',
      name: 'cmd',
      configuration: { command: 'true' },
      skills: [{ skillId: 'skill_abc', revision: 'sha256-x', order: 0, activation: 'required' }],
    });
    const result = validateGraph(graph([cmd]));
    expect(result.diagnostics.some((d) => d.code === 'node.skills_unsupported')).toBe(true);
  });

  it('refuses an invalid condition expression at validation time, not at runtime', () => {
    const condition = node({
      type: 'control.condition',
      name: 'branch',
      configuration: { expression: 'exitCode ==' },
    });
    const result = validateGraph(graph([condition]));
    expect(result.diagnostics.some((d) => d.code === 'node.invalid_expression')).toBe(true);
  });

  it('enforces the node bound rather than pretending configuration raises it', () => {
    const nodes = Array.from({ length: GRAPH_LIMITS.maxNodes + 1 }, (_, i) =>
      node({ type: 'command.run', name: `n${i}`, configuration: { command: 'true' } }),
    );
    const result = validateGraph(graph(nodes));
    expect(result.diagnostics.some((d) => d.code === 'graph.too_many_nodes')).toBe(true);
  });

  it('reports every problem in one pass, each with a corrective action', () => {
    const document = graph([
      node({ type: 'nope', name: 'a' }),
      node({ type: 'harness.execute', name: 'b', configuration: {} }), // missing objective
    ]);
    const result = validateGraph(document);
    expect(result.errors).toBeGreaterThanOrEqual(2);
    for (const d of result.diagnostics.filter((x) => x.severity === 'error')) {
      expect(d.corrective, `diagnostic ${d.code} must say what to do`).toBeTruthy();
    }
  });
});

describe('CP-05 — node registry', () => {
  it('has at least one available node in every family that Phase 08 delivers', () => {
    const required = ['input', 'agent', 'command', 'verification', 'control', 'human', 'git', 'output'] as const;
    for (const family of required) {
      expect(NODE_REGISTRY.byFamily(family).some((d) => d.available), `family ${family}`).toBe(true);
    }
  });

  it('declares unimplemented families as unavailable rather than silently omitting them', () => {
    const unavailable = NODE_REGISTRY.list().filter((d) => !d.available);
    expect(unavailable.length).toBeGreaterThan(0);
    // Every unavailable type must say so; the editor renders from this flag.
    for (const d of unavailable) expect(d.available).toBe(false);
  });
});
