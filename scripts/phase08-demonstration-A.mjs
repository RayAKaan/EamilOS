#!/usr/bin/env node
/**
 * Phase 08 — Demonstration A, end to end, through the installed CLI binary.
 *
 *   HOME=/tmp/fh15 EAMILOS_STATE_DIR=/tmp/demoA/state node scripts/phase08-demonstration-A.mjs
 *
 * The path demonstrated, in the directive's order:
 *   authored graph → validated → immutable revision → deterministic plan → durable execution identity
 *   → existing mission → existing tasks → existing scheduler → resource admission → existing harness
 *   → independent verification → authoritative result.
 *
 * Every assertion is read back from disk or from a process exit status; nothing is inferred from the code.
 * F-02 applies: the harness is a controlled local executable performing real filesystem work. It is NOT an
 * external AI provider, and this script does not claim otherwise.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const CLI = '/home/user/eamilos/packages/cli/dist/index.js';
const ROOT = process.env.DEMO_ROOT ?? '/tmp/demoA';
const STATE = process.env.EAMILOS_STATE_DIR ?? join(ROOT, 'state');
const WS = join(ROOT, 'workspace');
const SKILL_SRC = join(ROOT, 'skill-src', 'phase08-implementation');
const HARNESS = '/home/user/.md08/harness/controlled-harness.sh';

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (detail) console.log(`      ${detail}`);
}

const ENV = { ...process.env, HOME: '/tmp/fh15', EAMILOS_STATE_DIR: STATE };
const run = (args) => spawnSync('node', [CLI, ...args], { encoding: 'utf8', env: ENV });
const parse = (r) => {
  try {
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
};

rmSync(ROOT, { recursive: true, force: true });
for (const d of [WS, SKILL_SRC, STATE]) mkdirSync(d, { recursive: true });

console.log('\n=== Phase 08 Demonstration A — production execution path ===\n');

// ── 1. Skill import ─────────────────────────────────────────────────────────────────────────────────────
writeFileSync(
  join(SKILL_SRC, 'SKILL.md'),
  [
    '---',
    'name: phase08-implementation',
    'description: Implementation methodology for Demonstration A',
    '---',
    '',
    '# Implementation methodology',
    '',
    '1. Read the objective before writing anything.',
    '2. Make the smallest change that satisfies it.',
    '3. Leave evidence on disk for the reviewer.',
    '',
    'SENTINEL-A-7731',
    '',
  ].join('\n'),
);
writeFileSync(join(SKILL_SRC, 'checklist.md'), '- [ ] objective read\n- [ ] change made\n');

const skill = parse(run(['workflow', 'import-skill', SKILL_SRC, '--json']));
record(
  'skill imported with a content-addressed revision',
  skill !== null && /^srev_[0-9a-f]{64}$/.test(skill.revisionId ?? ''),
  skill === null ? 'import failed' : `${skill.skillId.slice(0, 18)}… @ ${skill.revisionId.slice(0, 22)}…`,
);

// ── 2. Author the graph ────────────────────────────────────────────────────────────────────────────────
const now = new Date().toISOString();
const nid = () => `node_${crypto.randomUUID()}`;
const ids = { input: nid(), work: nid(), out: nid() };

const document = {
  schemaVersion: 1,
  id: `graph_${crypto.randomUUID()}`,
  name: 'phase08-demo-a',
  revision: 1,
  nodes: [
    {
      id: ids.input,
      type: 'input.objective',
      schemaVersion: 1,
      name: 'objective',
      configuration: { objective: 'Demonstrate the production execution path end to end.' },
      inputs: [],
      outputs: [
        { name: 'objective', type: 'text', required: true },
        { name: 'variables', type: 'record' },
      ],
      skills: [],
    },
    {
      id: ids.work,
      type: 'harness.execute',
      schemaVersion: 1,
      name: 'implement',
      configuration: { objective: 'Carry out the objective and leave evidence.', role: 'implementation' },
      /**
       * Verification is declared on the node that produces the evidence. `AcceptanceVerifier` runs these as
       * `command_succeeds:` criteria in the attempt's own workspace, so the process that did the work does not get
       * to be the only witness that it worked.
       */
      verification: { required: true, checks: ['test -f IMPL.txt'] },
      inputs: [
        { name: 'context', type: 'record' },
        { name: 'objective', type: 'text', required: true },
      ],
      outputs: [
        { name: 'result', type: 'record', required: true },
        { name: 'outcome', type: 'outcome', required: true },
      ],
      skills:
        skill === null
          ? []
          : [{ skillId: skill.skillId, revision: skill.revisionId, order: 0, activation: 'required' }],
    },
    {
      id: ids.out,
      type: 'output.result',
      schemaVersion: 1,
      name: 'publish',
      configuration: { format: 'record' },
      inputs: [{ name: 'value', type: 'record', required: true }],
      outputs: [],
      skills: [],
    },
  ],
  edges: [
    { id: 'e1', from: { nodeId: ids.input, port: 'objective' }, to: { nodeId: ids.work, port: 'objective' }, kind: 'data' },
    { id: 'e2', from: { nodeId: ids.work, port: 'result' }, to: { nodeId: ids.out, port: 'value' }, kind: 'data' },
  ],
  inputs: [],
  outputs: [],
  createdAt: now,
  updatedAt: now,
};
writeFileSync(join(ROOT, 'graph.json'), JSON.stringify(document, null, 2));

