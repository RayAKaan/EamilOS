/**
 * EamilOS Studio — the graph canvas.
 *
 * ## What is authored here is written back verbatim
 *
 * The React Flow node/edge model is *presentation*. Every save converts back to the canonical `GraphDocument`
 * and posts that; nothing about the browser's representation is persisted. If this component were replaced
 * tomorrow the stored graphs would be unchanged, which is the test of whether a UI owns the model or merely
 * displays it.
 *
 * ## Why the warning banners are not decoration
 *
 * The validator returns errors with corrective actions. Showing them inline, next to "cannot publish", is what
 * makes validation useful; a graph the user cannot publish for a reason they cannot see is a dead end.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  type Connection,
  type Edge,
  type Node,
  MarkerType,
} from '@xyflow/react';

export interface PortDef {
  name: string;
  type: string;
  required?: boolean;
}

export interface NodeDef {
  id: string;
  type: string;
  schemaVersion: number;
  name: string;
  description?: string;
  configuration: Record<string, unknown>;
  inputs: PortDef[];
  outputs: PortDef[];
  skills: Array<{ skillId: string; revision: string; order: number; activation: 'required' | 'optional' }>;
  verification?: { required: boolean; checks?: string[] };
  position?: { x: number; y: number };
}

export interface EdgeDef {
  id: string;
  from: { nodeId: string; port: string };
  to: { nodeId: string; port: string };
  kind: 'dependency' | 'data';
  condition?: string;
}

export interface GraphDocument {
  schemaVersion: number;
  id: string;
  name: string;
  revision: number;
  nodes: NodeDef[];
  edges: EdgeDef[];
  inputs: PortDef[];
  outputs: PortDef[];
  createdAt: string;
  updatedAt: string;
}

export interface NodeTypeDef {
  type: string;
  version: number;
  family: string;
  displayName: string;
  description: string;
  available: boolean;
  configuration: Array<{ name: string; type: string; required: boolean; description: string; options?: string[]; default?: unknown }>;
  inputs: PortDef[];
  outputs: PortDef[];
  supportsSkills: boolean;
  executionMode: string;
}

export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  nodeId?: string;
  edgeId?: string;
  field?: string;
  corrective?: string;
}

export interface SkillRecord {
  id: string;
  displayName: string;
  description: string;
  sourceType: string;
  currentRevision: string;
  tags: string[];
  revisions: string[];
}

let studioCsrfToken: string | null = null;

const api = async (path: string, init?: RequestInit): Promise<any> => {
  if (studioCsrfToken === null) {
    const session = await fetch('/api/session', { cache: 'no-store' });
    if (!session.ok) throw new Error(`studio session initialization failed: ${session.status}`);
    studioCsrfToken = (await session.json()).csrfToken as string;
  }
  const res = await fetch(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      'x-eamilos-studio': studioCsrfToken,
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `request failed: ${res.status}`);
  return body;
};

/** React Flow node -> canonical node definition. Ports and configuration already live in `data.def`. */
function toFlowNode(def: NodeDef): Node {
  return {
    id: def.id,
    type: 'eamilos',
    position: def.position ?? { x: 0, y: 0 },
    data: { def },
  };
}

function toFlowEdge(def: EdgeDef): Edge {
  return {
    id: def.id,
    source: def.from.nodeId,
    sourceHandle: def.from.port,
    target: def.to.nodeId,
    targetHandle: def.to.port,
    label: def.kind === 'data' ? def.from.port : undefined,
    markerEnd: { type: MarkerType.ArrowClosed },
    animated: def.kind === 'data',
  };
}

function fromFlow(
  graph: GraphDocument,
  nodes: Node[],
  edges: Edge[],
): GraphDocument {
  const nodeDefs: NodeDef[] = nodes.map((n) => {
    const def = (n.data as { def: NodeDef }).def;
    return { ...def, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) } };
  });
  const edgeDefs: EdgeDef[] = edges.map((e) => ({
    id: e.id,
    from: { nodeId: e.source, port: e.sourceHandle ?? '' },
    to: { nodeId: e.target, port: e.targetHandle ?? '' },
    kind: 'data' as const,
  }));
  return { ...graph, nodes: nodeDefs, edges: edgeDefs };
}

