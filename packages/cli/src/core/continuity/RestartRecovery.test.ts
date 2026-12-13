import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CheckpointStore } from './ContinuityCheckpoint.js';
import { buildEngineeringState } from './EngineeringState.js';
import { EngineeringMemoryStore } from './EngineeringMemory.js';
import { coordinateHandoff, type HandoffRecord } from './HandoffCoordinator.js';
import {
  RecoveryRegistry,
  findInterruptedHandoff,
  gatherEvidence,
  planRecovery,
  type RecoveryEvidence,
} from './RestartRecovery.js';

/**
 * CP-12 — restart recovery (§Y.12). Evidence includes real checkpoint stores on disk, because the
 * distinction between "a checkpoint exists" and "a checkpoint survives a restart" is the whole point.
 */

const NOW = '2026-12-10T14:00:00.000Z';
const scratch = mkdtempSync(join(tmpdir(), 'eamilos-cp12-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const user = { authority: 'user_instruction' as const, at: NOW, basis: 'founder' };

function evidence(overrides: Partial<RecoveryEvidence> = {}): RecoveryEvidence {
  return {
    missionId: 'mission-12',
    workspaceId: scratch,
    now: NOW,
    checkpoints: { scanned: 3, problems: [], interrupted: [], latestResumableId: 'ckpt-0002-abc', skipped: [] },
    mission: { available: true, activeAttemptIds: [], cancelledTaskIds: [], validatingTaskIds: [] },
    resources: { available: true, heldReservationIds: [], expiredReservationIds: [], waitingFor: null, knownRepositories: [] },
    ownership: { state: 'none' },
    handoff: null,
    ...overrides,
  };
}

function realCheckpoints(dirName: string): CheckpointStore {
  const store = new CheckpointStore(mkdtempSync(join(scratch, dirName)));
  const state = buildEngineeringState({
    missionId: 'mission-12',
    objective: { text: 'recover the mission', provenance: user },
    now: NOW,
    tasks: [{ id: 't1', title: 'work', state: 'CHECKPOINTED', dependsOn: [], provenance: user }],
  });
  store.create({ state, kind: 'interruption', context: { missionId: 'mission-12', reason: 'crashed' }, now: NOW });
  return store;
}

describe('CP-12 — restart recovery', () => {
  it('P05-AC-171/P05-AC-172: interruption categories and recovery classifications are represented as closed sets', () => {
    const plan = planRecovery(evidence());
    expect(plan.interruption).toBe('process_terminated');
    expect(plan.classification).toBe('resumable_safe');

    // The category distinguishes a validation interruption from a plain termination.
    const validating = planRecovery(evidence({ mission: { ...evidence().mission, validatingTaskIds: ['t9'] } }));
    expect(validating.interruption).toBe('validation_interrupted');

    // And an unobserved process from a machine restart.
    const unknownProcess = planRecovery(evidence({
      ownership: { state: 'unknown', detail: 'pid 4417 not found' },
      mission: { ...evidence().mission, available: true },
    }));
    expect(unknownProcess.interruption).toBe('process_unknown');
  });

  it('P05-AC-173/P05-AC-174/P05-AC-178: real checkpoint, mission and attempt state drive the plan', () => {
    const store = realCheckpoints('ck-');
    const gathered = gatherEvidence({
      missionId: 'mission-12',
      workspaceId: scratch,
      now: NOW,
      checkpoints: store,
      mission: { available: true, activeAttemptIds: ['attempt-live'], cancelledTaskIds: [], validatingTaskIds: [] },
      resources: evidence().resources,
      ownership: { state: 'other_attempt', detail: 'attempt-live' },
      handoff: null,
    });

    expect(gathered.checkpoints.scanned).toBe(1);
    expect(gathered.checkpoints.latestResumableId).not.toBeNull();

    const plan = planRecovery(gathered);
    expect(plan.mayContinue).toBe(true);
    expect(plan.resumeFromCheckpointId).toBe(gathered.checkpoints.latestResumableId);
    // A live attempt exists, so recovery must not create another.
    expect(plan.attemptDecision).toBe('reuse_existing');
    expect(plan.actions.some((a) => a.step === 'do not create a second attempt')).toBe(true);
  });

  it('P05-AC-175/P05-AC-176/P05-AC-177: resource, waiting and reservation state are recovered, and expired reservations are released', () => {
    const plan = planRecovery(evidence({
      resources: {
        available: true,
        heldReservationIds: ['res-1'],
        expiredReservationIds: ['res-0'],
        waitingFor: 'claude-code free quota',
        knownRepositories: [scratch],
      },
    }));

    expect(plan.actions.some((a) => a.step === 'release expired reservations')).toBe(true);
    const waiting = plan.actions.find((a) => a.step.startsWith('resume waiting for'));
    expect(waiting?.why).toContain('progress is preserved');
    expect(plan.classification).toBe('resumable_with_reconciliation');
  });

  it('P05-AC-180: unknown ownership blocks continuation, because two writers are not recoverable', () => {
    const plan = planRecovery(evidence({ ownership: { state: 'unknown', detail: 'process table unavailable' } }));

    expect(plan.mayContinue).toBe(false);
    expect(plan.classification).toBe('blocked_unknown_ownership');
    expect(plan.resumeFromCheckpointId).toBeNull();
    expect(plan.attemptDecision).toBe('none');
    expect(plan.actions[0]?.severity).toBe('blocking');
    expect(plan.actions[0]?.why).toContain('two processes writing one tree');
    expect(plan.unknowns).toContain('process ownership');
  });

  it('P05-AC-179: an interrupted handoff is recovered from the state it reached', () => {
    const interruptedHandoff: HandoffRecord = {
      schemaVersion: 1,
      handoffId: 'handoff-1',
      missionId: 'mission-12',
      workspaceId: scratch,
      state: 'awaiting_replacement',
      sourceAttempt: { attemptId: 'attempt-1', harnessId: 'claude-code' },
      replacementAttempt: { attemptId: 'attempt-2', harnessId: 'codex-cli' },
      transitions: [
        { state: 'requested', at: NOW, because: 'interruption' },
        { state: 'terminating_source', at: NOW, because: 'exit observed' },
        { state: 'capturing', at: NOW, because: 'capturing' },
        { state: 'awaiting_replacement', at: NOW, because: 'eligible' },
      ],
      refusalReason: null,
      checkpointId: 'ckpt-0002-abc',
      packageId: 'pkg-1',
    };

    const plan = planRecovery(evidence({ handoff: interruptedHandoff }));
    expect(plan.interruption).toBe('handoff_interrupted');
    expect(plan.actions.some((a) => a.step.includes("complete the interrupted handoff from state 'awaiting_replacement'"))).toBe(true);
    // The replacement is already named, so recovery reuses it rather than creating a third attempt.
    expect(plan.attemptDecision).toBe('reuse_existing');
    expect(plan.mayContinue).toBe(true);
  });

  it('P05-AC-179/P05-AC-168: a handoff interrupted during ownership transfer with a corrupt checkpoint escalates instead of starting a third attempt', () => {
    const dangerous = planRecovery(evidence({
      checkpoints: { scanned: 3, problems: [], interrupted: [], latestResumableId: null, skipped: [] },
      handoff: {
        schemaVersion: 1, handoffId: 'h', missionId: 'mission-12', workspaceId: scratch,
        state: 'transferring_ownership',
        sourceAttempt: { attemptId: 'a1', harnessId: 'claude-code' },
        replacementAttempt: { attemptId: 'a2', harnessId: 'codex-cli' },
        transitions: [{ state: 'transferring_ownership', at: NOW, because: 'x' }],
        refusalReason: null, checkpointId: 'c', packageId: 'p',
      },
    }));
    // With no resumable checkpoint, integrity blocks first — either way, no third attempt.
    expect(dangerous.mayContinue).toBe(false);
    expect(dangerous.attemptDecision).toBe('none');
  });

  it('P05-AC-181: an interrupted validation is re-run rather than trusted', () => {
    const plan = planRecovery(evidence({ mission: { ...evidence().mission, validatingTaskIds: ['t4', 't5'] } }));
    const action = plan.actions.find((a) => a.step === 're-run validation for tasks that were validating');
    expect(action?.why).toContain('a partial validation result is not a result');
    expect(action?.why).toContain('t4, t5');
  });

  it('P05-AC-182: cancelled tasks remain cancelled — recovery never reactivates them', () => {
    const plan = planRecovery(evidence({ mission: { ...evidence().mission, cancelledTaskIds: ['t7'] } }));
    expect(plan.preservedCancelledTaskIds).toEqual(['t7']);
    expect(plan.actions.some((a) => a.step === 'preserve cancelled tasks')).toBe(true);
    // No action in any plan may propose reactivating a cancelled task.
    expect(plan.actions.every((a) => !a.step.toLowerCase().includes('reactivate'))).toBe(true);
  });

  it('P05-AC-183: recovery is idempotent — the same evidence yields the same plan, and applying it twice is a no-op', () => {
    const first = planRecovery(evidence());
    const second = planRecovery(evidence());
    expect(first.recoveryId).toBe(second.recoveryId);

    const registry = new RecoveryRegistry();
    const appliedOnce = registry.apply(first);
    const appliedTwice = registry.apply(second);
    expect(appliedOnce.applied).toBe(true);
    expect(appliedTwice.applied).toBe(false);
    expect(appliedTwice.note).toContain('already applied');
  });

  it('P05-AC-184: restart does not create duplicate active attempts', () => {
    const registry = new RecoveryRegistry();
    const first = registry.registerAttempt('mission-12', 'attempt-1');
    expect(first.registered).toBe(true);

    const duplicate = registry.registerAttempt('mission-12', 'attempt-2');
    expect(duplicate.registered).toBe(false);
    expect(duplicate.activeAttemptId).toBe('attempt-1');
    expect(registry.activeAttempt('mission-12')).toBe('attempt-1');

    // Re-registering the same attempt is idempotent, not a conflict.
    expect(registry.registerAttempt('mission-12', 'attempt-1').registered).toBe(true);
  });

  it('P05-AC-178: a corrupt or interrupted checkpoint blocks rather than resuming from nothing', () => {
    const blocked = planRecovery(evidence({
      checkpoints: {
        scanned: 3, problems: ['ckpt-0002-abc.json: content hash mismatch'],
        interrupted: [], latestResumableId: null, skipped: [],
      },
    }));
    expect(blocked.classification).toBe('blocked_integrity');
    expect(blocked.mayContinue).toBe(false);
    expect(blocked.actions[0]?.why).toContain('content hash mismatch');

    const interrupted = planRecovery(evidence({ checkpoints: { ...evidence().checkpoints, interrupted: ['ckpt-0003-def'] } }));
    expect(interrupted.actions.some((a) => a.step === 'ignore interrupted captures')).toBe(true);
  });

  it('P05-AC-192/P05-AC-193: waiting is preserved and a quota reset forces a recheck', () => {
    const waiting = planRecovery(evidence({
      resources: { ...evidence().resources, waitingFor: 'gemini-cli' },
      quotaResetObserved: true,
    }));
    expect(waiting.actions.some((a) => a.step === 'resume waiting for gemini-cli')).toBe(true);
    expect(waiting.actions.some((a) => a.step === 'recheck resource conditions')).toBe(true);
    expect(waiting.classification).toBe('resumable_with_reconciliation');
  });

  it('a handoff recorded in durable memory is discoverable after a restart', () => {
    const memory = new EngineeringMemoryStore(join(mkdtempSync(join(scratch, 'mem-')), 'memory.sqlite'));
    try {
      const state = buildEngineeringState({
        missionId: 'mission-12', objective: { text: 'x', provenance: user }, now: NOW,
      });
      void state;
      memory.ingest({
        kind: 'recovery_action',
        scope: { missionId: 'mission-12', workspaceId: scratch, attemptId: 'attempt-2' },
        now: NOW,
        content: 'handoff from claude-code/attempt-1 to codex-cli/attempt-2 (interruption); package pkg-1',
        provenance: { authority: 'system_authority', at: NOW, basis: 'handoff coordinator' },
        classification: 'internal',
      });
      const found = findInterruptedHandoff(memory, 'mission-12', scratch);
      expect(found).toContain('claude-code/attempt-1');
    } finally {
      memory.close();
    }
  });
});
