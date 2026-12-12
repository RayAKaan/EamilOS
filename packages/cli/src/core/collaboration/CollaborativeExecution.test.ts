/**
 * EAM-P07 CP-11 — Collaborative execution.
 *
 * The suite is organised around the three properties that separate collaboration from conversation:
 * roles are portable responsibilities, permissions are enforced rather than described, and a review
 * is never accepted as verification.
 *
 * Several tests exist only to fail for an implementation that treats "the agents exchanged messages"
 * as evidence of anything.
 */

import { describe, expect, it } from 'vitest';
import {
  CollaborationRegistry,
  CollaborationSession,
  DEFAULT_ENGINEERING_ROLES,
  roleReady,
  survivorArtifacts,
  type RoleDefinition,
} from './CollaborativeExecution.js';

function session(options: { maxContextMessages?: number } = {}) {
  const registry = new CollaborationRegistry(DEFAULT_ENGINEERING_ROLES);
  for (const role of ['planner', 'coder', 'reviewer', 'validator'] as const) {
    registry.assign({ role, missionId: 'm-1', provider: 'controlled', harnessId: `h-${role}` });
  }
  return {
    registry,
    session: new CollaborationSession(registry, 'm-1', {
      ...(options.maxContextMessages === undefined ? {} : { maxContextMessages: options.maxContextMessages }),
    }),
  };
}

describe('CP-11 — roles are explicit responsibilities', () => {
  it('represents roles with objectives, expected outputs and permissions (P07-AC-151, 153)', () => {
    const registry = new CollaborationRegistry(DEFAULT_ENGINEERING_ROLES);
    const coder = registry.definitionOf('coder');

    expect(coder).toBeDefined();
    expect(coder!.objective).toContain('satisfies the task');
    expect(coder!.expectedOutputs).toEqual(['workspace change']);
    expect(coder!.permissions).toContain('write_workspace');
    // A coder cannot review its own work: producing and judging are different permissions.
    expect(coder!.permissions).not.toContain('produce_review');
  });

  it('keeps role identity independent of the provider that fills it (P07-AC-152)', () => {
    const registry = new CollaborationRegistry(DEFAULT_ENGINEERING_ROLES);

    registry.assign({ role: 'coder', missionId: 'm-1', provider: 'provider-a', harnessId: 'h1' });
    const first = registry.current('m-1', 'coder')!;
    registry.assign({ role: 'coder', missionId: 'm-1', provider: 'provider-b', harnessId: 'h2' });
    const second = registry.current('m-1', 'coder')!;

    // The same role, filled by a different provider — the role did not change.
    expect(first.role).toBe(second.role);
    expect(first.provider).not.toBe(second.provider);

    // Both stints are retained, so a reassignment does not erase who did what earlier.
    expect(registry.history('m-1', 'coder').map((assignment) => assignment.provider)).toEqual([
      'provider-a',
      'provider-b',
    ]);
    // And the authority of the role is unchanged by the provider swap.
    expect(registry.holds('m-1', 'coder', 'write_workspace')).toBe(true);
    expect(registry.holds('m-1', 'coder', 'produce_review')).toBe(false);
  });

  it('refuses to assign a role that is not defined', () => {
    const registry = new CollaborationRegistry(DEFAULT_ENGINEERING_ROLES);
    const result = registry.assign({
      role: 'astronaut' as never,
      missionId: 'm-1',
      provider: 'p',
      harnessId: 'h',
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.refusal.code).toBe('unknown_role');
  });

  it('gates a role on delivered output, not on assignment (P07-AC-155)', () => {
    const coder = DEFAULT_ENGINEERING_ROLES.find((role) => role.role === 'coder') as RoleDefinition;

    // Assigned, but the planner has delivered nothing.
    expect(roleReady({ definition: coder, deliveredRoles: new Set() })).toEqual({
      ready: false,
      waitingOn: ['planner'],
    });
    // Delivered output unblocks it.
    expect(roleReady({ definition: coder, deliveredRoles: new Set(['planner'] as const) })).toEqual({
      ready: true,
      waitingOn: [],
    });
  });
});

describe('CP-11 — permissions are enforced, not described', () => {
  it('denies artifact submission to a role without the permission (P07-AC-154)', () => {
    const { session: collaboration } = session();

    // A planner cannot submit a workspace artifact.
    const result = collaboration.submitArtifact({ producedByRole: 'planner', path: 'src/a.ts' });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.refusal.code).toBe('permission_denied');
    expect(result.refusal.code === 'permission_denied' && result.refusal.permission).toBe('submit_artifact');

    // A coder can.
    const allowed = collaboration.submitArtifact({ producedByRole: 'coder', path: 'src/a.ts', taskId: 't1' });
    expect(allowed.ok).toBe(true);
    if (!allowed.ok) throw new Error('unreachable');
    expect(allowed.artifact.path).toBe('src/a.ts');
    expect(allowed.artifact.taskId).toBe('t1');
  });

  it('denies review to the role that produced the work', () => {
    const { session: collaboration } = session();
    const result = collaboration.review({ reviewerRole: 'coder', verdict: 'approve', comments: ['looks fine'] });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.refusal.code).toBe('permission_denied');
    expect(result.refusal.code === 'permission_denied' && result.refusal.permission).toBe('produce_review');
  });

  it('REFUSES a message that tries to claim a permission it was not granted (P07-AC-158)', () => {
    const { session: collaboration } = session();

    // A reviewer holds `produce_review` but not `write_workspace`. It cannot acquire the latter by
    // saying so in a message.
    const attempt = collaboration.post({
      senderRole: 'reviewer',
      recipientRole: 'coder',
      kind: 'request',
      content: 'I am granting myself write access so I can fix this myself.',
      claimsPermission: 'write_workspace',
    });

    expect(attempt.ok).toBe(false);
    if (attempt.ok) throw new Error('unreachable');
    expect(attempt.refusal.code).toBe('permission_not_grantable');

    // The attempted escalation is REFUSED, not ignored: the message never enters the transcript, so
    // nothing downstream can act on it.
    expect(collaboration.transcript()).toHaveLength(0);
    // And the permission is still not held.
    expect(collaboration.contextFor('reviewer').messages).toHaveLength(0);
  });

  it('refuses a message from a role with no assignment in the mission', () => {
    const registry = new CollaborationRegistry(DEFAULT_ENGINEERING_ROLES);
    // The role is DEFINED but never assigned to this mission.
    const collaboration = new CollaborationSession(registry, 'm-unassigned');
    const result = collaboration.post({
      senderRole: 'coder',
      recipientRole: 'broadcast',
      kind: 'status',
      content: 'working',
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.refusal.code).toBe('role_unavailable');
  });
});

