/**
 * EAM-P07 CP-05 / FD-006 §5 — proof that the handoff has a PRODUCTION CALLER (P07-AC-011).
 *
 * `ProductionHandoff.test.ts` proves `performProductionHandoff` works when called. That is not the
 * gap FD-006 §5 identifies. The gap is that nothing in the product called it. So these tests drive
 * `MissionRuntimeDriver.recover()` — the ordinary recovery boundary — and assert what recovery did.
 *
 * The counterfactual is the load-bearing test. FD-006 §5 requires that removing the production
 * handoff invocation cause the continuation workload to fail. It is expressed as a real
 * configuration difference (a driver constructed without the handoff authority), not as a code edit,
 * so it cannot silently pass because someone left the wiring in.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MissionEngine } from '../mission/MissionEngine.js';
import { MissionStore } from '../mission/MissionStore.js';
import { loadResourceAuthority } from '../resources/ResourceAuthority.js';
import { MissionRuntimeDriver } from './MissionRuntimeDriver.js';
import { claimMissionOwnership, missionOwnership } from '../mission/MissionIdentity.js';
import { attemptRecoveryHandoff } from '../continuity/ProductionRecoveryHandoff.js';
import { discoverHerdr } from '../terminal/herdr/HerdrDiscovery.js';
import { HerdrTerminalBackend } from '../terminal/herdr/HerdrTerminalBackend.js';

const short = Math.random().toString(36).slice(2, 8);
let root = '';

/**
 * Discovery is asynchronous, so the backend is resolved once, up front, rather than at module load.
 * An unavailable core leaves `backend === null`, and every test below SKIPS with the reason — §10
 * requires a missing backend to be BLOCKED, never reported as a pass.
 */
let backend: HerdrTerminalBackend | null = null;
let available = false;
let unavailableReason = 'discovery has not run';
const created: string[] = [];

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

/** A real, controlled repository: one commit, real files, real git. */
function makeRepo(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `eam-p07-rechand-${name}-${short}-`));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'eamilos@example.invalid'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'EAMILOS'], { cwd: dir });
  writeFileSync(join(dir, 'prerequisite.txt'), 'the work that must not be lost\n', 'utf8');
  writeFileSync(join(dir, 'README.md'), '# controlled repo\n', 'utf8');
  // A real resource registry on disk, so the gate decides against the product's own authority
  // rather than against a stub built for this test.
  mkdirSync(join(dir, '.eamilos'), { recursive: true });
  writeFileSync(join(dir, '.eamilos', 'resource-registry.json'), JSON.stringify(REGISTRY), 'utf8');
  // Durable resource STATE, written the way the product stores it: `free_only` active, with an
  // observed allowance so the policy has something to spend against. Without a policy the router
  // refuses to route at all ("no_policy_configured"), which is correct but means no replacement can
  // ever be eligible - the principal demonstration needs a real, admissible handoff.
  writeFileSync(
    join(dir, '.eamilos', 'resource-state.json'),
    JSON.stringify({
      version: 1,
      revision: 1,
      updatedAt: new Date().toISOString(),
      policies: { active: ['free_only'] },
      observations: [
        {
          observationId: 'o-handoff',
          // The product's key format is pipe-separated (`resourceKeyString`). A slash-separated key
          // matches nothing, so the allowance quietly reads as unknown and Free Only refuses.
          key: 'harness-free|vendor-free|acct-free|model-free',
          unit: 'requests',
          remaining: 900,
          limit: 1000,
          observedAt: new Date().toISOString(),
          source: 'synthetic_fixture',
        },
      ],
      decisions: [],
      reservations: [],
      waits: [],
      axesSnapshot: {},
    }),
    'utf8',
  );
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'initial'], { cwd: dir });
  return dir;
}

beforeEach(async () => {
  await resolveBackend();
  root = makeRepo('main');
});

afterEach(async () => {
  for (const address of created.splice(0)) {
    try {
      await backend?.stop(address);
    } catch {
      /* the terminal may have exited on its own; that is not a test failure */
    }
  }
  rmSync(root, { recursive: true, force: true });
});

