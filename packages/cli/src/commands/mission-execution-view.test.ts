/**
 * EAM-P07 CP-19 — the production CLI's execution view.
 *
 * ## Why this test drives the real binary
 *
 * P07-AC-285 says production interface behaviour must be exercised "beyond reducer-only tests". A test
 * that imports `buildExecutionView` and calls it proves the function works and proves nothing about
 * whether an operator can see anything. So these tests invoke the built CLI as a subprocess, against a
 * real mission in a real state directory, and read what it printed.
 *
 * The CLI is run from the committed source through esbuild — the D-25 lesson: a test that spawns
 * `dist/` passes locally after a build and fails on a clean clone.
 */

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import * as esbuild from 'esbuild';

import { OwnershipRegistry } from '../core/distributed/FencedOwnership.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let root = '';
let cliPath = '';
let bundleDir = '';

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'cp-'));
  // The bundle must live INSIDE the package: `src/index.ts` reads `../package.json` from its own
  // directory. A bundle in /tmp resolves that to /package.json and dies at startup — which is how
  // this test first failed, and the same layout constraint `dist/` obeys.
  bundleDir = mkdtempSync(join(process.cwd(), '.cp19-test-bin-'));
  cliPath = join(bundleDir, 'index.mjs');
  await esbuild.build({
    entryPoints: [join(process.cwd(), 'src', 'index.ts')],
    outfile: cliPath,
    bundle: true,
    platform: 'node',
    format: 'esm',
    // node-pty and better-sqlite3 are native addons: bundling them breaks the `.node` lookup, and
    // the CLI must be runnable without a PTY because the tested subcommands never open one.
    external: ['node:*', 'node-pty', 'better-sqlite3'],
    logLevel: 'silent',
    banner: {
      // CJS dependencies bundled into the ESM test bundle expect the CommonJS module globals.
      js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fup } from 'node:url'; const require = __cr(import.meta.url); const __filename = __fup(import.meta.url);",
    },
  });
}, 120_000);

afterAll(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true });
  if (bundleDir !== '') rmSync(bundleDir, { recursive: true, force: true });
});

/**
 * Opt-in diagnostic capture (MD-018 L1).
 *
 * The CLI child emits `[EAMILOS_DIAG] {...}` lines on stderr and, when `EAMILOS_DIAG_FILE` is set,
 * appends the same JSON synchronously to that file. The file is preferred because a marker written
 * just before a blocked operation is flushed even if the child is later killed by the spawn timeout.
 * Only allowlisted scalar fields are copied: never raw stderr, environment, prompts or ids.
 */
const DIAG_PHASES = new Set([
  'cli.entry',
  'recovery.start', 'recovery.end',
  'create.start', 'create.end',
  'control.start', 'control.entry', 'control.return',
  'runtime.start', 'runtime.end',
  'runtime.registry.start', 'runtime.registry.end',
  'runtime.scheduler.start', 'runtime.scheduler.end',
  'runtime.intelligence.start', 'runtime.intelligence.end',
  'loop.start', 'loop.end',
  'loop.observe.start', 'loop.observe.context', 'loop.observe.end',
  'loop.execute.start', 'loop.execute.end',
  'registry.probe.start', 'registry.probe.detected', 'registry.probe.end',
  'sample.resources',
]);

const DIAG_EXTRA_KEYS = [
  'dispatch', 'iteration', 'ready', 'running', 'blocked', 'failed', 'graphVersion',
  'consistent', 'preferredHarness', 'status', 'executions', 'index', 'harness',
  'installed', 'executable', 'sampleAtMs', 'adapters', 'injected', 'hasRuntimeFactory',
  'directExecution', 'concurrency', 'started', 'continued', 'requeued', 'interruptedMissions',
] as const;

/** Stable per-test labels: never the goal text, a path or a mission id. */
function diagCaseId(args: readonly string[]): string {
  const at = args.indexOf('--concurrency');
  if (at < 0) return 'other-run';
  switch (args[at + 1]) {
    case '7': return 'concurrency-7';
    case '2': return 'concurrency-2';
    case '0': return 'concurrency-0';
    case 'not-a-number': return 'concurrency-invalid';
    default: return 'concurrency-other';
  }
}