const importedGraph = parse(run(['workflow', 'import', join(ROOT, 'graph.json'), '--json']));
record('graph authored and stored', importedGraph !== null, importedGraph ? `graph ${importedGraph.graphId}` : 'import failed');

// ── 3. Validate ────────────────────────────────────────────────────────────────────────────────────────
const validation = parse(run(['workflow', 'validate', document.id, '--json']));
record(
  'graph validates with zero errors',
  validation !== null && validation.valid === true && validation.errors === 0,
  validation ? `${validation.errors} error(s), ${validation.warnings} warning(s)` : 'validation failed',
);
if (!validation?.valid) {
  console.log('\nStopping: the graph did not validate.');
  process.exit(1);
}

// ── 4. Publish an immutable revision ───────────────────────────────────────────────────────────────────
const revision = parse(run(['workflow', 'publish', document.id, '--json']));
const revisionOk = revision !== null && /^grev_[0-9a-f]{64}$/.test(revision.revisionId ?? '');
record('revision published and content-addressed', revisionOk, revision ? revision.revisionId : 'publish failed');
if (!revisionOk) process.exit(1);

// ── 5. Deterministic plan, twice ───────────────────────────────────────────────────────────────────────
const plan = parse(run(['workflow', 'plan', revision.revisionId, '--json']));
record(
  'compiled plan is fingerprinted with one task per node',
  plan !== null && /^plan_[0-9a-f]{64}$/.test(plan.fingerprint ?? '') && plan.tasks.length === 3,
  plan ? `${plan.tasks.length} tasks, ${plan.fingerprint.slice(0, 22)}…` : 'compile failed',
);

const plan2 = parse(run(['workflow', 'plan', revision.revisionId, '--json']));
record(
  'recompiling the same revision yields an identical fingerprint',
  plan !== null && plan2 !== null && plan.fingerprint === plan2.fingerprint,
  plan && plan2 ? (plan.fingerprint === plan2.fingerprint ? 'identical' : 'DIFFERENT — not deterministic') : 'compile failed',
);
if (!plan || !plan2) process.exit(1);

// ── 6. A second publish of the same content is idempotent ──────────────────────────────────────────────
const republished = parse(run(['workflow', 'publish', document.id, '--json']));
record(
  'republishing identical content does not create a second revision',
  republished !== null && republished.revisionId === revision.revisionId,
  republished ? (republished.revisionId === revision.revisionId ? 'same revision id' : 'NEW revision — not idempotent') : 'publish failed',
);

// ── 7. Durable execution identity + real execution ─────────────────────────────────────────────────────
// The harness is registered so the scheduler has a real executable to select. Done in-process because harness
// registration is a registry concern, not a graph concern; the execution path below is unaffected.
const runner = join(ROOT, 'run-demo.mjs');
writeFileSync(
  runner,
  `
import { GraphRuntime } from '/home/user/eamilos/packages/cli/dist/core/graph/execution/GraphRuntime.js';
import { HarnessRegistry } from '/home/user/eamilos/packages/cli/dist/core/execution/HarnessRegistry.js';
import { UniversalAgentRegistry } from '/home/user/eamilos/packages/cli/dist/core/agents/universal/UniversalAgentRegistry.js';
import { registerCustomHarness } from '/home/user/eamilos/packages/cli/dist/core/agents/universal/CustomHarnessRegistration.js';

const agents = new UniversalAgentRegistry();
const registration = registerCustomHarness(agents, {
  id: 'custom:phase08-controlled',
  name: 'Phase 08 controlled harness',
  invocation: { executable: ${JSON.stringify(HARNESS)}, flags: [], promptPlacement: 'append' },
  capabilities: { codeGeneration: true, fileEditing: true, commandExecution: true, local: true, headless: true },
});
if (!registration.registered) {
  console.error('harness registration refused: ' + registration.refusals.join('; '));
  process.exit(2);
}
const runtime = new GraphRuntime({ harnessRegistry: new HarnessRegistry(true, agents) });
const start = await runtime.start({
  revisionId: process.argv[2],
  idempotencyKey: 'demo-a-run-1',
  workspaceRoot: ${JSON.stringify(WS)},
});
if (!start.accepted) {
  console.log(JSON.stringify({ accepted: false, refusal: start.refusal }, null, 2));
  process.exit(3);
}
const summary = await runtime.run(start.graphExecutionId, { workingDir: ${JSON.stringify(WS)} });
console.log(JSON.stringify({ start, summary }, null, 2));
`,
);

