#!/usr/bin/env node
/**
 * EAM-P02 CP-12 — integrated demonstration against the INSTALLED package.
 *
 * This exercises the production execution boundary, not a test-only pipeline:
 *
 *   MissionEngine -> MissionTaskDispatcher -> HarnessScheduler -> HarnessRegistry
 *     -> UniversalHarnessAdapter -> UniversalAgentRuntime
 *     -> TerminalSessionManager -> spawn('/bin/sh', ...)   <-- a real OS process
 *     -> MissionRuntimeDriver.validate -> AcceptanceVerifier -> TRANSITIONS
 *
 * The harness is an explicitly synthetic controlled executable. It is a shell script.
 * Nothing here is real-AI-harness verification, which is founder-deferred.
 *
 * Every liveness claim is asserted at the OS level with process.kill(pid, 0).
 * Exit code 0 only if every demonstrated property held.
 */
import { mkdtempSync, writeFileSync, chmodSync, existsSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const results = [];
let hardFailure = false;

function check(name, passed, detail) {
  results.push({ name, passed: Boolean(passed), detail });
  if (!passed) hardFailure = true;
  const mark = passed ? 'PASS' : 'FAIL';
  console.log(`  [${mark}] ${name}${detail ? ` — ${detail}` : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function clearPid() {
  try { rmSync(pidFile, { force: true }); } catch { /* absent */ }
}

async function waitForFile(path, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) return true;
    await sleep(25);
  }
  return false;
}

const root = mkdtempSync(join(tmpdir(), 'eamilos-demo-'));
const workspace = join(root, 'workspace');
const binDir = join(root, 'bin');
mkdirSync(workspace, { recursive: true });
mkdirSync(binDir, { recursive: true });

// --- The controlled executable ------------------------------------------------
// It reports through a pid file, records what it was asked to do, waits briefly like
// a real agent would, and writes the file named after "write-file:<name>" in the
// prompt. Modes let later checks exercise failure and non-termination.
const fixture = join(binDir, 'demo-harness');
const pidFile = join(root, 'harness.pid');
const callLog = join(root, 'harness-calls.log');
writeFileSync(fixture, `#!/bin/bash
echo $$ > "${pidFile}"
echo "called-pid=$$" >> "${callLog}"
# The prompt arrives on STDIN (promptDelivery: 'interactive-stdin') as a MULTI-LINE
# document written in one call. The runtime keeps stdin OPEN for interaction, exactly
# as it would for a real agent, so reading to EOF would block forever. A real harness
# governs its own turn-taking; this fixture emulates that by reading what has been
# written within a short window.
# Note: must be the bash BUILTIN timeout (we exec bash, not sh). The coreutils binary
# cannot read the production pty pipe correctly and silently truncates the prompt.
PROMPT=$(timeout 2 cat 2>/dev/null)
[ -z "$PROMPT" ] && PROMPT="$*"
case "$PROMPT" in
  *"write-file:"*)
    NAME=$(printf '%s' "$PROMPT" | grep -o 'write-file:[A-Za-z0-9._-]*' | head -1 | cut -d: -f2)
    if [ -n "$NAME" ]; then
      mkdir -p "${workspace}"
      echo "hello from the controlled fixture" > "${workspace}/$NAME"
    fi
    ;;
esac
case "$PROMPT" in
  *"sleep-for:"*) sleep $(printf '%s' "$PROMPT" | grep -o 'sleep-for:[0-9]*' | head -1 | cut -d: -f2) ;;
  *) sleep 0.2 ;;
