import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveStudioAssetPath, StudioServer } from './StudioServer.js';
import { MissionEngine } from '../../mission/MissionEngine.js';
import { MissionStore } from '../../mission/MissionStore.js';
import { newGraphId, newNodeId, type GraphDocument } from '../types.js';

const servers: StudioServer[] = [];
const roots: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function request(base: string, path: string, method = 'GET', body?: unknown) {
  let csrfToken: string | undefined;
  if (body !== undefined) {
    const session = await fetch(`${base}/api/session`);
    csrfToken = ((await session.json()) as { csrfToken: string }).csrfToken;
  }
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json', 'x-eamilos-studio': csrfToken! }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as Record<string, any> };
}

describe('Studio static asset path security', () => {
  it('rejects encoded traversal and symlinks that resolve outside the asset root', () => {
    const root = mkdtempSync(join(tmpdir(), 'studio-assets-'));
    roots.push(root);
    const assets = join(root, 'assets');
    const sibling = join(root, 'assets-private');
    mkdirSync(assets);
    mkdirSync(sibling);
    writeFileSync(join(assets, 'index.html'), 'ok');
    writeFileSync(join(sibling, 'secret.txt'), 'private');
    expect(resolveStudioAssetPath(assets, '/index.html')).toBe(join(assets, 'index.html'));
    expect(resolveStudioAssetPath(assets, '/%2e%2e%2fassets-private%2fsecret.txt')).toBeUndefined();
    // Junctions need no elevation on Windows; a file/dir symlink does.
    symlinkSync(sibling, join(assets, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(resolveStudioAssetPath(assets, '/linked/secret.txt')).toBeUndefined();
  });
});

describe('Studio authoritative execution API', () => {
  it('starts, runs and inspects a pinned deterministic workflow through GraphRuntime and MissionEngine', async () => {
    const root = mkdtempSync(join(tmpdir(), 'studio-runtime-'));
    roots.push(root);
    const workspace = join(root, 'workspace');
    mkdirSync(workspace);
    const missions = new MissionEngine(new MissionStore(join(root, 'missions')));
    const server = new StudioServer({
      port: 0, host: '127.0.0.1', graphRoot: join(root, 'graphs'), skillRoot: join(root, 'skills'),
      missions, assetsDir: join(root, 'assets'),
    });
    servers.push(server);
    const port = await server.listen();
    const base = `http://127.0.0.1:${port}`;
    const denied = await fetch(`${base}/api/graphs/create`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-eamilos-studio': '1' }, body: JSON.stringify({ name: 'forged' }),
    });
    expect(denied.status).toBe(403);
    const crossOrigin = await fetch(`${base}/api/graphs`, { headers: { origin: 'https://attacker.invalid' } });
    expect(crossOrigin.status).toBe(403);

    const inputId = newNodeId();
    const waitId = newNodeId();
    const outputId = newNodeId();
    const graph: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'Studio API execution', revision: 1,
      nodes: [
        { id: inputId, type: 'input.objective', schemaVersion: 1, name: 'Input', configuration: { objective: 'run in studio', variables: { answer: 42 } }, inputs: [], outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }], skills: [] },
        { id: waitId, type: 'control.wait', schemaVersion: 1, name: 'Wait', configuration: { resumeKey: 'studio-operator' }, inputs: [], outputs: [{ name: 'resumed', type: 'record', required: true }], skills: [] },
        { id: outputId, type: 'output.result', schemaVersion: 1, name: 'Output', configuration: { format: 'record' }, inputs: [{ name: 'value', type: 'record', required: true }], outputs: [{ name: 'result', type: 'record', required: true }], skills: [] },
      ],
      edges: [{ id: 'wait-output', from: { nodeId: waitId, port: 'resumed' }, to: { nodeId: outputId, port: 'value' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    const published = await request(base, '/api/graphs/publish', 'POST', { graph });
    expect(published.status).toBe(201);
    const revisionId = published.body.revision.id as string;

    const started = await request(base, '/api/executions/start', 'POST', {
      revisionId, idempotencyKey: 'studio-api-test', workspaceRoot: workspace,
      permissions: ['command.run:/usr/bin/node', 'command.run:elevated:/usr/bin/node'],
    });
    expect(started.status).toBe(202);
    const executionId = started.body.graphExecutionId as string;
    const run = await request(base, `/api/executions/${executionId}/run`, 'POST', { workingDir: workspace });
    expect(run.status).toBe(202);
    let inspected = await request(base, `/api/executions/${executionId}`);
    const deadline = Date.now() + 5000;
    while (inspected.body.active && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      inspected = await request(base, `/api/executions/${executionId}`);
    }
    expect(inspected.body.active).toBe(false);
    expect(inspected.body.summary.state).toBe('WAITING');
    const resume = await request(base, `/api/executions/${executionId}/resume`, 'POST', { nodeId: waitId, workingDir: workspace });
    expect(resume.status).toBe(202);
    inspected = await request(base, `/api/executions/${executionId}`);
    while (inspected.body.active && Date.now() < deadline + 5000) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      inspected = await request(base, `/api/executions/${executionId}`);
    }
    expect(inspected.body.summary.state).toBe('VERIFIED_COMPLETE');
    expect(inspected.status).toBe(200);
    expect(inspected.body.mission.tasks.every((task: { state: string }) => task.state === 'COMPLETED')).toBe(true);
    expect(inspected.body.mission.tasks.find((task: { id: string }) => task.id.endsWith(outputId))?.outputs.result).toMatchObject({ value: { resumeKey: 'studio-operator', nodeId: waitId } });
  });

  it('cancels only the explicitly scoped node through the authenticated execution API', async () => {
    const root = mkdtempSync(join(tmpdir(), 'studio-cancel-'));
    roots.push(root);
    const workspace = join(root, 'workspace');
    mkdirSync(workspace);
    const missions = new MissionEngine(new MissionStore(join(root, 'missions')));
    const server = new StudioServer({ port: 0, host: '127.0.0.1', graphRoot: join(root, 'graphs'), skillRoot: join(root, 'skills'), missions, assetsDir: join(root, 'assets') });
    servers.push(server);
    const base = `http://127.0.0.1:${await server.listen()}`;
    const waitId = newNodeId();
    const graph: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'Studio scoped cancellation', revision: 1,
      nodes: [{ id: waitId, type: 'control.wait', schemaVersion: 1, name: 'cancel me', configuration: { resumeKey: 'cancel-test' }, inputs: [], outputs: [{ name: 'resumed', type: 'record', required: true }], skills: [] }],
      edges: [], inputs: [], outputs: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    const published = await request(base, '/api/graphs/publish', 'POST', { graph });
    const started = await request(base, '/api/executions/start', 'POST', { revisionId: published.body.revision.id, idempotencyKey: 'studio-cancel-test', workspaceRoot: workspace });
    expect(started.status).toBe(202);
    const result = await request(base, `/api/executions/${started.body.graphExecutionId}/cancel`, 'POST', { scopeId: waitId, reason: 'operator requested exact node cancellation' });
    expect(result.status).toBe(200);
    expect(result.body.cancelled).toEqual([`gt_${graph.id}_${waitId}`]);
    const inspected = await request(base, `/api/executions/${started.body.graphExecutionId}`);
    expect(inspected.body.mission.tasks.find((task: { id: string }) => task.id === `gt_${graph.id}_${waitId}`)?.state).toBe('CANCELLED');
  });

  it('exposes scoped approval request, revision-checked decision and continuation through the shared authority', async () => {
    const root = mkdtempSync(join(tmpdir(), 'studio-approval-'));
    roots.push(root);
    const workspace = join(root, 'workspace');
    mkdirSync(workspace);
    const missions = new MissionEngine(new MissionStore(join(root, 'missions')));
    const server = new StudioServer({ port: 0, host: '127.0.0.1', graphRoot: join(root, 'graphs'), skillRoot: join(root, 'skills'), missions, assetsDir: join(root, 'assets') });
    servers.push(server);
    const port = await server.listen();
    const base = `http://127.0.0.1:${port}`;
    const approvalNode = {
      id: newNodeId(), type: 'human.approval', schemaVersion: 1, name: 'Protected publish',
      configuration: { action: 'publish candidate', scope: 'branch feature/test' }, inputs: [],
      outputs: [{ name: 'approval', type: 'approval' as const, required: true }], skills: [],
    };
    const graph: GraphDocument = { schemaVersion: 1, id: newGraphId(), name: 'approval API', revision: 1, nodes: [approvalNode], edges: [], inputs: [], outputs: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    const published = await request(base, '/api/graphs/publish', 'POST', { graph });
    expect(published.status).toBe(201);
    const started = await request(base, '/api/executions/start', 'POST', { revisionId: published.body.revision.id, idempotencyKey: `approval-${Date.now()}`, workspaceRoot: workspace });
    const executionId = started.body.graphExecutionId as string;
    await request(base, `/api/executions/${executionId}/run`, 'POST', { workingDir: workspace });
    let inspected = await request(base, `/api/executions/${executionId}`);
    const deadline = Date.now() + 5000;
    while (inspected.body.active && Date.now() < deadline) { await new Promise((resolve) => setTimeout(resolve, 20)); inspected = await request(base, `/api/executions/${executionId}`); }
    expect(inspected.body.summary.state).toBe('WAITING');
    const approval = inspected.body.approvals[0] as { approvalId: string; status: string; revision: number; evidence: unknown[] };
    expect(approval).toMatchObject({ status: 'pending', revision: 1 });
    expect(approval.evidence).toHaveLength(5);
    const badRevision = await request(base, `/api/approvals/${approval.approvalId}`, 'POST', { decision: 'approved', reason: 'stale', revision: 99 });
    expect(badRevision.status).toBe(409);
    const decision = await request(base, `/api/approvals/${approval.approvalId}`, 'POST', { decision: 'approved', reason: 'reviewed protected action', revision: 1 });
    expect(decision.status).toBe(200);
    await request(base, `/api/executions/${executionId}/run`, 'POST', { workingDir: workspace });
    inspected = await request(base, `/api/executions/${executionId}`);
    while (inspected.body.active && Date.now() < deadline + 5000) { await new Promise((resolve) => setTimeout(resolve, 20)); inspected = await request(base, `/api/executions/${executionId}`); }
    expect(inspected.body.summary.state).toBe('VERIFIED_COMPLETE');
    expect(inspected.body.approvals[0].status).toBe('consumed');
  });
});
