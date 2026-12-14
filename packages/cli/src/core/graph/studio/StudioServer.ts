/**
 * EamilOS Studio server — the local browser surface for graph authoring (AD-017).
 *
 * ## What this is not
 *
 * Not a second orchestration application. It has no execution logic, no scheduler, no ownership, no memory. It is a
 * thin HTTP presentation layer over the exact stores and authorities the CLI uses: `GraphStore`, `SkillStore`,
 * `MissionEngine`. If Studio and the CLI ever disagreed about a graph, the bug would be in one of those shared
 * components — they cannot disagree by construction because there is only one place a graph lives.
 *
 * ## Binding and reach
 *
 * Binds `127.0.0.1` only. A local authoring tool has no business listening on an interface a network can reach, and
 * the graphs it exposes are the user's unpublished work.
 *
 * ## Request safety
 *
 * The browser is a hostile input source like any other: a page the user has open can POST to localhost. Mutating
 * requests require a per-server random token in a custom header, which cross-origin forms cannot set and cross-origin
 * scripts cannot read from `/api/session`. The `Origin` header is also checked when present. This is a local CSRF
 * control, not user authentication or an authorization boundary between local OS users.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { join, dirname, extname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GraphStore } from '../GraphStore.js';
import { GraphRuntime } from '../execution/GraphRuntime.js';
import { MissionEngine } from '../../mission/MissionEngine.js';
import { SkillStore } from '../skills/SkillStore.js';
import { NODE_REGISTRY } from '../NodeRegistry.js';
import { validateGraph } from '../GraphValidator.js';
import { compileRevision, renderPlan } from '../GraphCompiler.js';
import { importFolder, importMarkdownFile } from '../skills/SkillImporter.js';
import { newGraphId, type GraphDocument } from '../types.js';
import { readdirSync, statSync } from 'node:fs';
import { join as pathJoin } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));

export interface StudioOptions {
  readonly port?: number;
  readonly host?: string;
  readonly graphRoot?: string;
  readonly skillRoot?: string;
  readonly missions?: MissionEngine;
  /** Directory holding the built frontend. Defaults to `studio-dist` beside this module. */
  readonly assetsDir?: string;
}

