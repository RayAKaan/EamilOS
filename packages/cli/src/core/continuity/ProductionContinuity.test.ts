/**
 * EAM-P06 CP-12 — production continuity composition.
 *
 * ## What Phase 05 left open, and what this closes
 *
 * Three subsystems shipped complete and tested with **no product caller**: `HandoffCoordinator`,
 * `RestartRecovery`, `NativeSessionContinuation` — all `NOT_WIRED`. This file asserts the two things
 * that make them *wired* rather than merely present:
 *
 *   1. `reconcileStartup()` produces a real recovery plan from real evidence, and
 *   2. unknown ownership **blocks** replacement instead of being silently treated as dead.
 *
 * It also asserts the §D.4 boundary: this composition adds no continuity policy of its own. If it
 * did, there would be two authorities.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { reconcileStartup, claimMissionAttempt, composeHandoff } from './ProductionContinuity.js';
import { RecoveryRegistry } from './RestartRecovery.js';
import type { HandoffDependencies, HandoffEnvironment, HandoffRequest } from './HandoffCoordinator.js';
import { EngineeringMemoryStore } from './EngineeringMemory.js';
import { DurableAttemptRegistry } from './DurableAttemptRegistry.js';

/**
 * Real dependencies, not `{} as never`.
 *
 * The first version of `composeHandoff` supplied `{} as never` for these, which type-checked and
 * never ran: the admissible-path test asserted admissibility and returned before
 * `coordinateHandoff` touched `deps.memory`. A cast that silences the compiler is not a dependency.
 */
let deps: HandoffDependencies;
let dir = '';
let memory: EngineeringMemoryStore;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'eam-cp12-deps-'));
  memory = new EngineeringMemoryStore(join(dir, 'memory.sqlite'));
  deps = {
    memory,
    checkpoints: {
      verify: () => ({
        integrityVerified: true,
        checkpointId: 'ck-001',
        sequence: 4,
        lifecycle: 'complete',
        problems: [],
      }),
    } as never,
  };
});

