import { newGraphId, newNodeId, type GraphDocument, type NodeDefinition } from './types.js';

export interface GraphTemplateSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

const templates: readonly GraphTemplateSummary[] = [
  { id: 'agent-work', name: 'Agent work', description: 'Objective input, one harness-backed task, and a structured result.' },
  { id: 'conditional-route', name: 'Conditional route', description: 'Evaluate a boolean input, execute the selected route, and join settled branches.' },
];

function node(type: string, name: string, configuration: Record<string, unknown>, inputs: NodeDefinition['inputs'], outputs: NodeDefinition['outputs']): NodeDefinition {
  return { id: newNodeId(), type, schemaVersion: 1, name, configuration, inputs, outputs, skills: [] };
}

const port = (name: string, type: NodeDefinition['inputs'][number]['type'], required = false): NodeDefinition['inputs'][number] => ({ name, type, required });

export function listGraphTemplates(): GraphTemplateSummary[] {
  return [...templates];
}

/** Instantiate a fresh editable graph. Every call mints new graph and node identities. */
export function instantiateGraphTemplate(id: string, options: { name?: string; now?: string } = {}): GraphDocument {
  const template = templates.find((candidate) => candidate.id === id);
  if (template === undefined) throw new Error(`unknown graph template '${id}'`);
  const now = options.now ?? new Date().toISOString();
  const graphId = newGraphId();
  if (id === 'agent-work') {
    const input = node('input.objective', 'Objective', { objective: 'Describe the work to perform', variables: {} }, [], [port('objective', 'text', true), port('variables', 'record')]);
    const work = node('harness.execute', 'Agent work', { objective: 'Complete the objective', role: 'implementation' }, [port('objective', 'text', true), port('context', 'record')], [port('result', 'record', true), port('outcome', 'outcome', true)]);
    const output = node('output.result', 'Result', { format: 'record' }, [port('value', 'record', true)], [port('result', 'record', true)]);
    return {
      schemaVersion: 1, id: graphId, name: options.name ?? template.name, description: template.description, revision: 1,
      nodes: [input, work, output],
      edges: [
        { id: 'edge-objective', from: { nodeId: input.id, port: 'objective' }, to: { nodeId: work.id, port: 'objective' }, kind: 'data' },
        { id: 'edge-result', from: { nodeId: work.id, port: 'result' }, to: { nodeId: output.id, port: 'value' }, kind: 'data' },
      ],
      inputs: [], outputs: [], createdAt: now, updatedAt: now,
    };
  }

  const input = node('input.objective', 'Objective', { objective: 'Choose a route', variables: { choose: true } }, [], [port('objective', 'text', true), port('variables', 'record')]);
  const condition = node('control.condition', 'Route condition', { expression: 'choose == true' }, [port('value', 'record', true)], [port('true', 'boolean', true), port('false', 'boolean', true)]);
  const yes = node('output.result', 'Selected route', { format: 'record' }, [port('decision', 'boolean', true)], [port('result', 'record', true)]);
  const no = node('output.result', 'Alternate route', { format: 'record' }, [port('decision', 'boolean', true)], [port('result', 'record', true)]);
  const join = node('control.join', 'Join routes', { mode: 'all_succeeded' }, [port('in', 'record', true)], [port('joined', 'record', true)]);
  const output = node('output.result', 'Result', { format: 'record' }, [port('value', 'record', true)], [port('result', 'record', true)]);
  return {
    schemaVersion: 1, id: graphId, name: options.name ?? template.name, description: template.description, revision: 1,
    nodes: [input, condition, yes, no, join, output],
    edges: [
      { id: 'edge-input-condition', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: condition.id, port: 'value' }, kind: 'data' },
      { id: 'edge-condition-yes', from: { nodeId: condition.id, port: 'true' }, to: { nodeId: yes.id, port: 'decision' }, kind: 'data' },
      { id: 'edge-condition-no', from: { nodeId: condition.id, port: 'false' }, to: { nodeId: no.id, port: 'decision' }, kind: 'data' },
      { id: 'edge-yes-join', from: { nodeId: yes.id, port: 'result' }, to: { nodeId: join.id, port: 'in' }, kind: 'data' },
      { id: 'edge-no-join', from: { nodeId: no.id, port: 'result' }, to: { nodeId: join.id, port: 'in' }, kind: 'data' },
      { id: 'edge-join-output', from: { nodeId: join.id, port: 'joined' }, to: { nodeId: output.id, port: 'value' }, kind: 'data' },
    ],
    inputs: [], outputs: [], createdAt: now, updatedAt: now,
  };
}