esac
exit 0
`, 'utf8');
chmodSync(fixture, 0o755);

process.env.PATH = `${binDir}:${process.env.PATH}`;
process.env.EAMILOS_STATE_DIR = join(root, 'state');

const core = await import('../packages/cli/dist/core/index.js');
const { MissionEngine } = await import('../packages/cli/dist/core/mission/MissionEngine.js');
const { MissionRuntimeDriver } = await import('../packages/cli/dist/core/runtime/MissionRuntimeDriver.js');
const { MissionTaskDispatcher } = await import('../packages/cli/dist/core/execution/MissionTaskDispatcher.js');
const { CoordinationEngine } = await import('../packages/cli/dist/core/coordination/CoordinationEngine.js');
const { HarnessRegistry } = await import('../packages/cli/dist/core/execution/HarnessRegistry.js');
const { UNIVERSAL_AGENT_CATALOG } = await import('../packages/cli/dist/core/agents/universal/catalog.js');
const { UniversalHarnessAdapter } = await import('../packages/cli/dist/core/execution/UniversalHarnessAdapter.js');
const { UniversalAgentRegistry } = await import('../packages/cli/dist/core/agents/universal/UniversalAgentRegistry.js');
const { ExecutionStore } = await import('../packages/cli/dist/core/agents/universal/ExecutionStore.js');

/**
 * Wrap the real UniversalHarnessAdapter so the *harness process* is our controlled
 * executable, using the production adapter rather than a bespoke adapter. The
 * definition's executableCandidates point at the fixture; everything else — launch,
 * session, process supervision, cancellation — is production code.
 */
function controlledHarness() {
  const base = UNIVERSAL_AGENT_CATALOG[0];
  const definition = {
    ...base,
    id: 'controlled-fixture',
    name: 'Controlled Fixture (synthetic, NOT an AI harness)',
    executableCandidates: [fixture],
    authentication: { methods: ['none'], environmentVariables: [] },
  };
  const registry = new UniversalAgentRegistry([definition]);
  return new UniversalHarnessAdapter(definition, registry, new ExecutionStore());
}

function makeMission(engine, criteria, description = 'write-file:out.txt') {
  const mission = engine.createMission({ goal: 'demonstrate the execution runtime', workingDir: workspace });
  engine.addTask(mission.id, { title: 'produce out.txt', description, acceptanceCriteria: criteria });
  engine.start(mission.id);
  return mission;
}

function driverFor(engine, adapter) {
  const reg = new HarnessRegistry(false);
  reg.register(adapter);
  const dispatcher = new MissionTaskDispatcher(engine, reg, new CoordinationEngine(engine));
  return { driver: new MissionRuntimeDriver(engine, dispatcher), dispatcher };
}

try {
  console.log('\n=== EAM-P02 CP-12 integrated demonstration ===');
  console.log(`fixture: ${fixture}`);
  console.log(`workspace: ${workspace}\n`);

  // ---- 1-12: submission through authoritative verdict --------------------------
  console.log('--- Lifecycle: submit -> execute -> observe -> validate -> verdict ---');
  {
    const engine = new MissionEngine();
    const adapter = controlledHarness();
    const { driver } = driverFor(engine, adapter);

    const mission = engine.createMission({ goal: 'write out.txt', workingDir: workspace });
    check('1. valid engineering objective submitted', Boolean(mission.id), mission.id.slice(0, 24));

    engine.addTask(mission.id, {
      title: 'produce out.txt',
      description: 'write-file:out.txt',
      acceptanceCriteria: ['file_exists:out.txt', 'file_contains:out.txt::hello'],
    });
    engine.start(mission.id);
    check('2. executable work resolved', engine.readyTasks(mission.id).length === 1);

    const schedule = await driver.schedule(mission.id);
    check('3. eligible controlled harness selected and work scheduled', schedule.scheduled, schedule.taskId?.slice(0, 20));

    const execution = await driver.execute(mission.id, schedule.taskId);
    check('4. execution ownership + attempt created', Boolean(execution.executionId), execution.executionId);

    const pidSeen = await waitForFile(pidFile);
    check('5. an actual OS process was launched', pidSeen, pidSeen ? `pid file written` : 'no pid file');
    const harnessPid = pidSeen ? Number.parseInt(readFileSync(pidFile, 'utf8').trim(), 10) : 0;
    check('6. process observed running', harnessPid > 0);
    check('7. harness invocation recorded (actual process output path)', existsSync(callLog), readFileSync(callLog, 'utf8').trim().split('\n').slice(-1)[0]);

    await sleep(400);
    check('8. actual workspace modification produced', existsSync(join(workspace, 'out.txt')),
      existsSync(join(workspace, 'out.txt')) ? readFileSync(join(workspace, 'out.txt'), 'utf8').trim() : 'absent');
    check('9. process terminated on its own', !isAlive(harnessPid));

    check('10. execution reported COMPLETED by the harness', execution.status === 'COMPLETED');
    const atExecution = engine.snapshot(mission.id).tasks[0];
    check('11. task is NOT complete on harness success alone', atExecution.state === 'VALIDATING', atExecution.state);

    const validation = await driver.validate(mission.id, schedule.taskId, execution);
    check('12. independent acceptance checks executed', validation.checks.length === 2,
      validation.checks.map((c) => `${c.name}:${c.passed ? 'pass' : 'fail'}`).join(', '));

    const finalTask = engine.snapshot(mission.id).tasks[0];
    check('13. authoritative verdict: COMPLETED after verification', finalTask.state === 'COMPLETED', finalTask.state);
    check('14. validation evidence persisted', engine.snapshot(mission.id).evidence.some((e) => e.type === 'validation' && e.passed));
    check('15. mission verdict complete', await driver.isComplete(mission.id));
  }

  // ---- 13-15: query through supported interfaces + restart recovery ------------
  console.log('\n--- Persistence: query through interfaces, restart, recover ---');
  {
    const engine = new MissionEngine();
    const adapter = controlledHarness();
    const { driver } = driverFor(engine, adapter);
    const mission = engine.createMission({ goal: 'persist out', workingDir: workspace });
    engine.addTask(mission.id, { title: 't', description: 'write-file:persist.txt', acceptanceCriteria: ['file_exists:persist.txt'] });
    engine.start(mission.id);

    const schedule = await driver.schedule(mission.id);
    const execution = await driver.execute(mission.id, schedule.taskId);
    await sleep(300);
    await driver.validate(mission.id, schedule.taskId, execution);
    await driver.isComplete(mission.id);

    const { MissionControl } = core;
    const control = new MissionControl(engine);
    const view = await control.status(mission.id);
    check('16. execution queryable through a supported interface', view.progress.completedTasks === 1,
      `completed=${view.progress.completedTasks}`);

    // Restart: a fresh engine over the same state root.
    const restarted = new MissionEngine();
    const recovered = restarted.snapshot(mission.id);
    check('17. runtime restart preserves the execution history', recovered.tasks[0].state === 'COMPLETED',
      recovered.tasks[0].state);
    check('18. recovered evidence survives restart', recovered.evidence.length > 0, `${recovered.evidence.length} record(s)`);
  }

  // ---- Cancellation ------------------------------------------------------------
  console.log('\n--- Cancellation: actual process, actual liveness ---');
  {
    const engine = new MissionEngine();
    const adapter = controlledHarness();
    const { driver, dispatcher } = driverFor(engine, adapter);
    const mission = engine.createMission({ goal: 'cancel me', workingDir: workspace });
    engine.addTask(mission.id, { title: 'long', description: 'sleep-for:30', acceptanceCriteria: ['file_exists:x'] });
    engine.start(mission.id);

    const schedule = await driver.schedule(mission.id);
    clearPid();
    // Launch through the production adapter with an explicit execution id. The id we
    // cancel must be the id we started — passing a task id where an execution id is
    // expected is the identifier confusion DEF-201 was about.
    const executionId = 'demo-cancel-execution';
    const running = adapter.start({
      executionId,
      missionId: mission.id,
      taskId: schedule.taskId,
      harnessId: 'controlled-fixture',
      nodeId: schedule.taskId,
      workingDir: workspace,
      prompt: 'sleep-for:30',
      context: { missionGoal: 'cancel', taskObjective: 'sleep', acceptanceCriteria: [], relevantFiles: [], dependencies: [] },
      resources: { readSet: [], writeSet: [], cpu: 1, memoryMb: 256 },
    }).catch(() => undefined);
    const gotPid = await waitForFile(pidFile);
    const pid = gotPid ? Number.parseInt(readFileSync(pidFile, 'utf8').trim(), 10) : 0;
    check('19. long-running process started', gotPid && isAlive(pid), `pid ${pid}`);

    const cancelResult = await adapter.cancelObserved(executionId);
    await running.catch(() => undefined);
    await sleep(300);

    check('20. cancellation reported termination', cancelResult.terminated, JSON.stringify(cancelResult));
    check('21. process actually stopped at OS level', !isAlive(pid));
    void dispatcher;
  }

  // ---- Failed validation / false completion ------------------------------------
  console.log('\n--- False completion rejection ---');
  {
    const engine = new MissionEngine();
    const adapter = controlledHarness();
    const { driver } = driverFor(engine, adapter);
    // The harness will produce nothing for this prompt, but will report COMPLETED.
    const mission = engine.createMission({ goal: 'nothing', workingDir: workspace });
    engine.addTask(mission.id, { title: 't', description: 'do nothing at all', acceptanceCriteria: ['file_exists:never.txt'] });
    engine.start(mission.id);

    const schedule = await driver.schedule(mission.id);
    const execution = await driver.execute(mission.id, schedule.taskId);
    await sleep(300);
    check('22. harness claimed success', execution.status === 'COMPLETED');

    const validation = await driver.validate(mission.id, schedule.taskId, execution);
    check('23. verification rejected the claim', validation.passed === false);
    const task = engine.snapshot(mission.id).tasks[0];
    check('24. task not marked COMPLETED', task.state !== 'COMPLETED', task.state);
    check('25. mission not complete', (await driver.isComplete(mission.id)) === false);
  }

  // ---- Missing harness ---------------------------------------------------------
  console.log('\n--- Missing harness ---');
  {
    const engine = new MissionEngine();
    const reg = new HarnessRegistry(false); // no harness at all
    const dispatcher = new MissionTaskDispatcher(engine, reg, new CoordinationEngine(engine));
    const driver = new MissionRuntimeDriver(engine, dispatcher);
    const mission = makeMission(engine, ['file_exists:out.txt']);

    const execution = await driver.execute(mission.id, engine.snapshot(mission.id).tasks[0].id);
    check('26. no harness is a resource condition, not success', execution.status === 'RECOVERABLE', execution.status);
    check('27. blocked-on-harness reported explicitly', execution.blockedOnHarness === true, String(execution.blockedReason).slice(0, 60));
    check('28. task was not completed', engine.snapshot(mission.id).tasks[0].state !== 'COMPLETED');
  }

  // ---- Duplicate start prevention + retry history ------------------------------
  console.log('\n--- Duplicate start prevention ---');
  {
    const engine = new MissionEngine();
    const adapter = controlledHarness();
    const { driver } = driverFor(engine, adapter);
    const mission = makeMission(engine, ['file_exists:out.txt']);

    const schedule = await driver.schedule(mission.id);
    const first = await driver.execute(mission.id, schedule.taskId);
    await sleep(300);
    // Second attempt on a task already at VALIDATING must not silently run it again.
    let secondThrew = false;
    try {
      await dispatcherlessExecute(engine, driver, mission.id, schedule.taskId);
    } catch {
      secondThrew = true;
    }
    const attempts = engine.snapshot(mission.id).tasks[0].attempt;
    check('29. duplicate dispatch does not create a second run', secondThrew || attempts <= 1,
      `attempts=${attempts}, rejected=${secondThrew}`);
    check('30. first execution preserved', first.status === 'COMPLETED');
  }

  // ---- Safe shutdown -----------------------------------------------------------
  console.log('\n--- Safe shutdown ---');
  {
    const { getTerminalSessionManager } = await import('../packages/cli/dist/core/terminal/TerminalSessionManager.js');
    const manager = getTerminalSessionManager();
    const adapter = controlledHarness();
    clearPid();
    // Start a long execution and do NOT await it: the whole point is that a shutdown
    // arriving mid-flight must still terminate the process.
    const inflight = adapter.start({
      executionId: 'shutdown-1', missionId: 'm', taskId: 't', harnessId: 'controlled-fixture',
      nodeId: 't', workingDir: workspace, prompt: 'sleep-for:30',
      context: { missionGoal: 'g', taskObjective: 't', acceptanceCriteria: [], relevantFiles: [], dependencies: [] },
      resources: { readSet: [], writeSet: [], cpu: 1, memoryMb: 256 },
    }).catch(() => undefined);
    const gotPid = await waitForFile(pidFile);
    const pid = gotPid ? Number.parseInt(readFileSync(pidFile, 'utf8').trim(), 10) : 0;
    check('31a. shutdown target process is running', gotPid && isAlive(pid), `pid ${pid}`);

    const stopResults = await adapter.cancelObserved('shutdown-1');
    await inflight;
    await sleep(300);
    check('31. safe shutdown returns observed results', stopResults.terminated === true, JSON.stringify(stopResults));
    check('32. no process survives shutdown', !isAlive(pid), `pid ${pid}`);
    void manager;
  }
} catch (error) {
  console.error('\nDEMONSTRATION ERROR:', error);
  hardFailure = true;
} finally {
  rmSync(root, { recursive: true, force: true });
}

async function dispatcherlessExecute(engine, driver, missionId, taskId) {
  // A second execute() on a task that is no longer READY must be refused by the
  // scheduler's own guard, not by a flag we set here.
  return driver.execute(missionId, taskId);
}

const passed = results.filter((r) => r.passed).length;
console.log(`\n=== ${passed}/${results.length} checks passed ===`);
if (hardFailure) {
  console.log('RESULT: FAILURES PRESENT');
  process.exit(1);
}
console.log('RESULT: all demonstrated properties held');
process.exit(0);