afterAll(() => {
  // The SQLite handle is a live file handle on Windows; close it before removing the directory,
  // otherwise the removal is an EPERM that says nothing about the code under test.
  memory.close();
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('startup reconciliation — observed, unknown, and absent are three different things', () => {
  it('plans recovery from real evidence', () => {
    const result = reconcileStartup({
      attempts: [{ missionId: 'm1', attemptId: 'a1', live: false, address: 't1' }],
      checkpointIds: ['ck-001.json', 'ck-002.json'],
      checkpointIntegrityVerified: true,
    });

    expect(result.plan.actions.length).toBeGreaterThan(0);
    expect(result.summary).toContain('2 checkpoint(s)');
    expect(result.summary).toContain('integrity verified');
  });

  it('treats unestablished ownership as UNKNOWN and blocks replacement (§G-24)', () => {
    const result = reconcileStartup({
      attempts: [
        { missionId: 'm1', attemptId: 'a1', live: false },
        // liveness could not be observed — this is NOT "dead"
        { missionId: 'm1', attemptId: 'a2', live: undefined },
      ],
      checkpointIds: ['ck-001.json'],
      checkpointIntegrityVerified: true,
    });

    expect(result.unknownOwnership).toEqual(['a2']);
    expect(result.summary).toMatch(/replacement is BLOCKED/);
    expect(result.summary).toContain('1 observed ended');
    expect(result.summary).toContain('1 with unestablished ownership');
  });

  it('reports a verified-live attempt as live rather than inferring death from silence', () => {
    const result = reconcileStartup({
      attempts: [{ missionId: 'm1', attemptId: 'a1', live: true }],
      checkpointIds: ['ck-001.json'],
      checkpointIntegrityVerified: true,
    });
    expect(result.summary).toContain('1 observed live');
    expect(result.unknownOwnership).toHaveLength(0);
  });

  it('does not claim checkpoint integrity it was not told about', () => {
    const result = reconcileStartup({
      attempts: [],
      checkpointIds: ['ck-001.json'],
      checkpointIntegrityVerified: false,
    });
    // The wording must not overstate: an unverified checkpoint is not a verified one.
    expect(result.summary).toContain('integrity NOT verified');
  });

  it('classifies an interrupted handoff as such, not as a plain process death', () => {
    const result = reconcileStartup({
      attempts: [],
      checkpointIds: [],
      checkpointIntegrityVerified: false,
      interruptedHandoffs: 1,
    });
    expect(result.plan.interruption).toBe('handoff_interrupted');
  });

  it('reports zero attempts without inventing work', () => {
    const result = reconcileStartup({ attempts: [], checkpointIds: [], checkpointIntegrityVerified: false });
    expect(result.summary).toContain('0 persisted attempt(s)');
    expect(result.unknownOwnership).toHaveLength(0);
  });
});

describe('attempt ownership — one claim across both authorities (CP-18)', () => {
  it('refuses a second attempt for a mission with one already active', () => {
    const memory = new RecoveryRegistry();
    const durable = new DurableAttemptRegistry({ persistPath: dir });
    const records = { memory, durable };

    const first = claimMissionAttempt({ missionId: 'm1', attemptId: 'a1', livenessOf: () => 'unknown' }, records);
    expect(first.accepted).toBe(true);
    expect(first.decidedBy).toBe('durable');

    const second = claimMissionAttempt({ missionId: 'm1', attemptId: 'a2', livenessOf: () => 'unknown' }, records);
    expect(second.accepted).toBe(false);
    expect(second.refusal).toBe('duplicate_in_process');
  });
});

describe('handoff — admissibility comes from the existing coordinator, not from this module', () => {
  const request: HandoffRequest = {
    missionId: 'm1',
    workspaceId: 'w1',
    sourceAttempt: { attemptId: 'a1', harnessId: 'claude-code' },
    replacement: { attemptId: 'a2', harnessId: 'gemini-cli' },
    authorization: { authority: 'system_authority', by: 'resource-policy' },
    cause: 'resource_exhaustion',
    manual: false,
  };

  const baseEnvironment: HandoffEnvironment = {
    now: '2026-12-10T00:00:00.000Z',
    termination: { kind: 'process_exited', exitCode: 0 } as never,
    checkpoint: { checkpointId: 'ck-001', sequence: 1, stable: true, integrityVerified: true },
    workspace: { reconciled: true, blockingReasons: [] },
    replacement: { eligible: true, eligibilityReason: 'available', resourcePolicyAllows: true, policyReason: 'within budget' },
    // A reservation must be held by the REPLACEMENT before ownership can transfer; a source-held
    // reservation is refused as `reservation_held_by_other` (verified by this test failing).
    reservation: { held: true, holder: 'a2', resourceKey: 'claude:free' },
  };

  it('refuses a handoff whose termination was not established, and says why', () => {
    const result = composeHandoff(
      {
        request,
        environment: {
          ...baseEnvironment,
          termination: { kind: 'unknown', why: 'connection lost' } as never,
        },
      },
      deps,
      () => null,
    );
    expect(result.admissibility.admissible).toBe(false);
    expect(result.outcome).toBeNull();
    // A refusal with a code is the difference between "cannot continue" and "cannot continue because…"
    expect(result.admissibility.refusals.length).toBeGreaterThan(0);
    expect(result.admissibility.refusals[0]!.code).toBe('termination_not_established');
  });

  it('refuses a handoff with no suitable checkpoint rather than transferring nothing', () => {
    const result = composeHandoff(
      { request, environment: { ...baseEnvironment, checkpoint: null } },
      deps,
      () => null,
    );
    expect(result.admissibility.admissible).toBe(false);
  });

  it('refuses when the workspace was not reconciled', () => {
    const result = composeHandoff(
      {
        request,
        environment: { ...baseEnvironment, workspace: { reconciled: false, blockingReasons: ['dirty merge'] } },
      },
      deps,
      () => null,
    );
    expect(result.admissibility.admissible).toBe(false);
  });

  it('admits a handoff that satisfies every precondition', () => {
    const result = composeHandoff({ request, environment: baseEnvironment }, deps, () => null);
    expect(result.admissibility.admissible).toBe(true);
    // The point of the fix: the coordinator must actually RUN, not just be told yes.
    expect(result.outcome).not.toBeNull();
    expect(result.outcome?.record.state).toBeDefined();
  });
});