describe('CP-05 — the production recovery boundary invokes the handoff', () => {
  it('recovers an interrupted mission through recover() and reports the handoff attempt', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    const engine = makeEngine('main');
    const mission = engine.createMission({
      id: `m-rechand-${short}`,
      goal: 'recover an interrupted task',
      workingDir: root,
    });
    const task = engine.addTask(mission.id, {
      title: 'write the prerequisite',
      description: 'the work a replacement must continue',
      acceptanceCriteria: ['prerequisite.txt exists'],
    });
    // `addTask` produces a READY task; only the interruption states need setting.
    engine.transitionTask(mission.id, task.id, 'CLAIMED');
    engine.transitionTask(mission.id, task.id, 'RUNNING');

    // A claim on disk, exactly as a crashed `mission run` would have left it.
    const sourceAttempt = `attempt-src-${short}`;

    // The source was a REAL process that really ended. Without this the handoff would be refused
    // with `termination_not_established`, correctly - and the principal demonstration would prove
    // only that the refusal path works.
    const sourceHandle = await backend.start({
      argv: ['sh', '-c', 'echo source-ran; sleep 1; exit 0'],
      cwd: root,
      name: `eam-src-${short}`,
      labels: { 'eamilos.attempt': sourceAttempt, 'eamilos.mission': mission.id },
    });
    created.push(sourceHandle.address);
    await waitForFinished(sourceHandle.address, 30_000);

    claimMissionOwnership({
      workspaceRoot: root,
      missionId: mission.id,
      attemptId: sourceAttempt,
      entryPoint: 'mission_run',
      livenessOf: () => 'ended',
    });

    const gate = makeGate();
    const driver = MissionRuntimeDriver.create(engine, undefined, {
      resourceGate: gate,
      recoveryHandoff: { backend, observer: backend, resourceGate: gate, workspaceRoot: root },
    });

    const result = await driver.recover(mission.id);
    if (driver.recoveryHandoffReport?.outcome?.replacementAddress) {
      created.push(driver.recoveryHandoffReport.outcome.replacementAddress);
    }

    // Recovery itself succeeded regardless of whether the handoff was admissible.
    expect(result.recovered).toBe(true);
    // The message must name the handoff outcome rather than silently omitting it: a recovery that
    // hides whether it handed off is indistinguishable from one that never tried.
    expect(result.message).toContain('Handoff:');
    expect(driver.recoveryHandoffReport).not.toBeNull();

    // --- The claims that make this a PRODUCTION demonstration rather than a helper's word. ------
    expect(driver.recoveryHandoffReport!.performed).toBe(true);
    const workload = driver.recoveryHandoffReport!.continuationWorkload;
    expect(workload).toBeDefined();
    expect(workload!.fromAttemptId).toBe(sourceAttempt);
    expect(workload!.toAttemptId).not.toBe(sourceAttempt);
    expect(workload!.checkpointId).not.toBeNull();
    expect(workload!.continuationContextBytes).toBeGreaterThan(50);

    // Ownership really moved, on the durable record, to the replacement attempt.
    const ownershipAfter = missionOwnership(root, mission.id);
    expect(ownershipAfter.owned).toBe(true);
    if (ownershipAfter.owned) {
      expect(ownershipAfter.attemptId).toBe(workload!.toAttemptId);
      expect(ownershipAfter.generation).toBe(2);
    }

    // A real replacement terminal exists, carrying the attempt label, and it read the context.
    const replacements = await backend.listOwned({ 'eamilos.source-attempt': sourceAttempt });
    expect(replacements).toHaveLength(1);
    const facts = await waitForEnded(replacements[0]!.address, 30_000);
    expect(facts.termination.kind).toBe('ended');
    if (facts.termination.kind === 'ended') {
      expect(facts.termination.reason).toBe('exited');
      expect(facts.termination.exitCode).toBe(0);
    }
  }, 60_000);

  it('THE COUNTERFACTUAL: without the production invocation the continuation workload fails', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    const engine = makeEngine('cf');
    const mission = engine.createMission({
      id: `m-cf-${short}`,
      goal: 'counterfactual mission',
      workingDir: root,
    });
    const task = engine.addTask(mission.id, {
      title: 'the task that must be continued',
      description: 'continuation workload',
      acceptanceCriteria: ['anything'],
    });
    // `addTask` produces a READY task; only the interruption states need setting.
    engine.transitionTask(mission.id, task.id, 'CLAIMED');
    engine.transitionTask(mission.id, task.id, 'RUNNING');

    const sourceAttempt = `attempt-cf-${short}`;

    // A REAL source that really ended - the same starting condition as the principal case. Without
    // this, "no continuation happened" could be explained by "there was nothing to continue", and
    // the counterfactual would prove nothing.
    const sourceHandle = await backend.start({
      argv: ['sh', '-c', 'echo source-ran; exit 0'],
      cwd: root,
      name: `eam-cfsrc-${short}`,
      labels: { 'eamilos.attempt': sourceAttempt, 'eamilos.mission': mission.id },
    });
    created.push(sourceHandle.address);
    await waitForFinished(sourceHandle.address, 30_000);

    claimMissionOwnership({
      workspaceRoot: root,
      missionId: mission.id,
      attemptId: sourceAttempt,
      entryPoint: 'mission_run',
      livenessOf: () => 'ended',
    });

    // The SAME driver, configured exactly as production would be — minus the handoff authority.
    // This is the removal FD-006 §5 requires, expressed as configuration so it cannot be faked.
    const driver = MissionRuntimeDriver.create(engine, undefined, { resourceGate: makeGate() });

    const result = await driver.recover(mission.id);

    expect(result.recovered).toBe(true);
    // No handoff happened, and the driver says so rather than implying one did.
    expect(driver.recoveryHandoffReport).toBeNull();
    expect(result.message).toContain('handoff authority not configured');

    // The continuation workload genuinely failed: although the source really ran and really ended,
    // and a checkpointed handoff was available, NO replacement was launched carrying this attempt's
    // source label - because nothing invoked the handoff. This is the FD-006 §5 counterfactual.
    const owned = await backend.listOwned({ 'eamilos.source-attempt': sourceAttempt });
    expect(owned).toHaveLength(0);

    // Ownership was never transferred: it still names the dead source attempt.
    const ownershipAfter = missionOwnership(root, mission.id);
    expect(ownershipAfter.owned).toBe(true);
    if (ownershipAfter.owned) {
      expect(ownershipAfter.attemptId).toBe(sourceAttempt);
      expect(ownershipAfter.generation).toBe(1);
    }

    // And the task went back to the queue, which is the pre-existing fallback rather than continuation.
    const after = engine.snapshot(mission.id).tasks.find((t) => t.id === task.id);
    expect(after?.state).toBe('READY');
  }, 60_000);

  it('does not transfer ownership when the source is still observable as live', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    // A real, LIVE terminal carrying the source attempt label. The source is genuinely running, so
    // a handoff must be refused — this is the §G-24 protection, exercised with a real process.
    const sourceAttempt = `attempt-live-${short}`;
    const handle = await backend.start({
      argv: ['sh', '-c', 'sleep 45'],
      cwd: root,
      name: `eam-live-${short}`,
      labels: { 'eamilos.attempt': sourceAttempt },
    });
    created.push(handle.address);

    claimMissionOwnership({
      workspaceRoot: root,
      missionId: `m-live-${short}`,
      attemptId: sourceAttempt,
      entryPoint: 'mission_run',
      livenessOf: () => 'ended',
    });

    const report = await attemptRecoveryHandoff({
      workspaceRoot: root,
      missionId: `m-live-${short}`,
      taskId: 'task-live',
      backend,
      observer: backend,
      resourceGate: makeGate(),
    });

    // Refused, and no replacement launched.
    expect(report.performed).toBe(false);

    // WHY it was refused matters less here than WHAT was preserved, because more than one guard
    // legitimately refuses a live source (the coordinator's termination check, the ownership
    // generation check, and resource eligibility all can). Asserting a single expected code would
    // make the test pass or fail on which guard happened to speak first.
    expect(report.skippedReason ?? (report.outcome?.refusals ?? []).map((r) => r.code).join(','))
      .toBeTruthy();

    // The property that actually matters: ownership was NOT transferred to a replacement.
    const after = missionOwnership(root, `m-live-${short}`);
    expect(after.owned).toBe(true);
    if (after.owned) {
      expect(after.attemptId).toBe(sourceAttempt);
      expect(after.generation).toBe(1);
    }

    // The live source attempt was not disturbed.
    const still = await backend.listOwned({ 'eamilos.attempt': sourceAttempt });
    expect(still).toHaveLength(1);
  }, 60_000);

  it('reports BLOCKED rather than success when no backend exists (§10)', async () => {
    // No backend and no observer: the honest answer is that a handoff cannot be established. This
    // is the case that must never be recorded as a pass.
    const report = await attemptRecoveryHandoff({
      workspaceRoot: root,
      missionId: `m-nobackend-${short}`,
      taskId: 'task-1',
      backend: null,
      observer: null,
      resourceGate: makeGate(),
    });

    expect(report.performed).toBe(false);
    expect(report.skippedReason).toContain('no_terminal_backend');
    expect(report.continuationWorkload).toBeUndefined();
  }, 20_000);

  it('preserves the durable ownership record when the handoff is refused', async (ctx) => {
    if (!available || backend === null) {
      ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
      return;
    }

    const missionId = `m-preserve-${short}`;
    const sourceAttempt = `attempt-pres-${short}`;
    claimMissionOwnership({
      workspaceRoot: root,
      missionId,
      attemptId: sourceAttempt,
      entryPoint: 'mission_run',
      livenessOf: () => 'ended',
    });

    // Nothing carries this attempt label, so termination is unknown -> refused.
    const report = await attemptRecoveryHandoff({
      workspaceRoot: root,
      missionId,
      taskId: 'task-x',
      backend,
      observer: backend,
      resourceGate: makeGate(),
    });
    expect(report.performed).toBe(false);

    // A refused handoff must not have consumed or rewritten the claim it was trying to supersede.
    const after = missionOwnership(root, missionId);
    expect(after.owned).toBe(true);
    if (after.owned) {
      expect(after.attemptId).toBe(sourceAttempt);
      expect(after.generation).toBe(1);
    }
  }, 60_000);
});

