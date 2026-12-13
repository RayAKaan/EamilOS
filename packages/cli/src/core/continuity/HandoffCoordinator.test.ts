import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EngineeringMemoryStore } from './EngineeringMemory.js';
import { buildEngineeringState } from './EngineeringState.js';
import { captureWorkspaceState } from './WorkspaceReconciliation.js';
import { reconstructContext } from './ContextReconstruction.js';
import { buildContinuationPackage, verifyPackage } from './ContinuationPackage.js';
import {
  OwnershipRegistry,
  assessHandoff,
  attributeLateResult,
  coordinateHandoff,
  recoverPartialHandoff,
  terminationEstablished,
  type HandoffEnvironment,
  type HandoffRequest,
} from './HandoffCoordinator.js';

/**
 * CP-11 — handoff and ownership (§Y.11). Uses the real memory store on disk, because half of these
 * requirements are about what survives the handoff rather than what the coordinator returns.
 */

const NOW = '2026-12-10T13:00:00.000Z';
const scratch = mkdtempSync(join(tmpdir(), 'eamilos-cp11-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const user = { authority: 'user_instruction' as const, at: NOW, basis: 'founder' };

function request(overrides: Partial<HandoffRequest> = {}): HandoffRequest {
  return {
    missionId: 'mission-11',
    workspaceId: scratch,
    sourceAttempt: { attemptId: 'attempt-src', harnessId: 'claude-code' },
    replacement: { attemptId: 'attempt-dst', harnessId: 'codex-cli' },
    authorization: { authority: 'user_instruction', by: 'founder' },
    cause: 'interruption',
    manual: false,
    ...overrides,
  };
}

function environment(overrides: Partial<HandoffEnvironment> = {}): HandoffEnvironment {
  return {
    now: NOW,
    termination: { kind: 'process_exited', exitCode: 0, observedAt: NOW },
    checkpoint: { checkpointId: 'ckpt-0004-abcd', sequence: 4, stable: true, integrityVerified: true },
    workspace: { reconciled: true, blockingReasons: [] },
    replacement: { eligible: true, eligibilityReason: 'ready', resourcePolicyAllows: true, policyReason: 'allowed' },
    reservation: { held: true, holder: 'attempt-dst', resourceKey: 'codex-cli|free|default' },
    ...overrides,
  };
}

function fixturePackage() {
  const state = buildEngineeringState({
    missionId: 'mission-11',
    objective: { text: 'Complete Phase 05', provenance: user },
    now: NOW,
    requirements: [{ id: 'P05-AC-154', text: 'Handoff authorization checked.', status: 'open', provenance: user }],
    constraints: [{ id: 'c1', text: 'Never force-push.', mandatory: true, provenance: user }],
    tasks: [{ id: 't1', title: 'Hand off', state: 'RUNNING', dependsOn: [], provenance: user }],
  });
  const workspace = captureWorkspaceState({ now: NOW, root: scratch });
  const context = reconstructContext({ state, workspace, evidence: [] });
  return buildContinuationPackage({
    state, workspace, manifest: context.manifest,
    attempt: { attemptId: 'attempt-src', harnessId: 'claude-code', outcome: 'interrupted' },
    checkpoint: { checkpointId: 'ckpt-0004-abcd', sequence: 4, contentHash: 'sha256:abc' },
    now: NOW,
  });
}

describe('CP-11 — handoff and ownership', () => {
  it('P05-AC-154: authorization is checked — an authority that cannot authorize a handoff is refused', () => {
    const result = assessHandoff(
      request({ authorization: { authority: 'harness_claim' as never, by: 'claude-code' } }),
      environment(),
    );
    expect(result.admissible).toBe(false);
    expect(result.refusals.map((r) => r.code)).toContain('unauthorized');
  });

  it('P05-AC-157: a timeout is not a termination — the handoff is refused and the refusal says what would establish it', () => {
    const timeout = environment({ termination: { kind: 'timeout_unknown', waitedMs: 30000, observedAt: NOW } });
    expect(terminationEstablished(timeout.termination)).toBe(false);

    const result = assessHandoff(request(), timeout);
    expect(result.admissible).toBe(false);
    const refusal = result.refusals.find((r) => r.code === 'termination_not_established');
    expect(refusal?.detail).toContain('a timeout is not a termination');
    expect(refusal?.detail).toContain('30000ms');

    // And the converse: an observed exit does establish it.
    expect(terminationEstablished({ kind: 'process_exited', exitCode: 1, observedAt: NOW })).toBe(true);
    expect(terminationEstablished({ kind: 'signal_observed', signal: 'SIGKILL', observedAt: NOW })).toBe(true);
    expect(terminationEstablished({ kind: 'no_process', reason: 'verified absent', observedAt: NOW })).toBe(true);
  });

  it('P05-AC-158/P05-AC-159: an observational checkpoint, a failed checkpoint, or an unreconciled workspace each refuse the handoff', () => {
    const observational = assessHandoff(request(), environment({
      checkpoint: { checkpointId: 'c', sequence: 1, stable: false, integrityVerified: true },
    }));
    expect(observational.refusals.find((r) => r.code === 'no_suitable_checkpoint')?.detail).toContain('observational');

    const corrupt = assessHandoff(request(), environment({
      checkpoint: { checkpointId: 'c', sequence: 1, stable: true, integrityVerified: false },
    }));
    expect(corrupt.refusals.find((r) => r.code === 'no_suitable_checkpoint')?.detail).toContain('integrity');

    const noCheckpoint = assessHandoff(request(), environment({ checkpoint: null }));
    expect(noCheckpoint.refusals.map((r) => r.code)).toContain('no_suitable_checkpoint');

    const unreconciled = assessHandoff(request(), environment({
      workspace: { reconciled: false, blockingReasons: ['HEAD moved from abc to def'] },
    }));
    expect(unreconciled.refusals.find((r) => r.code === 'workspace_not_reconciled')?.detail).toContain('HEAD moved');
  });

  it('P05-AC-160/P05-AC-161/P05-AC-162: replacement eligibility, rechecked policy, and an existing reservation are all required', () => {
    const ineligible = assessHandoff(request(), environment({
      replacement: { eligible: false, eligibilityReason: 'not installed', resourcePolicyAllows: true, policyReason: 'ok' },
    }));
    expect(ineligible.refusals.map((r) => r.code)).toContain('replacement_ineligible');

    const policyRefused = assessHandoff(request(), environment({
      replacement: { eligible: true, eligibilityReason: 'ready', resourcePolicyAllows: false, policyReason: 'no free quota' },
    }));
    expect(policyRefused.refusals.find((r) => r.code === 'resource_policy_refused')?.detail).toBe('no free quota');

    const noReservation = assessHandoff(request(), environment({ reservation: null }));
    expect(noReservation.refusals.find((r) => r.code === 'no_reservation')?.detail).toContain('does not create one');

    const wrongHolder = assessHandoff(request(), environment({
      reservation: { held: true, holder: 'attempt-src', resourceKey: 'k' },
    }));
    expect(wrongHolder.refusals.find((r) => r.code === 'reservation_held_by_other')?.detail).toContain('held by attempt-src');
  });

  it('P05-AC-163: the replacement attempt identity must be distinct from the source', () => {
    const reused = assessHandoff(
      request({ replacement: { attemptId: 'attempt-src', harnessId: 'codex-cli' } }),
      environment({ reservation: { held: true, holder: 'attempt-src', resourceKey: 'k' } }),
    );
    expect(reused.refusals.find((r) => r.code === 'attempt_identity_reused')?.detail).toContain('distinct attempt');
  });

  it('P05-AC-169/P05-AC-170: a manual switch and a same-harness replacement both follow the same safety requirements', () => {
    const manualViolation = assessHandoff(
      request({ manual: true, cause: 'manual_switch' }),
      environment({ mandatoryPolicy: [{ statement: 'no paid provider without approval', satisfied: false }] }),
    );
    expect(manualViolation.admissible).toBe(false);
    expect(manualViolation.refusals.find((r) => r.code === 'mandatory_policy_violated')?.detail).toContain('no paid provider');

    // Same-harness replacement: the same preconditions apply, no shortcut.
    const sameHarnessNoTermination = assessHandoff(
      request({ replacement: { attemptId: 'attempt-dst', harnessId: 'claude-code' } }),
      environment({ termination: { kind: 'unknown', reason: 'process not found in the table', observedAt: NOW } }),
    );
    expect(sameHarnessNoTermination.admissible).toBe(false);
    expect(sameHarnessNoTermination.refusals.map((r) => r.code)).toContain('termination_not_established');
  });

  it('P05-AC-155/P05-AC-156/P05-AC-164: the lifecycle runs in order, the source attempt is preserved, and ownership transfers to a distinct attempt', () => {
    const dir = mkdtempSync(join(scratch, 'mem-'));
    const memory = new EngineeringMemoryStore(join(dir, 'memory.sqlite'));
    const pkg = fixturePackage();

    const outcome = coordinateHandoff(
      request(),
      environment(),
      { memory, checkpoints: { verify: () => ({ integrityVerified: true, checkpointId: 'x', sequence: 4, lifecycle: 'complete', problems: [] }) } as never },
      () => pkg,
    );

    try {
      expect(outcome.record.state).toBe('completed');
      expect(outcome.record.transitions.map((t) => t.state)).toEqual([
        'requested', 'authorizing', 'terminating_source', 'capturing',
        'awaiting_replacement', 'transferring_ownership', 'completed',
      ]);
      // Source preserved verbatim.
      expect(outcome.record.sourceAttempt).toEqual({ attemptId: 'attempt-src', harnessId: 'claude-code' });
      expect(outcome.record.replacementAttempt).toEqual({ attemptId: 'attempt-dst', harnessId: 'codex-cli' });
      expect(outcome.record.packageId).toBe(pkg.packageId);
      expect(verifyPackage(outcome.package!).valid).toBe(true);

      // Ownership transfer is recorded as operational memory on disk, at the authority that made it.
      const remembered = memory.query({ missionId: 'mission-11', workspaceId: scratch, kinds: ['recovery_action'] });
      expect(remembered).toHaveLength(1);
      expect(remembered[0]?.content).toContain('claude-code/attempt-src');
      expect(remembered[0]?.provenance.authority).toBe('system_authority');
    } finally {
      memory.close();
    }
  });

  it('P05-AC-164/P05-AC-165: an attempt without the current lease has no authority', () => {
    const registry = new OwnershipRegistry();
    registry.grant('mission-11', 'attempt-src', NOW);
    expect(registry.holderIsAuthoritative('mission-11', 'attempt-src')).toBe(true);

    const transferred = registry.grant('mission-11', 'attempt-dst', NOW);
    expect(transferred.leaseNumber).toBe(2);
    expect(registry.holderIsAuthoritative('mission-11', 'attempt-src')).toBe(false);
    expect(registry.holderIsAuthoritative('mission-11', 'attempt-dst')).toBe(true);

    // Re-granting the same attempt is idempotent, not a second execution.
    const again = registry.grant('mission-11', 'attempt-dst', NOW);
    expect(again.leaseNumber).toBe(2);
  });

  it('P05-AC-166/P05-AC-167: a late result stays with the attempt that produced it, and does not become the new attempt’s work', () => {
    const dir = mkdtempSync(join(scratch, 'late-'));
    const memory = new EngineeringMemoryStore(join(dir, 'memory.sqlite'));
    const registry = new OwnershipRegistry();
    registry.grant('mission-11', 'attempt-src', NOW);
    registry.grant('mission-11', 'attempt-dst', NOW);

    try {
      const late = attributeLateResult(
        { missionId: 'mission-11', attemptId: 'attempt-src', leaseNumber: 1, content: 'implemented the CLI surface' },
        registry,
        memory,
        NOW,
      );

      expect(late.disposition).toBe('attributed_to_original');
      expect(late.detail).toContain('not applied to attempt-dst');

      const recorded = memory.query({ missionId: 'mission-11', workspaceId: 'unknown', kinds: ['unverified_work'] });
      expect(recorded).toHaveLength(1);
      expect(recorded[0]?.scope.attemptId).toBe('attempt-src');
      expect(recorded[0]?.provenance.authority).toBe('harness_claim');

      // The current holder's own result is applied normally.
      const current = attributeLateResult(
        { missionId: 'mission-11', attemptId: 'attempt-dst', leaseNumber: 2, content: 'continued the work' },
        registry,
        memory,
        NOW,
      );
      expect(current.disposition).toBe('applied');
    } finally {
      memory.close();
    }
  });

  it('P05-AC-168: a partially completed handoff is recoverable, and the recovery action depends on where it stopped', () => {
    const pkg = fixturePackage();
    const memory = new EngineeringMemoryStore(join(mkdtempSync(join(scratch, 'partial-')), 'memory.sqlite'));
    try {
      const refused = coordinateHandoff(request(), environment({ termination: { kind: 'timeout_unknown', waitedMs: 1000, observedAt: NOW } }), { memory, checkpoints: {} as never }, () => pkg);
      const refusedRecovery = recoverPartialHandoff(refused.record, true);
      expect(refusedRecovery.resumable).toBe(true);
      expect(refusedRecovery.action).toContain('source attempt remains authoritative');

      const completed = coordinateHandoff(request(), environment(), { memory, checkpoints: {} as never }, () => pkg);
      expect(recoverPartialHandoff(completed.record, true).resumable).toBe(false);
    } finally {
      memory.close();
    }

    // A handoff that failed at capture, after termination, resumes from the checkpoint — not by
    // restarting a terminated process.
    const failedAtCapture = {
      schemaVersion: 1 as const,
      handoffId: 'h1', missionId: 'm', workspaceId: 'w',
      state: 'failed' as const,
      sourceAttempt: { attemptId: 'a1', harnessId: 'claude-code' },
      replacementAttempt: null,
      transitions: [
        { state: 'requested' as const, at: NOW, because: 'x' },
        { state: 'terminating_source' as const, at: NOW, because: 'y' },
        { state: 'capturing' as const, at: NOW, because: 'z' },
        { state: 'failed' as const, at: NOW, because: 'package build error' },
      ],
      refusalReason: 'package build error',
      checkpointId: null, packageId: null,
    };
    const recovery = recoverPartialHandoff(failedAtCapture, true);
    expect(recovery.resumable).toBe(true);
    expect(recovery.action).toContain('do not restart the source');

    // Transfer began and the checkpoint no longer verifies: do not start a third attempt.
    const dangerous = recoverPartialHandoff({ ...failedAtCapture, state: 'transferring_ownership' }, false);
    expect(dangerous.resumable).toBe(false);
    expect(dangerous.action).toContain('escalate to a human');
  });
});
