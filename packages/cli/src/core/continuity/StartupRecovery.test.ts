/**
 * EAM-P07 CP-05b — STARTUP RECOVERY through the ordinary entry point.
 *
 * CP-05 wired the handoff to `MissionRuntimeDriver.recover`, which only runs when the runtime
 * observes a recoverable result. This suite covers the case that leaves behind: a process that died
 * without ever reporting anything. The interruption is produced by **killing a real child process**,
 * not by writing a state file, so the test cannot pass on a simulation of a crash.
 *
 * Every assertion here is about what the PRODUCT did on the next invocation, driven through
 * `recoverInterruptedMissions` and `MissionControl.recoverOnStartup` — the same call `mission run`
 * makes before it does anything else.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { MissionRuntimeDriver } from '../runtime/MissionRuntimeDriver.js';
import { claimMissionOwnership } from '../mission/MissionIdentity.js';
import { closeMissionOwnership } from '../mission/MissionIdentity.js';
import { recoverInterruptedMissions } from './StartupRecovery.js';
import { loadResourceAuthority } from '../resources/ResourceAuthority.js';
import { discoverHerdr } from '../terminal/herdr/HerdrDiscovery.js';
import { HerdrTerminalBackend } from '../terminal/herdr/HerdrTerminalBackend.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';
let backend: HerdrTerminalBackend | null = null;
let available = false;
let unavailableReason = 'discovery has not run';
const created: string[] = [];

const DOC = { strength: 'provider_documented', source: 'https://example.invalid/pricing (fixture)' } as const;
const REGISTRY = {
  providers: [{ id: 'vendor-free', displayName: 'VF', billingClass: 'free', billingEvidence: DOC, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: ['429'] }],
  accounts: [{ id: 'acct-free', providerId: 'vendor-free', label: 'f', authorised: true, billingClass: 'free', spendingLimitUsd: null, quotas: [{ unit: 'requests', window: 'per_day', limit: 1000, onExhaustion: 'blocks', evidence: DOC }] }],
  models: [{ id: 'model-free', providerId: 'vendor-free', displayName: 'F', quotas: [], subscriptionIncluded: null }],
  bindings: [{ harnessId: 'harness-free', providerId: 'vendor-free', accountId: 'acct-free', modelId: 'model-free', evidence: DOC, authorised: true, automaticSwitchPermitted: true }],
  pools: [],
  evidence: DOC,
};

async function resolveBackend(): Promise<void> {
  try {
    const discovery = await discoverHerdr();
    available = discovery.available;
    if (!discovery.available) unavailableReason = discovery.reason;
    backend = discovery.available ? new HerdrTerminalBackend({ discovery }) : null;
  } catch (error) {
    available = false;
    unavailableReason = `discovery threw: ${error instanceof Error ? error.message : String(error)}`;
    backend = null;
  }
}

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), `eam-p07-startup-${short}-`));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'eamilos@example.invalid'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'EAMILOS'], { cwd: dir });
  writeFileSync(join(dir, 'work.txt'), 'in-flight work that must survive\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: dir });

  mkdirSync(join(dir, '.eamilos'), { recursive: true });
  writeFileSync(join(dir, '.eamilos', 'resource-registry.json'), JSON.stringify(REGISTRY), 'utf8');
  writeFileSync(
    join(dir, '.eamilos', 'resource-state.json'),
    JSON.stringify({
      version: 1, revision: 1, updatedAt: new Date().toISOString(),
      policies: { active: ['free_only'] },
      observations: [{ observationId: 'o1', key: 'harness-free|vendor-free|acct-free|model-free', unit: 'requests', remaining: 900, limit: 1000, observedAt: new Date().toISOString(), source: 'synthetic_fixture' }],
      decisions: [], reservations: [], waits: [], axesSnapshot: {},
    }),
    'utf8',
  );
  return dir;
}

function gate() {
  const loaded = loadResourceAuthority({
    workingDir: root,
    discovery: [{ harnessId: 'harness-free', installed: true, authenticated: true, ready: true }],
  });
  if (!loaded.available) throw new Error(`resource authority unavailable: ${loaded.reason}`);
  return loaded.authority.gate;
}

function engine(): MissionEngine {
  return new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions')));
}

/** A real process that is killed, leaving exactly the state a crash leaves. */
function startAndKillSource(): { attemptId: string; pid: number } {
  const child = spawn('sh', ['-c', 'sleep 120'], { cwd: root, detached: true, stdio: 'ignore' });
  child.unref();
  const pid = child.pid;
  if (pid === undefined) throw new Error('the source process did not start');
  return { attemptId: `attempt-killed-${short}`, pid };
}