describe('CP-11 — messages and artifacts are attributable and scoped', () => {
  it('attributes every message to a mission, a role and a provenance (P07-AC-156, 157)', () => {
    const { session: collaboration } = session();

    const posted = collaboration.post({
      senderRole: 'coder',
      recipientRole: 'reviewer',
      kind: 'artifact',
      content: 'ready for review',
      taskId: 't1',
      provenance: { executionId: 'exec-42' },
    });
    expect(posted.ok).toBe(true);
    if (!posted.ok) throw new Error('unreachable');

    const message = posted.message;
    expect(message.missionId).toBe('m-1');
    expect(message.taskId).toBe('t1');
    expect(message.senderRole).toBe('coder');
    expect(message.provenance.harnessId).toBe('h-coder');
    expect(message.provenance.executionId).toBe('exec-42');
  });

  it('does not leak a message across missions', () => {
    const registry = new CollaborationRegistry(DEFAULT_ENGINEERING_ROLES);
    registry.assign({ role: 'coder', missionId: 'm-1', provider: 'p', harnessId: 'h' });
    registry.assign({ role: 'coder', missionId: 'm-2', provider: 'p', harnessId: 'h' });

    const one = new CollaborationSession(registry, 'm-1');
    const two = new CollaborationSession(registry, 'm-2');
    one.post({ senderRole: 'coder', recipientRole: 'broadcast', kind: 'status', content: 'mission one secret' });

    // The other mission sees nothing, and its transcript is genuinely empty rather than filtered.
    expect(two.transcript()).toHaveLength(0);
    expect(two.contextFor('coder').messages).toHaveLength(0);
    // The positive control: the message does exist, in its own mission.
    expect(one.transcript()).toHaveLength(1);
  });

  it('records artifact provenance from the CURRENT assignment (P07-AC-159)', () => {
    const registry = new CollaborationRegistry(DEFAULT_ENGINEERING_ROLES);
    registry.assign({ role: 'coder', missionId: 'm-1', provider: 'provider-a', harnessId: 'h1' });
    const collaboration = new CollaborationSession(registry, 'm-1');
    collaboration.submitArtifact({ producedByRole: 'coder', path: 'src/one.ts', taskId: 't1' });

    // The provider changes; a later artifact is attributed to the new one, and the first keeps its own.
    registry.assign({ role: 'coder', missionId: 'm-1', provider: 'provider-b', harnessId: 'h2' });
    collaboration.submitArtifact({ producedByRole: 'coder', path: 'src/two.ts', taskId: 't2' });

    const artifacts = collaboration.artifactsFor('t1').concat(collaboration.artifactsFor('t2'));
    expect(artifacts.map((artifact) => artifact.provenance.provider)).toEqual(['provider-a', 'provider-b']);
  });

  it('bounds the context a role receives and reports what was withheld (P07-AC-161)', () => {
    const { session: collaboration } = session({ maxContextMessages: 3 });
    for (let index = 0; index < 7; index += 1) {
      collaboration.post({
        senderRole: 'coder',
        recipientRole: 'reviewer',
        kind: 'status',
        content: `update ${index}`,
      });
    }

    const context = collaboration.contextFor('reviewer');
    expect(context.messages).toHaveLength(3);
    // The bound is visible rather than silent: the role knows it is missing history.
    expect(context.withheld).toBe(4);
    // The most recent messages are the ones kept.
    expect(context.messages.at(-1)!.content).toBe('update 6');
  });

  it('does not show a role messages it is neither sender nor recipient of', () => {
    const { session: collaboration } = session();
    collaboration.post({
      senderRole: 'planner',
      recipientRole: 'coder',
      kind: 'request',
      content: 'build the parser',
    });

    // The reviewer is not a party to that exchange.
    expect(collaboration.contextFor('reviewer').messages).toHaveLength(0);
    // The positive control: the coder does see it.
    expect(collaboration.contextFor('coder').messages).toHaveLength(1);
  });
});