function resourceCounts(resources: unknown): Record<string, number> {
  const counts: Record<string, number> = Object.create(null);
  if (!Array.isArray(resources)) return counts;
  for (const item of resources) {
    const name = typeof item === 'string' && ['Timeout', 'PipeWrap', 'TCPWrap', 'ProcessWrap',
      'ChildProcess', 'TTYWrap', 'FSReqCallback', 'Immediate'].includes(item) ? item : 'other';
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
}

function parseDiagRows(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of text.split(/\r?\n/)) {
    const raw = line.startsWith('[EAMILOS_DIAG] ') ? line.slice('[EAMILOS_DIAG] '.length) : line.trim();
    if (!raw.startsWith('{')) continue;
    try {
      const row = JSON.parse(raw) as Record<string, unknown>;
      if (row !== null && typeof row === 'object' && typeof row.phase === 'string' && DIAG_PHASES.has(row.phase)) rows.push(row);
    } catch {
      continue;
    }
  }
  return rows;
}

function normalizeDiagRow(caseId: string, row: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {
    caseId,
    phase: row.phase,
    pid: Number(row.pid),
    ts: Number(row.ts),
    elapsedMs: Number(row.elapsedMs),
    counts: resourceCounts(row.resources),
  };
  if (typeof row.executeThroughHarnesses === 'boolean') normalized.dispatch = row.executeThroughHarnesses;
  for (const key of DIAG_EXTRA_KEYS) {
    const value = row[key];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') normalized[key] = value;
  }
  return normalized;
}

/** Keep the two assertion messages intact while redacting non-diagnostic stderr during diagnostics. */
function stderrForAssertion(result: ReturnType<typeof runCli>): string {
  const raw = String(result.stderr ?? '');
  if (process.env.EAMILOS_DIAG !== '1') return raw;
  const diagnostic = raw.split(/\r?\n/).filter((line) => line.startsWith('[EAMILOS_DIAG] ')).join('\n');
  return `${diagnostic}\n[${raw.length} stderr bytes total; non-diagnostic text redacted while diagnostics are enabled]`;
}

/**
 * PATH fixture.
 *
 * `npm ci` installs `opencode-ai` as an optional dependency, so on CI `opencode` resolves from
 * `node_modules/.bin`. The dispatch-off legacy loop then executes it for real and it never exits
 * (MD-018 diagnostic: probe 0 AVAILABLE, no `loop.execute.end`, one live ChildProcess at 30/90/150s).
 * A globally installed agent can produce the same failure even without node_modules.
 * The CLI and controlled OpenDots server are both launched with process.execPath.
 * Keep OS utilities available without inheriting developer or package-manager bins.
 */
function controlledPath(): string {
  if (process.platform !== 'win32') return '/usr/bin:/bin';
  const windows = process.env.SystemRoot ?? process.env.WINDIR ?? 'C:\\Windows';
  // Git for Windows lives outside System32. Include only the directory
  // containing the git.exe that initialized the fixture repository.
  const system = join(windows, 'System32');
  const git = execFileSync(join(system, 'where.exe'), ['git.exe'], { encoding: 'utf8' })
    .split(/\r?\n/).find(line => line.trim().length > 0);
  if (!git) throw new Error('Git for Windows is required for isolated mission tests');
  return [system, windows, dirname(git.trim())].join(';');
}

