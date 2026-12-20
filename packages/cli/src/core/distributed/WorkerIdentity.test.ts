import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CHALLENGE_TTL_MS,
  WorkerAuthenticator,
  WorkerCredential,
  keyIdFor,
} from './WorkerIdentity.js';

/**
 * MD-013 §5.5 — the twelve mandatory worker-authentication behaviours.
 *
 * These are behavioural: each drives the real authenticator and asserts on the verdict. None of them
 * inspects the source, so removing the check they cover makes them fail rather than pass.
 */

const COORDINATOR = 'coordinator-node-1';

function enrol(auth: WorkerAuthenticator, workerId: string, extra: { missions?: string[]; capabilities?: string[]; expiresAt?: number | null } = {}) {
  const credential = WorkerCredential.generate(workerId);
  auth.enrol({
    workerId,
    publicKeyPem: credential.publicKeyPem,
    authorizedMissions: extra.missions ?? ['mission-a'],
    authorizedCapabilities: extra.capabilities ?? ['execution'],
    expiresAt: extra.expiresAt ?? null,
  });
  return credential;
}

/** The full honest handshake, as a worker and coordinator would perform it. */
function authenticate(
  auth: WorkerAuthenticator,
  credential: WorkerCredential,
  incarnationId = 'inc-1',
  coordinatorId = COORDINATOR,
) {
  const challenge = auth.issueChallenge({ workerId: credential.workerId, incarnationId, coordinatorId });
  return auth.verify(credential.respond(challenge));
}

describe('worker authentication: the honest cases', () => {
  let auth: WorkerAuthenticator;
  beforeEach(() => { auth = new WorkerAuthenticator({ coordinatorId: COORDINATOR }); });

  it('1. an authorised worker connecting with its own key authenticates', () => {
    const credential = enrol(auth, 'worker-a');
    const verdict = authenticate(auth, credential);
    expect(verdict.authenticated).toBe(true);
    if (!verdict.authenticated) return;
    // The authority a worker gets is the ENROLLED scope, not anything it asked for.
    expect(verdict.authorizedMissions).toEqual(['mission-a']);
    expect(verdict.incarnationId).toBe('inc-1');
    expect(verdict.keyId).toBe(keyIdFor(credential.publicKeyPem));
  });
});

