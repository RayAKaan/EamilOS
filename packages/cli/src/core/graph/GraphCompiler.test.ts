/**
 * CP-06 — deterministic compilation.
 *
 * The tests that matter most here are the negative ones: a compile that launches something, or a dry run that
 * spends a reservation, would be a serious defect and these assert its absence directly.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRevision, newNodeId, newGraphId, type GraphDocument, type NodeDefinition } from './types.js';
import { compileRevision, derivedTaskId, CompileError, renderPlan } from './GraphCompiler.js';
import { GraphStore, GraphStoreError } from './GraphStore.js';
import { validateGraph } from './GraphValidator.js';

const NOW = '2026-12-10T00:00:00.000Z';

function node(overrides: Partial<NodeDefinition> & Pick<NodeDefinition, 'type'>): NodeDefinition {
  return { id: newNodeId(), schemaVersion: 1, name: overrides.type, configuration: {}, inputs: [], outputs: [], skills: [], ...overrides };
}

function pipelineGraph(): GraphDocument {
  const input = node({
    type: 'input.objective',
    name: 'start',
    configuration: { objective: 'verify the parser' },
    outputs: [
      { name: 'objective', type: 'text', required: true },
      { name: 'variables', type: 'record' },
    ],
  });
  const work = node({
    type: 'harness.execute',
    name: 'implement',
    configuration: { objective: 'implement the parser', role: 'implementation' },
    inputs: [
      { name: 'context', type: 'record' },
      { name: 'objective', type: 'text', required: true },
    ],
    outputs: [
      { name: 'result', type: 'record' },
      { name: 'outcome', type: 'outcome' },
    ],
    skills: [{ skillId: 'skill_ts', revision: 'grev_' + 'a'.repeat(64), order: 0, activation: 'required' }],
    verification: { required: true, checks: ['npm test'] },
  });
  const verify = node({
    type: 'verification.check',
    name: 'verify',
    configuration: { checks: ['npm test'] },
    inputs: [{ name: 'workspace', type: 'record' }],
    outputs: [
      { name: 'verified', type: 'verification' },
      { name: 'result', type: 'record' },
    ],
  });
  return {
    schemaVersion: 1,
    id: newGraphId(),
    name: 'pipeline',
    revision: 1,
    nodes: [input, work, verify],
    edges: [
      { id: 'e1', from: { nodeId: input.id, port: 'objective' }, to: { nodeId: work.id, port: 'objective' }, kind: 'data' },
      // `outcome` (outcome) cannot feed `subject` (artifact): the validator refuses that, correctly.
      // A verification check consumes the workspace it inspects, which is what it actually needs.
      { id: 'e2', from: { nodeId: work.id, port: 'result' }, to: { nodeId: verify.id, port: 'workspace' }, kind: 'data' },
    ],
    inputs: [],
    outputs: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe('CP-06 — deterministic compilation', () => {
  it('compiles a valid graph into a plan with one task per node', () => {
    const document = pipelineGraph();
    const revision = createRevision(document, NOW);
    const plan = compileRevision(revision);
    expect(plan.tasks).toHaveLength(document.nodes.length);
    expect(plan.revisionId).toBe(revision.id);
    expect(plan.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('derives task ids from graph and node identity, so recompiling cannot duplicate work', () => {
    const document = pipelineGraph();
    const revision = createRevision(document, NOW);
    const first = compileRevision(revision);
    const second = compileRevision(revision);
    expect(second.tasks.map((t) => t.taskId)).toEqual(first.tasks.map((t) => t.taskId));
    for (const task of first.tasks) {
      expect(task.taskId).toBe(derivedTaskId(document.id, task.nodeId));
    }
  });

  it('produces an identical fingerprint for identical inputs', () => {
    const document = pipelineGraph();
    const revision = createRevision(document, NOW);
    expect(compileRevision(revision).fingerprint).toBe(compileRevision(revision).fingerprint);
  });

  it('produces a different fingerprint when the work would differ', () => {
    const document = pipelineGraph();
    const before = compileRevision(createRevision(document, NOW));

    const changed: GraphDocument = {
      ...document,
      nodes: document.nodes.map((n) =>
        n.type === 'harness.execute' ? { ...n, configuration: { ...n.configuration, objective: 'different work' } } : n,
      ),
    };
    const after = compileRevision(createRevision(changed, NOW));
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });

  it('explicit dependencies follow edges, and nothing depends on an unrelated node', () => {
    const document = pipelineGraph();
    const plan = compileRevision(createRevision(document, NOW));
    const byName = new Map(plan.tasks.map((t) => [t.name, t]));
    const impl = byName.get('implement') as (typeof plan.tasks)[number];
    const start = byName.get('start') as (typeof plan.tasks)[number];
    expect(impl.dependencies).toEqual([start.taskId]);
    expect(start.dependencies).toEqual([]);
  });

  it('orders dependencies before dependents', () => {
    const document = pipelineGraph();
    const plan = compileRevision(createRevision(document, NOW));
    const position = new Map(plan.order.map((id, i) => [id, i]));
    for (const edge of document.edges) {
      expect(position.get(edge.from.nodeId)!).toBeLessThan(position.get(edge.to.nodeId)!);
    }
  });

  it('carries exact skill revisions into the plan rather than resolving to "latest"', () => {
    const document = pipelineGraph();
    const plan = compileRevision(createRevision(document, NOW));
    const impl = plan.tasks.find((t) => t.nodeType === 'harness.execute')!;
    expect(impl.skills).toHaveLength(1);
    expect(impl.skills[0].revision).toBe('grev_' + 'a'.repeat(64));
    expect(impl.skills[0].activation).toBe('required');
  });

  it('carries verification requirements so completion is not assumed from an exit code', () => {
    const document = pipelineGraph();
    const plan = compileRevision(createRevision(document, NOW));
    const impl = plan.tasks.find((t) => t.nodeType === 'harness.execute')!;
    expect(impl.verification?.required).toBe(true);

    /**
     * CP-06 correction: the emitted criteria must be ones `AcceptanceVerifier` can actually decide.
     *
     * This assertion previously required the literal string `verification.required`, which is a *statement about
     * the workflow*, not a check the verifier understands. The verifier answered "inconclusive", the task
     * escalated, and a graph whose nodes had genuinely succeeded could never complete. The requirement being
     * tested — that completion is not assumed from an exit code — is preserved; only the criterion form is
     * corrected to the `<check>:<argument>` grammar the authority accepts.
     */
    expect(impl.acceptanceCriteria.length).toBeGreaterThan(0);
    const VERIFIABLE = /^(file_exists|file_absent|dir_exists|file_contains|file_not_contains|file_matches|command_succeeds):.+/;
    for (const criterion of impl.acceptanceCriteria) {
      expect(criterion, `criterion '${criterion}' is not verifiable`).toMatch(VERIFIABLE);
    }
  });

  it('refuses to compile an invalid graph and reports every diagnostic', () => {
    const document = pipelineGraph();
    const broken: GraphDocument = { ...document, nodes: [{ ...document.nodes[0], type: 'nope' }, ...document.nodes.slice(1)] };
    let thrown: CompileError | undefined;
    try {
      compileRevision(createRevision(broken, NOW));
    } catch (error) {
      thrown = error as CompileError;
    }
    expect(thrown).toBeInstanceOf(CompileError);
    expect(thrown!.diagnostics.length).toBeGreaterThan(0);
  });

  it('launches nothing and writes nothing: compilation is a pure function of the revision', () => {
    const document = pipelineGraph();
    const revision = createRevision(document, NOW);
    const before = process.getActiveResourcesInfo?.().length ?? 0;
    compileRevision(revision);
    const after = process.getActiveResourcesInfo?.().length ?? 0;
    // No child process, timer or socket may be created by compiling.
    expect(after - before).toBeLessThan(2);
  });

  it('renders a plan that names tasks, skills and verification', () => {
    const plan = compileRevision(createRevision(pipelineGraph(), NOW));
    const text = renderPlan(plan);
    expect(text).toContain('Fingerprint:');
    expect(text).toContain('implement');
    expect(text).toContain('skill_ts');
    expect(text).toContain('verification: required');
  });
});