/** Run the CLI with an isolated state root, so tests never touch the developer's real state. */
function runCli(args: readonly string[], env: Record<string, string> = {}, options: { cwd?: string } = {}) {
  const diagOn = process.env.EAMILOS_DIAG === '1';
  const caseId = diagCaseId(args);
  const childTrace = diagOn
    ? join(root, `child-trace-${caseId}-${Math.random().toString(36).slice(2, 8)}.jsonl`)
    : '';
  // Windows exposes the variable as `Path`; keep exactly one spelling so the override wins.
  const baseEnv: NodeJS.ProcessEnv = { ...process.env };
  delete baseEnv.PATH;
  delete baseEnv.Path;
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    encoding: 'utf8',
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    env: {
      ...baseEnv,
      PATH: controlledPath(),
      EAMILOS_STATE_DIR: join(root, 'state'),
      ...env,
      ...(diagOn ? { EAMILOS_DIAG_FILE: childTrace } : {}),
    },
    // `mission run` performs harness discovery and startup recovery; on 2-vCPU CI runners it
    // exceeded 60s (spawnSync ETIMEDOUT). The bound only stops a genuine hang.
    timeout: 180_000,
  });

  if (diagOn && process.env.RUNNER_TEMP && ((args[0] === 'mission' && args[1] === 'run') || args[0] === 'run')) {
    const aggregate = join(process.env.RUNNER_TEMP, 'eamilos-diag.jsonl');
    const fromFile = childTrace !== '' && existsSync(childTrace) ? readFileSync(childTrace, 'utf8') : '';
    const fileRows = parseDiagRows(fromFile);
    const rows = fileRows.length > 0 ? fileRows : parseDiagRows(String(result.stderr ?? ''));
    for (const row of rows) appendFileSync(aggregate, JSON.stringify(normalizeDiagRow(caseId, row)) + '\n');
    appendFileSync(aggregate, JSON.stringify({
      caseId,
      phase: 'parent.return',
      pid: result.pid,
      status: result.status,
      timedOut: (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT',
      stdoutBytes: Buffer.byteLength(result.stdout ?? ''),
    }) + '\n');
  }
  return result;
}

function gitInit(dir: string): void {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['-c', 'user.email=t@t.invalid', '-c', 'user.name=t', 'commit', '--allow-empty', '-m', 'init'], {
    cwd: dir,
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.invalid' },
  });
}