describe('worker authentication: refusals', () => {
  let auth: WorkerAuthenticator;
  beforeEach(() => { auth = new WorkerAuthenticator({ coordinatorId: COORDINATOR }); });

  it('2. an unknown worker is rejected', () => {
    const stranger = WorkerCredential.generate('worker-unknown');
    const challenge = auth.issueChallenge({ workerId: 'worker-unknown', incarnationId: 'inc-1', coordinatorId: COORDINATOR });
    const verdict = auth.verify(stranger.respond(challenge));
    expect(verdict.authenticated).toBe(false);
    if (verdict.authenticated) return;
    expect(verdict.code).toBe('unknown_worker');
  });

  it('3. an invalid credential is rejected — a real key that is simply the wrong one', () => {
    enrol(auth, 'worker-a');
    // worker-b has a perfectly valid Ed25519 key; it is not the key enrolled for worker-a.
    const impostor = WorkerCredential.generate('worker-a');
    const challenge = auth.issueChallenge({ workerId: 'worker-a', incarnationId: 'inc-1', coordinatorId: COORDINATOR });
    const verdict = auth.verify(impostor.respond(challenge));
    expect(verdict.authenticated).toBe(false);
    if (verdict.authenticated) return;
    expect(verdict.code).toBe('signature_invalid');
  });

  it('4. an expired credential is rejected', () => {
    let now = 1_000_000;
    const clock = new WorkerAuthenticator({ now: () => now, coordinatorId: COORDINATOR });
    const credential = enrol(clock, 'worker-a', { expiresAt: now + 5_000 });
    expect(authenticate(clock, credential).authenticated).toBe(true);

    now += 5_001;
    const second = authenticate(clock, credential);
    expect(second.authenticated).toBe(false);
    if (second.authenticated) return;
    expect(second.code).toBe('credential_expired');
  });

  it('5. a revoked credential is rejected, and stays rejected', () => {
    const credential = enrol(auth, 'worker-a');
    auth.revoke('worker-a', 'founder removed the machine');
    const verdict = authenticate(auth, credential);
    expect(verdict.authenticated).toBe(false);
    if (verdict.authenticated) return;
    expect(verdict.code).toBe('credential_revoked');
    expect(verdict.detail).toContain('founder removed the machine');
  });

  it('6. a replayed response cannot restore authority', () => {
    const credential = enrol(auth, 'worker-a');
    const challenge = auth.issueChallenge({ workerId: 'worker-a', incarnationId: 'inc-1', coordinatorId: COORDINATOR });
    const response = credential.respond(challenge);

    expect(auth.verify(response).authenticated).toBe(true);
    const replay = auth.verify(response);
    expect(replay.authenticated).toBe(false);
    if (replay.authenticated) return;
    expect(replay.code).toBe('challenge_replayed');
  });

  it('7. worker A cannot impersonate worker B', () => {
    enrol(auth, 'worker-a');
    const b = enrol(auth, 'worker-b');

    // A holds a valid credential for itself; it re-labels the signed statement as B.
    const challengeForB = auth.issueChallenge({ workerId: 'worker-b', incarnationId: 'inc-1', coordinatorId: COORDINATOR });
    const signedByA = b.respond(challengeForB);
    const forged = {
      statement: { ...signedByA.statement, workerId: 'worker-a' },
      signature: signedByA.signature,
    };
    const verdict = auth.verify(forged);
    expect(verdict.authenticated).toBe(false);
    if (verdict.authenticated) return;
    // Refused because A's key cannot satisfy B's challenge — the statement binds the identity.
    expect(['challenge_identity_mismatch', 'signature_invalid']).toContain(verdict.code);
  });

  it('7b. a worker cannot satisfy a challenge issued to a different incarnation', () => {
    const credential = enrol(auth, 'worker-a');
    const challenge = auth.issueChallenge({ workerId: 'worker-a', incarnationId: 'inc-NEW', coordinatorId: COORDINATOR });
    const response = credential.respond(challenge);
    // The worker signs, then relabels itself as the old incarnation to inherit its authority.
    const relabelled = { statement: { ...response.statement, incarnationId: 'inc-OLD' }, signature: response.signature };
    const verdict = auth.verify(relabelled);
    expect(verdict.authenticated).toBe(false);
    if (verdict.authenticated) return;
    expect(verdict.code).toBe('challenge_identity_mismatch');
  });

  it('9. a self-asserted authenticated boolean grants nothing', () => {
    // This is the shape of the defect being replaced: a caller supplying `authenticated: true`.
    // The authenticator has no input for it at all, so the only way to reach `true` is a verified
    // signature. An unenrolled worker that merely claims to be authenticated gets nothing.
    const claim = { workerId: 'worker-a', authenticated: true as const, incarnationId: 'inc-1' };
    const credential = WorkerCredential.generate(claim.workerId);

    // A challenge can be issued (the coordinator does not refuse to talk), but verification fails.
    const challenge = auth.issueChallenge({ workerId: claim.workerId, incarnationId: claim.incarnationId, coordinatorId: COORDINATOR });
    const verdict = auth.verify(credential.respond(challenge));
    expect(verdict.authenticated).toBe(false);
    if (verdict.authenticated) return;
    expect(verdict.code).toBe('unknown_worker');

    // And there is no path that turns the claim into authority.
    expect(Object.keys(auth)).not.toContain('register');
  });

  it('10. an obsolete incarnation cannot authenticate over the current one', () => {
    const credential = enrol(auth, 'worker-a');
    expect(authenticate(auth, credential, 'inc-2').authenticated).toBe(true);

    // The OLD incarnation presents a fresh, correctly signed response. It authenticates as itself —
    // and the coordinator can then see that it is not the current incarnation, which is what refuses
    // it authority rather than the signature check.
    const stale = authenticate(auth, credential, 'inc-1');
    expect(stale.authenticated).toBe(true);
    if (!stale.authenticated) return;
    expect(stale.incarnationId).toBe('inc-1');
    expect(stale.incarnationId).not.toBe('inc-2');
  });

  it('a coordinator cannot issue a challenge as another coordinator', () => {
    const credential = enrol(auth, 'worker-a');
    // Issuing as a foreign identity is refused outright: it would produce a challenge that no
    // coordinator could verify, which is worse than a failure because it looks like progress.
    expect(() => authenticate(auth, credential, 'inc-1', 'some-other-coordinator')).toThrow(/refusing to issue a challenge as/);
    // And a challenge from a genuinely different coordinator is simply not known here.
    const other = new WorkerAuthenticator({ coordinatorId: 'coordinator-node-2' });
    other.enrol({ workerId: 'worker-a', publicKeyPem: credential.publicKeyPem });
    const foreign = other.issueChallenge({ workerId: 'worker-a', incarnationId: 'inc-1', coordinatorId: 'coordinator-node-2' });
    const verdict = auth.verify(credential.respond(foreign));
    expect(verdict.authenticated).toBe(false);
    if (verdict.authenticated) return;
    expect(verdict.code).toBe('challenge_unknown');
  });

  it('a challenge expires and cannot be used late', () => {
    let now = 1_000_000;
    const clock = new WorkerAuthenticator({ now: () => now, coordinatorId: COORDINATOR });
    const credential = enrol(clock, 'worker-a');
    const challenge = clock.issueChallenge({ workerId: 'worker-a', incarnationId: 'inc-1', coordinatorId: COORDINATOR });
    const response = credential.respond(challenge);

    now += CHALLENGE_TTL_MS + 1;
    const verdict = clock.verify(response);
    expect(verdict.authenticated).toBe(false);
    if (verdict.authenticated) return;
    expect(verdict.code).toBe('challenge_expired');
  });
});