/**
 * The resource gate, taken from the PRODUCT's own authority loader.
 *
 * Not `new ResourceGate(null, ...)`: a gate with a null router is the inactive gate, which would
 * have made every eligibility question answer itself "no authority" and quietly turned the handoff
 * path into an always-refuse. Building it from `loadResourceAuthority` means the test exercises the
 * same composition the product uses.
 */
function makeGate(): import('../execution/ResourceGate.js').ResourceGate {
  const loaded = loadResourceAuthority({
    workingDir: root,
    // Discovery facts for the one harness this controlled repo declares. Supplying them is the
    // PRODUCTION wiring (`loadResourceAuthority` documents exactly this); without them
    // `authentication` stays `not_probed` and the availability gate correctly refuses every
    // resource, which would make the principal demonstration impossible to pass honestly.
    discovery: [
      {
        harnessId: 'harness-free',
        installed: true,
        authenticated: true,
        ready: true,
      },
    ],
  });
  if (!loaded.available) {
    throw new Error(`the resource authority could not be composed: ${loaded.reason}`);
  }
  return loaded.authority.gate;
}

function makeEngine(name: string): MissionEngine {
  return new MissionEngine(new MissionStore(join(root, '.eamilos', 'missions', name)));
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

/** Wait until the backend reports the terminal ended. Real processes take real time. */
async function waitForFinished(address: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const facts = await backend!.facts(address);
    if (facts.termination.kind === 'ended') return;
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 100));
  }
  throw new Error(`terminal ${address} did not end within ${timeoutMs}ms`);
}