function EamilosNode({ data, selected }: { data: { def: NodeDef }; selected: boolean }) {
  const def = data.def;
  return (
    <div
      style={{
        border: selected ? '2px solid #6366f1' : '1px solid #3f3f46',
        borderRadius: 8,
        background: '#18181b',
        color: '#e4e4e7',
        minWidth: 190,
        font: '12px ui-sans-serif, system-ui',
        boxShadow: selected ? '0 0 0 3px rgba(99,102,241,.25)' : 'none',
      }}
    >
      <div style={{ padding: '7px 10px', borderBottom: '1px solid #27272a', fontWeight: 600 }}>
        {def.name}
        <div style={{ fontWeight: 400, fontSize: 10, color: '#71717a' }}>{def.type}</div>
      </div>
      <div style={{ padding: '6px 10px', display: 'flex', flexDirection: 'column', gap: 3 }}>
        {def.inputs.map((port) => (
          <div key={`in-${port.name}`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              className="port-dot"
              style={{ width: 8, height: 8, borderRadius: 4, background: port.required ? '#f59e0b' : '#52525b' }}
            />
            <span style={{ color: '#a1a1aa' }}>
              {port.name}
              <span style={{ color: '#52525b' }}> · {port.type}</span>
            </span>
          </div>
        ))}
        {def.outputs.map((port) => (
          <div key={`out-${port.name}`} style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
            <span style={{ color: '#a1a1aa' }}>
              {port.name}
              <span style={{ color: '#52525b' }}> · {port.type}</span>
            </span>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: '#22c55e' }} />
          </div>
        ))}
        {def.skills.length > 0 && (
          <div style={{ marginTop: 4, color: '#818cf8', fontSize: 11 }}>
            {def.skills.length} skill{def.skills.length === 1 ? '' : 's'} attached
          </div>
        )}
        {def.verification?.required && (
          <div style={{ color: '#fbbf24', fontSize: 11 }}>verification required</div>
        )}
      </div>
    </div>
  );
}

const nodeTypes = { eamilos: EamilosNode };