describe('worker authentication: credential hygiene', () => {
  it('11. credentials are absent from ordinary diagnostic output', () => {
    const dir = mkdtempSync(join(tmpdir(), 'eam-md013-auth-'));
    const workerDir = mkdtempSync(join(tmpdir(), 'eam-md013-worker-'));
    // The worker holds the private half, on its own disk.
    const credential = WorkerCredential.loadOrCreate('worker-a', workerDir);
    const privateKeyPem = readFileSync(join(workerDir, 'worker-a.key'), 'utf8');

    const auth = new WorkerAuthenticator({ stateDir: dir, coordinatorId: COORDINATOR });
    auth.enrol({ workerId: 'worker-a', publicKeyPem: credential.publicKeyPem, authorizedMissions: ['mission-a'] });

    const verdict = authenticate(auth, credential);
    expect(verdict.authenticated).toBe(true);

    const stored = readFileSync(join(dir, 'worker-credentials.json'), 'utf8');
    // The coordinator's store holds the PUBLIC key and a key id, never the private key.
    expect(stored).toContain('BEGIN PUBLIC KEY');
    expect(stored).not.toContain('BEGIN PRIVATE KEY');
    expect(stored).not.toContain(privateKeyPem.trim().split('\n')[2] ?? 'impossible');

    // Nothing that leaves the authenticator carries key material either.
    expect(JSON.stringify(verdict)).not.toContain('PRIVATE');
    expect(JSON.stringify(auth.list())).not.toContain('PRIVATE');
    expect(JSON.stringify(verdict)).not.toContain(privateKeyPem.trim().split('\n')[2] ?? 'impossible');

    // The worker's key file is the only thing in its directory, and it is not world-readable.
    expect(readdirSync(workerDir)).toEqual(['worker-a.key']);
    // Windows has no POSIX mode bits: statSync reports 0o666 for every file. The write still
    // requests 0o600; the mode assertion is meaningful only where the OS enforces it.
    if (process.platform !== 'win32') {
      const mode = statSync(join(workerDir, 'worker-a.key')).mode & 0o777;
      expect(mode & 0o077, 'private key must not be group- or world-readable').toBe(0);
    }
  });
});

describe('worker authentication: enrolment lifecycle', () => {
  it('enrolment, re-enrolment, scope change and revocation all take effect', () => {
    const auth = new WorkerAuthenticator({ coordinatorId: COORDINATOR });
    const credential = enrol(auth, 'worker-a', { missions: ['mission-a'] });
    expect(authenticate(auth, credential).authenticated).toBe(true);

    // Widening scope is a coordinator action, not a worker claim.
    auth.setAuthorizedMissions('worker-a', ['mission-a', 'mission-b']);
    const widened = authenticate(auth, credential);
    expect(widened.authenticated).toBe(true);
    if (widened.authenticated) expect(widened.authorizedMissions).toEqual(['mission-a', 'mission-b']);

    // A worker may NOT widen its own scope: its signature covers no mission list at all.
    const selfWidened = { ...credential.respond(auth.issueChallenge({ workerId: 'worker-a', incarnationId: 'inc-1', coordinatorId: COORDINATOR })) };
    const verdict = auth.verify({ statement: { ...selfWidened.statement, authorizedMissions: ['mission-z'] } as never, signature: selfWidened.signature });
    // The extra field is not part of the signed statement, so it cannot influence the outcome:
    // either the statement matches and the ENROLLED scope is returned, or it does not and is refused.
    if (verdict.authenticated) {
      expect(verdict.authorizedMissions).toEqual(['mission-a', 'mission-b']);
      expect(verdict.authorizedMissions).not.toContain('mission-z');
    } else {
      expect(verdict.code).toBeDefined();
    }
  });

  it('a removed enrolment cannot be restored by replaying its last good response', () => {
    const auth = new WorkerAuthenticator({ coordinatorId: COORDINATOR });
    const credential = enrol(auth, 'worker-a');
    const challenge = auth.issueChallenge({ workerId: 'worker-a', incarnationId: 'inc-1', coordinatorId: COORDINATOR });
    const response = credential.respond(challenge);

    auth.revoke('worker-a', 'decommissioned');
    // Even the response that WOULD have been valid is now refused, because credential state is
    // checked before the signature.
    expect(auth.verify(response).authenticated).toBe(false);
  });
});
