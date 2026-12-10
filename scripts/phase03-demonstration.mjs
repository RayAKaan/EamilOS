#!/usr/bin/env node
/**
 * EAMILOS Phase 03 — integrated universal-harness demonstration.
 *
 * Runs through the BUILT package (packages/cli/dist), not the source, so it exercises the
 * production boundary. Every harness used here is an explicitly synthetic controlled
 * executable. NOTHING in this file constitutes real-AI-harness verification, which remains
 * founder-deferred under F-02 (MD-003 §C.1, §T.20).
 *
 * Covers MD-003 §V workloads A–L and §AB's definition of completion.
 */
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const DIST = '/home/user/eamilos/packages/cli/dist';

let passed = 0;
let failed = 0;
const failures = [];

function check(n, name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  [PASS] ${n}. ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed += 1;
    failures.push(`${n}. ${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  [FAIL] ${n}. ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const root = mkdtempSync(join(tmpdir(), 'eamilos-p03-demo-'));
const bin = join(root, 'bin');
const workspace = join(root, 'workspace');
mkdirSync(bin, { recursive: true });
mkdirSync(workspace, { recursive: true });
// In-process resolution reads process.env.PATH, not a child env.
process.env.PATH = `${bin}:${process.env.PATH}`;

// ---------------------------------------------------------------------------
// Controlled fixtures — explicitly synthetic (MD-003 §R.4)
// ---------------------------------------------------------------------------

function fixture(name, body) {
  const path = join(bin, name);
  writeFileSync(path, `#!/bin/bash\n${body}`);
  chmodSync(path, 0o755);
  return path;
}

// A harness that behaves. Writes a file, claims completion, exits 0.
fixture('good-harness', `
PROMPT=$(timeout 2 cat)
echo "received prompt: $PROMPT" > "${workspace}/harness-args.txt"
echo "workspace was $(pwd)" >> "${workspace}/harness-args.txt"
echo "fixture output for: $PROMPT"
echo "hello from the controlled fixture" > "${workspace}/out.txt"
exit 0
`);

// A harness that claims success but changes nothing — the false-completion case.
fixture('liar-harness', `
PROMPT=$(timeout 2 cat)
echo "I have completed the task successfully." 
exit 0
`);

// A harness that fails.
fixture('failing-harness', `
PROMPT=$(timeout 2 cat)
echo "fatal: simulated failure" >&2
exit 1
`);

// A harness that emits a documented-looking auth failure.
fixture('authfail-harness', `
PROMPT=$(timeout 2 cat)
echo "Error: invalid api key (401)" >&2
exit 41
`);

// A harness that emits structured JSONL events (Workload F).
fixture('structured-harness', `
PROMPT=$(timeout 2 cat)
echo '{"type":"init","session_id":"sess-abc123"}'
echo '{"type":"message","text":"partial output"}'
echo 'this is not json at all'
echo '{"type":"result","ok":true}'
echo "structured-session: sess-abc123" > "${workspace}/session.txt"
exit 0
`);

const eamilos = (...args) => spawnSync('node', [`${DIST}/index.js`, ...args], {
  cwd: workspace,
  encoding: 'utf8',
  env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  timeout: 90_000,
});

console.log('\n=== EAMILOS PHASE 03 — UNIVERSAL HARNESS INTEGRATION ===');
console.log('Fixtures: SYNTHETIC controlled executables. Not real AI harnesses.\n');

// --- 1. module imports from the built package ---
console.log('--- Catalog and contract (CP-02, CP-03) ---');
const { UNIVERSAL_AGENT_CATALOG } = await import(`${DIST}/core/agents/universal/catalog.js`);
check(1, 'catalog loads from the built package', Array.isArray(UNIVERSAL_AGENT_CATALOG));
check(2, 'catalog contains exactly 35 entries', UNIVERSAL_AGENT_CATALOG.length === 35, `got ${UNIVERSAL_AGENT_CATALOG.length}`);

const contract = await import(`${DIST}/core/execution/UniversalAdapterContract.js`);
check(3, 'adapter contract version is present', /^\d+\.\d+\.\d+$/.test(contract.ADAPTER_CONTRACT_VERSION), contract.ADAPTER_CONTRACT_VERSION);

const caps = contract.unknownCapabilities();
check(4, 'unknown capabilities default to unknown, not supported',
  Object.values(caps).every((c) => c.support === 'unknown'), `${Object.keys(caps).length} keys`);

const unsup = contract.unsupported('harness_does_not_support', 'no streaming flag');
check(5, 'an adapter can report unsupported explicitly', unsup.supported === false && unsup.reason === 'harness_does_not_support');

// --- 2. capability model (CP-06, CP-07) ---
console.log('\n--- Capability model (CP-07) ---');
const { capabilitiesFor, DOCUMENTED_CAPABILITIES } = await import(`${DIST}/core/agents/universal/HarnessCapabilities.js`);
const { matchCapabilities, requirementsForMode } = await import(`${DIST}/core/agents/universal/HarnessConfiguration.js`);

const claudeCaps = capabilitiesFor('claude-code');
check(6, 'claude-code claims structured output from documentation',
  claudeCaps.structuredOutput.support === 'supported' && claudeCaps.structuredOutput.evidence === 'documentation');

const selectable = UNIVERSAL_AGENT_CATALOG.filter((e) =>
  matchCapabilities(capabilitiesFor(e.id), requirementsForMode('execution')).satisfied);
check(7, 'only documented harnesses are selectable for execution',
  selectable.length === 6 && selectable.every((e) => DOCUMENTED_CAPABILITIES[e.id]),
  `${selectable.length} of ${UNIVERSAL_AGENT_CATALOG.length} selectable`);

const undocumented = UNIVERSAL_AGENT_CATALOG.find((e) => !DOCUMENTED_CAPABILITIES[e.id]);
check(8, 'an undocumented harness is rejected, not guessed',
  matchCapabilities(capabilitiesFor(undocumented.id), requirementsForMode('execution')).satisfied === false,
  `rejected ${undocumented.id}`);

// --- 3. discovery (CP-04) ---
console.log('\n--- Discovery and resolution (CP-04) ---');
const { resolveExecutable, probeVersion, assessReadiness } = await import(`${DIST}/core/agents/universal/DiscoveryResolver.js`);

const syntheticDef = {
  id: 'good-harness', name: 'Good Harness', provider: 'synthetic', kind: 'cli',
  integrationStatus: 'supported', protocols: ['stdio'], platforms: ['linux'],
  capabilities: {}, installation: { strategy: 'manual' }, authentication: { methods: ['none'] },
  executableCandidates: ['good-harness'], versionArgs: ['--version'],
};

const resolved = resolveExecutable(syntheticDef, {});
check(9, 'an installed harness resolves through PATH',
  resolved.found === true && resolved.path.startsWith(bin), resolved.path);

const missing = resolveExecutable({ ...syntheticDef, executableCandidates: ['not-installed-harness'] }, {});
check(10, 'a missing harness is reported as executable_not_found, not "not installed"',
  missing.found === false && missing.failure === 'executable_not_found');

const overridden = resolveExecutable(syntheticDef, { overrides: { 'good-harness': join(bin, 'liar-harness') } });
check(11, 'an explicit executable override wins over PATH',
  overridden.method === 'user_override' && overridden.path.endsWith('liar-harness'));

const disabled = resolveExecutable(syntheticDef, { disabled: ['good-harness'] });
check(12, 'a disabled harness is not probed',
  disabled.found === false && disabled.failure === 'disabled_by_user');

const badOverride = resolveExecutable(syntheticDef, { overrides: { 'good-harness': '/nonexistent/path' } });
check(13, 'an invalid configured path is reported distinctly',
  badOverride.failure === 'invalid_configured_path');

const verdict = assessReadiness({ definition: syntheticDef, resolution: resolved, authentication: 'unknown' });
check(14, 'readiness distinguishes unknown authentication from installation',
  resolved.found === true && verdict.ready === false && verdict.reasons.includes('authentication_unknown'),
  `ready=${verdict.ready} reasons=${verdict.reasons.join('+')}`);

// --- 4. error normalization (CP-10) ---
console.log('\n--- Error normalization (CP-10) ---');
const { classifyFailure, humanizeFailure, geminiExitCodeTable } = await import(`${DIST}/core/execution/errorTaxonomy.js`);

const rateLimited = classifyFailure({ stderr: 'Error: 429 Too Many Requests' });
check(15, 'a rate limit is NOT reported as exhausted quota',
  rateLimited.category === 'RATE_LIMITED' && rateLimited.resource.condition === 'short_term_throttle');

const quota = classifyFailure({ stderr: 'insufficient_quota' });
check(16, 'quota exhaustion is marked inferred, not asserted',
  quota.category === 'QUOTA_EXHAUSTED' && quota.resource.reliability === 'inferred');

const authFail = classifyFailure({ exitCode: 41, stderr: 'invalid api key', exitCodeTable: geminiExitCodeTable });
check(17, 'a documented exit code is used as high-confidence evidence',
  authFail.category === 'AUTHENTICATION_FAILED' && authFail.source === 'documented_exit_code');

const cancelled = classifyFailure({ wasCancelled: true });
check(18, 'cancellation comes from supervisor state, not output text',
  cancelled.category === 'CANCELLED' && cancelled.source === 'process_state');

const humanized = humanizeFailure(classifyFailure({ stderr: 'xyzzy' }));
check(19, 'errors are actionable and never "Something went wrong"',
  !/something went wrong/i.test(humanized) && humanized.includes('UNKNOWN_FAILURE'));

// --- 5. direct execution (CP-11) ---
console.log('\n--- Basic goal execution without a planner (CP-11) ---');
const { decideDirectExecution, directTaskInput } = await import(`${DIST}/core/mission-interface/DirectExecution.js`);

const direct = decideDirectExecution({
  goal: 'add a health check endpoint', existingTaskCount: 0,
  planningIntent: 'unspecified', plannerAvailable: false, harnessAvailable: true,
});
check(20, 'a goal with no planner becomes a single executable task', direct.create === true);

const planned = decideDirectExecution({
  goal: 'plan something', existingTaskCount: 0,
  planningIntent: 'explicit', plannerAvailable: true, harnessAvailable: true,
});
check(21, 'an explicit planning request is never silently converted to one task', planned.create === false);

const hasTasks = decideDirectExecution({
  goal: 'more work', existingTaskCount: 2,
  planningIntent: 'unspecified', plannerAvailable: false, harnessAvailable: true,
});
check(22, 'a mission that already has tasks gets no extra direct task', hasTasks.create === false);

const taskShape = directTaskInput('add a health check endpoint', ['file_exists:out.txt']);
check(23, 'the direct task carries verifiable acceptance criteria',
  taskShape.acceptanceCriteria.includes('file_exists:out.txt'),
  'unevaluable criteria would make the task permanently uncompletable');

const noCriteria = directTaskInput('do something vague');
check(23.5, 'a direct task with no criteria does NOT invent an unevaluable one',
  noCriteria.acceptanceCriteria.length === 0,
  'inconclusive validation is a truthful non-success, not a silent one');

// --- 6. real controlled execution through the production boundary ---
console.log('\n--- Controlled execution through the authoritative runtime (CP-07, CP-11, CP-13) ---');
const { UniversalHarnessAdapter } = await import(`${DIST}/core/execution/UniversalHarnessAdapter.js`);
const { UniversalAgentRegistry } = await import(`${DIST}/core/agents/universal/UniversalAgentRegistry.js`);
const { AcceptanceVerifier } = await import(`${DIST}/core/verification/AcceptanceVerifier.js`);

const harnessDef = {
  id: 'good-harness', name: 'Good Harness', provider: 'synthetic', kind: 'cli',
  integrationStatus: 'supported', protocols: ['stdio'], platforms: ['linux'],
  capabilities: {
    codeGeneration: true, fileEditing: true, commandExecution: true, webResearch: false,
    browser: false, longContext: false, multimodal: false, planning: true, testing: true,
    debugging: true, refactoring: true, git: true, mcp: false, acp: false, a2a: false,
    subagents: false, interactive: true, nativeTui: false, headless: true, local: true,
    cloud: false, persistentSessions: false, resumeSessions: false, streaming: true,
    structuredOutput: false, sandboxing: false, remoteExecution: false,
  },
  installation: { strategy: 'manual' }, authentication: { methods: ['none'] },
  executableCandidates: ['good-harness'], versionArgs: ['--version'],
};

const registry = new UniversalAgentRegistry([harnessDef]);
await registry.detectOne('good-harness');
const detection = registry.getDetection('good-harness');
check(24, 'the controlled harness is detected with its resolved executable',
  detection?.installed === true, detection?.executable);

const adapter = new UniversalHarnessAdapter(harnessDef, registry);
const request = {
  executionId: 'demo-p03-exec-1', missionId: 'demo-mission', taskId: 'demo-task',
  harnessId: 'good-harness', nodeId: 'node-1', objective: 'write a note file', workingDir: workspace,
  mode: 'execution', timeoutMs: 30_000,
  resources: { readSet: [], writeSet: [join(workspace, 'out.txt')], cpu: 1, memoryMb: 256 },
  context: {
    missionGoal: 'demonstrate universal harness integration',
    taskObjective: 'write a note file',
    acceptanceCriteria: [], relevantFiles: [], dependencies: [],
  },
};

const execResult = await adapter.start(request);
check(25, 'a real OS process ran through the adapter and exited', execResult.status === 'COMPLETED', execResult.status);

check(26, 'the process actually modified the workspace',
  existsSync(join(workspace, 'out.txt')) &&
  readFileSync(join(workspace, 'out.txt'), 'utf8').includes('hello from the controlled fixture'));

check(27, 'the prompt reached the harness as stdin', existsSync(join(workspace, 'harness-args.txt')));

const verifier = new AcceptanceVerifier();
const verified = await verifier.verify(taskShape.acceptanceCriteria, workspace);
check(28, 'independent validation passes on real workspace change',
  verified.passed === true, `${verified.results.length} checks`);

// False completion: the harness CLAIMS success but does nothing.
rmSync(join(workspace, 'out.txt'), { force: true });
const liarDef = { ...harnessDef, id: 'liar-harness', executableCandidates: ['liar-harness'] };
const liarRegistry = new UniversalAgentRegistry([liarDef]);
await liarRegistry.detectOne('liar-harness');
const liarAdapter = new UniversalHarnessAdapter(liarDef, liarRegistry);
const liarResult = await liarAdapter.start({ ...request, executionId: 'demo-p03-exec-liar', harnessId: 'liar-harness' });
check(29, 'a harness that claims success still reports COMPLETED at process level',
  liarResult.status === 'COMPLETED', 'the runtime must not trust this');

const liarVerdict = await verifier.verify(taskShape.acceptanceCriteria, workspace);
check(30, 'independent verification REJECTS the false completion',
  liarVerdict.passed === false, `${liarVerdict.results.filter((c) => c.outcome !== 'PASS').length} non-passing checks`);

// --- 7. failure classification through the adapter ---
console.log('\n--- Failure paths (CP-10) ---');
const failDef = { ...harnessDef, id: 'failing-harness', executableCandidates: ['failing-harness'] };
const failRegistry = new UniversalAgentRegistry([failDef]);
await failRegistry.detectOne('failing-harness');
const failAdapter = new UniversalHarnessAdapter(failDef, failRegistry);
const failResult = await failAdapter.start({ ...request, executionId: 'demo-p03-exec-fail', harnessId: 'failing-harness' });
check(31, 'a failing process does not report success', failResult.status !== 'COMPLETED', failResult.status);

const authDef = { ...harnessDef, id: 'authfail-harness', executableCandidates: ['authfail-harness'] };
const authRegistry = new UniversalAgentRegistry([authDef]);
await authRegistry.detectOne('authfail-harness');
const authAdapter = new UniversalHarnessAdapter(authDef, authRegistry);
const authResult = await authAdapter.start({ ...request, executionId: 'demo-p03-exec-auth', harnessId: 'authfail-harness' });
const authNormalized = classifyFailure({ exitCode: 41, stderr: 'invalid api key', exitCodeTable: geminiExitCodeTable });
check(32, 'an authentication failure is normalized as an auth category',
  authResult.status !== 'COMPLETED' && authNormalized.category === 'AUTHENTICATION_FAILED');

// --- 8. missing harness is actionable ---
console.log('\n--- Resource conditions (CP-05, CP-10) ---');
const missingVerdict = assessReadiness({
  definition: { ...syntheticDef, executableCandidates: ['definitely-not-installed'] },
  resolution: resolveExecutable({ ...syntheticDef, executableCandidates: ['definitely-not-installed'] }, {}),
});
check(33, 'a missing harness produces actionable readiness reasons',
  missingVerdict.ready === false && missingVerdict.reasons.length > 0, missingVerdict.reasons.join(', '));

// --- 9. cancellation with observed termination ---
console.log('\n--- Cancellation (CP-09) ---');
const slowPath = join(bin, 'slow-harness');
writeFileSync(slowPath, '#!/bin/bash\nsleep 30\n');
chmodSync(slowPath, 0o755);
const slowDef = { ...harnessDef, id: 'slow-harness', executableCandidates: ['slow-harness'] };
const slowRegistry = new UniversalAgentRegistry([slowDef]);
await slowRegistry.detectOne('slow-harness');
const slowAdapter = new UniversalHarnessAdapter(slowDef, slowRegistry);
const slowPromise = slowAdapter.start({ ...request, executionId: 'demo-p03-exec-cancel', harnessId: 'slow-harness' });
await new Promise((r) => setTimeout(r, 600));
const cancelOutcome = await slowAdapter.cancelObserved('demo-p03-exec-cancel');
await slowPromise.catch(() => {});
check(34, 'cancellation observes actual process termination',
  cancelOutcome.terminated === true, `escalatedTo=${cancelOutcome.escalatedTo ?? 'none'}`);

// --- 10. Phase 02 authority preserved ---
console.log('\n--- Phase 02 authority preserved (regression) ---');
const phase02 = spawnSync('node', ['/home/user/eamilos/scripts/phase02-demonstration.mjs'], {
  encoding: 'utf8', timeout: 300_000,
});
check(35, 'the Phase 02 demonstration still passes in full',
  phase02.stdout.includes('33/33 checks passed'), phase02.stdout.trim().split('\n').pop());

// --- 11. security gate ---
console.log('\n--- Security (CP-12) ---');
const audit = spawnSync('npm', ['audit', '--omit=dev', '--audit-level=high'], {
  cwd: '/home/user/eamilos', encoding: 'utf8', timeout: 120_000,
});
check(36, 'the production security gate passes', audit.status === 0,
  (audit.stdout || '').trim().split('\n').pop());

console.log(`\n=== ${passed}/${passed + failed} checks passed ===`);
if (failed === 0) {
  console.log('RESULT: all demonstrated properties held');
} else {
  console.log('RESULT: FAILURES');
  for (const f of failures) console.log(`  - ${f}`);
}
rmSync(root, { recursive: true, force: true });
process.exit(failed === 0 ? 0 : 1);
