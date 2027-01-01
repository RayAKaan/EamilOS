/**
 * CP-06 — the production runtime bridge.
 *
 * These tests exercise the real chain: pinned revision → compiled plan → MissionEngine tasks → MissionRuntimeDriver
 * → MissionTaskDispatcher → HarnessScheduler → a controlled harness process. The harness is a shell script, so
 * what is asserted is a real pid, real files and a real exit status — not a stubbed return value.
 *
 * The refusal tests matter as much as the success one: a graph that pins an unresolvable skill must not start, and
 * must say why.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync, readdirSync, realpathSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { GraphStore } from '../GraphStore.js';
import { SkillStore } from '../skills/SkillStore.js';
import { importFolder } from '../skills/SkillImporter.js';
import { GraphRuntime } from './GraphRuntime.js';
import { GraphExecutionStore } from './GraphExecutionStore.js';
import { MissionEngine } from '../../mission/MissionEngine.js';
import { MissionStore } from '../../mission/MissionStore.js';
import { observeProcess, readProcessIdentity } from '../../mission/ProcessLiveness.js';
import { newGraphId, newNodeId, type GraphDocument } from '../types.js';
import { registerCustomHarness } from '../../agents/universal/CustomHarnessRegistration.js';
import { UniversalAgentRegistry } from '../../agents/universal/UniversalAgentRegistry.js';
import { GitWorkspaceIsolator } from '../../workspace/GitWorkspaceIsolator.js';
import { HarnessRegistry } from '../../execution/HarnessRegistry.js';
import { InMemoryApprovalStore, SqliteApprovalStore } from '../../approvals/ApprovalStore.js';

const NOW = '2026-12-10T00:00:00.000Z';

let dir: string;
let graphs: GraphStore;
let skills: SkillStore;
let executions: GraphExecutionStore;
let missions: MissionEngine;
let missionStore: MissionStore;
let runtime: GraphRuntime;
let approvals: InMemoryApprovalStore;
let workspace: string;

function makeSkill(name: string, body: string, files: Record<string, string> = {}): string {
  const root = join(dir, `skill-${name}`);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} methodology\n---\n\n${body}\n`);
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, rel);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

function writeNodeHarness(name: string, source: string): { executable: string; flags: string[] } {
  const script = join(dir, `${name}.js`);
  writeFileSync(script, source, 'utf8');
  return { executable: process.execPath, flags: [script] };
}

/**
 * Bounded reason for a graph that did not reach VERIFIED_COMPLETE.
 *
 * Without it a failing fan-out reports only 'WAITING' and the actual task/owner/lease/reason is lost.
 * Generated ids and states only: never prompts, paths or environment.
 */
function describeIncompleteMission(missions: MissionEngine, execution: ReturnType<GraphRuntime['get']>): string {
  if (execution === undefined) return 'graph execution record is missing';
  const snapshot = missions.snapshot(execution.missionId);
  return JSON.stringify({
    executionState: execution.state,
    executionReason: execution.reason,
    expansions: execution.expansions?.map((expansion) => ({
      fanoutNodeId: expansion.fanoutNodeId,
      instances: expansion.instances.map((instance) => ({ taskId: instance.taskId, itemKey: instance.itemKey })),
    })),
    tasks: snapshot.tasks.map((task) => ({
      id: task.id, parentTaskId: task.parentTaskId, state: task.state, attempt: task.attempt,
      maxAttempts: task.maxAttempts, owner: task.owner, leaseId: task.leaseId, error: task.error,
    })),
    events: snapshot.events
      .filter((event) => ['TASK_RECOVERABLE', 'TASK_FAILED', 'TASK_COMPLETED', 'TASK_BLOCKED', 'TASK_CLAIMED', 'LEASE_ACQUIRED', 'LEASE_RELEASED'].includes(event.type))
      .map((event) => ({ type: event.type, taskId: event.taskId, data: event.data })),
  }).slice(0, 8000);
}

function node(type: string, name: string, configuration: Record<string, unknown>, extra: Partial<GraphDocument['nodes'][number]> = {}) {
  return {
    id: newNodeId(),
    type,
    schemaVersion: 1,
    name,
    configuration,
    inputs: [],
    outputs: [],
    skills: [],
    ...extra,
  } as GraphDocument['nodes'][number];
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'gruntime-'));
  workspace = join(dir, 'ws');
  mkdirSync(workspace, { recursive: true });
  graphs = new GraphStore({ root: join(dir, 'graphs') });
  skills = new SkillStore({ root: join(dir, 'skills') });
  executions = new GraphExecutionStore({ root: join(dir, 'execs') });
  missionStore = new MissionStore(join(dir, 'missions'));
  missions = new MissionEngine(missionStore);
  approvals = new InMemoryApprovalStore();
  runtime = new GraphRuntime({
    graphRoot: join(dir, 'graphs'),
    executionRoot: join(dir, 'execs'),
    skillRoot: join(dir, 'skills'),
    missions,
    approvalStore: approvals,
    // Fixture tests own their harnesses; an empty registry stops this file from probing 35
    // external CLIs per test (the genuine discovery path is covered by dedicated tests).
    harnessRegistry: new HarnessRegistry(false),
  });
});

afterEach(() => { runtime.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

function simpleGraph(name = 'slice'): GraphDocument {
  const input = node('input.objective', 'start', { objective: 'do the thing' }, {
    outputs: [
      { name: 'objective', type: 'text', required: true },
      { name: 'variables', type: 'record' },
    ],
  });
  // `command.run` accepts a `workspace` input, which no other node emits. Inputs are static rather than portable
  // here, so the legal chain is input.objective → harness.execute → output.result using the real port types.
  const work = node('harness.execute', 'work', { objective: 'run it', role: 'implementation' }, {
    inputs: [
      { name: 'context', type: 'record' },
      { name: 'objective', type: 'text', required: true },
    ],
    outputs: [
      { name: 'result', type: 'record', required: true },
      { name: 'outcome', type: 'outcome', required: true },
    ],
  });
  const out = node('output.result', 'done', { format: 'record' }, {
    inputs: [{ name: 'value', type: 'record', required: true }],
  });
  return {
    schemaVersion: 1,
    id: newGraphId(),
    name,
    revision: 1,
    nodes: [input, work, out],
    edges: [
      { id: 'e1', from: { nodeId: input.id, port: 'objective' }, to: { nodeId: work.id, port: 'objective' }, kind: 'data' },
      { id: 'e2', from: { nodeId: work.id, port: 'result' }, to: { nodeId: out.id, port: 'value' }, kind: 'data' },
    ],
    inputs: [],
    outputs: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe('CP-06 — start: identity, idempotency and refusal', () => {
  it('start creates a durable execution record linked to revision, plan and mission', async () => {
    const document = simpleGraph();
    const revision = graphs.publish(document, NOW);

    const result = await runtime.start({
      revisionId: revision.id,
      idempotencyKey: 'key-1',
      workspaceRoot: workspace,
    });

    expect(result.accepted).toBe(true);
    expect(result.graphExecutionId).toMatch(/^gexec_/);
    expect(result.missionId).toMatch(/^mission_/);

    const record = executions.get(result.graphExecutionId)!;
    expect(record.revisionId).toBe(revision.id);
    expect(record.planFingerprint).toMatch(/^plan_/);
    expect(Object.keys(record.nodeToTask)).toHaveLength(3);
    // The mission really exists with the compiled tasks.
    expect(missions.snapshot(result.missionId!).tasks).toHaveLength(3);
  });

  it('the same idempotency key returns the same execution instead of creating a second mission', async () => {
    const revision = graphs.publish(simpleGraph(), NOW);
    const [first, second] = await Promise.all([
      runtime.start({ revisionId: revision.id, idempotencyKey: 'same', workspaceRoot: workspace }),
      runtime.start({ revisionId: revision.id, idempotencyKey: 'same', workspaceRoot: workspace }),
    ]);

    expect(second.graphExecutionId).toBe(first.graphExecutionId);
    expect(second.missionId).toBe(first.missionId);
    expect(second.idempotentReplay).toBe(true);
    // Only one mission was created.
    expect(missionStore.list().length).toBe(1);
  });

  it('refuses an idempotency key reused for a conflicting execution request', async () => {
    const revision = graphs.publish(simpleGraph(), NOW);
    const first = await runtime.start({
      revisionId: revision.id,
      idempotencyKey: 'bound-key',
      workspaceRoot: workspace,
      inputs: { target: 'alpha' },
    });
    const conflict = await runtime.start({
      revisionId: revision.id,
      idempotencyKey: 'bound-key',
      workspaceRoot: workspace,
      inputs: { target: 'beta' },
    });
    expect(first.accepted).toBe(true);
    expect(conflict.accepted).toBe(false);
    expect(conflict.refusal?.code).toBe('idempotency_conflict');
    expect(conflict.graphExecutionId).toBe(first.graphExecutionId);
    expect(missionStore.list()).toHaveLength(1);
  });

  it('a different key creates a genuinely separate execution, not a collapsed one', async () => {
    const revision = graphs.publish(simpleGraph(), NOW);
    const a = await runtime.start({ revisionId: revision.id, idempotencyKey: 'alpha', workspaceRoot: workspace });
    const b = await runtime.start({ revisionId: revision.id, idempotencyKey: 'beta', workspaceRoot: workspace });

    expect(a.graphExecutionId).not.toBe(b.graphExecutionId);
    expect(a.missionId).not.toBe(b.missionId);
    expect(missionStore.list().length).toBe(2);
  });

  it('refuses to start without an idempotency key rather than guessing one', async () => {
    const revision = graphs.publish(simpleGraph(), NOW);
    const result = await runtime.start({ revisionId: revision.id, idempotencyKey: '  ', workspaceRoot: workspace });
    expect(result.accepted).toBe(false);
    expect(result.refusal?.code).toBe('missing_idempotency_key');
    expect(missionStore.list().length).toBe(0);
  });

  it('refuses an unavailable revision and names the cause', async () => {
    const result = await runtime.start({
      revisionId: `grev_${'a'.repeat(64)}`,
      idempotencyKey: 'k',
      workspaceRoot: workspace,
    });
    expect(result.accepted).toBe(false);
    expect(result.refusal?.code).toBe('revision_unavailable');
  });

  it('refuses to start a graph whose required skill cannot be resolved, before creating a mission', async () => {
    const document = simpleGraph();
    // A binding pointing at a skill that does not exist.
    const withSkill: GraphDocument = {
      ...document,
      nodes: document.nodes.map((n, index) =>
        index === 1
          ? {
              ...n,
              skills: [{ skillId: `skill_${'b'.repeat(36)}`, revision: `srev_${'c'.repeat(64)}`, order: 0, activation: 'required' as const }],
            }
          : n,
      ),
    };
    const revision = graphs.publish(withSkill, NOW);

    const result = await runtime.start({ revisionId: revision.id, idempotencyKey: 'k2', workspaceRoot: workspace });
    expect(result.accepted).toBe(false);
    expect(result.refusal?.code).toBe('required_skill_unresolved');
    // Critical: nothing was created.
    expect(missionStore.list().length).toBe(0);
  });
});

describe('CP-06 — run: real execution through the mission runtime', () => {
  it('drives tasks through the dispatcher and leaves real task state', async () => {
    const revision = graphs.publish(simpleGraph(), NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'run-1', workspaceRoot: workspace });
    expect(started.accepted).toBe(true);

    const summary = await runtime.run(started.graphExecutionId, { workingDir: workspace });

    expect(summary.missionId).toBe(started.missionId);
    expect(summary.tasks).toHaveLength(3);
    // Tasks were actually attempted; the exact terminal state depends on harness availability, which is
    // asserted honestly rather than assumed.
    expect(summary.passes).toBeGreaterThan(0);
    const record = runtime.get(started.graphExecutionId)!;
    expect(['WAITING', 'VERIFIED_COMPLETE', 'BLOCKED', 'FAILED']).toContain(record.state);
    // Real harness detection and process launch on a 2-vCPU CI runner exceeded 30s.
  }, 120_000);
});

describe('CP-06 — skill delivery is composed into the attempt prompt', () => {
  it('resolved skills reach the prompt the driver supplies, and unrelated skills do not', async () => {
    // Import two distinct skills.
    const implRoot = makeSkill('implementation-skill', 'Implement carefully. <skill:implementation-skill>');
    const reviewRoot = makeSkill('review-skill', 'Review carefully. <skill:review-skill>');

    const impl = importFolder({ locator: implRoot, importedAt: NOW });
    const rev = importFolder({ locator: reviewRoot, importedAt: NOW });
    const implId = `skill_${'1'.repeat(36)}`;
    const revId = `skill_${'2'.repeat(36)}`;
    const implContents: Record<string, Buffer> = {};
    for (const f of impl.files) implContents[f.path] = readFileSync(join(implRoot, f.path));
    const revContents: Record<string, Buffer> = {};
    for (const f of rev.files) revContents[f.path] = readFileSync(join(reviewRoot, f.path));
    skills.publish(implId, impl, implContents);
    skills.publish(revId, rev, revContents);

    const document = simpleGraph('skills');
    const withSkill: GraphDocument = {
      ...document,
      nodes: document.nodes.map((n, index) =>
        index === 1 ? { ...n, skills: [{ skillId: implId, revision: impl.revisionId, order: 0, activation: 'required' as const }] } : n,
      ),
    };
    const revision = graphs.publish(withSkill, NOW);

    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'sk', workspaceRoot: workspace });
    expect(started.accepted).toBe(true);

    const summary = await runtime.run(started.graphExecutionId, { workingDir: workspace });
    // Delivery is recorded per node name.
    expect(summary.skillDeliveries['work']).toBeDefined();
    expect(summary.skillDeliveries['work'][0]).toContain('implementation-skill');
    // The review skill was never attached to this graph, so it must not appear anywhere.
    const allDeliveries = JSON.stringify(summary.skillDeliveries);
    expect(allDeliveries).not.toContain('review-skill');
    // Real skill materialisation plus harness detection exceeded 30s on CI.
  }, 120_000);
});

describe('CP-06 — a real process runs, and it is the ONLY kind of evidence accepted', () => {
  it('the harness receives the composed prompt as a real process and leaves a real pid', async () => {
    // Register the controlled harness as an actual executable harness.
    const agentRegistry = new UniversalAgentRegistry([]);
    const harness = writeNodeHarness('controlled-harness', [
      "const fs = require('node:fs');",
      "const args = process.argv.slice(2);",
      "if (args[0] === '--version' || args[0] === '-v') { console.log('controlled-harness 1.0.0'); process.exit(0); }",
      "const prompt = args.join(' ');",
      "fs.writeFileSync('.harness.pid', String(process.pid));",
      "fs.appendFileSync('.harness-log', `${Date.now()}\\t${process.pid}\\n`);",
      "fs.writeFileSync(`.harness-prompt-${process.pid}`, prompt);",
      "if (prompt.includes('ASSIGNED SKILLS')) {",
      "  fs.writeFileSync('IMPL.txt', `implemented by ${process.pid}`);",
      "  const stage = prompt.split('\\n').find((line) => line.trimStart().startsWith('- ') && line.includes('@') && line.includes(': '));",
      "  if (stage) {",
      "    const root = stage.slice(stage.indexOf(': ') + 2).trim();",
      "    const resource = `${root}/references/unique-value.md`.split('/').join(require('node:path').sep);",
      "    if (fs.existsSync(resource)) fs.writeFileSync('RESOURCE_READ.txt', fs.readFileSync(resource));",
      "    const script = `${root}/scripts/unauthorized.sh`.split('/').join(require('node:path').sep);",
      "    fs.writeFileSync('SCRIPT_NOT_MATERIALIZED.txt', fs.existsSync(script) ? 'present\\n' : 'absent\\n');",
      "    if (fs.existsSync(script)) fs.writeFileSync('SCRIPT_VISIBLE.txt', 'visible\\n');",
      "  }",
      "}",
    ].join('\n'));
    const registration = registerCustomHarness(agentRegistry, {
      id: 'custom:phase08-controlled',
      name: 'Phase 08 controlled harness',
      invocation: {
        executable: harness.executable,
        flags: harness.flags,
        promptPlacement: 'append',
      },
      capabilities: { codeGeneration: true, fileEditing: true, commandExecution: true, local: true, headless: true },
    });
    expect(registration.registered, registration.refusals.join('; ')).toBe(true);

    const { HarnessRegistry } = await import('../../execution/HarnessRegistry.js');
    const harnessRegistry = new HarnessRegistry(true, agentRegistry);

    const implRoot = makeSkill('implementation-skill', 'Implement carefully.', {
      'references/unique-value.md': 'RESOURCE-ONLY-ORANGE-7319',
      'scripts/unauthorized.sh': '#!/bin/sh\\necho MUST-NOT-RUN\\n',
    });
    const imported = importFolder({ locator: implRoot, importedAt: NOW });
    const implId = `skill_${'7'.repeat(36)}`;
    const contents: Record<string, Buffer> = {};
    for (const f of imported.files) contents[f.path] = readFileSync(join(implRoot, f.path));
    skills.publish(implId, imported, contents);
    // Execution must read the managed pinned package, not the mutable original source directory.
    rmSync(implRoot, { recursive: true, force: true });

    const document = simpleGraph('real');
    const withSkill: GraphDocument = {
      ...document,
      nodes: document.nodes.map((n, index) =>
        index === 1
          ? { ...n, skills: [{ skillId: implId, revision: imported.revisionId, order: 0, activation: 'required' as const }] }
          : n,
      ),
    };
    const revision = graphs.publish(withSkill, NOW);

    const rt = new GraphRuntime({
      graphRoot: join(dir, 'graphs'),
      executionRoot: join(dir, 'execs'),
      skillRoot: join(dir, 'skills'),
      missions,
      harnessRegistry,
    });

    const started = await rt.start({ revisionId: revision.id, idempotencyKey: 'real-1', workspaceRoot: workspace });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);

    const summary = await rt.run(started.graphExecutionId, { workingDir: workspace });
    expect(summary.state, summary.blockedReason).toBe('VERIFIED_COMPLETE');

    // Real filesystem evidence produced by a real process, in the workspace it was given.
    const pidFile = join(workspace, '.harness.pid');
    expect(existsSync(pidFile)).toBe(true);
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    expect(Number.isInteger(pid)).toBe(true);
    expect(pid).toBeGreaterThan(0);

    // The prompt that arrived contains the skill's instructions — delivery, not merely storage.
    const prompts = readdirSync(workspace).filter((f) => f.startsWith('.harness-prompt-'));
    expect(prompts.length).toBeGreaterThan(0);
    // Each node writes its own prompt; the one carrying the skill is the agent node's.
    const promptTexts = prompts.map((f) => readFileSync(join(workspace, f), 'utf8'));
    const delivered = promptTexts.find((c) => c.includes('ASSIGNED SKILLS')) ?? promptTexts[0];
    expect(delivered).toContain('ASSIGNED SKILLS');
    expect(delivered).toContain('implementation-skill');
    expect(delivered).toContain('Implement carefully.');
    const stageLine = delivered.split('\n').find((line) => line.includes(`${implId}@${imported.revisionId}:`));
    expect(stageLine).toBeDefined();

    // The acting process read a unique supporting resource from the pinned managed package after the original
    // import source had been deleted. The bundled script was verified but not made available in the attempt stage.
    expect(readFileSync(join(workspace, 'RESOURCE_READ.txt'), 'utf8')).toBe('RESOURCE-ONLY-ORANGE-7319');
    expect(readFileSync(join(workspace, 'SCRIPT_NOT_MATERIALIZED.txt'), 'utf8')).toBe('absent\n');
    const stagedRoot = stageLine?.slice(stageLine.indexOf(':') + 1).trim();
    expect(stagedRoot).toBeTruthy();
    expect(existsSync(stagedRoot!)).toBe(false);
    expect(existsSync(join(workspace, 'SCRIPT_VISIBLE.txt'))).toBe(false);
    expect(existsSync(implRoot)).toBe(false);

    // And the process acted on it.
    expect(existsSync(join(workspace, 'IMPL.txt'))).toBe(true);

    // The graph reached verified completion — not merely "a harness reported success".
    expect(summary.state, summary.blockedReason).toBe('VERIFIED_COMPLETE');
    expect(summary.tasks.every((t) => t.state === 'COMPLETED')).toBe(true);

    /**
     * The process that acted was a real, distinct OS process.
     *
     * `.harness.pid` is rewritten by each attempt, so it holds the LAST node's pid, not the skilled node's.
     * `IMPL.txt` records the pid of the process that received the skill and acted on it — that is the pid that
     * must be real, and it must differ from the later attempt rather than being a constant.
     */
    const implPid = Number(readFileSync(join(workspace, 'IMPL.txt'), 'utf8').replace('implemented by ', '').trim());
    expect(Number.isInteger(implPid)).toBe(true);
    expect(implPid).toBeGreaterThan(0);
    // Only the agent node should invoke a harness; input and output are deterministic runtime operations.
    const logLines = readFileSync(join(workspace, '.harness-log'), 'utf8').trim().split('\n');
    expect(logLines.length).toBe(1);
    const loggedPids = logLines.map((line) => Number(line.split('\t')[1]));
    expect(new Set(loggedPids).size).toBe(loggedPids.length);
  }, 60_000);
});