/** Resolve a request path beneath the asset root, refusing encoded traversal and symlink escape. */
export function resolveStudioAssetPath(assetsDir: string, requestPath: string): string | undefined {
  let decoded: string;
  try { decoded = decodeURIComponent(requestPath); } catch { return undefined; }
  const root = resolve(assetsDir);
  const relativeRequest = decoded === '/' ? 'index.html' : decoded.startsWith('/') ? decoded.slice(1) : decoded;
  const target = resolve(root, relativeRequest);
  const rel = relative(root, target);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
  if (existsSync(target)) {
    try {
      const realRoot = realpathSync(root);
      const realTarget = realpathSync(target);
      const realRel = relative(realRoot, realTarget);
      if (realRel === '..' || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) return undefined;
    } catch { return undefined; }
  }
  return target;
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

export class StudioServer {
  private readonly server: Server;
  private readonly graphs: GraphStore;
  private readonly skills: SkillStore;
  private readonly missions: MissionEngine;
  private readonly runtime: GraphRuntime;
  private readonly activeRuns = new Set<string>();
  private readonly runSummaries = new Map<string, import('../execution/GraphRuntime.js').GraphRunSummary>();
  private readonly runErrors = new Map<string, string>();
  private readonly csrfToken = randomUUID();
  private readonly assetsDir: string;

  constructor(private readonly options: StudioOptions = {}) {
    this.graphs = new GraphStore(options.graphRoot === undefined ? {} : { root: options.graphRoot });
    this.skills = new SkillStore(options.skillRoot === undefined ? {} : { root: options.skillRoot });
    this.missions = options.missions ?? new MissionEngine();
    this.runtime = new GraphRuntime({
      missions: this.missions,
      ...(options.graphRoot === undefined ? {} : { graphRoot: options.graphRoot }),
      ...(options.skillRoot === undefined ? {} : { skillRoot: options.skillRoot }),
    });
    this.assetsDir = options.assetsDir ?? pathJoin(HERE, 'studio-dist');
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch((error: unknown) => {
        this.sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
      });
    });
  }

  listen(): Promise<number> {
    const port = this.options.port ?? 0;
    const host = this.options.host ?? '127.0.0.1';
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        const address = this.server.address();
        resolve(typeof address === 'object' && address !== null ? address.port : port);
      });
    });
  }

  close(): Promise<void> {
    return new Promise((resolve, reject) => this.server.close((error) => {
      this.runtime.close();
      if (error) reject(error); else resolve();
    }));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;

    if (path.startsWith('/api/')) {
      const origin = req.headers.origin;
      if (origin !== undefined && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
        this.sendJson(res, 403, { error: 'cross-origin requests are refused' });
        return;
      }
      if (req.method !== 'GET' && req.headers['x-eamilos-studio'] !== this.csrfToken) {
        this.sendJson(res, 403, { error: 'mutating requests require the per-server studio token' });
        return;
      }
      await this.handleApi(req, res, path, url);
      return;
    }

    this.serveStatic(path, res);
  }

  private async handleApi(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    url: URL,
  ): Promise<void> {
    // Token is same-origin readable to the Studio UI but protected from cross-origin page scripts by the browser SOP.
    if (path === '/api/session' && req.method === 'GET') {
      this.sendJson(res, 200, { csrfToken: this.csrfToken });
      return;
    }

    // --- read only ---
    if (path === '/api/node-types') {
      this.sendJson(res, 200, { types: NODE_REGISTRY.list() });
      return;
    }
    if (path === '/api/executions') {
      const executions = this.runtime.list().map((record) => ({
        ...record,
        tasks: this.missions.snapshot(record.missionId).tasks.map((task) => ({
          id: task.id, state: task.state, attempt: task.attempt, maxAttempts: task.maxAttempts, error: task.error,
          outputs: task.outputs, artifacts: task.artifacts,
        })),
      }));
      this.sendJson(res, 200, { executions });
      return;
    }
    if (path.startsWith('/api/executions/') && path.endsWith('/approvals') && req.method === 'GET') {
      const id = path.slice('/api/executions/'.length, -'/approvals'.length);
      try { this.sendJson(res, 200, { approvals: this.runtime.listApprovals(id) }); }
      catch (error) { this.sendJson(res, 404, { error: error instanceof Error ? error.message : String(error) }); }
      return;
    }
    if (path.startsWith('/api/executions/') && req.method === 'GET') {
      const id = path.slice('/api/executions/'.length);
      const record = this.runtime.get(id);
      if (record === undefined) {
        this.sendJson(res, 404, { error: `execution not found: ${id}` });
        return;
      }
      this.sendJson(res, 200, {
        execution: record,
        approvals: this.runtime.listApprovals(id),
        mission: this.missions.snapshot(record.missionId),
        active: this.activeRuns.has(id),
        ...(this.runSummaries.has(id) ? { summary: this.runSummaries.get(id) } : {}),
        ...(this.runErrors.has(id) ? { runError: this.runErrors.get(id) } : {}),
      });
      return;
    }
    if (path === '/api/graphs') {
      this.sendJson(res, 200, {
        graphs: this.graphs.listDrafts().map((g: GraphDocument) => ({
          id: g.id,
          name: g.name,
          nodes: g.nodes.length,
          edges: g.edges.length,
          updatedAt: g.updatedAt,
        })),
      });
      return;
    }
    if (path.startsWith('/api/graphs/') && req.method === 'GET') {
      const id = path.slice('/api/graphs/'.length);
      const draft = this.graphs.loadDraft(id);
      if (draft === undefined) {
        this.sendJson(res, 404, { error: `graph not found: ${id}` });
        return;
      }
      this.sendJson(res, 200, { graph: draft });
      return;
    }
    if (path === '/api/skills') {
      const query = url.searchParams.get('q') ?? '';
      this.sendJson(res, 200, { skills: this.skills.search(query) });
      return;
    }
    if (path.startsWith('/api/skills/') && req.method === 'GET') {
      const id = path.slice('/api/skills/'.length);
      const record = this.skills.getSkill(id);
      if (record === undefined) {
        this.sendJson(res, 404, { error: `skill not found: ${id}` });
        return;
      }
      const revisions = record.revisions.map((rid: string) => {
        const rev = this.skills.getRevision(rid);
        return { id: rev.id, metadata: rev.metadata, source: rev.source, files: rev.files.length };
      });
      this.sendJson(res, 200, { skill: record, revisions });
      return;
    }
    if (path === '/api/discover-skills') {
      // Only explicitly-authorized conventional locations; never a filesystem scan.
      const candidates = [
        pathJoin(process.env.HOME ?? '', '.claude', 'skills'),
        pathJoin(process.env.HOME ?? '', '.codex', 'skills'),
        pathJoin(process.cwd(), '.eamilos', 'skills-local'),
      ];
      const found: Array<{ path: string; name: string }> = [];
      for (const candidate of candidates) {
        if (!existsSync(candidate)) continue;
        try {
          for (const entry of readdirSync(candidate)) {
            const full = pathJoin(candidate, entry);
            if (statSync(full).isDirectory() && existsSync(pathJoin(full, 'SKILL.md'))) {
              found.push({ path: full, name: entry });
            }
          }
        } catch {
          // An unreadable conventional directory is not an error worth failing the request over.
        }
      }
      this.sendJson(res, 200, { discovered: found, searched: candidates });
      return;
    }

    // --- mutations ---
    const body = await this.readBody(req);

    if (path === '/api/executions/start' && req.method === 'POST') {
      const revisionId = body.revisionId;
      const idempotencyKey = body.idempotencyKey;
      const workspaceRoot = body.workspaceRoot;
      const permissions = body.permissions ?? [];
      if (typeof revisionId !== 'string' || typeof idempotencyKey !== 'string' || typeof workspaceRoot !== 'string'
        || !Array.isArray(permissions) || permissions.some((permission) => typeof permission !== 'string')) {
        this.sendJson(res, 400, { error: 'revisionId, idempotencyKey and workspaceRoot are required strings' });
        return;
      }
      const started = await this.runtime.start({ revisionId, idempotencyKey, workspaceRoot, permissions: permissions as string[] });
      this.sendJson(res, started.accepted ? 202 : 422, started);
      return;
    }
    const runPrefix = '/api/executions/';
    if (path.startsWith('/api/approvals/') && req.method === 'POST') {
      const approvalId = path.slice('/api/approvals/'.length);
      const decision = body.decision;
      const reason = body.reason;
      const revision = body.revision;
      if ((decision !== 'approved' && decision !== 'rejected') || typeof reason !== 'string' || typeof revision !== 'number' || !Number.isInteger(revision)) {
        this.sendJson(res, 400, { error: 'decision, reason and expected approval revision are required' });
        return;
      }
      try {
        const approval = this.runtime.decideApproval(approvalId, decision, 'local-user', reason, revision);
        this.sendJson(res, 200, { approval });
      } catch (error) { this.sendJson(res, 409, { error: error instanceof Error ? error.message : String(error) }); }
      return;
    }

    if (path.startsWith(runPrefix) && path.endsWith('/cancel') && req.method === 'POST') {
      const executionId = path.slice(runPrefix.length, -'/cancel'.length);
      const scopeId = body.scopeId;
      const reason = body.reason;
      if (typeof scopeId !== 'string' || scopeId.trim() === '' || (reason !== undefined && typeof reason !== 'string')) {
        this.sendJson(res, 400, { error: 'scopeId and optional reason are required to cancel a graph node or expanded task' });
        return;
      }
      try {
        const outcome = await this.runtime.cancel(executionId, scopeId, typeof reason === 'string' ? reason : 'cancelled from Studio');
        this.sendJson(res, outcome.refused.length > 0 ? 409 : 200, { executionId, scopeId, ...outcome });
      } catch (error) {
        this.sendJson(res, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (path.startsWith(runPrefix) && path.endsWith('/resume') && req.method === 'POST') {
      const executionId = path.slice(runPrefix.length, -'/resume'.length);
      const nodeId = body.nodeId;
      const workspace = body.workingDir;
      if (typeof nodeId !== 'string' || typeof workspace !== 'string' || workspace.trim().length === 0) {
        this.sendJson(res, 400, { error: 'nodeId and workingDir are required to resume a wait node' });
        return;
      }
      if (this.activeRuns.has(executionId)) {
        this.sendJson(res, 409, { error: `execution ${executionId} is already running` });
        return;
      }
      this.activeRuns.add(executionId);
      void this.runtime.resume(executionId, nodeId, { workingDir: workspace })
        .then((summary) => { this.runSummaries.set(executionId, summary); })
        .catch((error: unknown) => { this.runErrors.set(executionId, error instanceof Error ? error.message : String(error)); })
        .finally(() => { this.activeRuns.delete(executionId); });
      this.sendJson(res, 202, { accepted: true, executionId, nodeId, state: 'RUNNING' });
      return;
    }
    if (path.startsWith(runPrefix) && path.endsWith('/run') && req.method === 'POST') {
      const executionId = path.slice(runPrefix.length, -'/run'.length);
      const workspace = body.workingDir;
      if (typeof workspace !== 'string' || workspace.trim().length === 0) {
        this.sendJson(res, 400, { error: 'workingDir is required to execute the pinned graph' });
        return;
      }
      if (this.activeRuns.has(executionId)) {
        this.sendJson(res, 409, { error: `execution ${executionId} is already running` });
        return;
      }
      if (this.runtime.get(executionId) === undefined) {
        this.sendJson(res, 404, { error: `execution not found: ${executionId}` });
        return;
      }
      this.activeRuns.add(executionId);
      void this.runtime.run(executionId, { workingDir: workspace })
        .then((summary) => { this.runSummaries.set(executionId, summary); })
        .catch((error: unknown) => { this.runErrors.set(executionId, error instanceof Error ? error.message : String(error)); })
        .finally(() => { this.activeRuns.delete(executionId); });
      this.sendJson(res, 202, { accepted: true, executionId, state: 'RUNNING' });
      return;
    }

    if (path === '/api/graphs/create' && req.method === 'POST') {
      const now = new Date().toISOString();
      const document: GraphDocument = {
        schemaVersion: 1,
        id: newGraphId(),
        name: typeof body.name === 'string' && body.name.length > 0 ? body.name : 'untitled graph',
        revision: 1,
        nodes: [],
        edges: [],
        inputs: [],
        outputs: [],
        createdAt: now,
        updatedAt: now,
      };
      this.graphs.saveDraft(document);
      this.sendJson(res, 201, { graph: document });
      return;
    }

    if (path === '/api/graphs/save' && req.method === 'POST') {
      const document = body.graph as GraphDocument | undefined;
      if (document === undefined) {
        this.sendJson(res, 400, { error: 'missing graph' });
        return;
      }
      const saved: GraphDocument = { ...document, updatedAt: new Date().toISOString() };
      this.graphs.saveDraft(saved);
      const validation = validateGraph(saved);
      this.sendJson(res, 200, { graph: saved, validation });
      return;
    }

    if (path === '/api/graphs/validate' && req.method === 'POST') {
      const document = body.graph as GraphDocument | undefined;
      if (document === undefined) {
        this.sendJson(res, 400, { error: 'missing graph' });
        return;
      }
      this.sendJson(res, 200, validateGraph(document));
      return;
    }

    if (path === '/api/graphs/publish' && req.method === 'POST') {
      const document = body.graph as GraphDocument | undefined;
      if (document === undefined) {
        this.sendJson(res, 400, { error: 'missing graph' });
        return;
      }
      const validation = validateGraph(document);
      if (!validation.valid) {
        this.sendJson(res, 422, { error: 'graph is not valid', validation });
        return;
      }
      const revision = this.graphs.publish(document);
      this.sendJson(res, 201, { revision: { id: revision.id, graphId: revision.graphId, pinnedAt: revision.pinnedAt } });
      return;
    }

    if (path === '/api/graphs/plan' && req.method === 'POST') {
      const id = body.revisionId as string | undefined;
      if (id === undefined) {
        this.sendJson(res, 400, { error: 'missing revisionId' });
        return;
      }
      try {
        const revision = this.graphs.loadRevision(id);
        const plan = compileRevision(revision);
        this.sendJson(res, 200, { plan, rendered: renderPlan(plan) });
      } catch (error) {
        this.sendJson(res, 422, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (path === '/api/skills/import' && req.method === 'POST') {
      const now = new Date().toISOString();
      const locator = body.locator as string | undefined;
      const kind = body.kind as string | undefined;
      if (locator === undefined || kind === undefined) {
        this.sendJson(res, 400, { error: 'missing locator or kind' });
        return;
      }
      try {
        const imported =
          kind === 'markdown'
            ? importMarkdownFile({ path: locator, importedAt: now })
            : importFolder({ locator, importedAt: now });
        const contents: Record<string, Buffer> = {};
        for (const file of imported.files) {
          contents[file.path] = readFileSync(join(imported.source.locator, file.path));
        }
        const skillId = `skill_${randomUUID()}`;
        const published = this.skills.publish(skillId, imported, contents);
        this.sendJson(res, 201, {
          skill: published.skill,
          revision: { id: published.revision.id, files: imported.files },
        });
      } catch (error) {
        this.sendJson(res, 422, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    this.sendJson(res, 404, { error: `unknown endpoint: ${req.method} ${path}` });
  }

  private serveStatic(path: string, res: ServerResponse): void {
    const target = resolveStudioAssetPath(this.assetsDir, path);
    if (target === undefined) {
      this.sendJson(res, 403, { error: 'path escapes asset directory or is invalid' });
      return;
    }
    if (!existsSync(target)) {
      // SPA fallback: an unknown route serves the app shell, not a 404 page.
      const shell = resolveStudioAssetPath(this.assetsDir, '/index.html');
      if (shell !== undefined && existsSync(shell)) {
        this.sendText(res, 200, readFileSync(shell), 'text/html; charset=utf-8');
        return;
      }
      this.sendJson(res, 404, { error: 'studio assets are not built; run npm run build:studio' });
      return;
    }
    this.sendText(res, 200, readFileSync(target), CONTENT_TYPES[extname(target)] ?? 'application/octet-stream');
  }

  private readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (chunk: Buffer) => {
        size += chunk.byteLength;
        // A graph document is small; an unbounded body is a denial-of-service vector against a local tool.
        if (size > 8 * 1024 * 1024) {
          reject(new Error('request body too large'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (chunks.length === 0) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
        } catch {
          reject(new Error('invalid JSON body'));
        }
      });
      req.on('error', reject);
    });
  }

  private sendJson(res: ServerResponse, status: number, body: unknown): void {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(payload),
      'cache-control': 'no-store',
    });
    res.end(payload);
  }

  private sendText(res: ServerResponse, status: number, body: Buffer, type: string): void {
    res.writeHead(status, { 'content-type': type, 'content-length': body.byteLength });
    res.end(body);
  }
}