describe('CP-19 — the production CLI exposes execution state', () => {
  it('P07-AC-273/P07-AC-274/P07-AC-275: status shows per-task readiness and the operator view, not only counts', () => {
    const project = join(root, 'project');
    gitInit(project);

    const created = runCli(['mission', 'create', 'exercise the operator view', '--dir', project, '--json']);
    expect(created.status).toBe(0);
    const mission = JSON.parse(created.stdout) as { id: string };
    expect(mission.id).toBeTruthy();
    const missionId = mission.id;

    const status = runCli(['mission', 'status', missionId, '--json']);
    expect(status.status).toBe(0);
    // The concurrency limit in force is reported as a fact, not left for the operator to assume.
    expect(typeof (JSON.parse(status.stdout) as { execution?: unknown }).execution).toBe('object');

    const parsed = JSON.parse(status.stdout) as {
      progress: { totalTasks: number };
      execution: {
        tasks: unknown[];
        readyNow: string[];
        workers: unknown[];
        waiting: unknown[];
        unknowns: string[];
      };
    };

    // The long-standing summary is still there (backward compatible).
    expect(parsed.progress).toBeDefined();
    // And the CP-19 view is present.
    expect(parsed.execution).toBeDefined();
    expect(Array.isArray(parsed.execution.tasks)).toBe(true);
    expect(Array.isArray(parsed.execution.readyNow)).toBe(true);
    // The unknowns channel exists even when empty — that is what makes "no blockers" meaningful.
    expect(Array.isArray(parsed.execution.unknowns)).toBe(true);
  }, 120_000);

  it('P07-AC-273: the human-readable status prints an explicit Unknown section rather than silence', () => {
    const project = join(root, 'project2');
    gitInit(project);
    const created = runCli(['mission', 'create', 'human readable view', '--dir', project, '--json']);
    const mission = JSON.parse(created.stdout) as { id: string };

    // Mission 1: no workers, no ownership records, so the view must have something to be unsure about.
    const unknown = runCli(['mission', 'status', mission.id]);
    expect(unknown.status).toBe(0);
    expect(unknown.stdout).toMatch(/Unknown \([1-9]/);
    // A mission with no workers registered must SAY so: an operator cannot otherwise tell a healthy
    // idle mission from one whose workers are invisible.
    expect(unknown.stdout).toContain('no workers are registered');
    expect(unknown.stdout).toContain('Ready now:');

    // Mission 2: a registered, authorised worker and a durable ownership directory exist, so every fact
    // in the view was observed. The view must then print the explicit "none" line. This is what makes
    // the Unknown section a measurement rather than decoration.
    // Mission 2: give every fact in the view a real source — a registered, authorised worker and a
    // durable ownership record written by the production registry — so nothing is unknown.
    //
    // The lease is written with `OwnershipRegistry`, the same class the runtime uses; dispatch is
    // switched off so no external provider is involved. This fixture proves the "nothing unknown"
    // branch is REACHABLE: without it, an always-non-empty Unknown section would look correct.
    const started = runCli(
      ['mission', 'run', 'fully observable', '--dir', project, '--concurrency', '2', '--new-mission', '--json'],
      { EAMILOS_MISSION_DISPATCH: 'off' },
    );
    expect(started.status, `signal=${started.signal} error=${started.error?.message} stderr=${stderrForAssertion(started)}`).toBe(0);
    const secondId = (JSON.parse(started.stdout) as { mission: { id: string } }).mission.id;

    expect(runCli(['mission', 'workers', 'register', '--mission', secondId, '--task-slots', '2', '--json']).status).toBe(0);

    const snapshot = JSON.parse(
      readFileSync(join(root, 'state', 'missions', `${secondId}.json`), 'utf8'),
    ) as { tasks?: { id: string }[]; mission?: { taskIds?: string[] } };
    const taskId = snapshot.tasks?.[0]?.id;
    expect(taskId).toBeTruthy();

    const ownership = new OwnershipRegistry({ stateDir: join(root, 'state', 'ownership') });
    const acquired = ownership.acquire({
      taskId: taskId!,
      ownerId: `local-${hostname()}`,
      ownerIncarnationId: 'fixture-incarnation',
      ttlMs: 600_000,
    });
    expect(acquired.ok).toBe(true);
    expect(existsSync(join(root, 'state', 'ownership'))).toBe(true);

    const known = runCli(['mission', 'status', secondId]);
    expect(known.status).toBe(0);
    // Every fact was observable, so the view must say so explicitly rather than staying silent.
    expect(known.stdout).toContain('Unknown: none — every fact in this view was observed');
    // And the lease it read is attributed to the worker, proving the record was actually consulted.
    expect(known.stdout).toContain(`local-${hostname()}`);
  }, 120_000);

  it('P07-AC-271/P07-AC-272: run exposes concurrency policy and rejects a nonsensical value honestly', () => {
    const help = runCli(['mission', 'run', '--help']);
    expect(help.status).toBe(0);
    // The policy options are reachable from the production entry point.
    expect(help.stdout).toContain('--concurrency');
    expect(help.stdout).toContain('--autonomy');

    const project = join(root, 'project3');
    gitInit(project);
    const bad = runCli(['mission', 'run', 'x', '--dir', project, '--concurrency', 'not-a-number', '--json']);
    // It must refuse rather than clamp silently: a clamped value is a value the operator did not ask
    // for, reported as if it were. It must also refuse WITHOUT starting anything.
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('--concurrency must be a positive whole number');
    expect(bad.stderr).toContain('Nothing was started');

    // And zero/negative are refused on the same path.
    expect(runCli(['mission', 'run', 'x', '--dir', project, '--concurrency', '0', '--json']).status).toBe(2);

    /**
     * The flag must be APPLIED, not merely accepted. A valid value is echoed back in the JSON result;
     * the pre-CP-19 state (flag declared, never read) fails here because the field was absent.
     */
    const applied = runCli([
      'mission', 'run', 'concurrency applied', '--dir', project,
      // 7, not 3: 3 is the mission schema's default, so asking for 3 would pass whether the option was
      // read or ignored. The first version of this test made exactly that mistake and a counterfactual
      // caught it.
      '--concurrency', '7', '--new-mission', '--json',
    ], { EAMILOS_MISSION_DISPATCH: 'off' });
    // The option must be APPLIED and DURABLE, not merely parsed. Asserted on the mission record in the
    // state directory, because an in-memory value would satisfy a JSON echo and nothing else.
    expect(applied.status, `signal=${applied.signal} error=${applied.error?.message} stderr=${stderrForAssertion(applied)}`).toBe(0);
    const appliedBody = JSON.parse(applied.stdout) as { mission: { id: string; constraints: { maxConcurrentTasks: number } }; concurrency: number };
    expect(appliedBody.concurrency).toBe(7);
    expect(appliedBody.mission.constraints.maxConcurrentTasks).toBe(7);

    const record = JSON.parse(
      readFileSync(join(root, 'state', 'missions', `${appliedBody.mission.id}.json`), 'utf8'),
    ) as { mission?: { constraints: { maxConcurrentTasks: number } }; constraints?: { maxConcurrentTasks: number } };
    const persisted = record.mission ?? record;
    expect(persisted.constraints?.maxConcurrentTasks).toBe(7);
  }, 120_000);

  it('P07-AC-271: a dispatch-enabled CLI invocation runs exactly one controlled Node harness and exits promptly', async () => {
    const project = join(root, 'project-controlled');
    gitInit(project);
    // A valid local config stops auto-detection from probing real providers or exiting.
    writeFileSync(join(project, 'eamilos.yaml'), [
      'version: 1',
      'providers:',
      '  - id: fixture',
      '    type: custom',
      '    models:',
      '      - id: fixture-model',
      '        tier: cheap',
      '        context_window: 8192',
      'routing:',
      '  mode: auto',
      '  default_tier: cheap',
      '  fallback_order: [fixture]',
      '  default_model: fixture-model',
      '  default_provider: fixture',
      '',
    ].join('\n'));
    const journal = join(root, 'controlled-harness.jsonl');
    const artifact = join(project, 'controlled-harness.txt');
    const serverScript = join(root, 'controlled-opendots.cjs');
    // The controlled harness is a real second Node process speaking the production OpenDots
    // (AG-UI over HTTP) contract. No provider is contacted and no PATH shim is involved.
    writeFileSync(serverScript, [
      "const http = require('node:http');",
      "const fs = require('node:fs');",
      "const journal = process.env.CONTROLLED_HARNESS_JOURNAL;",
      "const artifact = process.env.CONTROLLED_HARNESS_ARTIFACT;",
      "const server = http.createServer((req, res) => {",
      "  if (req.method === 'GET' && req.url === '/api/copilotkit/info') {",
      "    res.writeHead(200, { 'content-type': 'application/json' });",
      "    res.end(JSON.stringify({ mode: 'controlled', agents: { fixture: { description: 'controlled fixture harness' } } }));",
      "    return;",
      "  }",
      "  if (req.method === 'POST' && req.url === '/api/copilotkit/agent/fixture/run') {",
      "    let body = '';",
      "    req.on('data', (chunk) => { body += chunk; });",
      "    req.on('end', () => {",
      "      if (journal) fs.appendFileSync(journal, JSON.stringify({ event: 'run', pid: process.pid, ts: Date.now(), requestBytes: body.length }) + '\\n');",
      "      const path = require('node:path');",
      "      const target = path.join(path.dirname(journal), 'http-target');",
      "      let destination = artifact;",
      "      if (fs.existsSync(target)) {",
      "        const cwd = fs.readFileSync(target, 'utf8');",
      "        const paths = require('node:child_process').execFileSync('git', ['worktree', 'list', '--porcelain', '-z'], {cwd, encoding:'utf8'}).split('\\0').filter(x => x.startsWith('worktree '));",
      "        destination = path.join(paths[1].slice(9), 'controlled-harness.txt');",
      "        fs.writeFileSync(target + '.out', destination);",
      "      }",
      "      fs.writeFileSync(destination, 'controlled harness ran\\n');",
      "      res.writeHead(200, { 'content-type': 'text/event-stream' });",
      "      res.write('data: {\"type\":\"RUN_STARTED\"}\\n\\n');",
      "      res.write('data: {\"type\":\"TEXT_MESSAGE_CONTENT\",\"delta\":\"controlled\"}\\n\\n');",
      "      res.write('data: {\"type\":\"RUN_FINISHED\"}\\n\\n');",
      "      res.end();",
      "    });",
      "    return;",
      "  }",
      "  res.writeHead(404);",
      "  res.end();",
      "});",
      "server.listen(0, '127.0.0.1', () => { process.stdout.write(String(server.address().port) + '\\n'); });",
    ].join('\n'));
    const server = spawn(process.execPath, [serverScript], {
      env: { ...process.env, CONTROLLED_HARNESS_JOURNAL: journal, CONTROLLED_HARNESS_ARTIFACT: artifact },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      const port = await new Promise<number>((resolvePort, rejectPort) => {
        let out = '';
        const timer = setTimeout(() => rejectPort(new Error(`controlled harness did not start: ${out}`)), 30_000);
        server.stdout!.on('data', (chunk: Buffer) => {
          out += chunk.toString();
          const line = out.split(/\r?\n/)[0];
          if (line !== undefined && /^\d+$/.test(line)) { clearTimeout(timer); resolvePort(Number(line)); }
        });
        server.once('exit', (code) => { clearTimeout(timer); rejectPort(new Error(`controlled harness exited ${code}: ${out}`)); });
      });
      const startedAt = Date.now();
      const result = runCli(
        ['run', 'controlled dispatch', '--mission', '--accept', 'file_exists:controlled-harness.txt'],
        { EAMILOS_OPENDOTS_URL: `http://127.0.0.1:${port}`, EAMILOS_OPENDOTS_AGENT_ID: 'fixture' },
        { cwd: project },
      );
      const elapsedMs = Date.now() - startedAt;
      const runs = existsSync(journal) ? readFileSync(journal, 'utf8').split('\n').filter(Boolean) : [];
      expect(result.status, `signal=${result.signal} error=${result.error?.message} stderr=${stderrForAssertion(result)} runs=${runs.length}`).toBe(0);
      // Exactly one dispatch reached the harness: probes are GET /info and are not journaled.
      expect(runs, runs.join('\n')).toHaveLength(1);
      expect(existsSync(artifact)).toBe(true);
      const stdout = String(result.stdout);
      const body = JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1)) as { result?: { completed?: boolean; lifecycle?: { outcome: string }[] } };
      expect(body.result?.completed).toBe(true);
      expect(body.result?.lifecycle?.map((entry) => entry.outcome)).toContain('VERIFIED_COMPLETE');
      // Prompt exit: the controlled child is instant, so anything near the child deadline is a hang.
      expect(elapsedMs).toBeLessThan(120_000);

      // L3: a missing pin must not fall back to the available fixture.
      const env = { EAMILOS_OPENDOTS_URL: `http://127.0.0.1:${port}`, EAMILOS_OPENDOTS_AGENT_ID: 'fixture' };
      const refused = runCli(['run', 'unavailable pin', '--mission', '--agent', 'missing-l3', '--accept', 'file_exists:controlled-harness.txt'], env, { cwd: project });
      expect(refused.status).toBeGreaterThan(0);
      expect(String(refused.stdout)).toContain('missing-l3');
      expect(readFileSync(journal, 'utf8').trim().split('\n')).toHaveLength(1);
      rmSync(artifact);
      // The HTTP fixture resolves the isolated Git worktree used by mission run.
      // Leave room for Git for Windows to create nested worktree refs and lock files.
      const direct = join(root, 'd');
      gitInit(direct);
      const trace = join(root, 'git-events.json');
      const pinnedEnv = { ...env, GIT_TRACE2_EVENT: trace };
      writeFileSync(join(root, 'http-target'), direct);
      const pinned = runCli(['mission', 'run', 'pinned dispatch', '--dir', direct, '--agent', 'opendots:fixture',
        '--accept', 'file_exists:controlled-harness.txt', '--accept', 'dir_exists:.', '--json'], pinnedEnv, { cwd: project });
      const gitErrors = pinned.status !== 0 && existsSync(trace)
        ? readFileSync(trace, 'utf8').split('\n').filter(line => line.includes('"event":"error"')).join('\n').slice(-1000)
        : '';
      expect(pinned.status, gitErrors + String(pinned.stderr) + String(pinned.stdout).slice(-500)).toBe(0);
      const record = JSON.parse(pinned.stdout);
      expect(record.mission.metadata.requiredHarnessId).toBe('opendots:fixture');
      expect(record.result.completed).toBe(true);
      expect(existsSync(readFileSync(join(root, 'http-target.out'), 'utf8'))).toBe(true);
      expect(readFileSync(journal, 'utf8').trim().split('\n')).toHaveLength(2);
      const failed = runCli(['mission', 'run', 'refuse false success', '--dir', direct, '--agent', 'opendots:fixture',
        '--accept', 'file_exists:missing-proof.txt', '--json'], env, { cwd: project });
      expect(failed.status).toBeGreaterThan(0);
      expect(JSON.parse(failed.stdout).result.completed).toBe(false);
    } finally {
      server.kill();
      await new Promise<void>((resolveExit) => {
        if (server.exitCode !== null || server.signalCode !== null) { resolveExit(); return; }
        server.once('exit', () => resolveExit());
      });
    }
  }, 180_000);

  it('P07-AC-279/P07-AC-280: recording a terminal association launches nothing and is reported by `terminals`', () => {
    const project = join(root, 'project4');
    gitInit(project);
    const created = runCli(['mission', 'create', 'terminal association', '--dir', project, '--json']);
    const mission = JSON.parse(created.stdout) as { id: string };

    // The association store validates against the REAL mission, so the test must use a real task.
    // (Before CP-19 §3.1 it accepted any string — which was the defect.)
    //
    // `mission.taskIds` on the create response is empty: tasks are recorded in the snapshot's `tasks`
    // array, which `mission status --json` exposes. Read them from there rather than assuming.
    const status = JSON.parse(runCli(['mission', 'status', mission.id, '--json']).stdout) as {
      execution: { tasks: { taskId: string }[] };
    };
    const taskId = status.execution.tasks[0]?.taskId;
    expect(taskId).toBeTruthy();

    // Before: no associations, and the command says so plainly.
    const before = runCli(['mission', 'terminals', '--mission', mission.id]);
    expect(before.status).toBe(0);
    expect(before.stdout).toContain('No terminal associations recorded');

    // Record one. This must not start a process — the command has no launch path at all.
    const recorded = runCli(['mission', 'record-terminal', mission.id, taskId!, 'attempt-1', 't7']);
    expect(recorded.status).toBe(0);
    expect(recorded.stdout).toContain('No process was launched');

    // After: the association is visible and attributable.
    const after = runCli(['mission', 'terminals', '--mission', mission.id, '--json']);
    expect(after.status).toBe(0);
    const associations = JSON.parse(after.stdout) as { taskId: string; attemptId: string; address: string }[];
    expect(associations).toHaveLength(1);
    expect(associations[0]).toMatchObject({ taskId: taskId!, attemptId: 'attempt-1', address: 't7' });
  }, 120_000);

  it('P07-AC-279: an association for a task that is not in the mission is REFUSED', () => {
    const project = join(root, 'project4b');
    gitInit(project);
    const created = runCli(['mission', 'create', 'refused association', '--dir', project, '--json']);
    const mission = JSON.parse(created.stdout) as { id: string };

    // The pre-CP-19§3.1 behaviour: this would have been written and then reported as fact.
    const refused = runCli(['mission', 'record-terminal', mission.id, 'task-fabricated', 'attempt-1', 't7']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('task_unknown');
    expect(refused.stderr).toContain('Nothing was recorded');
  }, 120_000);

  it('P07-AC-284: headless JSON remains available and parseable for every view', () => {
    const project = join(root, 'project5');
    gitInit(project);
    const created = runCli(['mission', 'create', 'headless', '--dir', project, '--json']);
    const mission = JSON.parse(created.stdout) as { id: string };

    for (const args of [
      ['mission', 'status', mission.id, '--json'],
      ['mission', 'terminals', '--mission', mission.id, '--json'],
      ['mission', 'report', mission.id, '--json'],
    ] as const) {
      const result = runCli(args);
      expect(result.status).toBe(0);
      // Machine-readable means parseable, not merely "contains braces".
      expect(() => JSON.parse(result.stdout)).not.toThrow();
    }
  }, 120_000);

  it('P07-AC-273: an unknown mission id fails rather than printing an empty success', () => {
    const result = runCli(['mission', 'status', 'mission-does-not-exist']);
    expect(result.status).not.toBe(0);
  }, 60_000);
});