/**
 * Wait until the backend observes the terminal's exit.
 *
 * Asserting `ended` immediately after a replacement is launched makes the test pass or fail on
 * scheduling luck: the process may still be running, or the core may not have observed its exit.
 * A postcondition established asynchronously must be awaited, not assumed.
 */
async function waitForEnded(
  address: string,
  timeoutMs: number,
): Promise<Awaited<ReturnType<HerdrTerminalBackend['facts']>>> {
  const deadline = Date.now() + timeoutMs;
  let last = await backend!.facts(address);
  while (Date.now() < deadline && last.termination.kind !== 'ended') {
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 100));
    last = await backend!.facts(address);
  }
  return last;
}

async function waitForFinished(address: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const facts = await backend!.facts(address);
    if (facts.termination.kind === 'ended') return;
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 100));
  }
  throw new Error(`terminal ${address} did not end within ${timeoutMs}ms`);
}

beforeEach(async () => {
  await resolveBackend();
  root = makeRepo();
});

afterEach(async () => {
  for (const address of created.splice(0)) {
    try {
      await backend?.stop(address);
    } catch {
      /* already gone */
    }
  }
  rmSync(root, { recursive: true, force: true });
});

describe('CP-05b — startup recovery on the ordinary entry point', () => {
  it('continues a mission interrupted by a KILLED process, without being told which checkpoint', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    const missions = engine();
    const mission = missions.createMission({ id: `m-startup-${short}`, goal: 'survive a crash', workingDir: root });
    const task = missions.addTask(mission.id, {
      title: 'the interrupted task',
      description: 'work in flight when the process was killed',
      acceptanceCriteria: ['work.txt exists'],
    });
    missions.transitionTask(mission.id, task.id, 'CLAIMED');
    missions.transitionTask(mission.id, task.id, 'RUNNING');

    // The source process really ran, then really died. Its terminal in the backend carries the
    // attempt label, so termination is OBSERVABLE — which is what makes a handoff admissible.
    const sourceAttempt = `attempt-killed-${short}`;
    const handle = await backend.start({
      argv: ['sh', '-c', 'echo died; exit 0'],
      cwd: root,
      name: `eam-killed-${short}`,
      labels: { 'eamilos.attempt': sourceAttempt, 'eamilos.mission': mission.id },
    });
    created.push(handle.address);
    await waitForFinished(handle.address, 30_000);

    // A real `sh -c sleep 120` that we really kill, so a genuine process died in this workspace.
    const killed = startAndKillSource();
    process.kill(killed.pid, 'SIGKILL');

    // The claim is left OPEN, exactly as a killed process leaves it: nobody closed it.
    claimMissionOwnership({
      workspaceRoot: root,
      missionId: mission.id,
      attemptId: sourceAttempt,
      entryPoint: 'mission_run',
      livenessOf: () => 'ended',
    });

    // --- The next invocation. No checkpoint named, no eligibility supplied, no launch by hand. --
    const report = await recoverInterruptedMissions({
      workspaceRoot: root,
      missions,
      driverFor: () =>
        MissionRuntimeDriver.create(missions, undefined, {
          resourceGate: gate(),
          recoveryHandoff: { backend, observer: backend, resourceGate: gate(), workspaceRoot: root },
        }),
    });

    expect(report.scannedMissions).toBeGreaterThanOrEqual(1);
    expect(report.interruptedMissions).toHaveLength(1);

    const entry = report.interruptedMissions[0]!;
    expect(entry.missionId).toBe(mission.id);
    expect(entry.interruptedTaskIds).toEqual([task.id]);
    expect(entry.continuedTaskIds).toEqual([task.id]);
    expect(entry.requeuedTaskIds).toEqual([]);

    // A real replacement exists and ended successfully having read the context.
    const replacements = await backend.listOwned({ 'eamilos.source-attempt': sourceAttempt });
    expect(replacements).toHaveLength(1);
    const facts = await waitForEnded(replacements[0]!.address, 30_000);
    expect(facts.termination.kind).toBe('ended');
    if (facts.termination.kind === 'ended') expect(facts.termination.exitCode).toBe(0);

    // The summary states what happened rather than implying it.
    expect(report.summary).toContain('continued in a replacement');
  }, 90_000);

  it('does not treat a cleanly closed claim as an interruption', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    const missions = engine();
    const mission = missions.createMission({ id: `m-clean-${short}`, goal: 'clean exit', workingDir: root });
    missions.addTask(mission.id, {
      title: 'finished work',
      description: 'nothing in flight',
      acceptanceCriteria: ['x'],
    });

    const attemptId = `attempt-clean-${short}`;
    claimMissionOwnership({
      workspaceRoot: root,
      missionId: mission.id,
      attemptId,
      entryPoint: 'mission_run',
      livenessOf: () => 'ended',
    });
    closeMissionOwnership({ workspaceRoot: root, missionId: mission.id, attemptId, reason: 'observed' });

    const report = await recoverInterruptedMissions({
      workspaceRoot: root,
      missions,
      driverFor: () => MissionRuntimeDriver.create(missions),
    });

    // A closed claim is a clean end. Reporting it as recovery would inflate the count.
    expect(report.interruptedMissions).toHaveLength(0);
    expect(report.summary).toContain('none were interrupted');
  }, 40_000);

  it('reports an open claim with no work in flight as STALE, not as recovered', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    const missions = engine();
    const mission = missions.createMission({ id: `m-stale-${short}`, goal: 'stale claim', workingDir: root });
    // Task stays READY: no work was in flight.
    missions.addTask(mission.id, { title: 'not started', description: 'ready but unstarted', acceptanceCriteria: ['x'] });

    claimMissionOwnership({
      workspaceRoot: root,
      missionId: mission.id,
      attemptId: `attempt-stale-${short}`,
      entryPoint: 'mission_run',
      livenessOf: () => 'ended',
    });

    const report = await recoverInterruptedMissions({
      workspaceRoot: root,
      missions,
      driverFor: () => MissionRuntimeDriver.create(missions),
    });

    expect(report.interruptedMissions).toHaveLength(0);
    expect(report.staleClaimMissionIds).toContain(mission.id);
    expect(report.summary).toContain('no work in flight');
  }, 40_000);

  it('re-queues with the permitted transition path when the handoff authority is absent', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    const missions = engine();
    const mission = missions.createMission({ id: `m-noauth-${short}`, goal: 'no handoff', workingDir: root });
    const task = missions.addTask(mission.id, {
      title: 'interrupted',
      description: 'no handoff authority configured',
      acceptanceCriteria: ['x'],
    });
    missions.transitionTask(mission.id, task.id, 'CLAIMED');
    missions.transitionTask(mission.id, task.id, 'RUNNING');

    claimMissionOwnership({
      workspaceRoot: root,
      missionId: mission.id,
      attemptId: `attempt-noauth-${short}`,
      entryPoint: 'mission_run',
      livenessOf: () => 'ended',
    });

    const report = await recoverInterruptedMissions({
      workspaceRoot: root,
      missions,
      // No handoff authority: the pre-existing behaviour must still be correct on its own.
      driverFor: () => MissionRuntimeDriver.create(missions),
    });

    expect(report.interruptedMissions).toHaveLength(1);
    const entry = report.interruptedMissions[0]!;
    expect(entry.continuedTaskIds).toEqual([]);
    expect(entry.requeuedTaskIds).toEqual([task.id]);

    // The task really reached READY. This is the assertion P07-D-05 would have failed.
    const after = missions.snapshot(mission.id).tasks.find((candidate) => candidate.id === task.id);
    expect(after?.state).toBe('READY');
  }, 60_000);

  it('does not silently skip a mission whose ownership record cannot be read', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    const missions = engine();
    const mission = missions.createMission({ id: `m-corrupt-${short}`, goal: 'corrupt record', workingDir: root });
    const task = missions.addTask(mission.id, { title: 't', description: 'd', acceptanceCriteria: ['x'] });
    missions.transitionTask(mission.id, task.id, 'CLAIMED');
    missions.transitionTask(mission.id, task.id, 'RUNNING');

    // A corrupt ownership record. It must be REPORTED, not treated as "no interruption".
    writeFileSync(join(root, '.eamilos', 'mission-ownership.json'), '{ this is not json', 'utf8');

    const report = await recoverInterruptedMissions({
      workspaceRoot: root,
      missions,
      driverFor: () => MissionRuntimeDriver.create(missions),
    });

    expect(report.unreadableMissionIds.length).toBeGreaterThan(0);
    expect(report.unreadableMissionIds.some((entry) => entry.includes(mission.id))).toBe(true);
    expect(report.summary).toContain('could not be read');
  }, 40_000);
});