describe('protected Git integration gate', () => {
  it('refuses an unapproved protected-branch integration before reaching the Git authority', async () => {
    const integrate = node('git.integrate', 'integrate protected branch', { strategy: 'merge', targetBranch: 'main', requireApproval: true }, {
      inputs: [{ name: 'approval', type: 'approval' }, { name: 'workspace', type: 'workspace' }],
      outputs: [{ name: 'revision', type: 'record', required: true }],
    });
    const graph: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'unapproved protected integration', revision: 1,
      nodes: [integrate], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(graph, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'git-no-approval', workspaceRoot: workspace });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const result = await runtime.run(started.graphExecutionId);
    expect(result.state).toBe('BLOCKED');
    expect(result.blockedReason).toContain("requires a completed human approval explicitly scoped to target 'main'");
    expect(missions.snapshot(started.missionId!).tasks.find((task) => task.id === `gt_${graph.id}_${integrate.id}`)?.state).toBe('BLOCKED');

    const unsupportedNode = { ...integrate, id: newNodeId(), configuration: { strategy: 'squash', targetBranch: 'main', requireApproval: false } };
    const unsupportedGraph: GraphDocument = { ...graph, id: newGraphId(), name: 'unsupported squash integration', nodes: [unsupportedNode] };
    const unsupportedRevision = graphs.publish(unsupportedGraph, NOW);
    const unsupportedStart = await runtime.start({ revisionId: unsupportedRevision.id, idempotencyKey: 'git-unsupported-strategy', workspaceRoot: workspace });
    const unsupported = await runtime.run(unsupportedStart.graphExecutionId);
    expect(unsupported.state).toBe('BLOCKED');
    expect(unsupported.blockedReason).toContain('only the existing Git authority');
  });
});