export function Studio() {
  const [graph, setGraph] = useState<GraphDocument | null>(null);
  const [types, setTypes] = useState<NodeTypeDef[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('Ready');
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [plan, setPlan] = useState<string | null>(null);
  const [skillQuery, setSkillQuery] = useState('');
  const [importPath, setImportPath] = useState('');
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [allowedCommands, setAllowedCommands] = useState('');
  const [allowedInterpreters, setAllowedInterpreters] = useState('');
  const [executionDetails, setExecutionDetails] = useState<string | null>(null);
  const [activeExecutionId, setActiveExecutionId] = useState<string | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState<Array<{ approvalId: string; status: string; reason: string; revision: number }>>([]);
  const [waitingExecutionId, setWaitingExecutionId] = useState<string | null>(null);
  const [waitingNodeId, setWaitingNodeId] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const [t, g, s] = await Promise.all([api('/api/node-types'), api('/api/graphs'), api('/api/skills')]);
      setTypes(t.types);
      setSkills(s.skills);
      if (g.graphs.length > 0) {
        const loaded = await api(`/api/graphs/${g.graphs[0].id}`);
        openGraph(loaded.graph);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openGraph = useCallback(
    (doc: GraphDocument) => {
      setGraph(doc);
      setNodes(doc.nodes.map(toFlowNode));
      setEdges(doc.edges.map(toFlowEdge));
      setDiagnostics([]);
      setPlan(null);
      setStatus(`Opened ${doc.name}`);
    },
    [setNodes, setEdges],
  );

  const createGraph = useCallback(async () => {
    const name = window.prompt('Graph name', 'engineering workflow');
    if (!name) return;
    const created = await api('/api/graphs/create', { method: 'POST', body: JSON.stringify({ name }) });
    openGraph(created.graph);
    setStatus('Created graph');
  }, [openGraph]);

  const addNode = useCallback(
    async (type: string) => {
      if (!graph) return;
      const def = types.find((t) => t.type === type);
      if (!def) return;
      const id = `node_${crypto.randomUUID()}`;
      const configuration: Record<string, unknown> = {};
      for (const field of def.configuration) {
        if (field.default !== undefined) configuration[field.name] = field.default;
      }
      const newNode: NodeDef = {
        id,
        type: def.type,
        schemaVersion: def.version,
        name: def.displayName,
        configuration,
        inputs: def.inputs.map((p) => ({ ...p })),
        outputs: def.outputs.map((p) => ({ ...p })),
        skills: [],
        position: { x: 80 + nodes.length * 40, y: 80 + (nodes.length % 5) * 90 },
      };
      setNodes((current) => [...current, toFlowNode(newNode)]);
      setSelected(id);
      setStatus(`Added ${def.displayName}`);
    },
    [graph, types, nodes.length, setNodes],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            id: `edge_${crypto.randomUUID()}`,
            markerEnd: { type: MarkerType.ArrowClosed },
            animated: true,
          },
          current,
        ),
      );
    },
    [setEdges],
  );

  const currentDoc = useCallback((): GraphDocument | null => {
    if (!graph) return null;
    return fromFlow(graph, nodes, edges);
  }, [graph, nodes, edges]);

  const save = useCallback(async () => {
    const doc = currentDoc();
    if (!doc) return;
    const result = await api('/api/graphs/save', { method: 'POST', body: JSON.stringify({ graph: doc }) });
    setGraph(result.graph);
    setDiagnostics(result.validation.diagnostics);
    setStatus(result.validation.valid ? 'Saved — graph is valid' : `Saved — ${result.validation.errors} error(s)`);
  }, [currentDoc]);

  const validate = useCallback(async () => {
    const doc = currentDoc();
    if (!doc) return;
    const result = await api('/api/graphs/validate', { method: 'POST', body: JSON.stringify({ graph: doc }) });
    setDiagnostics(result.diagnostics);
    setStatus(result.valid ? 'Validation passed' : `${result.errors} error(s), ${result.warnings} warning(s)`);
  }, [currentDoc]);

  const publish = useCallback(async () => {
    const doc = currentDoc();
    if (!doc) return;
    try {
      const result = await api('/api/graphs/publish', { method: 'POST', body: JSON.stringify({ graph: doc }) });
      setStatus(`Pinned revision ${result.revision.id.slice(0, 20)}…`);
    } catch (error) {
      setStatus(`Publish refused: ${(error as Error).message}`);
    }
  }, [currentDoc]);

  const previewPlan = useCallback(async () => {
    const doc = currentDoc();
    if (!doc) return;
    try {
      const published = await api('/api/graphs/publish', { method: 'POST', body: JSON.stringify({ graph: doc }) });
      const result = await api('/api/graphs/plan', {
        method: 'POST',
        body: JSON.stringify({ revisionId: published.revision.id }),
      });
      setPlan(result.rendered);
      setStatus('Plan previewed — nothing was executed');
    } catch (error) {
      setPlan(null);
      setStatus(`Plan refused: ${(error as Error).message}`);
    }
  }, [currentDoc]);

  const runGraph = useCallback(async () => {
    const doc = currentDoc();
    const workspace = workspaceRoot.trim();
    if (!doc || !workspace) return;
    setExecutionDetails(null);
    setWaitingExecutionId(null);
    setWaitingNodeId(null);
    try {
      const published = await api('/api/graphs/publish', { method: 'POST', body: JSON.stringify({ graph: doc }) });
      const started = await api('/api/executions/start', {
        method: 'POST',
        body: JSON.stringify({
          revisionId: published.revision.id,
          idempotencyKey: `studio-${crypto.randomUUID()}`,
          workspaceRoot: workspace,
          permissions: [
            ...allowedCommands.split(',').map((command) => command.trim()).filter(Boolean).map((command) => `command.run:${command}`),
            ...allowedInterpreters.split(',').map((command) => command.trim()).filter(Boolean).map((command) => `command.run:elevated:${command}`),
          ],
        }),
      });
      setActiveExecutionId(started.graphExecutionId);
      setStatus(`Execution ${started.graphExecutionId} accepted; running through MissionEngine`);
      await api(`/api/executions/${started.graphExecutionId}/run`, {
        method: 'POST', body: JSON.stringify({ workingDir: workspace }),
      });
      let active = true;
      while (active) {
        const observed = await api(`/api/executions/${started.graphExecutionId}`);
        active = observed.active;
        setPendingApprovals((observed.approvals ?? []).filter((approval: { status: string }) => approval.status === 'pending'));
        const live = {
          executionId: observed.execution.id,
          state: observed.execution.state,
          nodes: observed.mission.tasks.map((task: { id: string; state: string; attempt: number; maxAttempts: number; error?: string }) => ({
            taskId: task.id, nodeId: observed.execution.taskToNode[task.id], state: task.state,
            attempt: task.attempt, maxAttempts: task.maxAttempts, error: task.error,
          })),
          ...(observed.summary === undefined ? {} : { summary: observed.summary }),
          ...(observed.runError === undefined ? {} : { runError: observed.runError }),
        };
        setExecutionDetails(JSON.stringify(live, null, 2));
        setStatus(`Execution ${observed.execution.state}${active ? ' · live' : ''}`);
        if (!active && observed.summary?.state === 'WAITING' && observed.summary.waitingNodeId) {
          setWaitingExecutionId(started.graphExecutionId);
          setWaitingNodeId(observed.summary.waitingNodeId);
        } else if (!active) {
          setWaitingExecutionId(null);
          setWaitingNodeId(null);
          setActiveExecutionId(null);
        }
        if (active) await new Promise((resolve) => window.setTimeout(resolve, 600));
      }
    } catch (error) {
      setStatus(`Execution refused: ${(error as Error).message}`);
    }
  }, [currentDoc, workspaceRoot, allowedCommands, allowedInterpreters]);

  const cancelSelected = useCallback(async () => {
    if (!activeExecutionId || !selected) return;
    try {
      const outcome = await api(`/api/executions/${activeExecutionId}/cancel`, {
        method: 'POST', body: JSON.stringify({ scopeId: selected, reason: 'cancelled from Studio canvas selection' }),
      });
      setStatus(outcome.refused?.length ? `Cancellation not confirmed for ${outcome.refused.length} task(s)` : `Cancelled ${outcome.cancelled.length} scoped task(s)`);
    } catch (error) { setStatus(`Cancellation refused: ${(error as Error).message}`); }
  }, [activeExecutionId, selected]);

  const resumeWait = useCallback(async () => {
    if (!waitingExecutionId || !waitingNodeId || !workspaceRoot.trim()) return;
    try {
      await api(`/api/executions/${waitingExecutionId}/resume`, {
        method: 'POST', body: JSON.stringify({ nodeId: waitingNodeId, workingDir: workspaceRoot.trim() }),
      });
      setStatus(`Resuming ${waitingNodeId}`);
      let active = true;
      while (active) {
        const observed = await api(`/api/executions/${waitingExecutionId}`);
        active = observed.active;
        setExecutionDetails(JSON.stringify({
          executionId: observed.execution.id,
          state: observed.execution.state,
          nodes: observed.mission.tasks.map((task: { id: string; state: string; attempt: number; maxAttempts: number; error?: string }) => ({
            taskId: task.id, nodeId: observed.execution.taskToNode[task.id], state: task.state,
            attempt: task.attempt, maxAttempts: task.maxAttempts, error: task.error,
          })),
          ...(observed.summary === undefined ? {} : { summary: observed.summary }),
        }, null, 2));
        setStatus(`Execution ${observed.execution.state}${active ? ' · live' : ''}`);
        if (active) await new Promise((resolve) => window.setTimeout(resolve, 600));
      }
      setWaitingExecutionId(null);
      setWaitingNodeId(null);
    } catch (error) {
      setStatus(`Resume refused: ${(error as Error).message}`);
    }
  }, [waitingExecutionId, waitingNodeId, workspaceRoot]);

  const decideApproval = useCallback(async (approval: { approvalId: string; revision: number }, decision: 'approved' | 'rejected') => {
    if (!waitingExecutionId) return;
    try {
      await api(`/api/approvals/${approval.approvalId}`, {
        method: 'POST', body: JSON.stringify({ decision, reason: decision === 'approved' ? 'Approved from Studio after inspecting the scoped request' : 'Rejected from Studio', revision: approval.revision }),
      });
      setStatus(`Approval ${decision}; continuing pinned execution`);
      await api(`/api/executions/${waitingExecutionId}/run`, { method: 'POST', body: JSON.stringify({ workingDir: workspaceRoot.trim() }) });
      let active = true;
      while (active) {
        const observed = await api(`/api/executions/${waitingExecutionId}`);
        active = observed.active;
        setPendingApprovals((observed.approvals ?? []).filter((item: { status: string }) => item.status === 'pending'));
        setExecutionDetails(JSON.stringify({ executionId: observed.execution.id, state: observed.execution.state, nodes: observed.mission.tasks.map((task: { id: string; state: string }) => ({ taskId: task.id, nodeId: observed.execution.taskToNode[task.id], state: task.state })), ...(observed.summary === undefined ? {} : { summary: observed.summary }) }, null, 2));
        setStatus(`Execution ${observed.execution.state}${active ? ' · live' : ''}`);
        if (active) await new Promise((resolve) => window.setTimeout(resolve, 600));
      }
      setWaitingExecutionId(null);
      setWaitingNodeId(null);
    } catch (error) { setStatus(`Approval decision failed: ${(error as Error).message}`); }
  }, [waitingExecutionId, workspaceRoot]);

  const attachSkill = useCallback(
    (skill: SkillRecord) => {
      if (!selected) return;
      setNodes((current) =>
        current.map((n) => {
          if (n.id !== selected) return n;
          const data = n.data as { def: NodeDef };
          const already = data.def.skills.some((s) => s.skillId === skill.id && s.revision === skill.currentRevision);
          if (already) return n;
          const skillsNext = [
            ...data.def.skills,
            { skillId: skill.id, revision: skill.currentRevision, order: data.def.skills.length, activation: 'required' as const },
          ];
          return { ...n, data: { def: { ...data.def, skills: skillsNext } } };
        }),
      );
      setStatus(`Attached ${skill.displayName} to selected node`);
    },
    [selected, setNodes],
  );

  const removeSkill = useCallback(
    (skillId: string) => {
      if (!selected) return;
      setNodes((current) =>
        current.map((n) => {
          if (n.id !== selected) return n;
          const data = n.data as { def: NodeDef };
          const remaining = data.def.skills
            .filter((s) => s.skillId !== skillId)
            .map((s, i) => ({ ...s, order: i }));
          return { ...n, data: { def: { ...data.def, skills: remaining } } };
        }),
      );
      setStatus('Removed skill');
    },
    [selected, setNodes],
  );

  const doImport = useCallback(async () => {
    if (!importPath) return;
    const isMarkdown = importPath.toLowerCase().endsWith('.md');
    try {
      const result = await api('/api/skills/import', {
        method: 'POST',
        body: JSON.stringify({ locator: importPath, kind: isMarkdown ? 'markdown' : 'folder' }),
      });
      const list = await api('/api/skills');
      setSkills(list.skills);
      setStatus(`Imported ${result.skill.displayName} at revision ${result.revision.id.slice(0, 20)}…`);
    } catch (error) {
      setStatus(`Import refused: ${(error as Error).message}`);
    }
  }, [importPath]);

  const searchSkills = useCallback(async (query: string) => {
    setSkillQuery(query);
    const result = await api(`/api/skills?q=${encodeURIComponent(query)}`);
    setSkills(result.skills);
  }, []);

  const selectedDef = useMemo(() => {
    const n = nodes.find((x) => x.id === selected);
    return n === undefined ? null : (n.data as { def: NodeDef }).def;
  }, [nodes, selected]);

  const errors = diagnostics.filter((d) => d.severity === 'error');
  const warnings = diagnostics.filter((d) => d.severity === 'warning');

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '230px 1fr 330px', gridTemplateRows: '48px 1fr', height: '100vh', width: '100vw' }}>
      <header style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 10, padding: '0 14px', borderBottom: '1px solid #27272a', background: '#09090b' }}>
        <strong style={{ color: '#e4e4e7', font: '600 14px ui-sans-serif' }}>EamilOS Studio</strong>
        <span style={{ color: '#52525b', font: '12px ui-sans-serif' }}>{graph?.name ?? 'no graph'}</span>
        <div style={{ flex: 1 }} />
        <button onClick={() => void createGraph()}>New</button>
        <button onClick={() => void save()}>Save</button>
        <button onClick={() => void validate()}>Validate</button>
        <button onClick={() => void publish()}>Publish revision</button>
        <button onClick={() => void previewPlan()}>Preview plan</button>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#a1a1aa', fontSize: 11 }}>
          Workspace
          <input aria-label="Execution workspace path" placeholder="absolute workspace path" value={workspaceRoot} onChange={(event) => setWorkspaceRoot(event.target.value)} style={{ width: 180 }} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#a1a1aa', fontSize: 11 }}>
          Allow command.run executable(s)
          <input aria-label="Explicit command executable grants" placeholder="/path/to/tool, git" value={allowedCommands} onChange={(event) => setAllowedCommands(event.target.value)} style={{ width: 150 }} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#fbbf24', fontSize: 11 }}>
          Elevated shell/interpreter consent
          <input aria-label="Explicit elevated interpreter grants" placeholder="/path/to/node, python3" value={allowedInterpreters} onChange={(event) => setAllowedInterpreters(event.target.value)} style={{ width: 150 }} />
        </label>
        <button disabled={!workspaceRoot.trim()} onClick={() => void runGraph()}>Run workflow</button>
        <button disabled={!activeExecutionId || !selected} onClick={() => void cancelSelected()} aria-label="Cancel selected execution node">Cancel selected</button>
        {waitingNodeId !== null && pendingApprovals.length === 0 && <button disabled={!workspaceRoot.trim()} onClick={() => void resumeWait()}>Resume waiting node</button>}
        {pendingApprovals.map((approval) => <span key={approval.approvalId} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
          <span title={approval.reason} style={{ color: '#fbbf24', fontSize: 10 }}>Approval required</span>
          <button aria-label="Approve protected action" onClick={() => void decideApproval(approval, 'approved')}>Approve</button>
          <button aria-label="Reject protected action" onClick={() => void decideApproval(approval, 'rejected')}>Reject</button>
        </span>)}
        <span role="status" aria-live="polite" style={{ color: errors.length > 0 ? '#f87171' : '#a1a1aa', font: '12px ui-sans-serif' }}>{status}</span>
      </header>

      <aside style={{ borderRight: '1px solid #27272a', overflow: 'auto', background: '#0c0c0f', padding: 10 }}>
        <div className="panel-title">Node library</div>
        {types.map((t) => (
          <button
            key={t.type}
            disabled={!t.available}
            title={t.description}
            onClick={() => void addNode(t.type)}
            style={{
              display: 'block', width: '100%', textAlign: 'left', marginBottom: 5,
              opacity: t.available ? 1 : 0.4, cursor: t.available ? 'pointer' : 'not-allowed',
            }}
          >
            {t.displayName}
            <div style={{ fontSize: 10, color: '#71717a' }}>{t.family}{t.available ? '' : ' · unavailable'}</div>
          </button>
        ))}
      </aside>

      <main style={{ position: 'relative' }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          nodeTypes={nodeTypes}
          onNodeClick={(_, node) => setSelected(node.id)}
          onPaneClick={() => setSelected(null)}
          fitView
        >
          <Background color="#27272a" gap={18} />
          <Controls />
          <MiniMap pannable zoomable />
        </ReactFlow>
        {plan !== null && (
          <pre style={{ position: 'absolute', right: 10, bottom: 10, maxHeight: '45%', overflow: 'auto', margin: 0, padding: 10, background: '#09090bcc', border: '1px solid #3f3f46', borderRadius: 6, color: '#d4d4d8', fontSize: 11 }}>
            {plan}
          </pre>
        )}
        {executionDetails !== null && (
          <pre aria-label="Execution summary" style={{ position: 'absolute', left: 10, bottom: 10, maxHeight: '45%', overflow: 'auto', margin: 0, padding: 10, background: '#09090cee', border: '1px solid #22c55e', borderRadius: 6, color: '#d4d4d8', fontSize: 11 }}>
            {executionDetails}
          </pre>
        )}
      </main>

      <aside style={{ borderLeft: '1px solid #27272a', overflow: 'auto', background: '#0c0c0f', padding: 10 }}>
        <div className="panel-title">Inspector</div>
        {selectedDef === null ? (
          <p style={{ color: '#71717a', fontSize: 12 }}>Select a node to edit it.</p>
        ) : (
          <div style={{ fontSize: 12, color: '#d4d4d8' }}>
            <label style={{ display: 'block', marginBottom: 8 }}>
              Name
              <input
                value={selectedDef.name}
                onChange={(e) => {
                  const value = e.target.value;
                  setNodes((current) =>
                    current.map((n) =>
                      n.id === selected
                        ? { ...n, data: { def: { ...(n.data as { def: NodeDef }).def, name: value } } }
                        : n,
                    ),
                  );
                }}
                style={{ width: '100%' }}
              />
            </label>
            {types.find((t) => t.type === selectedDef.type)?.configuration.map((field) => (
              <label key={field.name} style={{ display: 'block', marginBottom: 8 }}>
                {field.name}{field.required ? ' *' : ''}
                <div style={{ fontSize: 10, color: '#71717a' }}>{field.description}</div>
                {field.type === 'enum' ? (
                  <select
                    value={String(selectedDef.configuration[field.name] ?? '')}
                    onChange={(e) => {
                      const value = e.target.value;
                      setNodes((current) =>
                        current.map((n) =>
                          n.id === selected
                            ? { ...n, data: { def: { ...(n.data as { def: NodeDef }).def, configuration: { ...(n.data as { def: NodeDef }).def.configuration, [field.name]: value } } } }
                            : n,
                        ),
                      );
                    }}
                    style={{ width: '100%' }}
                  >
                    <option value="">—</option>
                    {(field.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                ) : (
                  <input
                    value={String(selectedDef.configuration[field.name] ?? '')}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const value = field.type === 'number' ? Number(raw) : raw;
                      setNodes((current) =>
                        current.map((n) =>
                          n.id === selected
                            ? { ...n, data: { def: { ...(n.data as { def: NodeDef }).def, configuration: { ...(n.data as { def: NodeDef }).def.configuration, [field.name]: value } } } }
                            : n,
                        ),
                      );
                    }}
                    style={{ width: '100%' }}
                  />
                )}
              </label>
            ))}

            <div className="panel-title" style={{ marginTop: 14 }}>
              Skills{selectedDef.skills.length > 0 ? ` (${selectedDef.skills.length})` : ''}
            </div>
            {selectedDef.skills.length === 0 && <p style={{ color: '#71717a' }}>No skills attached.</p>}
            {selectedDef.skills.map((s) => {
              const record = skills.find((x) => x.id === s.skillId);
              return (
                <div key={`${s.skillId}-${s.revision}`} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <span style={{ flex: 1 }}>
                    {record?.displayName ?? s.skillId.slice(0, 14)}
                    <span style={{ color: '#6366f1', fontSize: 10 }}> {s.revision.slice(0, 12)}…</span>
                  </span>
                  <button onClick={() => removeSkill(s.skillId)}>×</button>
                </div>
              );
            })}

            <div className="panel-title" style={{ marginTop: 12 }}>My skills</div>
            <input
              placeholder="search library"
              value={skillQuery}
              onChange={(e) => void searchSkills(e.target.value)}
              style={{ width: '100%', marginBottom: 6 }}
            />
            {skills.length === 0 && <p style={{ color: '#71717a' }}>Library is empty. Import a skill below.</p>}
            {skills.map((s) => (
              <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <span style={{ flex: 1 }}>{s.displayName}</span>
                <button onClick={() => attachSkill(s)} disabled={!selectedDef.type.includes('harness') && !selectedDef.type.includes('verification')}>
                  Attach
                </button>
              </div>
            ))}

            <div className="panel-title" style={{ marginTop: 12 }}>Import skill</div>
            <input
              placeholder="/path/to/skill-folder or file.md"
              value={importPath}
              onChange={(e) => setImportPath(e.target.value)}
              style={{ width: '100%' }}
            />
            <button onClick={() => void doImport()} style={{ marginTop: 6 }}>Import</button>
          </div>
        )}

        <div className="panel-title" style={{ marginTop: 16 }}>Diagnostics</div>
        {diagnostics.length === 0 && <p style={{ color: '#71717a', fontSize: 12 }}>Not validated yet.</p>}
        {errors.map((d, i) => (
          <div key={`e${i}`} style={{ color: '#f87171', fontSize: 11, marginBottom: 4 }}>
            <strong>{d.code}</strong> {d.message}
            {d.corrective && <div style={{ color: '#a16262' }}>{d.corrective}</div>}
          </div>
        ))}
        {warnings.map((d, i) => (
          <div key={`w${i}`} style={{ color: '#fbbf24', fontSize: 11, marginBottom: 4 }}>
            <strong>{d.code}</strong> {d.message}
          </div>
        ))}
      </aside>
    </div>
  );
}
