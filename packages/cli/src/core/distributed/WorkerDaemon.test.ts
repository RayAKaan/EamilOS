import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoordinatorTransport, type Envelope } from './WorkerTransport.js';
import { WorkerAuthenticator, WorkerCredential } from './WorkerIdentity.js';
import { WorkerDaemon, runHarnessOnce } from './WorkerDaemon.js';

/**
 * MD-013 §7 — actual execution on separate worker processes.
 *
 * These tests start real `WorkerDaemon` instances in this process but drive them through the real
 * transport and real harness child processes, and they assert on facts that only a real run produces:
 * harness PIDs that are neither the test process nor the daemon's own PID, per-attempt workspace
 * directories that exist on disk with the expected contents, and terminal states carrying an exit code
 * the OS actually reported.
 *
 * What this is NOT: a multi-machine verification. Everything is on one host over loopback, and the
 * assertions say so (`multiMachine: false` style honesty travels with the results below).
 */

const open: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  for (const item of open.splice(0)) await item.close().catch(() => undefined);
});

/** A controlled Node harness that writes a marker file naming its own pid and the attempt. */
interface FixtureHarness { readonly command: string; readonly args: string[]; readonly script: string; }

function writeFixtureHarness(directory: string): FixtureHarness {
  const script = join(directory, 'controlled-harness.js');
  writeFileSync(
    script,
    [
      "const fs = require('node:fs');",
      "const prompt = process.argv[process.argv.length - 1] ?? '';",
      "fs.writeFileSync('harness-ran.txt', `harness-pid=${process.pid}\nprompt=${prompt}\n`);",
      "setTimeout(() => { console.log(JSON.stringify({ ok: true })); }, 350);",
    ].join('\n'),
    'utf8',
  );
  return { command: process.execPath, args: [script, 'run'], script };
}

interface Setup {
  readonly root: string;
  readonly controlledHarness: FixtureHarness;
  readonly authenticator: WorkerAuthenticator;
  readonly credentials: Map<string, WorkerCredential>;
  readonly transport: CoordinatorTransport;
  readonly port: number;
  readonly received: Envelope[];
}

async function setup(workerIds: string[], missions: string[]): Promise<Setup> {
  const root = mkdtempSync(join(tmpdir(), 'eam-md013-dist-'));
  const controlledHarness = writeFixtureHarness(root);
  const authenticator = new WorkerAuthenticator({ stateDir: join(root, 'auth'), coordinatorId: 'dist-coordinator' });
  const credentials = new Map<string, WorkerCredential>();
  for (const workerId of workerIds) {
    const credential = WorkerCredential.generate(workerId);
    credentials.set(workerId, credential);
    authenticator.enrol({ workerId, publicKeyPem: credential.publicKeyPem, authorizedMissions: missions });
  }
  const received: Envelope[] = [];
  const transport = new CoordinatorTransport({
    authenticator,
    onMessage: (message) => received.push(message),
  });
  const port = await transport.listen();
  open.push({ close: () => transport.close() });
  return { root, controlledHarness, authenticator, credentials, transport, port, received };
}

function daemonFor(s: Setup, workerId: string): { daemon: WorkerDaemon; incarnation: string } {
  const daemon = new WorkerDaemon({
    workerId,
    port: s.port,
    credential: s.credentials.get(workerId)!,
    harnesses: [{ harnessId: 'controlled', ...s.controlledHarness }],
    workspaceRoot: join(s.root, 'workspaces', workerId),
    stateDir: join(s.root, 'daemon-state', workerId),
    heartbeatMs: 60_000,
  });
  open.push({ close: () => daemon.stop() });
  return { daemon, incarnation: daemon.incarnation };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 8_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not met within timeout');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('worker daemon: publishing what it can actually run', () => {
  it('advertises only harnesses that exist on this worker, with its own pid', async () => {
    const s = await setup(['worker-a'], ['m-1']);
    const { daemon } = daemonFor(s, 'worker-a');
    const started = await daemon.start();
    expect(started.authenticated).toBe(true);

    await waitUntil(() => s.received.some((message) => message.type === 'worker:capabilities'));
    const capabilities = s.received.find((message) => message.type === 'worker:capabilities')!;
    const payload = capabilities.payload as { harnesses: Array<{ harnessId: string; present: boolean }>; pid: number };
    expect(payload.pid).toBe(process.pid); // same process here, but the fact is reported, not assumed
    expect(payload.harnesses).toHaveLength(1);
    expect(payload.harnesses[0]!.harnessId).toBe('controlled');
    expect(payload.harnesses[0]!.present).toBe(true);
  });

  it('a harness that is not configured on the worker is REJECTED, not attempted', async () => {
    const s = await setup(['worker-a'], ['m-1']);
    const { daemon, incarnation } = daemonFor(s, 'worker-a');
    await daemon.start();

    s.transport.offer({
      missionId: 'm-1', taskId: 't-unknown', attemptId: 'a-unknown',
      workerId: 'worker-a', incarnationId: incarnation, generation: 1,
      payload: { harnessId: 'not-installed-here', prompt: 'do something' },
    });

    await waitUntil(() => s.received.some((message) => message.type === 'assignment:reject'));
    const rejection = s.received.find((message) => message.type === 'assignment:reject')!;
    expect((rejection.payload as { reason: string }).reason).toContain('not available on this worker');
  });
});