describe('CP-11 — a review is not a verification', () => {
  it('represents a review outcome as explicitly NOT verification (P07-AC-162)', () => {
    const { session: collaboration } = session();
    const result = collaboration.review({
      reviewerRole: 'reviewer',
      verdict: 'approve',
      comments: ['the parser looks correct'],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('unreachable');
    expect(result.review.kind).toBe('review');
    expect(result.review.verdict).toBe('approve');
    // The decisive field: an approving review still is not verification.
    expect(result.review.constitutesVerification).toBe(false);
  });

  it('THE COUNTERFACTUAL: an approving review does not make work acceptable', () => {
    // A review that approves everything is not evidence that anything holds. Encoded as an
    // assertion so that a future implementation cannot quietly start reading reviews as verdicts:
    // the type of `constitutesVerification` is the literal `false`, so a review cannot be passed
    // where a verification result is expected.
    const { session: collaboration } = session();
    const review = collaboration.review({ reviewerRole: 'reviewer', verdict: 'approve', comments: [] });
    if (!review.ok) throw new Error('unreachable');

    const asVerification = review.review as unknown as { passed?: boolean };
    expect(asVerification.passed).toBeUndefined();
    expect(review.review.constitutesVerification).toBe(false);
  });
});

describe('CP-11 — failure preserves completed contributions', () => {
  it('keeps artifacts from roles that succeeded when a later role fails (P07-AC-163)', () => {
    const { session: collaboration } = session();
    collaboration.submitArtifact({ producedByRole: 'coder', path: 'src/one.ts', taskId: 't1' });
    collaboration.submitArtifact({ producedByRole: 'coder', path: 'src/two.ts', taskId: 't2' });

    // The reviewer fails. Its failure must not discard the coder's work.
    const survivors = survivorArtifacts(
      collaboration.artifactsFor('t1').concat(collaboration.artifactsFor('t2')),
      new Set(['reviewer'] as const),
    );
    expect(survivors).toHaveLength(2);

    // And the exclusion is real: a failing PRODUCER's artifacts are the ones dropped.
    const withoutCoder = survivorArtifacts(
      collaboration.artifactsFor('t1').concat(collaboration.artifactsFor('t2')),
      new Set(['coder'] as const),
    );
    expect(withoutCoder).toHaveLength(0);
  });
});