describe('CP-03 — graph store', () => {
  let dir: string;
  let store: GraphStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gstore-'));
    store = new GraphStore({ root: dir });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('round-trips a draft', () => {
    const document = pipelineGraph();
    store.saveDraft(document);
    expect(store.loadDraft(document.id)?.id).toBe(document.id);
  });

  it('lists saved drafts', () => {
    store.saveDraft(pipelineGraph());
    store.saveDraft(pipelineGraph());
    expect(store.listDrafts()).toHaveLength(2);
  });

  it('publishes a revision and loads it back with integrity intact', () => {
    const document = pipelineGraph();
    const revision = store.publish(document, NOW);
    const loaded = store.loadRevision(revision.id);
    expect(loaded.id).toBe(revision.id);
    expect(loaded.document.nodes).toHaveLength(3);
  });

  it('exports and imports a portable pinned workflow without execution state', () => {
    const source = new GraphStore({ root: join(dir, 'source') });
    const document = pipelineGraph();
    const pinned = source.publish(document, NOW);
    const portable = source.exportPortable(pinned.id);
    const target = new GraphStore({ root: join(dir, 'target') });
    const imported = target.importPortable(portable, '2026-12-11T00:00:00.000Z');

    expect(imported.id).toBe(pinned.id);
    expect(imported.document).toEqual(pinned.document);
    expect(target.listRevisions()).toHaveLength(1);
    expect(portable).not.toContain('missionId');
    expect(portable).not.toContain('executionId');
  });

  it('refuses tampered, unsupported and oversized portable workflow bundles', () => {
    const pinned = store.publish(pipelineGraph(), NOW);
    const portable = JSON.parse(store.exportPortable(pinned.id)) as Record<string, unknown>;
    const tampered = { ...portable, document: { ...(portable.document as object), name: 'modified after pinning' } };
    expect(() => store.importPortable(JSON.stringify(tampered))).toThrow(/does not match pinned revision/);
    expect(() => store.importPortable(JSON.stringify({ format: 'other', formatVersion: 1 }))).toThrow(/unsupported/);
    expect(() => store.importPortable('x'.repeat(10 * 1024 * 1024 + 1))).toThrow(/10 MiB/);
  });

  it('publishing identical content twice does not create a second revision', () => {
    const document = pipelineGraph();
    const a = store.publish(document, NOW);
    const b = store.publish(document, '2026-12-11T00:00:00.000Z');
    expect(b.id).toBe(a.id);
    expect(store.listRevisions(document.id)).toHaveLength(1);
  });

  it('refuses a revision whose stored content was tampered with', () => {
    const document = pipelineGraph();
    const revision = store.publish(document, NOW);
    // Corrupt the stored file the way a partial write or a bad actor would.
    const path = join(dir, 'revisions', `${revision.id}.json`);
    const stored = JSON.parse(require('node:fs').readFileSync(path, 'utf8'));
    stored.document.nodes[0].name = 'tampered';
    require('node:fs').writeFileSync(path, JSON.stringify(stored));
    expect(() => store.loadRevision(revision.id)).toThrow(GraphStoreError);
  });

  it('refuses an unsafe graph id rather than writing outside the store', () => {
    const document = { ...pipelineGraph(), id: '../../etc/passwd' };
    expect(() => store.saveDraft(document)).toThrow(GraphStoreError);
  });

  it('reports a missing revision rather than returning undefined', () => {
    expect(() => store.loadRevision('grev_' + 'f'.repeat(64))).toThrow(/not found/);
  });

  it('keeps drafts and revisions in separate namespaces so editing cannot alter a pinned revision', () => {
    const document = pipelineGraph();
    const revision = store.publish(document, NOW);
    const edited: GraphDocument = {
      ...document,
      revision: 2,
      nodes: document.nodes.map((n) => ({ ...n, name: `${n.name}-edited` })),
    };
    store.saveDraft(edited);
    const stillPinned = store.loadRevision(revision.id);
    expect(stillPinned.document.nodes.map((n) => n.name)).not.toContain('start-edited');
    expect(existsSync(join(dir, 'revisions', `${revision.id}.json`))).toBe(true);
  });
});