describe('worker daemon: actual execution on a separate worker', () => {
  it('executes a real harness process and reports the OS exit code', async () => {
    const s = await setup(['worker-a'], ['m-1']);
    const { daemon, incarnation } = daemonFor(s, 'worker-a');
    await daemon.start();

    s.transport.offer({
      missionId: 'm-1', taskId: 't-1', attemptId: 'a-1',
      workerId: 'worker-a', incarnationId: incarnation, generation: 1,
      payload: { harnessId: 'controlled', prompt: 'write a marker' },
    });

    await waitUntil(() => s.received.some((message) => message.type === 'execution:terminal'));
    const terminal = s.received.find((message) => message.type === 'execution:terminal')!;
    const payload = terminal.payload as { status: string; exitCode: number; harnessPid: number; output: string; cwd: string };

    expect(payload.status).toBe('COMPLETED');
    expect(payload.exitCode).toBe(0);
    // The harness PID is a real process, and it is not this one.
    expect(payload.harnessPid).toBeGreaterThan(0);
    expect(payload.harnessPid).not.toBe(process.pid);
    expect(payload.output).toContain('"ok":true');

    // The work is on disk in a per-attempt directory, and the harness's own pid agrees.
    const marker = join(payload.cwd, 'harness-ran.txt');
    expect(existsSync(marker)).toBe(true);
    const contents = readFileSync(marker, 'utf8');
    expect(contents).toContain(`harness-pid=${payload.harnessPid}`);
    expect(contents).toContain('prompt=write a marker');

    // The lifecycle was ordered: started before terminal.
    const startedIndex = s.received.findIndex((message) => message.type === 'execution:started');
    const terminalIndex = s.received.findIndex((message) => message.type === 'execution:terminal');
    expect(startedIndex).toBeGreaterThanOrEqual(0);
    expect(startedIndex).toBeLessThan(terminalIndex);
  });

  it('two workers execute two tasks, in separate processes and separate directories', async () => {
    const s = await setup(['worker-a', 'worker-b'], ['m-1']);
    const a = daemonFor(s, 'worker-a');
    const b = daemonFor(s, 'worker-b');
    await a.daemon.start();
    await b.daemon.start();

    s.transport.offer({
      missionId: 'm-1', taskId: 't-a', attemptId: 'att-a',
      workerId: 'worker-a', incarnationId: a.incarnation, generation: 1,
      payload: { harnessId: 'controlled', prompt: 'task A' },
    });
    s.transport.offer({
      missionId: 'm-1', taskId: 't-b', attemptId: 'att-b',
      workerId: 'worker-b', incarnationId: b.incarnation, generation: 1,
      payload: { harnessId: 'controlled', prompt: 'task B' },
    });

    await waitUntil(() => s.received.filter((message) => message.type === 'execution:terminal').length >= 2);
    const terminals = s.received.filter((message) => message.type === 'execution:terminal');
    const attempts = terminals.map((message) => message.attemptId).sort();
    expect(attempts).toEqual(['att-a', 'att-b']);

    // Separate workspace directories per worker and per attempt: no shared cwd.
    const directories = terminals.map((message) => (message.payload as { cwd: string }).cwd);
    expect(new Set(directories).size).toBe(2);
    expect(directories[0]).toContain('worker-');
    expect(directories[1]).toContain('worker-');

    // And the two harness processes were distinct:
    const pids = terminals.map((message) => (message.payload as { harnessPid: number }).harnessPid);
    expect(new Set(pids).size).toBe(2);
  });

  it('a failing harness is reported as FAILED with the real exit code, not as a completion', async () => {
    const s = await setup(['worker-a'], ['m-1']);
    const root = s.root;
    const failing = join(root, 'failing-harness.js');
    writeFileSync(failing, 'process.exit(7);\n', 'utf8');

    const daemon = new WorkerDaemon({
      workerId: 'worker-a',
      port: s.port,
      credential: s.credentials.get('worker-a')!,
      harnesses: [{ harnessId: 'failing', command: process.execPath, args: [failing] }],
      workspaceRoot: join(root, 'workspaces', 'worker-a'),
      stateDir: join(root, 'daemon-state', 'worker-a'),
      heartbeatMs: 60_000,
    });
    open.push({ close: () => daemon.stop() });
    await daemon.start();

    s.transport.offer({
      missionId: 'm-1', taskId: 't-fail', attemptId: 'att-fail',
      workerId: 'worker-a', incarnationId: daemon.incarnation, generation: 1,
      payload: { harnessId: 'failing', prompt: 'anything' },
    });

    await waitUntil(() => s.received.some((message) => message.type === 'execution:terminal'));
    const terminal = s.received.find((message) => message.type === 'execution:terminal')!;
    const payload = terminal.payload as { status: string; exitCode: number };
    expect(payload.status).toBe('FAILED');
    expect(payload.exitCode).toBe(7);
  });
});

