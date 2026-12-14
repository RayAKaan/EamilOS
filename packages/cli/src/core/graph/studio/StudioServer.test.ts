import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioServer } from './StudioServer.js';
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
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json', 'x-eamilos-studio': '1' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as Record<string, any> };
}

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

    const inputId = newNodeId();
    const outputId = newNodeId();
    const graph: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'Studio API execution', revision: 1,
      nodes: [
        { id: inputId, type: 'input.objective', schemaVersion: 1, name: 'Input', configuration: { objective: 'run in studio', variables: { answer: 42 } }, inputs: [], outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }], skills: [] },
        { id: outputId, type: 'output.result', schemaVersion: 1, name: 'Output', configuration: { format: 'record' }, inputs: [{ name: 'value', type: 'record', required: true }], outputs: [{ name: 'result', type: 'record', required: true }], skills: [] },
      ],
      edges: [{ id: 'input-output', from: { nodeId: inputId, port: 'variables' }, to: { nodeId: outputId, port: 'value' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    const published = await request(base, '/api/graphs/publish', 'POST', { graph });
    expect(published.status).toBe(201);
    const revisionId = published.body.revision.id as string;

    const started = await request(base, '/api/executions/start', 'POST', {
      revisionId, idempotencyKey: 'studio-api-test', workspaceRoot: workspace,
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
    expect(inspected.body.summary.state).toBe('VERIFIED_COMPLETE');
    expect(inspected.status).toBe(200);
    expect(inspected.body.mission.tasks.every((task: { state: string }) => task.state === 'COMPLETED')).toBe(true);
    expect(inspected.body.mission.tasks.find((task: { id: string }) => task.id.endsWith(outputId))?.outputs.result).toMatchObject({ variables: { answer: 42 } });
  });
});