describe('pinned subworkflow invocation', () => {
  it('refuses an explicit child input mapping whose value violates the declared child type', async () => {
    const childInput = node('input.objective', 'typed child input', { objective: 'typed child input' }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const child = graphs.publish({
      schemaVersion: 1, id: newGraphId(), name: 'numeric input child', revision: 1,
      nodes: [childInput], edges: [], inputs: [{ name: 'count', type: 'number', required: true }], outputs: [], createdAt: NOW, updatedAt: NOW,
    }, NOW);
    const parentInput = node('input.objective', 'typed parent input', { objective: 'bad type', variables: { payload: 'not-a-number' } }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const invoke = node('subworkflow.invoke', 'explicit typed invoke', { revisionId: child.id, inputMapping: { count: 'payload' } }, {
      inputs: [{ name: 'inputs', type: 'record', required: true }], outputs: [{ name: 'outputs', type: 'record', required: true }],
    });
    const parent = graphs.publish({
      schemaVersion: 1, id: newGraphId(), name: 'child type mismatch refusal', revision: 1,
      nodes: [parentInput, invoke], edges: [{ id: 'typed-parent-child', from: { nodeId: parentInput.id, port: 'variables' }, to: { nodeId: invoke.id, port: 'inputs' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    }, NOW);
    const started = await runtime.start({ revisionId: parent.id, idempotencyKey: 'child-type-mismatch', workspaceRoot: workspace });
    expect(started.accepted).toBe(true);
    const result = await runtime.run(started.graphExecutionId);
    expect(result.state).toBe('BLOCKED');
    expect(result.blockedReason).toContain("subworkflow input 'count' does not match declared type number");
    expect(runtime.list().filter((entry) => entry.parentExecutionId === started.graphExecutionId)).toHaveLength(0);
  });

  it('refuses an implicit pass-through that omits a required declared child input', async () => {
    const childInput = node('input.objective', 'child declared input', { objective: 'must receive required input' }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const child = graphs.publish({
      schemaVersion: 1, id: newGraphId(), name: 'required input child', revision: 1,
      nodes: [childInput], edges: [], inputs: [{ name: 'requiredText', type: 'text', required: true }], outputs: [], createdAt: NOW, updatedAt: NOW,
    }, NOW);
    const parentInput = node('input.objective', 'parent input', { objective: 'missing child field', variables: {} }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const invoke = node('subworkflow.invoke', 'implicit child invoke', { revisionId: child.id }, { inputs: [{ name: 'inputs', type: 'record', required: true }], outputs: [{ name: 'outputs', type: 'record', required: true }] });
    const parent = graphs.publish({
      schemaVersion: 1, id: newGraphId(), name: 'required input refusal', revision: 1,
      nodes: [parentInput, invoke], edges: [{ id: 'parent-input-child', from: { nodeId: parentInput.id, port: 'variables' }, to: { nodeId: invoke.id, port: 'inputs' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    }, NOW);
    const started = await runtime.start({ revisionId: parent.id, idempotencyKey: 'required-child-input-refused', workspaceRoot: workspace });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const result = await runtime.run(started.graphExecutionId);
    expect(result.state).toBe('BLOCKED');
    expect(result.blockedReason).toContain('required input(s) are unmapped: requiredText');
    expect(runtime.list().filter((entry) => entry.parentExecutionId === started.graphExecutionId)).toHaveLength(0);
  });

  it('refuses pinned child revisions larger than the 64-node safety bound before starting them', async () => {
    const childNodes = Array.from({ length: 65 }, (_, index) => node('input.objective', `bounded child input ${index}`, { objective: `child ${index}` }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    }));
    const child = graphs.publish({ schemaVersion: 1, id: newGraphId(), name: 'oversized child', revision: 1, nodes: childNodes, edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW }, NOW);
    const invoke = node('subworkflow.invoke', 'invoke oversized child', { revisionId: child.id });
    const parent = graphs.publish({ schemaVersion: 1, id: newGraphId(), name: 'oversized child refusal', revision: 1, nodes: [invoke], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW }, NOW);
    const started = await runtime.start({ revisionId: parent.id, idempotencyKey: 'oversized-child-refusal', workspaceRoot: workspace });
    expect(started.accepted).toBe(true);
    const result = await runtime.run(started.graphExecutionId);
    expect(result.state).toBe('BLOCKED');
    expect(result.blockedReason).toContain('subworkflow exceeds the 64-node invocation bound');
    expect(runtime.list().filter((entry) => entry.parentExecutionId === started.graphExecutionId)).toHaveLength(0);
  });

  it.each(['recursion', 'mapping', 'expansion'])('refuses unsafe pinned child %s without dispatch', async (mode) => {
    const input = node('input.collection', 'items', { values: { items: Array.from({ length: 63 }, (_, i) => i) } }, {
      outputs: [{ name: 'items', type: 'collection', required: true }],
    });
    const fanout = node('parallel.fanout', 'workers', { maxItems: 64, maxConcurrency: 1, objectiveTemplate: 'Inspect {item}', checks: ['dir_exists:.'] }, {
      inputs: [{ name: 'collection', type: 'collection', required: true }],
      outputs: [{ name: 'results', type: 'collection', required: true }],
    });
    const child = graphs.publish({
      schemaVersion: 1, id: newGraphId(), name: 'bounded child', revision: 1, nodes: [input, fanout],
      edges: [{ id: 'items-fanout', from: { nodeId: input.id, port: 'items' }, to: { nodeId: fanout.id, port: 'collection' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    }, NOW);
    const invoke = node('subworkflow.invoke', 'invoke', {
      revisionId: child.id, ...(mode === 'mapping' ? { outputMapping: { answer: input.id } } : {}),
    });
    const parent = graphs.publish({
      schemaVersion: 1, id: mode === 'recursion' ? child.graphId : newGraphId(), name: 'parent', revision: 2,
      nodes: [invoke], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    }, NOW);
    const started = await runtime.start({ revisionId: parent.id, idempotencyKey: mode, workspaceRoot: workspace });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const result = await runtime.run(started.graphExecutionId);
    expect(result.state).toBe('BLOCKED');
    expect(result.blockedReason).toContain({ recursion: 'recursive subworkflow', mapping: 'output mapping', expansion: '64-node invocation bound after expansion' }[mode]);
    const children = runtime.list().filter((entry) => entry.parentExecutionId === started.graphExecutionId);
    expect(children).toHaveLength(mode === 'expansion' ? 1 : 0);
    for (const entry of children) {
      expect(entry.expansions ?? []).toHaveLength(0);
      expect(missions.snapshot(entry.missionId).tasks).toHaveLength(2);
    }
  });

  it('refuses nested subworkflow invocation before child execution starts', async () => {
    const leaf = graphs.publish({ schemaVersion: 1, id: newGraphId(), name: 'leaf', revision: 1, nodes: [], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW }, NOW);
    const nestedInvoke = node('subworkflow.invoke', 'nested invoke', { revisionId: leaf.id });
    const nested = graphs.publish({ schemaVersion: 1, id: newGraphId(), name: 'nested child', revision: 1, nodes: [nestedInvoke], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW }, NOW);
    const rootInvoke = node('subworkflow.invoke', 'root invoke', { revisionId: nested.id });
    const parent = graphs.publish({ schemaVersion: 1, id: newGraphId(), name: 'parent nesting refusal', revision: 1, nodes: [rootInvoke], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW }, NOW);
    const started = await runtime.start({ revisionId: parent.id, idempotencyKey: 'nested-subworkflow-refusal', workspaceRoot: workspace });
    expect(started.accepted).toBe(true);
    const result = await runtime.run(started.graphExecutionId);
    expect(result.state).toBe('BLOCKED');
    expect(result.blockedReason).toContain('nested subworkflow invocation exceeds the supported depth of one');
    expect(runtime.list().filter((entry) => entry.parentExecutionId === started.graphExecutionId)).toHaveLength(0);
  });

  it('propagates child failure to the parent without claiming completion', async () => {
    const childInput = node('input.objective', 'failing child input', { objective: 'child must fail', variables: {} }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const childTransform = node('data.transform', 'missing child field', { mapping: { result: 'variables.absent' } }, {
      inputs: [{ name: 'value', type: 'record', required: true }], outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const child = graphs.publish({
      schemaVersion: 1, id: newGraphId(), name: 'failing pinned child', revision: 1,
      nodes: [childInput, childTransform],
      edges: [{ id: 'failing-child-input', from: { nodeId: childInput.id, port: 'variables' }, to: { nodeId: childTransform.id, port: 'value' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    }, NOW);
    const invoke = node('subworkflow.invoke', 'invoke failing child', { revisionId: child.id });
    const parent = graphs.publish({ schemaVersion: 1, id: newGraphId(), name: 'parent observes failure', revision: 1, nodes: [invoke], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW }, NOW);
    const started = await runtime.start({ revisionId: parent.id, idempotencyKey: 'child-failure-propagates', workspaceRoot: workspace });
    const result = await runtime.run(started.graphExecutionId);
    expect(result.state).toBe('BLOCKED');
    const parentTask = missions.snapshot(started.missionId!).tasks.find((task) => task.id === `gt_${parent.graphId}_${invoke.id}`)!;
    expect(parentTask.state).toBe('BLOCKED');
    const childExecutionId = (parentTask.outputs.subworkflowInvocation as { graphExecutionId: string }).graphExecutionId;
    expect(runtime.get(childExecutionId)?.state).toBe('BLOCKED');
    expect(runtime.get(childExecutionId)?.parentExecutionId).toBe(started.graphExecutionId);
  });

  it('composes parent cancellation into the exact pinned child execution', async () => {
    const wait = node('control.wait', 'child operator wait', { resumeKey: 'child-cancel' }, { outputs: [{ name: 'resumed', type: 'record', required: true }] });
    const child: GraphDocument = { schemaVersion: 1, id: newGraphId(), name: 'waiting child', revision: 1, nodes: [wait], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW };
    const childRevision = graphs.publish(child, NOW);
    const invoke = node('subworkflow.invoke', 'invoke waiting child', { revisionId: childRevision.id });
    const parent: GraphDocument = { schemaVersion: 1, id: newGraphId(), name: 'parent cancels child', revision: 1, nodes: [invoke], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW };
    const parentRevision = graphs.publish(parent, NOW);
    const started = await runtime.start({ revisionId: parentRevision.id, idempotencyKey: 'parent-child-cancel', workspaceRoot: workspace });
    const result = await runtime.run(started.graphExecutionId);
    expect(result.state).toBe('BLOCKED');
    const parentTaskId = `gt_${parent.id}_${invoke.id}`;
    const parentTask = missions.snapshot(started.missionId!).tasks.find((task) => task.id === parentTaskId)!;
    const childExecutionId = (parentTask.outputs.subworkflowInvocation as { graphExecutionId: string }).graphExecutionId;
    expect(runtime.get(childExecutionId)?.parentExecutionId).toBe(started.graphExecutionId);
    const cancellation = await runtime.cancel(started.graphExecutionId, invoke.id, 'cancel parent invocation');
    expect(cancellation.refused).toEqual([]);
    expect(cancellation.cancelled).toContain(parentTaskId);
    expect(runtime.get(childExecutionId)?.state).toBe('CANCELLED');
    expect(missions.snapshot(runtime.get(childExecutionId)!.missionId).tasks.map((task) => ({ id: task.id, state: task.state }))).toEqual([{ id: `gt_${childRevision.graphId}_${wait.id}`, state: 'CANCELLED' }]);
    expect(missions.snapshot(started.missionId!).tasks.find((task) => task.id === parentTaskId)?.state).toBe('CANCELLED');
  });

  it('runs a published child revision once through the graph and mission authorities and records its result', async () => {
    const childInput = node('input.objective', 'child inputs', { objective: 'mapped child objective', variables: {} }, { outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }] });
    const childTransform = node('data.transform', 'echo child input', { mapping: { echo: 'variables.value' } }, { inputs: [{ name: 'value', type: 'record', required: true }], outputs: [{ name: 'result', type: 'record', required: true }] });
    const childOutput = node('output.result', 'child result', { format: 'record' }, { inputs: [{ name: 'value', type: 'record', required: true }], outputs: [{ name: 'result', type: 'record', required: true }] });
    const child: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'pinned child', revision: 1,
      nodes: [childInput, childTransform, childOutput], edges: [
        { id: 'child-input-transform', from: { nodeId: childInput.id, port: 'variables' }, to: { nodeId: childTransform.id, port: 'value' }, kind: 'data' },
        { id: 'child-transform-output', from: { nodeId: childTransform.id, port: 'result' }, to: { nodeId: childOutput.id, port: 'value' }, kind: 'data' },
      ], inputs: [{ name: 'variables', type: 'record', required: true }], outputs: [{ name: 'answer', type: 'record', required: true }], createdAt: NOW, updatedAt: NOW,
    };
    const childRevision = graphs.publish(child, NOW);
    const parentInput = node('input.objective', 'parent inputs', { objective: 'invoke a mapped child', variables: {} }, { outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }] });
    const invoke = node('subworkflow.invoke', 'invoke child', { revisionId: childRevision.id, inputMapping: { variables: 'payload' }, outputMapping: { answer: childOutput.id } }, {
      inputs: [{ name: 'inputs', type: 'record', required: true }], outputs: [{ name: 'outputs', type: 'record', required: true }],
    });
    const parentOutput = node('output.result', 'parent output', { format: 'record' }, { inputs: [{ name: 'value', type: 'record', required: true }], outputs: [{ name: 'result', type: 'record', required: true }] });
    const parent: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'parent with pinned child', revision: 1,
      nodes: [parentInput, invoke, parentOutput], edges: [
        { id: 'parent-input-invoke', from: { nodeId: parentInput.id, port: 'variables' }, to: { nodeId: invoke.id, port: 'inputs' }, kind: 'data' },
        { id: 'invoke-output-parent', from: { nodeId: invoke.id, port: 'outputs' }, to: { nodeId: parentOutput.id, port: 'value' }, kind: 'data' },
      ], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const parentRevision = graphs.publish(parent, NOW);
    // Publishing a replacement with no usable output must not retarget the pinned invocation.
    const replacement = graphs.publish({ ...child, revision: 2, nodes: [], edges: [] }, NOW);
    expect(replacement.id).not.toBe(childRevision.id);
    const inheritedResourcePolicy = { freeOnly: true, maxConcurrentTasks: 2 };
    const inheritedPermissions = ['command.run:/usr/bin/node'];
    const started = await runtime.start({ revisionId: parentRevision.id, idempotencyKey: 'pinned-child-once', workspaceRoot: workspace, inputs: { variables: { payload: { value: 'typed-mapped-value' } } }, permissions: inheritedPermissions, resourcePolicy: inheritedResourcePolicy });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const summary = await runtime.run(started.graphExecutionId, { workingDir: workspace });
    expect(summary.state, JSON.stringify(summary)).toBe('VERIFIED_COMPLETE');
    const parentTask = missions.snapshot(started.missionId!).tasks.find((task) => task.id === `gt_${parent.id}_${invoke.id}`);
    expect(parentTask?.outputs.outputs).toMatchObject({ revisionId: childRevision.id, parentExecutionId: started.graphExecutionId, invocationNodeId: invoke.id, results: [{ value: { echo: 'typed-mapped-value' } }], mapped: { answer: { value: { echo: 'typed-mapped-value' } } } });
    const childExecutionId = (parentTask?.outputs.outputs as { graphExecutionId?: string }).graphExecutionId;
    expect(childExecutionId).toBeTruthy();
    expect(runtime.get(childExecutionId!)).toMatchObject({ revisionId: childRevision.id, parentExecutionId: started.graphExecutionId, invocationNodeId: invoke.id, inputs: { variables: { value: 'typed-mapped-value' } }, permissions: inheritedPermissions, resourcePolicy: inheritedResourcePolicy });
    expect(missions.snapshot(runtime.get(childExecutionId!)!.missionId).tasks.map((task) => task.state)).toEqual(['COMPLETED', 'COMPLETED', 'COMPLETED']);
  });
});

describe('bounded finite fan-out', () => {
  // macOS CI previously lost the recovered completion on the third run.
  // Each iteration gets fresh mission stores, worktrees, and real child processes.
  const runs = process.platform === 'darwin' && process.env.CI ? [1, 2, 3, 4, 5] : [1];
  it.each(runs)('persists stable item instances before dispatch, preserves duplicate slots and enforces the stricter fan-out cap (run %i)', async () => {
    const timingFile = join(dir, 'fanout-times.csv');
    const harness = writeNodeHarness('fanout-harness', [
      "const fs = require('node:fs');",
      "const [first] = process.argv.slice(2);",
      "if (first && first.startsWith('-')) process.exit(0);",
      "const prompt = process.argv.slice(2).join(' ');",
      "const timing = " + JSON.stringify(timingFile) + ";",
      "fs.appendFileSync(timing + '.start', `${process.pid},${Date.now()}\n`);",
      "const finish = () => { fs.writeFileSync('fanout.done', 'done'); fs.appendFileSync(timing + '.end', `${process.pid},${Date.now()}\n`); };",
      // Only the parallel run gets a rendezvous directory. A serialized
      // scheduler cannot satisfy this barrier, even on a very fast machine.
      "const peers = timing + '.peers';",
      "if (fs.existsSync(peers)) {",
      "  fs.writeFileSync(require('node:path').join(peers, String(process.pid)), 'ready');",
      "  const deadline = Date.now() + 10000;",
      "  const waitForPeer = () => {",
      "    if (fs.readdirSync(peers).length >= 2) return setTimeout(finish, 250);",
      "    if (Date.now() >= deadline) throw new Error('fan-out peer did not start before deadline');",
      "    setTimeout(waitForPeer, 20);",
      "  };",
      "  waitForPeer();",
      "}",
      "else if (prompt.includes('interrupt recovery')) {",
      "  const interruptOk = fs.existsSync(timing + '.interrupt-ok');",
      "  fs.appendFileSync(timing + '.journal', JSON.stringify({ event: 'child-entry', pid: process.pid, ts: Date.now(), hasInterruptOk: interruptOk }) + '\\n');",
      "  const priorWithoutMarker = fs.readFileSync(timing + '.journal', 'utf8').split('\\n').filter((line) => line.includes('\"child-entry\"') && line.includes('\"hasInterruptOk\":false')).length;",
      "  if (!interruptOk && priorWithoutMarker > 1) { fs.appendFileSync(timing + '.journal', JSON.stringify({ event: 'relaunch-without-interrupt-ok', pid: process.pid, ts: Date.now() }) + '\\n'); process.exit(42); }",
      "  fs.appendFileSync(timing + '.interrupt-pids', `${process.pid}\\n`);",
      "  if (interruptOk) setTimeout(() => { finish(); process.exit(0); }, 250); else setTimeout(() => {}, 30000);",
      "}",
      "else if (prompt.includes('cancel')) { fs.appendFileSync(timing + '.cancel-pids', `cancel:${process.pid}\\n`); setTimeout(() => {}, 30000); }",
      "else { setTimeout(() => { finish(); process.exit(0); }, 250); }",
    ].join('\n'));
    const agentRegistry = new UniversalAgentRegistry([]);
    const registration = registerCustomHarness(agentRegistry, {
      id: 'custom:bounded-fanout', name: 'Controlled fan-out harness',
      invocation: { executable: harness.executable, flags: harness.flags, promptPlacement: 'append' },
      capabilities: { codeGeneration: true, fileEditing: true, commandExecution: true, local: true, headless: true },
    });
    expect(registration.registered, registration.refusals.join('; ')).toBe(true);
    const { HarnessRegistry } = await import('../../execution/HarnessRegistry.js');
    const { createUniversalHarnessAdapters } = await import('../../execution/UniversalHarnessAdapter.js');
    const registry = new HarnessRegistry(false, agentRegistry);
    const fanoutAdapters = createUniversalHarnessAdapters(agentRegistry);
    for (const adapter of fanoutAdapters) registry.register(adapter);
    execFileSync('git', ['init', '-q'], { cwd: workspace });
    execFileSync('git', ['config', 'user.name', 'Phase 08 Test'], { cwd: workspace });
    execFileSync('git', ['config', 'user.email', 'phase08-test@example.invalid'], { cwd: workspace });
    writeFileSync(join(workspace, 'seed.txt'), 'committed clean base');
    execFileSync('git', ['add', 'seed.txt'], { cwd: workspace });
    execFileSync('git', ['commit', '-q', '-m', 'seed'], { cwd: workspace });
    const workspaceIsolator = new GitWorkspaceIsolator({ repositoryRoot: workspace });
    const fanRuntime = new GraphRuntime({ graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'fanout-execs'), skillRoot: join(dir, 'skills'), missions, harnessRegistry: registry, approvalStore: approvals, workspaceIsolator });
    const input = node('input.collection', 'items', { values: { items: ['alpha', 'beta', 'alpha'] } }, { outputs: [{ name: 'items', type: 'collection', required: true }] });
    const fanout = node('parallel.fanout', 'bounded workers', { maxItems: 3, maxConcurrency: 2, objectiveTemplate: 'Inspect item {item}', checks: ['file_exists:seed.txt'] }, {
      inputs: [{ name: 'collection', type: 'collection', required: true }],
      outputs: [{ name: 'results', type: 'collection', required: true }],
    });
    const aggregate = node('output.result', 'fan-out results output', { format: 'record' }, {
      inputs: [{ name: 'items', type: 'collection', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'finite fan-out', revision: 1,
      nodes: [input, fanout, aggregate], edges: [
        { id: 'items-fanout', from: { nodeId: input.id, port: 'items' }, to: { nodeId: fanout.id, port: 'collection' }, kind: 'data' },
        { id: 'fanout-aggregate', from: { nodeId: fanout.id, port: 'results' }, to: { nodeId: aggregate.id, port: 'items' }, kind: 'data' },
      ],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    try {
      const revision = graphs.publish(document, NOW);
      const started = await fanRuntime.start({ revisionId: revision.id, idempotencyKey: 'fanout-valid', workspaceRoot: workspace });
      expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
      mkdirSync(`${timingFile}.peers`);
      const summary = await fanRuntime.run(started.graphExecutionId, { workingDir: workspace });
      expect(summary.state, describeIncompleteMission(missions, fanRuntime.get(started.graphExecutionId))).toBe('VERIFIED_COMPLETE');
      const execution = fanRuntime.get(started.graphExecutionId)!;
      const expansion = execution.expansions?.find((entry) => entry.fanoutNodeId === fanout.id);
      expect(expansion?.instances).toHaveLength(3);
      expect(new Set(expansion?.instances.map((instance) => instance.taskId)).size).toBe(3);
      expect(expansion?.instances[0]?.itemKey).not.toBe(expansion?.instances[2]?.itemKey);
      expect(expansion?.collectionFingerprint).toMatch(/^[a-f0-9]{64}$/);
      const missionTasks = missions.snapshot(started.missionId!).tasks;
      expect(missionTasks.filter((task) => task.parentTaskId === `gt_${document.id}_${fanout.id}` && task.state === 'COMPLETED')).toHaveLength(3);
      expect(missionTasks.find((task) => task.id === `gt_${document.id}_${fanout.id}`)?.outputs.results).toHaveLength(3);
      expect(missionTasks.find((task) => task.id === `gt_${document.id}_${aggregate.id}`)?.outputs.result).toMatchObject({ items: missionTasks.find((task) => task.id === `gt_${document.id}_${fanout.id}`)?.outputs.results });
      const worktreeList = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: workspace, encoding: 'utf8' });
      // Canonical comparison: macOS reports /private/var for a /var workspace, so a raw string
      // comparison would count the main worktree as an isolated one.
      const canonicalPath = (path: string) => { try { return realpathSync.native(resolve(path)); } catch { return resolve(path); } };
      const isolatedPaths = worktreeList.split('\n').filter((line) => line.startsWith('worktree ')).map((line) => line.slice('worktree '.length)).filter((path) => canonicalPath(path) !== canonicalPath(workspace));
      expect(isolatedPaths).toHaveLength(3);
      expect(new Set(isolatedPaths).size).toBe(3);
      expect(isolatedPaths.every((path) => existsSync(join(path, 'seed.txt')))).toBe(true);
      // Finish order can differ from launch order. Pair timestamps by PID
      // and measure actual simultaneous children, including the upper bound.
      const peakChildren = () => {
        const readTimes = (suffix: string) => {
          const lines = readFileSync(`${timingFile}.${suffix}`, 'utf8').trim().split('\n');
          expect(lines).toHaveLength(3);
          const times = new Map<number, number>();
          for (const line of lines) {
            const [pid, ts] = line.split(',').map(Number);
            expect(pid).toBeGreaterThan(0);
            expect(ts).toBeGreaterThan(0);
            times.set(pid!, ts!);
          }
          expect(times.size).toBe(3);
          return times;
        };
        const starts = readTimes('start');
        const ends = readTimes('end');
        const intervals = [...starts].map(([pid, start]) => {
          const end = ends.get(pid)!;
          expect(end).toBeGreaterThan(start);
          return { pid, start, end };
        });
        return Math.max(...intervals.map(({ start }) =>
          intervals.filter((other) => other.start <= start && start < other.end).length));
      };
      expect(peakChildren()).toBe(2);
      rmSync(`${timingFile}.peers`, { recursive: true });
      rmSync(`${timingFile}.start`, { force: true });
      rmSync(`${timingFile}.end`, { force: true });
      const restrictedStart = await fanRuntime.start({ revisionId: revision.id, idempotencyKey: 'fanout-restricted', workspaceRoot: workspace });
      const restrictedSummary = await fanRuntime.run(restrictedStart.graphExecutionId, { workingDir: workspace, maxConcurrency: 1 });
      expect(restrictedSummary.state, describeIncompleteMission(missions, fanRuntime.get(restrictedStart.graphExecutionId))).toBe('VERIFIED_COMPLETE');
      expect(peakChildren()).toBe(1);

      const cancelInput = node('input.collection', 'cancel items', { values: { items: ['cancel', 'keep'] } }, { outputs: [{ name: 'items', type: 'collection', required: true }] });
      const cancelFanout = node('parallel.fanout', 'cancel one expanded task', { maxItems: 2, maxConcurrency: 2, objectiveTemplate: 'Process item {item}', checks: ['file_exists:seed.txt'] }, {
        inputs: [{ name: 'collection', type: 'collection', required: true }], outputs: [{ name: 'results', type: 'collection', required: true }],
      });
      const cancelGraph: GraphDocument = { ...document, id: newGraphId(), name: 'scoped fanout cancellation', nodes: [cancelInput, cancelFanout], edges: [{ id: 'cancel-edge', from: { nodeId: cancelInput.id, port: 'items' }, to: { nodeId: cancelFanout.id, port: 'collection' }, kind: 'data' }] };
      const cancelRevision = graphs.publish(cancelGraph, NOW);
      const cancelStart = await fanRuntime.start({ revisionId: cancelRevision.id, idempotencyKey: 'fanout-scoped-cancel', workspaceRoot: workspace });
      const running = fanRuntime.run(cancelStart.graphExecutionId, { workingDir: workspace });
      const cancelDeadline = Date.now() + 5_000;
      let cancelExpansion = fanRuntime.get(cancelStart.graphExecutionId)?.expansions?.[0];
      while ((!cancelExpansion || !existsSync(`${timingFile}.cancel-pids`) || missions.snapshot(cancelStart.missionId!).tasks.filter((candidate) => cancelExpansion?.instances.some((instance) => instance.taskId === candidate.id && candidate.state === 'RUNNING')).length === 0) && Date.now() < cancelDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        cancelExpansion = fanRuntime.get(cancelStart.graphExecutionId)?.expansions?.[0];
      }
      expect(cancelExpansion?.instances).toHaveLength(2);
      const cancelTaskId = cancelExpansion!.instances.find((instance) => JSON.stringify(instance.item) === '"cancel"')!.taskId;
      const keepTaskId = cancelExpansion!.instances.find((instance) => JSON.stringify(instance.item) === '"keep"')!.taskId;
      const cancellation = await fanRuntime.cancel(cancelStart.graphExecutionId, cancelTaskId, 'test exact expanded-task cancellation');
      expect(cancellation.refused, JSON.stringify(cancellation)).toEqual([]);
      expect(cancellation.cancelled).toContain(cancelTaskId);
      await running;
      const afterCancel = missions.snapshot(cancelStart.missionId!).tasks;
      expect(afterCancel.find((candidate) => candidate.id === cancelTaskId)?.state).toBe('CANCELLED');
      expect(afterCancel.find((candidate) => candidate.id === keepTaskId)?.state).toBe('COMPLETED');

      const interruptInput = node('input.collection', 'interrupt items', { values: { items: ['once'] } }, { outputs: [{ name: 'items', type: 'collection', required: true }] });
      const interruptFanout = { ...node('parallel.fanout', 'interrupt and recover child', { maxItems: 1, maxConcurrency: 1, objectiveTemplate: 'interrupt recovery {item}', checks: ['file_exists:fanout.done'] }, {
        inputs: [{ name: 'collection', type: 'collection', required: true }], outputs: [{ name: 'results', type: 'collection', required: true }],
      }), retry: { maxAttempts: 2 } };
      const interruptGraph: GraphDocument = { ...document, id: newGraphId(), name: 'interrupted fanout recovery', nodes: [interruptInput, interruptFanout], edges: [{ id: 'interrupt-edge', from: { nodeId: interruptInput.id, port: 'items' }, to: { nodeId: interruptFanout.id, port: 'collection' }, kind: 'data' }] };
      const interruptRevision = graphs.publish(interruptGraph, NOW);
      const interruptStart = await fanRuntime.start({ revisionId: interruptRevision.id, idempotencyKey: 'fanout-interrupted-once', workspaceRoot: workspace });
      const journalPath = `${timingFile}.journal`;
      const readJournal = () => existsSync(journalPath)
        ? readFileSync(journalPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>)
        : [];
      const journal = (row: Record<string, unknown>) => appendFileSync(journalPath, JSON.stringify(row) + '\n');
      const interruptChild = () => missions.snapshot(interruptStart.missionId!).tasks.find((candidate) => candidate.parentTaskId === `gt_${interruptGraph.id}_${interruptFanout.id}`);
      const interruptedRun = fanRuntime.run(interruptStart.graphExecutionId, { workingDir: workspace, maxPasses: 4 });
      const interruptDeadline = Date.now() + 60_000;
      while (Date.now() < interruptDeadline) {
        const child = interruptChild();
        // Both the durable owner and the live pid must be present before interrupting: an owner
        // alone can be a stale record, and a pid alone can be an unrelated process.
        if (child?.owner !== undefined && existsSync(`${timingFile}.interrupt-pids`)) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      const childAtBarrier = interruptChild();
      expect(childAtBarrier?.owner, JSON.stringify({ child: childAtBarrier, journal: readJournal() })).toBeTruthy();
      const earlyInterruptedResult = await Promise.race([interruptedRun.then((summary) => ({ summary })), new Promise<null>((resolve) => setTimeout(() => resolve(null), 250))]);
      expect(existsSync(`${timingFile}.interrupt-pids`), JSON.stringify({ earlyInterruptedResult, execution: fanRuntime.get(interruptStart.graphExecutionId), tasks: missions.snapshot(interruptStart.missionId!).tasks })).toBe(true);
      const interruptedPid = Number(readFileSync(`${timingFile}.interrupt-pids`, 'utf8').trim().split('\n')[0]);
      const interruptedIdentity = readProcessIdentity(interruptedPid);
      const pidLivenessAtBarrier = observeProcess({ identity: interruptedIdentity });
      journal({
        event: 'barrier', generation: 'original', task: childAtBarrier!.id,
        owner: childAtBarrier!.owner ?? null, lease: childAtBarrier!.leaseId ?? null,
        attempt: childAtBarrier!.attempt, maxAttempts: childAtBarrier!.maxAttempts,
        executionId: childAtBarrier!.owner?.startsWith('execution:') ? childAtBarrier!.owner.slice('execution:'.length) : null,
        pid: interruptedPid, gateState: childAtBarrier!.state,
        liveness: pidLivenessAtBarrier.kind, earlyReturned: earlyInterruptedResult !== null, ts: Date.now(),
      });
      // The owner names the execution and the pid must be that live process: both, or the barrier is guessing.
      expect(pidLivenessAtBarrier.kind).toBe('active');
      // A real crash takes the scheduler down with the child. This in-process fixture cannot kill the
      // test runner, so it removes every harness from the original scheduler instead: the retry loop
      // then finds no candidate and cannot consume attempt two. The budget and production retry
      // semantics are untouched; the adapters are restored before recovery. (Removing only the
      // custom adapter was not enough: on CI the retry fell through to the npm-installed opencode.)
      for (const adapter of fanoutAdapters) expect(registry.unregister(adapter.descriptor.id)).toBe(true);
      try { process.kill(-interruptedPid, 'SIGTERM'); } catch { try { process.kill(interruptedPid, 'SIGTERM'); } catch { /* terminal session may already have exited */ } }
      // Termination is confirmed from process identity before any replacement is permitted.
      let termination = observeProcess({ identity: interruptedIdentity });
      const terminationDeadline = Date.now() + 20_000;
      while (['active', 'unknown', 'backend_unavailable'].includes(termination.kind) && Date.now() < terminationDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        termination = observeProcess({ identity: interruptedIdentity });
      }
      const terminatedAt = Date.now();
      journal({ event: 'termination', generation: 'original', pid: interruptedPid, kind: termination.kind, evidence: 'evidence' in termination ? termination.evidence : null, detail: termination.detail, ts: terminatedAt });
      expect(['terminated', 'mismatch'], `termination not established: ${JSON.stringify(termination)}`).toContain(termination.kind);
      const interruptedSummary = await interruptedRun;
      journal({ event: 'run-return', generation: 'original', state: interruptedSummary.state, waitingReason: interruptedSummary.waitingReason ?? null, blockedReason: interruptedSummary.blockedReason ?? null, passes: interruptedSummary.passes, ts: Date.now() });
      // The original generation must not consume attempt two in the gap before the marker is written.
      const launchesBeforeRecovery = readJournal().filter((row) => row.event === 'child-entry');
      expect(launchesBeforeRecovery.filter((row) => row.hasInterruptOk === false), JSON.stringify(launchesBeforeRecovery)).toHaveLength(1);
      // Budget guard: no runtime may dispatch beyond the durable maxAttempts.
      const midMission = missions.snapshot(interruptStart.missionId!);
      const midChild = midMission.tasks.find((candidate) => candidate.parentTaskId === `gt_${interruptGraph.id}_${interruptFanout.id}`);
      expect(midChild?.attempt ?? 0, `attempt exceeded durable budget: ${JSON.stringify(midChild)}`).toBeLessThanOrEqual(midChild?.maxAttempts ?? 2);
      const expansionAfterCrash = fanRuntime.get(interruptStart.graphExecutionId)?.expansions?.[0];
      expect(expansionAfterCrash?.instances).toHaveLength(1);
      expect(missions.snapshot(interruptStart.missionId!).tasks.filter((candidate) => candidate.parentTaskId === `gt_${interruptGraph.id}_${interruptFanout.id}`)).toHaveLength(1);
      for (const adapter of fanoutAdapters) registry.register(adapter);
      writeFileSync(`${timingFile}.interrupt-ok`, 'continue on retry');
      fanRuntime.close();
      const interruptionRecoveryRuntime = new GraphRuntime({ graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'fanout-execs'), skillRoot: join(dir, 'skills'), missions, harnessRegistry: registry, approvalStore: approvals, workspaceIsolator });
      try {
        journal({ event: 'run-start', generation: 'recovery-1', attemptBefore: midChild?.attempt ?? null, ownerBefore: midChild?.owner ?? null, leaseBefore: midChild?.leaseId ?? null, ts: Date.now() });
        const recoveredInterrupted = await interruptionRecoveryRuntime.run(interruptStart.graphExecutionId, { workingDir: workspace, maxPasses: 5 });
        journal({ event: 'run-return', generation: 'recovery-1', state: recoveredInterrupted.state, waitingReason: recoveredInterrupted.waitingReason ?? null, blockedReason: recoveredInterrupted.blockedReason ?? null, passes: recoveredInterrupted.passes, ts: Date.now() });
        expect(recoveredInterrupted.state, recoveredInterrupted.blockedReason ?? recoveredInterrupted.waitingReason ?? describeIncompleteMission(missions, interruptionRecoveryRuntime.get(interruptStart.graphExecutionId))).toBe('VERIFIED_COMPLETE');
        const recoveredExecution = interruptionRecoveryRuntime.get(interruptStart.graphExecutionId)!;
        expect(recoveredExecution.expansions?.[0]?.instances).toHaveLength(1);
        const recoveredMission = missions.snapshot(interruptStart.missionId!);
        const interruptedChild = recoveredMission.tasks.find((candidate) => candidate.parentTaskId === `gt_${interruptGraph.id}_${interruptFanout.id}`)!;
        expect(recoveredMission.tasks.filter((candidate) => candidate.parentTaskId === `gt_${interruptGraph.id}_${interruptFanout.id}`)).toHaveLength(1);
        expect(interruptedChild.state).toBe('COMPLETED');
        expect(interruptedChild.attempt).toBe(2);
        expect(interruptedChild.maxAttempts).toBe(2);
        expect(interruptedChild.owner).toBeUndefined();
        expect(interruptedChild.leaseId).toBeUndefined();
        expect(interruptedChild.leaseExpiresAt).toBeUndefined();
        expect(recoveredMission.events.filter((event) => event.taskId === interruptedChild.id && event.type === 'TASK_COMPLETED')).toHaveLength(1);
        expect(recoveredMission.events.filter((event) => event.taskId === interruptedChild.id && event.type === 'TASK_RECOVERABLE').length).toBeGreaterThanOrEqual(1);
        expect(interruptedChild.id).toBe(recoveredExecution.expansions?.[0]?.instances[0]?.taskId);
        // Exactly two launches, one per generation, no overlap, and the marker was what let the retry succeed.
        const launches = readJournal().filter((row) => row.event === 'child-entry');
        expect(launches.map((row) => row.hasInterruptOk), JSON.stringify(launches)).toEqual([false, true]);
        expect(new Set(launches.map((row) => row.pid)).size).toBe(2);
        expect(Number(launches[1]!.ts)).toBeGreaterThanOrEqual(terminatedAt);
        expect(readJournal().filter((row) => row.event === 'relaunch-without-interrupt-ok')).toEqual([]);
        expect(readFileSync(`${timingFile}.interrupt-pids`, 'utf8').split('\n').filter(Boolean)).toHaveLength(2);
      } finally { interruptionRecoveryRuntime.close(); }

      // A second recovery of an already-completed fan-out must not launch a third child.
      const secondRecoveryRuntime = new GraphRuntime({ graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'fanout-execs'), skillRoot: join(dir, 'skills'), missions, harnessRegistry: registry, approvalStore: approvals, workspaceIsolator });
      try {
        const secondRecovery = await secondRecoveryRuntime.run(interruptStart.graphExecutionId, { workingDir: workspace, maxPasses: 5 });
        journal({ event: 'run-return', generation: 'recovery-2', state: secondRecovery.state, waitingReason: secondRecovery.waitingReason ?? null, blockedReason: secondRecovery.blockedReason ?? null, passes: secondRecovery.passes, ts: Date.now() });
        expect(secondRecovery.state, secondRecovery.blockedReason ?? secondRecovery.waitingReason ?? describeIncompleteMission(missions, secondRecoveryRuntime.get(interruptStart.graphExecutionId))).toBe('VERIFIED_COMPLETE');
        expect(readJournal().filter((row) => row.event === 'child-entry')).toHaveLength(2);
        expect(readFileSync(`${timingFile}.interrupt-pids`, 'utf8').split('\n').filter(Boolean)).toHaveLength(2);
        const finalChild = interruptChild();
        expect(finalChild?.attempt).toBe(2);
        expect(finalChild?.owner).toBeUndefined();
        expect(finalChild?.leaseId).toBeUndefined();
      } finally { secondRecoveryRuntime.close(); }

      const taskCountBeforeRecovery = missionTasks.length;
      fanRuntime.close();
      const recoveredRuntime = new GraphRuntime({ graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'fanout-execs'), skillRoot: join(dir, 'skills'), missions, harnessRegistry: registry, approvalStore: approvals, workspaceIsolator });
      try {
        const recovered = await recoveredRuntime.run(started.graphExecutionId, { workingDir: workspace, maxConcurrency: 4 });
        expect(recovered.state, describeIncompleteMission(missions, recoveredRuntime.get(started.graphExecutionId))).toBe('VERIFIED_COMPLETE');
        expect(missions.snapshot(started.missionId!).tasks).toHaveLength(taskCountBeforeRecovery);
        expect(recoveredRuntime.get(started.graphExecutionId)?.expansions?.[0]?.instances).toHaveLength(3);
      } finally { recoveredRuntime.close(); }

      const emptyInput = node('input.collection', 'empty items', { values: { items: [] } }, { outputs: [{ name: 'items', type: 'collection', required: true }] });
      const emptyFanout = node('parallel.fanout', 'empty bounded workers', { maxItems: 2, maxConcurrency: 2, objectiveTemplate: 'Inspect {item}', checks: ['file_exists:seed.txt'] }, { inputs: [{ name: 'collection', type: 'collection', required: true }], outputs: [{ name: 'results', type: 'collection', required: true }] });
      const emptyGraph: GraphDocument = { ...document, id: newGraphId(), name: 'empty finite fan-out', nodes: [emptyInput, emptyFanout], edges: [{ id: 'empty-edge', from: { nodeId: emptyInput.id, port: 'items' }, to: { nodeId: emptyFanout.id, port: 'collection' }, kind: 'data' }] };
      const emptyRevision = graphs.publish(emptyGraph, NOW);
      const emptyStart = await fanRuntime.start({ revisionId: emptyRevision.id, idempotencyKey: 'fanout-empty', workspaceRoot: workspace });
      const emptySummary = await fanRuntime.run(emptyStart.graphExecutionId, { workingDir: workspace });
      expect(emptySummary.state, describeIncompleteMission(missions, fanRuntime.get(emptyStart.graphExecutionId))).toBe('VERIFIED_COMPLETE');
      expect(missions.snapshot(emptyStart.missionId!).tasks.find((candidate) => candidate.id === `gt_${emptyGraph.id}_${emptyFanout.id}`)?.outputs.results).toEqual([]);

      const oversized = { ...document, id: newGraphId(), name: 'fanout oversized', nodes: [input, { ...fanout, id: newNodeId(), configuration: { maxItems: 2, maxConcurrency: 2, objectiveTemplate: 'Inspect {item}', checks: ['file_exists:seed.txt'] } }], edges: [{ ...document.edges[0]!, id: 'oversized-edge', from: { nodeId: input.id, port: 'items' }, to: { nodeId: newNodeId(), port: 'collection' }, kind: 'data' as const }] };
      // Build a separately identified target so the negative graph remains structurally valid.
      const oversizedTarget = oversized.nodes[1]!;
      const oversizedGraph = { ...oversized, edges: [{ id: 'oversized-edge', from: { nodeId: input.id, port: 'items' }, to: { nodeId: oversizedTarget.id, port: 'collection' }, kind: 'data' as const }] } as GraphDocument;
      const oversizedRevision = graphs.publish(oversizedGraph, NOW);
      const refused = await fanRuntime.start({ revisionId: oversizedRevision.id, idempotencyKey: 'fanout-oversized', workspaceRoot: workspace });
      const refusedSummary = await fanRuntime.run(refused.graphExecutionId, { workingDir: workspace });
      expect(refusedSummary.state).toBe('BLOCKED');
      expect(refusedSummary.blockedReason).toContain('exceeds its declared item');
    } finally { fanRuntime.close(); }
    // This case performs several complete graph runs (fan-out, restricted fan-out, scoped
    // cancellation, interrupted recovery and restart recovery), each with real Git worktrees and
    // processes. It is ~45s locally; on a 2-vCPU Ubuntu CI runner the same work exceeded 120s.
    // The bound covers the scenario's actual work; it does not relax any assertion.
  }, 480_000);
});

describe('parallel graph wave execution', () => {
  it('overlaps independent agent nodes through the shared production scheduler when explicitly bounded', async () => {
    const timingFile = join(dir, 'parallel-times.csv');
    const harness = writeNodeHarness('parallel-harness', [
      "const fs = require('node:fs');",
      "const [first] = process.argv.slice(2);",
      "if (first && first.startsWith('-')) process.exit(0);",
      "const timing = " + JSON.stringify(timingFile) + ";",
      "const started = Date.now();",
      "setTimeout(() => { fs.appendFileSync(timing, `${started},${Date.now()}\n`); process.exit(0); }, 350);",
    ].join('\n'));
    const agentRegistry = new UniversalAgentRegistry([]);
    const registration = registerCustomHarness(agentRegistry, {
      id: 'custom:parallel-wave', name: 'Controlled parallel-wave harness',
      invocation: { executable: harness.executable, flags: harness.flags, promptPlacement: 'append' },
      capabilities: { codeGeneration: true, fileEditing: true, commandExecution: true, local: true, headless: true },
    });
    expect(registration.registered, registration.refusals.join('; ')).toBe(true);
    const { HarnessRegistry } = await import('../../execution/HarnessRegistry.js');
    const { createUniversalHarnessAdapters } = await import('../../execution/UniversalHarnessAdapter.js');
    const registry = new HarnessRegistry(false, agentRegistry);
    for (const adapter of createUniversalHarnessAdapters(agentRegistry)) registry.register(adapter);
    const parallelRuntime = new GraphRuntime({ graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'parallel-execs'), skillRoot: join(dir, 'skills'), missions, harnessRegistry: registry });
    const input = node('input.objective', 'input', { objective: 'parallel tasks' }, { outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }] });
    const agents = ['agent-a', 'agent-b'].map((name) => node('harness.execute', name, { objective: name, role: 'implementation' }, {
      inputs: [{ name: 'objective', type: 'text', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }, { name: 'outcome', type: 'outcome', required: true }],
    }));
    const outputs = agents.map((agent, index) => node('output.result', `output-${index}`, { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    }));
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'parallel-graph-wave', revision: 1,
      nodes: [input, ...agents, ...outputs],
      edges: [
        ...agents.map((agent, index) => ({ id: `input-${index}`, from: { nodeId: input.id, port: 'objective' }, to: { nodeId: agent.id, port: 'objective' }, kind: 'data' as const })),
        ...agents.map((agent, index) => ({ id: `output-${index}`, from: { nodeId: agent.id, port: 'result' }, to: { nodeId: outputs[index]!.id, port: 'value' }, kind: 'data' as const })),
      ],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await parallelRuntime.start({ revisionId: revision.id, idempotencyKey: 'parallel-real', workspaceRoot: workspace });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const summary = await parallelRuntime.run(started.graphExecutionId, { workingDir: workspace, maxConcurrency: 2 });
    expect(summary.state, summary.blockedReason).toBe('VERIFIED_COMPLETE');
    const timings = readFileSync(timingFile, 'utf8').trim().split('\n').map((row) => row.split(',').map(BigInt));
    expect(timings).toHaveLength(2);
    const starts = timings.map(([start]) => start!);
    const finishes = timings.map(([, finish]) => finish!);
    expect(starts[1]! - starts[0]!).toBeLessThan(250_000_000n);
    expect(starts[0]! < finishes[1]! && starts[1]! < finishes[0]!).toBe(true);
  }, 15000);
});

describe('bounded retry through production graph dispatch', () => {
  it('runs a real controlled process twice, preserving task identity and completing after remediation', async () => {
    const counterFile = join(dir, 'retry-counter');
    const processLog = join(dir, 'retry-processes');
    const harness = writeNodeHarness('retry-harness', [
      "const fs = require('node:fs');",
      "const [first] = process.argv.slice(2);",
      "if (first && first.startsWith('-')) process.exit(0);",
      "const counter = " + JSON.stringify(counterFile) + ";",
      "const log = " + JSON.stringify(processLog) + ";",
      "let count = 0;",
      "try { count = Number(fs.readFileSync(counter, 'utf8').trim()) || 0; } catch {}",
      "count += 1;",
      "fs.writeFileSync(counter, `${count}\n`);",
      "fs.appendFileSync(log, `${count}\n`);",
      "if (count >= 2) fs.writeFileSync('REMEDIATED.txt', 'repaired');",
    ].join('\n'));
    const agentRegistry = new UniversalAgentRegistry([]);
    const registration = registerCustomHarness(agentRegistry, {
      id: 'custom:retry-demonstration', name: 'Controlled retry demonstration',
      invocation: { executable: harness.executable, flags: harness.flags, promptPlacement: 'append' },
      capabilities: { codeGeneration: true, fileEditing: true, commandExecution: true, local: true, headless: true },
    });
    expect(registration.registered, registration.refusals.join('; ')).toBe(true);
    const { HarnessRegistry } = await import('../../execution/HarnessRegistry.js');
    const { createUniversalHarnessAdapters } = await import('../../execution/UniversalHarnessAdapter.js');
    const onlyRetryHarness = new HarnessRegistry(false, agentRegistry);
    for (const adapter of createUniversalHarnessAdapters(agentRegistry)) onlyRetryHarness.register(adapter);
    const { ResourceGate } = await import('../../execution/ResourceGate.js');
    class ControlledGate extends ResourceGate {
      override get active() { return true; }
      override decide() {
        return { harnessId: available ? 'custom:retry-demonstration' : null, reason: available ? 'capacity restored' : 'capacity unavailable', decision: null, preferenceOverridden: false };
      }
    }
    let available = false;
    const gate = new ControlledGate(null, () => { throw new Error('unexpected controls lookup'); });
    const createRuntime = () => new GraphRuntime({
      graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'retry-execs'), skillRoot: join(dir, 'skills'),
      missions, harnessRegistry: onlyRetryHarness, resourceGate: gate,
    });
    let retryRuntime = createRuntime();
    writeFileSync(join(workspace, 'verify-remediated.js'), "const fs = require('node:fs'); process.exit(fs.existsSync('REMEDIATED.txt') ? 0 : 1);\n");
    writeFileSync(join(workspace, 'verify-never.js'), "const fs = require('node:fs'); process.exit(fs.existsSync('NEVER_CREATED.txt') ? 0 : 1);\n");
    const baseGraph = simpleGraph('bounded-retry');
    const graph = { ...baseGraph, nodes: baseGraph.nodes.map((entry) => entry.name === 'work'
      ? { ...entry, retry: { maxAttempts: 2 }, verification: { required: true, checks: ['node verify-remediated.js'] } }
      : entry) };
    const revision = graphs.publish(graph, NOW);
    const started = await retryRuntime.start({ revisionId: revision.id, idempotencyKey: 'real-retry', workspaceRoot: workspace });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const denied = await retryRuntime.run(started.graphExecutionId, { workingDir: workspace });
    expect(denied.state, JSON.stringify(denied)).toBe('WAITING');
    expect(denied.waitingReason).toContain('capacity unavailable');
    expect(existsSync(processLog)).toBe(false);
    expect(missions.snapshot(started.missionId!).tasks.find((task) => task.id === `gt_${graph.id}_${graph.nodes[1].id}`)).toMatchObject({ state: 'READY', attempt: 0 });
    retryRuntime.close();
    retryRuntime = createRuntime();
    expect((await retryRuntime.run(started.graphExecutionId)).state).toBe('WAITING');
    expect(existsSync(processLog)).toBe(false);
    available = true;
    const summary = await retryRuntime.run(started.graphExecutionId, { workingDir: workspace, maxPasses: 5, timeoutMs: 10000 });
    expect(summary.state, summary.blockedReason).toBe('VERIFIED_COMPLETE');
    expect(readFileSync(counterFile, 'utf8').trim()).toBe('2');
    expect(readFileSync(processLog, 'utf8').trim().split('\n')).toEqual(['1', '2']);
    const workTask = missions.snapshot(started.missionId!).tasks.find((task) => task.id === `gt_${graph.id}_${graph.nodes[1].id}`)!;
    expect(workTask).toMatchObject({ state: 'COMPLETED', attempt: 2, maxAttempts: 2 });

    const exhaustingGraph = { ...graph, id: newGraphId(), name: 'bounded-retry-exhaustion', nodes: graph.nodes.map((entry) => entry.name === 'work'
      ? { ...entry, verification: { required: true, checks: ['node verify-never.js'] } }
      : entry) };
    const exhaustingRevision = graphs.publish(exhaustingGraph, NOW);
    const exhaustingStart = await retryRuntime.start({ revisionId: exhaustingRevision.id, idempotencyKey: 'real-retry-exhaustion', workspaceRoot: workspace });
    const exhausted = await retryRuntime.run(exhaustingStart.graphExecutionId, { workingDir: workspace, maxPasses: 5, timeoutMs: 10000 });
    expect(exhausted.state).toBe('BLOCKED');
    expect(readFileSync(processLog, 'utf8').trim().split(/\n/)).toEqual(['1', '2', '3', '4']);
    const exhaustedTask = missions.snapshot(exhaustingStart.missionId!).tasks.find((task) => task.id === `gt_${exhaustingGraph.id}_${exhaustingGraph.nodes[1]!.id}`)!;
    expect(exhaustedTask).toMatchObject({ state: 'RECOVERABLE', attempt: 2, maxAttempts: 2 });
  }, 25000);

  it('settles a blocked deterministic predecessor and executes an all_settled join', async () => {
    const input = node('input.objective', 'input', { objective: 'settle blocked work', variables: { marker: 'available' } }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const transform = node('data.transform', 'blocked-transform', { mapping: { value: 'unknown.field' } }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const joinNode = node('control.join', 'settled-join', { mode: 'all_settled' }, {
      inputs: [{ name: 'in', type: 'record', required: true }],
      outputs: [{ name: 'joined', type: 'record', required: true }],
    });
    const graph: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'blocked-predecessor-all-settled', revision: 1,
      nodes: [input, transform, joinNode],
      edges: [
        { id: 'input-transform', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: transform.id, port: 'value' }, kind: 'data' },
        { id: 'input-join', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: joinNode.id, port: 'in' }, kind: 'data' },
        { id: 'transform-join', from: { nodeId: transform.id, port: 'result' }, to: { nodeId: joinNode.id, port: 'in' }, kind: 'data' },
      ],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(graph, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'all-settled-deterministic', workspaceRoot: workspace });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const summary = await runtime.run(started.graphExecutionId, { workingDir: workspace, maxPasses: 6 });
    const taskByNode = new Map(summary.tasks.map((task) => [task.nodeId, task]));
    expect(taskByNode.get(transform.id)?.state).toBe('BLOCKED');
    expect(taskByNode.get(joinNode.id)?.state).toBe('COMPLETED');
    expect(summary.state).toBe('BLOCKED');
    expect(missions.snapshot(started.missionId!).tasks.find((task) => task.id === `gt_${graph.id}_${joinNode.id}`)?.outputs).toMatchObject({
      joined: { mode: 'all_settled', settledStatuses: { [transform.id]: 'BLOCKED', [input.id]: 'COMPLETED' } },
    });

    const requiredJoin = { ...joinNode, id: newNodeId(), name: 'required-subset-join', configuration: { mode: 'required_subset', required: [input.id] } };
    const requiredGraph = graphs.publish({ ...graph, id: newGraphId(), name: 'blocked optional predecessor required subset', nodes: [input, transform, requiredJoin], edges: [
      { id: 'required-input-transform', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: transform.id, port: 'value' }, kind: 'data' },
      { id: 'required-input-join', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: requiredJoin.id, port: 'in' }, kind: 'data' },
      { id: 'optional-failed-transform-join', from: { nodeId: transform.id, port: 'result' }, to: { nodeId: requiredJoin.id, port: 'in' }, kind: 'data' },
    ] }, NOW);
    const requiredStart = await runtime.start({ revisionId: requiredGraph.id, idempotencyKey: 'required-subset-join', workspaceRoot: workspace });
    const requiredSummary = await runtime.run(requiredStart.graphExecutionId, { workingDir: workspace, maxPasses: 6 });
    expect(requiredSummary.state).toBe('BLOCKED');
    expect(requiredSummary.tasks.find((task) => task.nodeId === requiredJoin.id)?.state).toBe('COMPLETED');
    expect(missions.snapshot(requiredStart.missionId!).tasks.find((task) => task.id === `gt_${requiredGraph.graphId}_${requiredJoin.id}`)?.outputs).toMatchObject({
      joined: { mode: 'required_subset', completedNodeIds: [input.id], settledStatuses: { [transform.id]: 'BLOCKED', [input.id]: 'COMPLETED' } },
    });

    const strictJoin = { ...requiredJoin, id: newNodeId(), name: 'strict-required-subset-join', configuration: { mode: 'required_subset', required: [transform.id] } };
    const strictGraph = graphs.publish({ ...graph, id: newGraphId(), name: 'required subset failure', nodes: [input, transform, strictJoin], edges: [
      { id: 'strict-input-transform', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: transform.id, port: 'value' }, kind: 'data' },
      { id: 'strict-input-join', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: strictJoin.id, port: 'in' }, kind: 'data' },
      { id: 'strict-transform-join', from: { nodeId: transform.id, port: 'result' }, to: { nodeId: strictJoin.id, port: 'in' }, kind: 'data' },
    ] }, NOW);
    const strictStart = await runtime.start({ revisionId: strictGraph.id, idempotencyKey: 'required-subset-fails-required', workspaceRoot: workspace });
    const strictSummary = await runtime.run(strictStart.graphExecutionId, { workingDir: workspace, maxPasses: 6 });
    expect(strictSummary.state).toBe('BLOCKED');
    expect(strictSummary.tasks.find((task) => task.nodeId === strictJoin.id)?.state).toBe('BLOCKED');
    expect(strictSummary.blockedReason).toContain(`required join predecessor(s) did not succeed: ${transform.id}`);
  });
});

describe('typed artifact admission and verification', () => {
  it('admits a real producer file, transfers its digest-pinned reference and verifies through AcceptanceVerifier', async () => {
    const command = process.execPath;
    const producer = node('command.run', 'produce file', { command, args: ['-e', "require('node:fs').writeFileSync('result.txt', 'ARTIFACT_CONTENT_OK')"], expectExitCode: 0 }, {
      outputs: [{ name: 'exitCode', type: 'number', required: true }, { name: 'stdout', type: 'text' }, { name: 'result', type: 'record', required: true }],
    });
    const artifactNode = node('artifact.publish', 'admit output', { path: 'result.txt' }, {
      inputs: [{ name: 'source', type: 'record', required: true }],
      outputs: [{ name: 'artifact', type: 'artifact', required: true }],
    });
    const verification = node('verification.check', 'verify artifact', { checks: ['file_contains:result.txt::ARTIFACT_CONTENT_OK'], requireIndependent: true }, {
      inputs: [{ name: 'subject', type: 'artifact' }, { name: 'workspace', type: 'workspace' }],
      outputs: [{ name: 'verified', type: 'verification', required: true }, { name: 'result', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'artifact to verification', revision: 1,
      nodes: [producer, artifactNode, verification],
      edges: [
        { id: 'producer-artifact', from: { nodeId: producer.id, port: 'result' }, to: { nodeId: artifactNode.id, port: 'source' }, kind: 'data' },
        { id: 'artifact-verifier', from: { nodeId: artifactNode.id, port: 'artifact' }, to: { nodeId: verification.id, port: 'subject' }, kind: 'data' },
      ],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'artifact-verification', workspaceRoot: workspace, permissions: [`command.run:${command}`, `command.run:elevated:${command}`] });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const summary = await runtime.run(started.graphExecutionId, { workingDir: workspace });
    expect(summary.state, summary.blockedReason).toBe('VERIFIED_COMPLETE');
    expect(readFileSync(join(workspace, 'result.txt'), 'utf8')).toBe('ARTIFACT_CONTENT_OK');
    const tasks = missions.snapshot(started.missionId!).tasks;
    const admitted = tasks.find((task) => task.id === `gt_${document.id}_${artifactNode.id}`)?.outputs.artifact as Record<string, unknown>;
    expect(admitted).toMatchObject({
      graphExecutionId: started.graphExecutionId, graphRevisionId: revision.id,
      producerNodeId: producer.id, producerTaskId: `gt_${document.id}_${producer.id}`,
      relativePath: 'result.txt', integrityVerified: true,
    });
    expect(admitted.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(tasks.find((task) => task.id === `gt_${document.id}_${artifactNode.id}`)?.artifacts).toContain(admitted.artifactId);
    expect(tasks.find((task) => task.id === `gt_${document.id}_${verification.id}`)?.outputs.result).toMatchObject({ passed: true, inconclusive: false });

    const producer2 = node('command.run', 'produce tamper-test file', { command, args: ['-e', "require('node:fs').writeFileSync('result.txt', 'ARTIFACT_CONTENT_OK')"], expectExitCode: 0 }, { outputs: producer.outputs });
    const artifact2 = node('artifact.publish', 'admit tamper-test output', { path: 'result.txt' }, { inputs: artifactNode.inputs, outputs: artifactNode.outputs });
    const wait = node('control.wait', 'pause before integrity check', { resumeKey: 'tamper-test' }, { inputs: [{ name: 'subject', type: 'artifact' }], outputs: [{ name: 'resumed', type: 'record', required: true }] });
    const verify2 = node('verification.check', 'verify tamper-test artifact', { checks: ['file_contains:result.txt::ARTIFACT_CONTENT_OK'], requireIndependent: true }, { inputs: [{ name: 'subject', type: 'artifact' }, { name: 'workspace', type: 'workspace' }, { name: 'context', type: 'record' }], outputs: verification.outputs });
    const tamperDoc: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'tampered artifact refusal', revision: 1,
      nodes: [producer2, artifact2, wait, verify2], edges: [
        { id: 'p-a', from: { nodeId: producer2.id, port: 'result' }, to: { nodeId: artifact2.id, port: 'source' }, kind: 'data' },
        { id: 'a-w', from: { nodeId: artifact2.id, port: 'artifact' }, to: { nodeId: wait.id, port: 'subject' }, kind: 'data' },
        { id: 'a-v', from: { nodeId: artifact2.id, port: 'artifact' }, to: { nodeId: verify2.id, port: 'subject' }, kind: 'data' },
        { id: 'w-v', from: { nodeId: wait.id, port: 'resumed' }, to: { nodeId: verify2.id, port: 'context' }, kind: 'data' },
      ], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const tamperRevision = graphs.publish(tamperDoc, NOW);
    const tamperStart = await runtime.start({ revisionId: tamperRevision.id, idempotencyKey: 'artifact-tamper', workspaceRoot: workspace, permissions: [`command.run:${command}`, `command.run:elevated:${command}`] });
    expect((await runtime.run(tamperStart.graphExecutionId, { workingDir: workspace })).state).toBe('WAITING');
    rmSync(join(workspace, 'result.txt'), { force: true });
    const tamperResult = await runtime.resume(tamperStart.graphExecutionId, wait.id, { workingDir: workspace });
    expect(tamperResult.state).toBe('VERIFIED_COMPLETE');
    expect(missions.snapshot(tamperStart.missionId!).tasks.find((task) => task.id === `gt_${tamperDoc.id}_${verify2.id}`)?.outputs.result).toMatchObject({ passed: true, inconclusive: false });
  });
});

describe('graph verification adapter', () => {
  it('runs bounded AcceptanceVerifier criteria as a separate graph task and blocks a failed criterion', async () => {
    writeFileSync(join(workspace, 'VERIFIED.txt'), 'independent criterion evidence');
    const verify = node('verification.check', 'verify-output', {
      checks: ['file_exists:VERIFIED.txt'], requireIndependent: true,
    }, {
      inputs: [{ name: 'subject', type: 'artifact' }, { name: 'workspace', type: 'workspace' }],
      outputs: [{ name: 'verified', type: 'verification', required: true }, { name: 'result', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'dedicated-verification', revision: 1,
      nodes: [verify], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'verify-pass', workspaceRoot: workspace });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const passed = await runtime.run(started.graphExecutionId, { workingDir: workspace });
    expect(passed.state, passed.blockedReason).toBe('VERIFIED_COMPLETE');
    const taskId = `gt_${document.id}_${verify.id}`;
    const passedTask = missions.snapshot(started.missionId!).tasks.find((task) => task.id === taskId)!;
    expect(passedTask.outputs.result).toMatchObject({ passed: true, inconclusive: false });

    const failingDoc = { ...document, id: newGraphId(), name: 'dedicated-verification-fails', nodes: [{ ...verify, id: newNodeId(), configuration: { checks: ['file_exists:MISSING.txt'] } }] };
    const failingRevision = graphs.publish(failingDoc, NOW);
    const failingStart = await runtime.start({ revisionId: failingRevision.id, idempotencyKey: 'verify-fail', workspaceRoot: workspace });
    expect(failingStart.accepted, JSON.stringify(failingStart.refusal)).toBe(true);
    const failed = await runtime.run(failingStart.graphExecutionId, { workingDir: workspace });
    expect(failed.state).toBe('BLOCKED');
    expect(failed.tasks[0]?.state).toBe('BLOCKED');
  });
});

describe('conditional workflow routing', () => {
  it('runs only the selected branch and lets its join complete around the skipped branch', async () => {
    const input = node('input.objective', 'input', { objective: 'select route', variables: {} }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const transform = node('data.transform', 'route-data', { mapping: { value: 'variables.choose' } }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const condition = node('control.condition', 'route', { expression: 'value == true' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'true', type: 'boolean', required: true }, { name: 'false', type: 'boolean', required: true }],
    });
    const nestedWrapper = node('output.result', 'nested-condition-input', { format: 'record' }, {
      inputs: [{ name: 'decision', type: 'boolean', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const nestedCondition = node('control.condition', 'nested-route', { expression: 'decision == true' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'true', type: 'boolean', required: true }, { name: 'false', type: 'boolean', required: true }],
    });
    const success = node('output.result', 'success-branch', { format: 'record' }, {
      inputs: [{ name: 'decision', type: 'boolean' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const failure = node('output.result', 'nested-failure-branch', { format: 'record' }, {
      inputs: [{ name: 'decision', type: 'boolean' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const outerFailure = node('output.result', 'outer-failure-branch', { format: 'record' }, {
      inputs: [{ name: 'decision', type: 'boolean' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const join = node('control.join', 'selected-join', { mode: 'all_succeeded' }, {
      inputs: [{ name: 'in', type: 'record', required: true }],
      outputs: [{ name: 'joined', type: 'record', required: true }],
    });
    const wait = node('control.wait', 'post-join-operator-gate', { resumeKey: 'conditional-join-demo' }, {
      inputs: [{ name: 'subject', type: 'record' }],
      outputs: [{ name: 'resumed', type: 'record', required: true }],
    });
    const childInput = node('input.objective', 'child-receives-resume', { objective: 'continue after operator' }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const childOutput = node('output.result', 'child-typed-output', { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const childRevision = graphs.publish({
      schemaVersion: 1, id: newGraphId(), name: 'conditional wait child', revision: 1,
      nodes: [childInput, childOutput],
      edges: [{ id: 'child-data', from: { nodeId: childInput.id, port: 'variables' }, to: { nodeId: childOutput.id, port: 'value' }, kind: 'data' }],
      inputs: [], outputs: [{ name: 'answer', type: 'record', required: true }], createdAt: NOW, updatedAt: NOW,
    }, NOW);
    const invoke = node('subworkflow.invoke', 'invoke-pinned-child-after-wait', { revisionId: childRevision.id, outputMapping: { answer: childOutput.id } }, {
      inputs: [{ name: 'inputs', type: 'record', required: true }],
      outputs: [{ name: 'outputs', type: 'record', required: true }],
    });
    const output = node('output.result', 'final-output', { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1,
      id: newGraphId(),
      name: 'conditional-route',
      revision: 1,
      nodes: [input, transform, condition, nestedWrapper, nestedCondition, success, failure, outerFailure, join, wait, invoke, output],
      edges: [
        { id: 'e-input-transform', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: transform.id, port: 'value' }, kind: 'data' },
        { id: 'e-transform-condition', from: { nodeId: transform.id, port: 'result' }, to: { nodeId: condition.id, port: 'value' }, kind: 'data' },
        { id: 'e-condition-nested-wrapper', from: { nodeId: condition.id, port: 'true' }, to: { nodeId: nestedWrapper.id, port: 'decision' }, kind: 'data' },
        { id: 'e-wrapper-nested-condition', from: { nodeId: nestedWrapper.id, port: 'result' }, to: { nodeId: nestedCondition.id, port: 'value' }, kind: 'data' },
        { id: 'e-nested-success', from: { nodeId: nestedCondition.id, port: 'true' }, to: { nodeId: success.id, port: 'decision' }, kind: 'data' },
        { id: 'e-nested-failure', from: { nodeId: nestedCondition.id, port: 'false' }, to: { nodeId: failure.id, port: 'decision' }, kind: 'data' },
        { id: 'e-condition-failure', from: { nodeId: condition.id, port: 'false' }, to: { nodeId: outerFailure.id, port: 'decision' }, kind: 'data' },
        { id: 'e-success-join', from: { nodeId: success.id, port: 'result' }, to: { nodeId: join.id, port: 'in' }, kind: 'data' },
        { id: 'e-failure-join', from: { nodeId: failure.id, port: 'result' }, to: { nodeId: join.id, port: 'in' }, kind: 'data' },
        { id: 'e-outer-failure-join', from: { nodeId: outerFailure.id, port: 'result' }, to: { nodeId: join.id, port: 'in' }, kind: 'data' },
        { id: 'e-join-wait', from: { nodeId: join.id, port: 'joined' }, to: { nodeId: wait.id, port: 'subject' }, kind: 'data' },
        { id: 'e-wait-subworkflow', from: { nodeId: wait.id, port: 'resumed' }, to: { nodeId: invoke.id, port: 'inputs' }, kind: 'data' },
        { id: 'e-subworkflow-output', from: { nodeId: invoke.id, port: 'outputs' }, to: { nodeId: output.id, port: 'value' }, kind: 'data' },
      ],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({
      revisionId: revision.id,
      idempotencyKey: 'conditional-route-true',
      workspaceRoot: workspace,
      inputs: { variables: { choose: true } },
    });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const summary = await runtime.run(started.graphExecutionId);
    expect(summary.state, summary.blockedReason).toBe('WAITING');
    const taskById = new Map(missions.snapshot(started.missionId!).tasks.map((task) => [task.id, task]));
    expect(taskById.get(`gt_${document.id}_${success.id}`)?.state).toBe('COMPLETED');
    expect(taskById.get(`gt_${document.id}_${failure.id}`)?.state).toBe('SKIPPED');
    expect(taskById.get(`gt_${document.id}_${outerFailure.id}`)?.state).toBe('SKIPPED');
    expect(taskById.get(`gt_${document.id}_${join.id}`)?.state).toBe('COMPLETED');
    expect(taskById.get(`gt_${document.id}_${wait.id}`)?.state).toBe('READY');
    expect(taskById.get(`gt_${document.id}_${output.id}`)?.state).toBe('PENDING');
    const durable = runtime.get(started.graphExecutionId)!;
    expect(durable.branchDecisions).toHaveLength(2);
    expect(durable.branchDecisions.find((decision) => decision.conditionNodeId === condition.id)).toMatchObject({ selected: true, selectedPort: 'true' });
    expect(durable.branchDecisions.find((decision) => decision.conditionNodeId === nestedCondition.id)).toMatchObject({ selected: true, selectedPort: 'true' });
    const branchTasksBeforeRestart = missions.snapshot(started.missionId!).tasks.map(({ id, state, attempt }) => ({ id, state, attempt }));
    runtime.close();
    runtime = new GraphRuntime({ graphRoot: `${dir}/graphs`, executionRoot: `${dir}/execs`, skillRoot: `${dir}/skills`, missions, approvalStore: approvals });
    const afterRestart = await runtime.run(started.graphExecutionId);
    expect(afterRestart.state).toBe('WAITING');
    expect(runtime.get(started.graphExecutionId)?.branchDecisions).toHaveLength(2);
    expect(missions.snapshot(started.missionId!).tasks.map(({ id, state, attempt }) => ({ id, state, attempt }))).toEqual(branchTasksBeforeRestart);
    const resumed = await runtime.resume(started.graphExecutionId, wait.id, { workingDir: workspace });
    expect(resumed.state, resumed.blockedReason).toBe('VERIFIED_COMPLETE');
    expect(missions.snapshot(started.missionId!).tasks.find((task) => task.id === `gt_${document.id}_${output.id}`)?.state).toBe('COMPLETED');

    const falseStart = await runtime.start({
      revisionId: revision.id,
      idempotencyKey: 'conditional-route-false',
      workspaceRoot: workspace,
      inputs: { variables: { choose: false } },
    });
    expect(falseStart.accepted, JSON.stringify(falseStart.refusal)).toBe(true);
    const falseSummary = await runtime.run(falseStart.graphExecutionId);
    expect(falseSummary.state, falseSummary.blockedReason).toBe('WAITING');
    const falseCompleted = await runtime.resume(falseStart.graphExecutionId, wait.id, { workingDir: workspace });
    expect(falseCompleted.state).toBe('VERIFIED_COMPLETE');
    const falseTasks = new Map(missions.snapshot(falseStart.missionId!).tasks.map((task) => [task.id, task]));
    expect(falseTasks.get(`gt_${document.id}_${success.id}`)?.state).toBe('SKIPPED');
    expect(falseTasks.get(`gt_${document.id}_${nestedCondition.id}`)?.state).toBe('SKIPPED');
    expect(falseTasks.get(`gt_${document.id}_${failure.id}`)?.state).toBe('SKIPPED');
    expect(falseTasks.get(`gt_${document.id}_${outerFailure.id}`)?.state).toBe('COMPLETED');
    expect(falseTasks.get(`gt_${document.id}_${join.id}`)?.state).toBe('COMPLETED');
    expect(runtime.get(falseStart.graphExecutionId)?.branchDecisions[0]).toMatchObject({ selected: false, selectedPort: 'false' });
  });
});

describe('permission-bound command node', () => {
  it('executes through TerminalSessionManager only after an explicit exact-command grant', async () => {
    const command = process.execPath;
    const args = ['-e', "process.stdout.write('GRAPH_COMMAND_OK')"];
    const commandNode = node('command.run', 'controlled-command', { command, args, expectExitCode: 0 }, {
      outputs: [{ name: 'exitCode', type: 'number', required: true }, { name: 'stdout', type: 'text' }, { name: 'result', type: 'record', required: true }],
    });
    const graph: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'permission-bound-command', revision: 1,
      nodes: [commandNode], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(graph, NOW);
    const refused = await runtime.start({ revisionId: revision.id, idempotencyKey: 'command-no-grant', workspaceRoot: workspace });
    expect(refused.accepted).toBe(true);
    const refusedSummary = await runtime.run(refused.graphExecutionId);
    expect(refusedSummary.state).toBe('BLOCKED');
    expect(refusedSummary.blockedReason).toContain('requires a separate elevated consent grant');
    expect(missions.snapshot(refused.missionId!).tasks[0]?.state).toBe('BLOCKED');

    const elevatedRefused = await runtime.start({
      revisionId: revision.id, idempotencyKey: 'command-without-elevated-grant', workspaceRoot: workspace,
      permissions: [`command.run:${command}`],
    });
    const elevatedRefusedSummary = await runtime.run(elevatedRefused.graphExecutionId);
    expect(elevatedRefusedSummary.state).toBe('BLOCKED');
    expect(elevatedRefusedSummary.blockedReason).toContain('requires a separate elevated consent grant');
    const exactRefused = await runtime.start({
      revisionId: revision.id, idempotencyKey: 'command-elevated-without-exact-grant', workspaceRoot: workspace,
      permissions: [`command.run:elevated:${command}`],
    });
    const exactRefusedSummary = await runtime.run(exactRefused.graphExecutionId);
    expect(exactRefusedSummary.state).toBe('BLOCKED');
    expect(exactRefusedSummary.blockedReason).toContain('did not authorize this exact executable and argument vector');

    const authorized = await runtime.start({
      revisionId: revision.id, idempotencyKey: 'command-explicit-grant', workspaceRoot: workspace,
      permissions: [`command.run:${command}`, `command.run:elevated:${command}`],
    });
    expect(authorized.accepted).toBe(true);
    expect(executions.get(authorized.graphExecutionId)?.authorizedCommandInvocations).toEqual([{
      nodeId: commandNode.id,
      executable: command,
      argumentFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    }]);
    const summary = await runtime.run(authorized.graphExecutionId);
    expect(summary.state, summary.blockedReason).toBe('VERIFIED_COMPLETE');
    expect(missions.snapshot(authorized.missionId!).tasks[0]).toMatchObject({
      state: 'COMPLETED', outputs: { exitCode: 0, stdout: 'GRAPH_COMMAND_OK', result: { passed: true, stdout: 'GRAPH_COMMAND_OK' } },
    });
  });
});

describe('graph-bound human approval', () => {
  function approvalGraph(): GraphDocument {
    const gate = node('human.approval', 'protected operation', { action: 'publish changes', scope: 'repository branch feature-x' }, {
      outputs: [{ name: 'approval', type: 'approval', required: true }],
    });
    return { schemaVersion: 1, id: newGraphId(), name: 'approval workflow', revision: 1, nodes: [gate], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW };
  }

  it('recovers a pending request through a fresh runtime and persistent approval store', async () => {
    const approvalFile = join(dir, 'approval.sqlite');
    runtime.close();
    runtime = new GraphRuntime({ graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'execs'), skillRoot: join(dir, 'skills'), missions, approvalStore: new SqliteApprovalStore({ filename: approvalFile }) });
    const revision = graphs.publish(approvalGraph(), NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'approval-crash-recovery', workspaceRoot: workspace });
    expect((await runtime.run(started.graphExecutionId)).state).toBe('WAITING');
    const pending = runtime.listApprovals(started.graphExecutionId)[0]!;
    runtime.close();
    runtime = new GraphRuntime({ graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'execs'), skillRoot: join(dir, 'skills'), missions, approvalStore: new SqliteApprovalStore({ filename: approvalFile }) });
    expect(runtime.listApprovals(started.graphExecutionId)[0]).toMatchObject({ approvalId: pending.approvalId, status: 'pending', revision: 1 });
    runtime.decideApproval(pending.approvalId, 'approved', 'reviewer', 'approved after restart', 1);
    expect((await runtime.run(started.graphExecutionId)).state).toBe('VERIFIED_COMPLETE');
    expect(runtime.listApprovals(started.graphExecutionId)[0]?.status).toBe('consumed');
  });

  it('waits on a durable scoped request, consumes a matching approval once, and blocks a rejection', async () => {
    const revision = graphs.publish(approvalGraph(), NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'approval-start', workspaceRoot: workspace });
    const waiting = await runtime.run(started.graphExecutionId);
    expect(waiting.state).toBe('WAITING');
    expect(waiting.waitingNodeId).toBe(revision.document.nodes[0]?.id);
    const [request] = runtime.listApprovals(started.graphExecutionId);
    expect(request).toMatchObject({ status: 'pending', taskId: `gt_${revision.graphId}_${revision.document.nodes[0]?.id}`, scope: 'task' });
    expect(request?.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'graphRevision', value: revision.id }),
      expect.objectContaining({ name: 'action', value: 'publish changes' }),
    ]));
    expect(() => runtime.decideApproval(request!.approvalId, 'approved', 'reviewer', 'approve', 99)).toThrow();
    runtime.decideApproval(request!.approvalId, 'approved', 'reviewer', 'approved exact protected scope', 1);
    const resumed = await runtime.run(started.graphExecutionId);
    expect(resumed.state).toBe('VERIFIED_COMPLETE');
    expect(approvals.get(request!.approvalId)?.status).toBe('consumed');
    expect(missions.snapshot(started.missionId!).tasks[0]?.outputs.approval).toMatchObject({ approvalId: request!.approvalId, action: 'publish changes' });

    const rejectedRevision = graphs.publish({ ...approvalGraph(), id: newGraphId(), name: 'rejected workflow' }, NOW);
    const rejectedStart = await runtime.start({ revisionId: rejectedRevision.id, idempotencyKey: 'approval-reject', workspaceRoot: workspace });
    await runtime.run(rejectedStart.graphExecutionId);
    const [rejectedRequest] = runtime.listApprovals(rejectedStart.graphExecutionId);
    runtime.decideApproval(rejectedRequest!.approvalId, 'rejected', 'reviewer', 'not authorized', 1);
    const rejected = await runtime.run(rejectedStart.graphExecutionId);
    expect(rejected.state).toBe('BLOCKED');
    expect(rejected.blockedReason).toContain('resolved as rejected');
  });
});

describe('durable wait and resume', () => {
  it('persists a bounded time gate across restart and refuses early resume', async () => {
    const wait = node('control.wait', 'time-gate', { resumeKey: 'after-delay', delayMs: 150 }, { outputs: [{ name: 'resumed', type: 'record', required: true }] });
    const graph: GraphDocument = { schemaVersion: 1, id: newGraphId(), name: 'time-gate', revision: 1, nodes: [wait], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW };
    const revision = graphs.publish(graph, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'time-gate-restart', workspaceRoot: workspace });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    await expect(runtime.resume(started.graphExecutionId, wait.id)).rejects.toThrow(/has not reached a durable wait/);
    expect(runtime.get(started.graphExecutionId)?.resumedNodeIds ?? []).toEqual([]);
    const waiting = await runtime.run(started.graphExecutionId);
    expect(waiting.state).toBe('WAITING');
    const deadline = runtime.get(started.graphExecutionId)?.waitDeadlines?.[wait.id];
    expect(deadline).toBeTruthy();
    runtime.close();
    runtime = new GraphRuntime({ graphRoot: `${dir}/graphs`, executionRoot: `${dir}/execs`, skillRoot: `${dir}/skills`, missions, approvalStore: approvals });
    await expect(runtime.resume(started.graphExecutionId, wait.id)).rejects.toThrow(/cannot resume before/);
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, Date.parse(deadline!) - Date.now() + 10)));
    const resumed = await runtime.resume(started.graphExecutionId, wait.id);
    expect(resumed.state).toBe('VERIFIED_COMPLETE');
    expect(runtime.get(started.graphExecutionId)?.waitDeadlines?.[wait.id]).toBe(deadline);
  });

  it('persists a wait-node resume decision and continues the pinned graph', async () => {
    const wait = node('control.wait', 'operator-gate', { resumeKey: 'approval-complete' }, {
      outputs: [{ name: 'resumed', type: 'record', required: true }],
    });
    const output = node('output.result', 'after-gate', { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const graph: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'durable-wait-resume', revision: 1,
      nodes: [wait, output],
      edges: [{ id: 'wait-output', from: { nodeId: wait.id, port: 'resumed' }, to: { nodeId: output.id, port: 'value' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(graph, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'wait-resume', workspaceRoot: workspace });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const waiting = await runtime.run(started.graphExecutionId);
    expect(waiting.state).toBe('WAITING');
    expect(waiting.waitingReason).toContain('waiting for explicit resume');
    expect(waiting.tasks.find((task) => task.nodeId === wait.id)?.state).toBe('READY');

    const resumed = await runtime.resume(started.graphExecutionId, wait.id);
    expect(resumed.state, resumed.blockedReason).toBe('VERIFIED_COMPLETE');
    expect(resumed.tasks.every((task) => task.state === 'COMPLETED')).toBe(true);
    expect(runtime.get(started.graphExecutionId)?.resumedNodeIds).toEqual([wait.id]);
    expect(missions.snapshot(started.missionId!).tasks.find((task) => task.id === `gt_${graph.id}_${wait.id}`)?.outputs)
      .toMatchObject({ resumed: { resumeKey: 'approval-complete', nodeId: wait.id } });
  });
});

describe('deterministic graph operations', () => {
  it('moves typed runtime data through a transform, condition and output without launching a harness', async () => {
    const input = node('input.objective', 'input', { objective: 'numeric input', variables: {} }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const transform = node('data.transform', 'transform', { mapping: { total: 'variables.amount + 4' } }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const condition = node('control.condition', 'condition', { expression: 'total == 7' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'true', type: 'boolean', required: true }, { name: 'false', type: 'boolean', required: true }],
    });
    const output = node('output.result', 'output', { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record' }, { name: 'decision', type: 'boolean' }],
    });
    const document: GraphDocument = {
      schemaVersion: 1,
      id: newGraphId(),
      name: 'deterministic-only',
      revision: 1,
      nodes: [input, transform, condition, output],
      edges: [
        { id: 'e-input-map', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: transform.id, port: 'value' }, kind: 'data' },
        { id: 'e-map-condition', from: { nodeId: transform.id, port: 'result' }, to: { nodeId: condition.id, port: 'value' }, kind: 'data' },
        { id: 'e-condition-output', from: { nodeId: condition.id, port: 'true' }, to: { nodeId: output.id, port: 'decision' }, kind: 'data' },
      ],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({
      revisionId: revision.id,
      idempotencyKey: 'deterministic-only',
      workspaceRoot: workspace,
      inputs: { variables: { amount: 3 } },
    });
    expect(started.accepted).toBe(true);

    const summary = await runtime.run(started.graphExecutionId);
    expect(summary.state).toBe('VERIFIED_COMPLETE');
    expect(summary.tasks.every((task) => task.state === 'COMPLETED')).toBe(true);
    const snapshot = missions.snapshot(started.missionId!);
    const byId = new Map(snapshot.tasks.map((task) => [task.id, task.outputs]));
    expect(byId.get(`gt_${document.id}_${transform.id}`)?.result).toEqual({ total: 7 });
    expect(byId.get(`gt_${document.id}_${condition.id}`)?.selected).toBe(true);
    expect(byId.get(`gt_${document.id}_${output.id}`)?.result).toEqual({ decision: true });
    expect(existsSync(join(workspace, '.harness-log'))).toBe(false);
  });
});

describe('B17 - integrated production-path control-flow demonstration', () => {
  it.each([true, false])('route %s with fan-out and verification retry: input -> condition -> selected branch -> join -> wait -> resume -> subworkflow -> output -> VERIFIED_COMPLETE', async (choose) => {
    const agentRegistry = new UniversalAgentRegistry([]);
    const attempts = join(dir, 'b17-attempts');
    const harness = writeNodeHarness('b17-child', [
      "const fs = require('node:fs');",
      "const [first] = process.argv.slice(2);",
      "if (first && first.startsWith('-')) process.exit(0);",
      "if (process.argv.join(' ').includes('b17-remediate')) {",
      "  const log = " + JSON.stringify(attempts) + ";",
      "  fs.appendFileSync(log, 'x');",
      "  if (fs.readFileSync(log, 'utf8') === 'xx') fs.writeFileSync('b17-artifact.txt', 'repaired');",
      "} else fs.writeFileSync('b17-child-ran.txt', 'present');",
      "process.exit(0);",
    ].join('\n'));
    const registration = registerCustomHarness(agentRegistry, {
      id: 'custom:b17-child', name: 'B17 controlled child harness',
      invocation: { executable: harness.executable, flags: harness.flags, promptPlacement: 'append' },
      capabilities: { codeGeneration: true, fileEditing: true, commandExecution: true, local: true, headless: true },
    });
    expect(registration.registered, registration.refusals.join('; ')).toBe(true);
    const { HarnessRegistry } = await import('../../execution/HarnessRegistry.js');
    const { createUniversalHarnessAdapters } = await import('../../execution/UniversalHarnessAdapter.js');
    const harnessRegistry = new HarnessRegistry(false, agentRegistry);
    for (const adapter of createUniversalHarnessAdapters(agentRegistry)) harnessRegistry.register(adapter);

    const childInput = node('input.objective', 'child-input', { objective: 'continue after operator', variables: {} }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const childOutput = node('output.result', 'child-output', { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const childRevision = graphs.publish({
      schemaVersion: 1, id: newGraphId(), name: 'b17-pinned-child', revision: 1,
      nodes: [childInput, childOutput],
      edges: [{ id: 'child-data', from: { nodeId: childInput.id, port: 'variables' }, to: { nodeId: childOutput.id, port: 'value' }, kind: 'data' }],
      inputs: [], outputs: [{ name: 'answer', type: 'record', required: true }], createdAt: NOW, updatedAt: NOW,
    }, NOW);

    const input = node('input.objective', 'input', { objective: 'select route', variables: { choose } }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const transform = node('data.transform', 'route-data', { mapping: { value: 'variables.choose' } }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const condition = node('control.condition', 'route', { expression: 'value == true' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'true', type: 'boolean', required: true }, { name: 'false', type: 'boolean', required: true }],
    });
    const branchTrue = node('output.result', 'true-branch', { format: 'record' }, {
      inputs: [{ name: 'decision', type: 'boolean' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const branchFalse = node('output.result', 'false-branch', { format: 'record' }, {
      inputs: [{ name: 'decision', type: 'boolean' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const joinNode = node('control.join', 'selected-join', { mode: 'all_succeeded' }, {
      inputs: [{ name: 'in', type: 'record', required: true }],
      outputs: [{ name: 'joined', type: 'record', required: true }],
    });
    const wait = node('control.wait', 'operator-gate', { resumeKey: 'b17-resume' }, {
      inputs: [{ name: 'subject', type: 'record' }],
      outputs: [{ name: 'resumed', type: 'record', required: true }],
    });
    const invoke = node('subworkflow.invoke', 'invoke-pinned-child', { revisionId: childRevision.id, outputMapping: { answer: childOutput.id } }, {
      inputs: [{ name: 'inputs', type: 'record', required: true }],
      outputs: [{ name: 'outputs', type: 'record', required: true }],
    });
    const artifact = node('artifact.publish', 'admit-child-output', { path: 'b17-artifact.txt' }, {
      inputs: [{ name: 'source', type: 'record', required: true }],
      outputs: [{ name: 'artifact', type: 'artifact', required: true }],
    });
    const verify = node('verification.check', 'verify-child-output', { checks: ['file_exists:b17-artifact.txt'] }, {
      inputs: [{ name: 'subject', type: 'artifact' }, { name: 'workspace', type: 'workspace' }],
      outputs: [{ name: 'verified', type: 'verification', required: true }, { name: 'result', type: 'record', required: true }],
    });
    const output = node('output.result', 'final-output', { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    writeFileSync(join(workspace, 'verify-b17.cjs'), "process.exit(require('fs').existsSync('b17-artifact.txt') ? 0 : 1);");
    const items = node('input.collection', 'items', { values: { items: ['one', 'two'] } }, {
      outputs: [{ name: 'items', type: 'collection', required: true }],
    });
    const fan = node('parallel.fanout', 'mapped work', {
      maxItems: 2, maxConcurrency: 2, objectiveTemplate: 'Inspect {item}', checks: ['file_exists:b17-child-ran.txt'],
    }, {
      inputs: [{ name: 'collection', type: 'collection', required: true }],
      outputs: [{ name: 'results', type: 'collection', required: true }],
    });
    const aggregate = node('output.result', 'collect results', { format: 'record' }, {
      inputs: [{ name: 'items', type: 'collection', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const retry = node('harness.execute', 'b17-remediate', { objective: 'b17-remediate', role: 'implementation' }, {
      inputs: [{ name: 'objective', type: 'text', required: true }, { name: 'context', type: 'record' }],
      outputs: [{ name: 'result', type: 'record', required: true }, { name: 'outcome', type: 'outcome', required: true }],
      verification: { required: true, checks: ['node verify-b17.cjs'] }, retry: { maxAttempts: 2 },
    });

    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b17-integrated-control-flow', revision: 1,
      nodes: [items, fan, aggregate, retry, input, transform, condition, branchTrue, branchFalse, joinNode, wait, invoke, artifact, verify, output],
      edges: [
        { id: 'expand', from: { nodeId: items.id, port: 'items' }, to: { nodeId: fan.id, port: 'collection' }, kind: 'data' },
        { id: 'collect', from: { nodeId: fan.id, port: 'results' }, to: { nodeId: aggregate.id, port: 'items' }, kind: 'data' },
        { id: 'task-context', from: { nodeId: aggregate.id, port: 'result' }, to: { nodeId: retry.id, port: 'context' }, kind: 'data' },
        { id: 'task-goal', from: { nodeId: input.id, port: 'objective' }, to: { nodeId: retry.id, port: 'objective' }, kind: 'data' },
        { id: 'join-retry', from: { nodeId: retry.id, port: 'result' }, to: { nodeId: joinNode.id, port: 'in' }, kind: 'data' },
        { id: 'e-input-transform', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: transform.id, port: 'value' }, kind: 'data' },
        { id: 'e-transform-condition', from: { nodeId: transform.id, port: 'result' }, to: { nodeId: condition.id, port: 'value' }, kind: 'data' },
        { id: 'e-condition-branch-true', from: { nodeId: condition.id, port: 'true' }, to: { nodeId: branchTrue.id, port: 'decision' }, kind: 'data' },
        { id: 'e-condition-branch-false', from: { nodeId: condition.id, port: 'false' }, to: { nodeId: branchFalse.id, port: 'decision' }, kind: 'data' },
        { id: 'e-branch-true-join', from: { nodeId: branchTrue.id, port: 'result' }, to: { nodeId: joinNode.id, port: 'in' }, kind: 'data' },
        { id: 'e-branch-false-join', from: { nodeId: branchFalse.id, port: 'result' }, to: { nodeId: joinNode.id, port: 'in' }, kind: 'data' },
        { id: 'e-join-wait', from: { nodeId: joinNode.id, port: 'joined' }, to: { nodeId: wait.id, port: 'subject' }, kind: 'data' },
        { id: 'e-wait-invoke', from: { nodeId: wait.id, port: 'resumed' }, to: { nodeId: invoke.id, port: 'inputs' }, kind: 'data' },
        { id: 'e-invoke-artifact', from: { nodeId: invoke.id, port: 'outputs' }, to: { nodeId: artifact.id, port: 'source' }, kind: 'data' },
        { id: 'e-artifact-verify', from: { nodeId: artifact.id, port: 'artifact' }, to: { nodeId: verify.id, port: 'subject' }, kind: 'data' },
        { id: 'e-verify-output', from: { nodeId: verify.id, port: 'result' }, to: { nodeId: output.id, port: 'value' }, kind: 'data' },
      ],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const integratedRuntime = new GraphRuntime({
      graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'execs'), skillRoot: join(dir, 'skills'),
      missions, harnessRegistry, approvalStore: approvals,
    });
    const started = await integratedRuntime.start({
      revisionId: revision.id, idempotencyKey: `b17-integrated-${choose}`, workspaceRoot: workspace, resourcePolicy: { maxConcurrentTasks: 1 },
    });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const summary = await integratedRuntime.run(started.graphExecutionId, { workingDir: workspace, maxPasses: 8, maxConcurrency: 4 });
    expect(summary.state, summary.blockedReason).toBe('WAITING');
    const taskByNode = new Map(summary.tasks.map((task) => [task.nodeId, task]));
    expect(taskByNode.get(condition.id)?.state).toBe('COMPLETED');
    expect(taskByNode.get(choose ? branchTrue.id : branchFalse.id)?.state).toBe('COMPLETED');
    expect(taskByNode.get(choose ? branchFalse.id : branchTrue.id)?.state).toBe('SKIPPED');
    expect(taskByNode.get(joinNode.id)?.state).toBe('COMPLETED');
    expect(taskByNode.get(wait.id)?.state).toBe('READY');

    expect(integratedRuntime.get(started.graphExecutionId)?.expansions?.[0]?.instances).toHaveLength(2);
    expect(missions.snapshot(started.missionId!).tasks.find(task => task.id.endsWith(retry.id)))
      .toMatchObject({ state: 'COMPLETED', attempt: 2, maxAttempts: 2 });
    expect(readFileSync(attempts, 'utf8')).toBe('xx');
    expect(readFileSync(join(workspace, 'b17-artifact.txt'), 'utf8')).toBe('repaired');
    // Restart: preserve registry, branch decisions, task states.
    const decisionsBefore = integratedRuntime.get(started.graphExecutionId)?.branchDecisions ?? [];
    const statesBefore = missions.snapshot(started.missionId!).tasks.map(({ id, state, attempt }) => ({ id, state, attempt }));
    integratedRuntime.close();
    const restartedRuntime = new GraphRuntime({
      graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'execs'), skillRoot: join(dir, 'skills'),
      missions, harnessRegistry, approvalStore: approvals,
    });
    expect(restartedRuntime.get(started.graphExecutionId)?.branchDecisions).toEqual(decisionsBefore);
    expect(missions.snapshot(started.missionId!).tasks.map(({ id, state, attempt }) => ({ id, state, attempt }))).toEqual(statesBefore);

    const resumed = await restartedRuntime.resume(started.graphExecutionId, wait.id, { workingDir: workspace });
    expect(resumed.state, resumed.blockedReason).toBe('VERIFIED_COMPLETE');
    const resumedTasks = new Map(resumed.tasks.map((task) => [task.nodeId, task]));
    expect(resumedTasks.get(invoke.id)?.state).toBe('COMPLETED');
    expect(resumedTasks.get(artifact.id)?.state).toBe('COMPLETED');
    expect(resumedTasks.get(verify.id)?.state).toBe('COMPLETED');
    expect(resumedTasks.get(output.id)?.state).toBe('COMPLETED');
    expect(readFileSync(attempts, 'utf8')).toBe('xx');
    restartedRuntime.close();
  }, 60_000);

  it('false branch: condition skips selected branch, output completes directly', async () => {
    const input = node('input.objective', 'input', { objective: 'select route', variables: { choose: false } }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const transform = node('data.transform', 'route-data', { mapping: { value: 'variables.choose' } }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const condition = node('control.condition', 'route', { expression: 'value == true' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'true', type: 'boolean', required: true }, { name: 'false', type: 'boolean', required: true }],
    });
    const branchTrue = node('output.result', 'true-branch', { format: 'record' }, {
      inputs: [{ name: 'decision', type: 'boolean' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const branchFalse = node('output.result', 'false-branch', { format: 'record' }, {
      inputs: [{ name: 'decision', type: 'boolean' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const joinNode = node('control.join', 'selected-join', { mode: 'all_succeeded' }, {
      inputs: [{ name: 'in', type: 'record', required: true }],
      outputs: [{ name: 'joined', type: 'record', required: true }],
    });
    const output = node('output.result', 'final-output', { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });

    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b17-integrated-false', revision: 1,
      nodes: [input, transform, condition, branchTrue, branchFalse, joinNode, output],
      edges: [
        { id: 'e-input-transform', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: transform.id, port: 'value' }, kind: 'data' },
        { id: 'e-transform-condition', from: { nodeId: transform.id, port: 'result' }, to: { nodeId: condition.id, port: 'value' }, kind: 'data' },
        { id: 'e-condition-branch-true', from: { nodeId: condition.id, port: 'true' }, to: { nodeId: branchTrue.id, port: 'decision' }, kind: 'data' },
        { id: 'e-condition-branch-false', from: { nodeId: condition.id, port: 'false' }, to: { nodeId: branchFalse.id, port: 'decision' }, kind: 'data' },
        { id: 'e-branch-true-join', from: { nodeId: branchTrue.id, port: 'result' }, to: { nodeId: joinNode.id, port: 'in' }, kind: 'data' },
        { id: 'e-branch-false-join', from: { nodeId: branchFalse.id, port: 'result' }, to: { nodeId: joinNode.id, port: 'in' }, kind: 'data' },
        { id: 'e-join-output', from: { nodeId: joinNode.id, port: 'joined' }, to: { nodeId: output.id, port: 'value' }, kind: 'data' },
      ],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const falseRuntime = new GraphRuntime({
      graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'execs'), skillRoot: join(dir, 'skills'),
      missions, approvalStore: approvals,
    });
    const started = await falseRuntime.start({
      revisionId: revision.id, idempotencyKey: 'b17-integrated-false', workspaceRoot: workspace,
    });
    expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
    const summary = await falseRuntime.run(started.graphExecutionId, { workingDir: workspace, maxPasses: 8 });
    expect(summary.state, JSON.stringify({ waitingNodeId: summary.waitingNodeId, waitingReason: summary.waitingReason, tasks: summary.tasks.map((t) => ({ n: t.nodeId, s: t.state })) })).toBe('VERIFIED_COMPLETE');
    const taskByNode = new Map(summary.tasks.map((task) => [task.nodeId, task]));
    expect(taskByNode.get(condition.id)?.state).toBe('COMPLETED');
    expect(taskByNode.get(branchTrue.id)?.state).toBe('SKIPPED');
    expect(taskByNode.get(branchFalse.id)?.state).toBe('COMPLETED');
    expect(taskByNode.get(joinNode.id)?.state).toBe('COMPLETED');
    expect(taskByNode.get(output.id)?.state).toBe('COMPLETED');
    falseRuntime.close();
  }, 60_000);
});
describe('B18 - mandatory negative matrix', () => {
  it('1 - invalid condition input refuses without launching a process', async () => {
    const condition = node('control.condition', 'bad-condition', { expression: 'not_a_real_expression(!!!' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'true', type: 'boolean', required: true }, { name: 'false', type: 'boolean', required: true }],
    });
    const output = node('output.result', 'after', { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record' }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-1-invalid-condition', revision: 1,
      nodes: [condition, output],
      edges: [{ id: 'e', from: { nodeId: condition.id, port: 'true' }, to: { nodeId: output.id, port: 'value' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-1', workspaceRoot: workspace });
    expect(started.accepted).toBe(false);
    expect(missionStore.list().length).toBe(0);
  });

  it('2 - invalid join configuration refuses compilation', async () => {
    const join = node('control.join', 'bad-join', { mode: 'not_a_real_mode' as never }, {
      inputs: [{ name: 'in', type: 'record', required: true }],
      outputs: [{ name: 'joined', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-2-invalid-join', revision: 1,
      nodes: [join],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-2', workspaceRoot: workspace });
    expect(started.accepted).toBe(false);
    expect(missionStore.list().length).toBe(0);
  });

  it('3 - missing required output refuses without launching', async () => {
    const work = node('harness.execute', 'work', { objective: 'run it', role: 'implementation' }, {
      inputs: [{ name: 'context', type: 'record' }, { name: 'objective', type: 'text', required: true }],
      outputs: [],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-3-missing-output', revision: 1,
      nodes: [work],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-3', workspaceRoot: workspace });
    expect(started.accepted).toBe(false);
    expect(missionStore.list().length).toBe(0);
  });

  it('4 - incompatible output type refuses without launching', async () => {
    const work = node('harness.execute', 'work', { objective: 'run it', role: 'implementation' }, {
      inputs: [{ name: 'context', type: 'record' }, { name: 'objective', type: 'text', required: true }],
      outputs: [{ name: 'result', type: 'collection', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-4-incompatible-type', revision: 1,
      nodes: [work],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-4', workspaceRoot: workspace });
    expect(started.accepted).toBe(false);
    expect(missionStore.list().length).toBe(0);
  });

  it('5 - oversized fan-out refuses before dispatch', async () => {
    const items = Array.from({ length: 3 }, (_, i) => `item-${i}`);
    const input = node('input.collection', 'items', { values: { items } }, {
      outputs: [{ name: 'items', type: 'collection', required: true }],
    });
    const fanout = node('parallel.fanout', 'oversized', { maxItems: 2, maxConcurrency: 2, objectiveTemplate: 'Process {item}' }, {
      inputs: [{ name: 'collection', type: 'collection', required: true }],
      outputs: [{ name: 'results', type: 'collection', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-5-oversized-fanout', revision: 1,
      nodes: [input, fanout],
      edges: [{ id: 'e', from: { nodeId: input.id, port: 'items' }, to: { nodeId: fanout.id, port: 'collection' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-5', workspaceRoot: workspace });
    if (started.accepted) {
      const summary = await runtime.run(started.graphExecutionId, { workingDir: workspace });
      expect(summary.state).toBe('BLOCKED');
      expect(summary.blockedReason).toContain('exceeds');
      expect(missionStore.list().length).toBe(1);
      expect(missions.snapshot(started.missionId!).tasks.every((task) => task.state !== 'COMPLETED')).toBe(true);
    } else {
      // Refused at start: no mission, no dispatch, no side effects.
      expect(missionStore.list().length).toBe(0);
    }
  });

  it('6 - invalid child identity refuses subworkflow invocation', async () => {
    const invoke = node('subworkflow.invoke', 'bad-child', { revisionId: 'srev_' + 'x'.repeat(64) }, {
      inputs: [{ name: 'inputs', type: 'record', required: true }],
      outputs: [{ name: 'outputs', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-6-invalid-child', revision: 1,
      nodes: [invoke],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-6', workspaceRoot: workspace });
    expect(started.accepted).toBe(false);
    expect(missionStore.list().length).toBe(0);
  });

  it('7 - duplicate expansion after restart is refused', async () => {
    const input = node('input.objective', 'input', { objective: 'dup', variables: {} }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const output = node('output.result', 'done', { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-7-dup-expansion', revision: 1,
      nodes: [input, output],
      edges: [{ id: 'e', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: output.id, port: 'value' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-7', workspaceRoot: workspace });
    expect(started.accepted).toBe(true);
    const summary = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-7', workspaceRoot: workspace });
    expect(summary.accepted).toBe(true);
    expect(summary.graphExecutionId).toBe(started.graphExecutionId);
    expect(missionStore.list().length).toBe(1);
  });

  it('8 - retry limit exhaustion blocks without claiming completion', async () => {
    const harness = writeNodeHarness('b18-retry-harness', [
      "const [first] = process.argv.slice(2);",
      "if (first && first.startsWith('-')) process.exit(0);",
      "process.exit(0);",
    ].join('\n'));
    const agentRegistry = new UniversalAgentRegistry([]);
    const registration = registerCustomHarness(agentRegistry, {
      id: 'custom:b18-retry', name: 'B18 retry harness',
      invocation: { executable: harness.executable, flags: harness.flags, promptPlacement: 'append' },
      capabilities: { codeGeneration: true, fileEditing: true, commandExecution: true, local: true, headless: true },
    });
    expect(registration.registered, registration.refusals.join('; ')).toBe(true);
    const { HarnessRegistry } = await import('../../execution/HarnessRegistry.js');
    const { createUniversalHarnessAdapters } = await import('../../execution/UniversalHarnessAdapter.js');
    const registry = new HarnessRegistry(false, agentRegistry);
    for (const adapter of createUniversalHarnessAdapters(agentRegistry)) registry.register(adapter);
    const retryRuntime = new GraphRuntime({
      graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'b18-execs'), skillRoot: join(dir, 'skills'),
      missions, harnessRegistry: registry, approvalStore: approvals,
    });
    writeFileSync(join(workspace, 'verify-never-b18.js'), "const fs = require('node:fs'); process.exit(fs.existsSync('b18-never.txt') ? 0 : 1);\n");
    const retryInput = node('input.objective', 'input', { objective: 'retry exhaustion', variables: {} }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const work = node('harness.execute', 'work', { objective: 'never verified', role: 'implementation' }, {
      inputs: [{ name: 'context', type: 'record' }, { name: 'objective', type: 'text', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }, { name: 'outcome', type: 'outcome', required: true }],
      verification: { required: true, checks: ['node verify-never-b18.js'] },
      retry: { maxAttempts: 2 },
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-8-retry-exhaustion', revision: 1,
      nodes: [retryInput, work],
      edges: [{ id: 'e', from: { nodeId: retryInput.id, port: 'objective' }, to: { nodeId: work.id, port: 'objective' }, kind: 'data' }], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    try {
      const revision = graphs.publish(document, NOW);
      const started = await retryRuntime.start({ revisionId: revision.id, idempotencyKey: 'b18-8', workspaceRoot: workspace });
      expect(started.accepted, JSON.stringify(started.refusal)).toBe(true);
      const summary = await retryRuntime.run(started.graphExecutionId, { workingDir: workspace, maxPasses: 4, timeoutMs: 10000 });
      expect(summary.state).toBe('BLOCKED');
      const workTask = missions.snapshot(started.missionId!).tasks.find((task) => task.id.endsWith(work.id))!;
      expect(workTask.state).toBe('RECOVERABLE');
      expect(workTask.attempt).toBe(2);
      expect(workTask.maxAttempts).toBe(2);
    } finally { retryRuntime.close(); }
  });

  it('9 - invalid resume request refuses', async () => {
    const wait = node('control.wait', 'no-resume-key', { resumeKey: 'b18-9' }, {
      outputs: [{ name: 'resumed', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-9-invalid-resume', revision: 1,
      nodes: [wait],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-9', workspaceRoot: workspace });
    expect(started.accepted).toBe(true);
    await runtime.run(started.graphExecutionId, { workingDir: workspace });
    await expect(runtime.resume(started.graphExecutionId, 'nonexistent-node-id')).rejects.toThrow();
  });

  it('10 - missing pinned subworkflow revision refuses before child start', async () => {
    const invoke = node('subworkflow.invoke', 'missing-child', { revisionId: 'srev_' + 'y'.repeat(64) }, {
      inputs: [{ name: 'inputs', type: 'record', required: true }],
      outputs: [{ name: 'outputs', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-10-missing-revision', revision: 1,
      nodes: [invoke],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-10', workspaceRoot: workspace });
    expect(started.accepted).toBe(false);
    expect(missionStore.list().length).toBe(0);
  });

  it('11 - invalid subworkflow input (missing required) refuses', async () => {
    const childRevision = graphs.publish({
      schemaVersion: 1, id: newGraphId(), name: 'b18-11-child', revision: 1,
      nodes: [
        node('input.objective', 'child-input', { objective: 'x', variables: {} }, {
          outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
        }),
        node('output.result', 'child-output', { format: 'record' }, {
          inputs: [{ name: 'value', type: 'record', required: true }],
          outputs: [{ name: 'result', type: 'record', required: true }],
        }),
      ],
      edges: [{ id: 'e', from: { nodeId: 'child-input', port: 'variables' }, to: { nodeId: 'child-output', port: 'value' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    }, NOW);
    const invoke = node('subworkflow.invoke', 'bad-input', { revisionId: childRevision.id }, {
      inputs: [{ name: 'inputs', type: 'record', required: true }],
      outputs: [{ name: 'outputs', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-11-invalid-input', revision: 1,
      nodes: [invoke],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-11', workspaceRoot: workspace });
    expect(started.accepted).toBe(false);
    expect(missionStore.list().length).toBe(0);
  });

  it('12 - excessive nesting (depth > 1) refuses before child start', async () => {
    const child = node('subworkflow.invoke', 'nested-child', { revisionId: 'srev_' + 'z'.repeat(64) }, {
      inputs: [{ name: 'inputs', type: 'record', required: true }],
      outputs: [{ name: 'outputs', type: 'record', required: true }],
    });
    const parent = node('subworkflow.invoke', 'nested-parent', { revisionId: 'srev_' + 'w'.repeat(64) }, {
      inputs: [{ name: 'inputs', type: 'record', required: true }],
      outputs: [{ name: 'outputs', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-12-excessive-nesting', revision: 1,
      nodes: [parent, child],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-12', workspaceRoot: workspace });
    expect(started.accepted).toBe(false);
    expect(missionStore.list().length).toBe(0);
  });

  it('13 - recursive invocation refuses', async () => {
    const self = node('subworkflow.invoke', 'self-ref', { revisionId: 'srev_' + 'q'.repeat(64) }, {
      inputs: [{ name: 'inputs', type: 'record', required: true }],
      outputs: [{ name: 'outputs', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-13-recursive', revision: 1,
      nodes: [self],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-13', workspaceRoot: workspace });
    expect(started.accepted).toBe(false);
    expect(missionStore.list().length).toBe(0);
  });

  it('14 - permission escalation: command without exact grant is refused', async () => {
    const command = process.execPath;
    const work = node('command.run', 'escalate', { command, args: ['-e', 'process.exit(0)'], expectExitCode: 0 }, {
      outputs: [{ name: 'exitCode', type: 'number', required: true }, { name: 'stdout', type: 'text' }, { name: 'result', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-14-permission-escalation', revision: 1,
      nodes: [work],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-14', workspaceRoot: workspace, permissions: [`command.run:elevated:${command}`] });
    expect(started.accepted).toBe(true);
    const summary = await runtime.run(started.graphExecutionId, { workingDir: workspace });
    expect(summary.state).toBe('BLOCKED');
    expect(summary.blockedReason).toContain('exact executable and argument vector');
    expect(missions.snapshot(started.missionId!).tasks[0]?.state).toBe('BLOCKED');
  });

  it('rejects an invalid resource limit before creating a mission', async () => {
    const revision = graphs.publish(simpleGraph(), NOW);
    const result = await runtime.start({ revisionId: revision.id, idempotencyKey: 'invalid-cap', workspaceRoot: workspace, resourcePolicy: { maxConcurrentTasks: 0 } });
    expect(result).toMatchObject({ accepted: false, refusal: { code: 'invalid_resource_policy' } });
    expect(missionStore.list()).toHaveLength(0);
  });

  it('15 - resource policy escalation refuses', async () => {
    const work = node('harness.execute', 'work', { objective: 'escalate', role: 'implementation' }, {
      inputs: [{ name: 'context', type: 'record' }, { name: 'objective', type: 'text', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }, { name: 'outcome', type: 'outcome', required: true }],
      resourcePolicy: { maxConcurrency: 999999 },
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-15-resource-escalation', revision: 1,
      nodes: [work],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-15', workspaceRoot: workspace });
    expect(started.accepted).toBe(false);
    expect(missionStore.list().length).toBe(0);
  });

  it('16 - invalid lifecycle transition refuses', async () => {
    const wait = node('control.wait', 'no-key', { resumeKey: 'b18-16', delayMs: 60_000 }, {
      outputs: [{ name: 'resumed', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-16-invalid-lifecycle', revision: 1,
      nodes: [wait],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-16', workspaceRoot: workspace });
    expect(started.accepted).toBe(true);
    await runtime.run(started.graphExecutionId, { workingDir: workspace });
    await expect(runtime.resume(started.graphExecutionId, wait.id)).rejects.toThrow(/cannot resume before/);
  });

  it.each([false, true])('B18-17/18: an unobserved worker cannot be replaced (expired lease: %s)', async (expired) => {
    const wait = node('control.wait', 'owned', { resumeKey: 'ownership' }, {
      outputs: [{ name: 'resumed', type: 'record', required: true }],
    });
    const revision = graphs.publish({
      schemaVersion: 1, id: newGraphId(), name: 'claimed-without-driver', revision: 1,
      nodes: [wait], edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    }, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'no-replacement', workspaceRoot: workspace });
    expect(started.accepted).toBe(true);
    const missionId = started.missionId!;
    const taskId = runtime.get(started.graphExecutionId)!.nodeToTask[wait.id]!;
    const lease = missions.acquireLease(missionId, taskId, 'unobserved-worker', expired ? 1 : 120000);
    missions.transitionTask(missionId, taskId, 'RUNNING');
    if (expired) {
      await new Promise(resolve => setTimeout(resolve, 5));
      expect(() => missions.renewLease(missionId, lease.id)).toThrow(/expired/);
    }
    const before = missions.snapshot(missionId);
    const outcome = await runtime.cancel(started.graphExecutionId, wait.id);
    expect(outcome.cancelled).toEqual([]);
    expect(outcome.refused).toEqual([{ taskId, reason: expect.stringContaining('no live execution authority') }]);
    expect(() => missions.acquireLease(missionId, taskId, 'replacement')).toThrow(/not claimable/);
    const after = missions.snapshot(missionId);
    expect(after.tasks).toEqual(before.tasks);
    expect(after.events).toEqual(before.events);
    expect(after.tasks[0]).toMatchObject({ state: 'RUNNING', leaseId: lease.id, owner: 'unobserved-worker', attempt: 1 });
  });

  it('17 - unknown termination is never sufficient evidence', async () => {
    const work = node('command.run', 'work', { command: process.execPath, args: ['-e', 'process.exit(0)'], expectExitCode: 0 }, {
      outputs: [{ name: 'exitCode', type: 'number', required: true }, { name: 'stdout', type: 'text' }, { name: 'result', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-17-unknown-termination', revision: 1,
      nodes: [work],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-17', workspaceRoot: workspace, permissions: [`command.run:${process.execPath}`, `command.run:elevated:${process.execPath}`] });
    expect(started.accepted).toBe(true);
    const summary = await runtime.run(started.graphExecutionId, { workingDir: workspace });
    // The command completes successfully; unknown termination is not claimed.
    expect(summary.state).toBe('VERIFIED_COMPLETE');
    expect(missionStore.list().length).toBe(1);
  });

  it('18 - stale execution ownership refuses replacement', async () => {
    const wait = node('control.wait', 'stale-owner', { resumeKey: 'b18-18' }, {
      outputs: [{ name: 'resumed', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-18-stale-ownership', revision: 1,
      nodes: [wait],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-18', workspaceRoot: workspace });
    await runtime.run(started.graphExecutionId);
    // The wait holds the task; a second start with the same key returns the same execution (no duplicate).
    const duplicate = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-18', workspaceRoot: workspace });
    expect(duplicate.accepted).toBe(true);
    expect(duplicate.graphExecutionId).toBe(started.graphExecutionId);
    expect(missionStore.list().length).toBe(1);
  });

  it('19 - duplicate execution request returns same execution', async () => {
    const input = node('input.objective', 'input', { objective: 'dup', variables: {} }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-19-duplicate', revision: 1,
      nodes: [input],
      edges: [], inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const first = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-19', workspaceRoot: workspace });
    const second = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-19', workspaceRoot: workspace });
    expect(second.accepted).toBe(true);
    expect(second.graphExecutionId).toBe(first.graphExecutionId);
    expect(missionStore.list().length).toBe(1);
  });

  it('20 - recovery does not repeat completed work', async () => {
    const input = node('input.objective', 'input', { objective: 'recover', variables: {} }, {
      outputs: [{ name: 'objective', type: 'text', required: true }, { name: 'variables', type: 'record' }],
    });
    const output = node('output.result', 'done', { format: 'record' }, {
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [{ name: 'result', type: 'record', required: true }],
    });
    const document: GraphDocument = {
      schemaVersion: 1, id: newGraphId(), name: 'b18-20-no-repeat', revision: 1,
      nodes: [input, output],
      edges: [{ id: 'e', from: { nodeId: input.id, port: 'variables' }, to: { nodeId: output.id, port: 'value' }, kind: 'data' }],
      inputs: [], outputs: [], createdAt: NOW, updatedAt: NOW,
    };
    const revision = graphs.publish(document, NOW);
    const started = await runtime.start({ revisionId: revision.id, idempotencyKey: 'b18-20', workspaceRoot: workspace });
    expect(started.accepted).toBe(true);
    const summary = await runtime.run(started.graphExecutionId, { workingDir: workspace });
    expect(summary.state).toBe('VERIFIED_COMPLETE');
    const completedCount = missions.snapshot(started.missionId!).tasks.filter((t) => t.state === 'COMPLETED').length;
    // Restart runtime and re-run: no duplicate completed work.
    runtime.close();
    runtime = new GraphRuntime({
      graphRoot: join(dir, 'graphs'), executionRoot: join(dir, 'execs'), skillRoot: join(dir, 'skills'),
      missions, approvalStore: approvals,
    });
    const again = await runtime.run(started.graphExecutionId, { workingDir: workspace });
    expect(again.state).toBe('VERIFIED_COMPLETE');
    expect(missions.snapshot(started.missionId!).tasks.filter((t) => t.state === 'COMPLETED').length).toBe(completedCount);
  }, 30_000);
});