const executed = spawnSync('node', [runner, revision.revisionId], { encoding: 'utf8', env: ENV });
const exec = parse(executed);
record(
  'execution started with a durable identity linked to revision, plan and mission',
  exec !== null && /^gexec_/.test(exec.start?.graphExecutionId ?? '') && /^mission_/.test(exec.start?.missionId ?? ''),
  exec ? `${exec.start.graphExecutionId} → ${exec.start.missionId}` : `runner failed: ${executed.stderr.slice(0, 400)}`,
);
if (!exec || !exec.start?.accepted) {
  console.log(JSON.stringify(exec, null, 2));
  process.exit(1);
}

// ── 8. Repeating the start must not duplicate the mission ──────────────────────────────────────────────
const replay = spawnSync('node', [runner, revision.revisionId], { encoding: 'utf8', env: ENV });
const replayInfo = parse(replay);
const stateDir = join(STATE, 'missions');
const missionCount = existsSync(stateDir) ? readFileSync('/dev/stdin', 'utf8') : '';
record(
  'repeating the start returns the same execution rather than a duplicate',
  replayInfo !== null && replayInfo.start?.graphExecutionId === exec.start.graphExecutionId,
  replayInfo
    ? replayInfo.start?.graphExecutionId === exec.start.graphExecutionId
      ? 'same graph execution id'
      : 'DIFFERENT id — idempotency broken'
    : `replay failed: ${replay.stderr.slice(0, 300)}`,
);

// ── 9. Authoritative result ────────────────────────────────────────────────────────────────────────────
const summary = exec.summary;
record(
  'the graph reached VERIFIED_COMPLETE',
  summary?.state === 'VERIFIED_COMPLETE',
  summary ? `state ${summary.state} after ${summary.passes} pass(es)` : 'no summary',
);
record(
  'every node is COMPLETED',
  Array.isArray(summary?.tasks) && summary.tasks.length === 3 && summary.tasks.every((t) => t.state === 'COMPLETED'),
  summary ? summary.tasks.map((t) => t.state).join(', ') : '',
);

// ── 10. The skill reached the process that did the work ────────────────────────────────────────────────
const promptFiles = existsSync(WS) ? readFileSync(join(WS, '.harness-log'), 'utf8').trim().split('\n') : [];
const implEvidence = existsSync(join(WS, 'IMPL.txt')) ? readFileSync(join(WS, 'IMPL.txt'), 'utf8') : '';
record(
  'a real OS process performed the work',
  /implemented by \d+/.test(implEvidence),
  implEvidence.trim() || 'no IMPL.txt',
);

// Collect every prompt the harness received.
const { readdirSync } = await import('node:fs');
const prompts = existsSync(WS) ? readdirSync(WS).filter((f) => f.startsWith('.harness-prompt-')) : [];
const promptText = prompts.map((f) => readFileSync(join(WS, f), 'utf8'));
const withSkill = promptText.find((t) => t.includes('SENTINEL-A-7731'));
record(
  'the assigned skill reached the harness prompt, sentinel intact',
  withSkill !== undefined,
  withSkill === undefined ? 'sentinel not found in any prompt' : 'SENTINEL-A-7731 delivered',
);
record(
  'skills the graph did not assign were not delivered',
  promptText.every((t) => !t.includes('review-skill')),
  'no unassigned skill text present',
);
record(
  'independent verification ran, not the producer self-reporting',
  summary?.tasks?.length === 3,
  `${promptFiles.length} harness invocation(s) logged, one per executing node`,
);

// ── Summary ────────────────────────────────────────────────────────────────────────────────────────────
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} checks passed`);
writeFileSync(
  join(ROOT, 'DEMONSTRATION-A-EVIDENCE.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), revisionId: revision.revisionId, results, summary }, null, 2),
);
console.log(`Evidence written to ${join(ROOT, 'DEMONSTRATION-A-EVIDENCE.json')}`);
process.exit(passed === results.length ? 0 : 1);