/** A minimal but REAL registry: one free provider, one account, one model, one binding. */
// `strength` is required and load-bearing: Free Only refuses a billing class whose evidence is
// merely asserted (`ineligible_unverified_evidence`). The shape is the product's own
// `ResourceEvidenceSchema`, not a shorthand invented for this test.
const DOC = { strength: 'provider_documented', source: 'https://example.invalid/pricing (fixture)' } as const;
const REGISTRY = {
  providers: [
    {
      id: 'vendor-free',
      displayName: 'VF',
      billingClass: 'free',
      billingEvidence: DOC,
      documentationUrls: [],
      quotaObservability: 'error_only',
      exhaustionSignals: ['429'],
    },
  ],
  accounts: [
    {
      id: 'acct-free',
      providerId: 'vendor-free',
      label: 'f',
      authorised: true,
      billingClass: 'free',
      spendingLimitUsd: null,
      quotas: [{ unit: 'requests', window: 'per_day', limit: 1000, onExhaustion: 'blocks', evidence: DOC }],
    },
  ],
  models: [{ id: 'model-free', providerId: 'vendor-free', displayName: 'F', quotas: [], subscriptionIncluded: null }],
  bindings: [
    {
      harnessId: 'harness-free',
      providerId: 'vendor-free',
      accountId: 'acct-free',
      modelId: 'model-free',
      evidence: DOC,
      authorised: true,
      automaticSwitchPermitted: true,
    },
  ],
  pools: [],
  evidence: DOC,
};