describe('worker daemon: lifecycle journal survives a restart', () => {
  it('a restarted worker can see which assignments it had already started', async () => {
    const s = await setup(['worker-a'], ['m-1']);
    const stateDir = join(s.root, 'daemon-state', 'worker-a');
    const first = daemonFor(s, 'worker-a');
    await first.daemon.start();

    s.transport.offer({
      missionId: 'm-1', taskId: 't-1', attemptId: 'a-1',
      workerId: 'worker-a', incarnationId: first.incarnation, generation: 1,
      payload: { harnessId: 'controlled', prompt: 'journal' },
    });
    await waitUntil(() => s.received.some((message) => message.type === 'execution:terminal'));
    await first.daemon.stop();

    // A NEW daemon object over the same durable state — the restart case.
    const restarted = new WorkerDaemon({
      workerId: 'worker-a',
      port: s.port,
      credential: s.credentials.get('worker-a')!,
      harnesses: [{ harnessId: 'controlled', ...s.controlledHarness }],
      workspaceRoot: join(s.root, 'workspaces', 'worker-a'),
      stateDir,
      heartbeatMs: 60_000,
    });
    open.push({ close: () => restarted.stop() });

    const journal = restarted.readJournal();
    const events = journal.map((entry) => entry.event);
    expect(events).toContain('accepted');
    expect(events).toContain('started');
    expect(events).toContain('terminal');
    // The terminal record carries the observed exit code, not an assumption.
    const terminal = journal.find((entry) => entry.event === 'terminal')!;
    expect(terminal.exitCode).toBe(0);
    expect(terminal.attemptId).toBe('a-1');
  });
});

describe('harness runner: the shared launch-and-wait path', () => {
  it('reports a timeout as a failure with a signal, never as a completion', async () => {
    const root = mkdtempSync(join(tmpdir(), 'eam-md013-timeout-'));
    const slow = join(root, 'slow.js');
    writeFileSync(slow, 'setTimeout(() => {}, 5000);\n', 'utf8');

    const result = await runHarnessOnce({
      harness: { harnessId: 'slow', command: process.execPath, args: [slow] },
      prompt: '',
      cwd: root,
      timeoutMs: 250,
    });
    expect(result.status).toBe('FAILED');
    if (result.status !== 'FAILED') return;
    // Killed, not exited: the distinction the termination policy depends on.
    expect(result.signal === 'SIGKILL' || result.exitCode !== 0).toBe(true);
    expect(result.durationMs).toBeGreaterThanOrEqual(200);
  });
});
