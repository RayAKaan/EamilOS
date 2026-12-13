/**
 * Test helper: obtain a REAL authentication verdict.
 *
 * Deliberately not a stub. The old tests passed `authenticated: true` and the registry believed them,
 * which is exactly the defect MD-013 §5.3 removes. If this helper fabricated a verdict it would
 * reintroduce the same weakness behind a nicer name, so it performs the actual handshake against a
 * real `WorkerAuthenticator` and returns what that returns.
 */
import { WorkerAuthenticator, WorkerCredential } from './WorkerIdentity.js';
import type { AuthVerdict } from './WorkerIdentity.js';

export interface AuthorisedWorker {
  readonly verdict: AuthVerdict;
  readonly authenticator: WorkerAuthenticator;
  readonly credential: WorkerCredential;
}

/** Enrol `workerId` and authenticate it once. `incarnationId` defaults to a per-call fresh value. */
export function authoriseWorker(
  workerId: string,
  options: {
    missions?: readonly string[];
    capabilities?: readonly string[];
    incarnationId?: string;
    coordinatorId?: string;
  } = {},
): AuthorisedWorker {
  const coordinatorId = options.coordinatorId ?? 'test-coordinator';
  const authenticator = new WorkerAuthenticator({ coordinatorId });
  const credential = WorkerCredential.generate(workerId);
  authenticator.enrol({
    workerId,
    publicKeyPem: credential.publicKeyPem,
    authorizedMissions: options.missions ?? [],
    authorizedCapabilities: options.capabilities ?? [],
  });
  const challenge = authenticator.issueChallenge({
    workerId,
    incarnationId: options.incarnationId ?? 'inc-test',
    coordinatorId,
  });
  return { verdict: authenticator.verify(credential.respond(challenge)), authenticator, credential };
}

/** The verdict alone, for call sites that only need to pass it to `register()`. */
export function authVerdictFor(
  workerId: string,
  options: Parameters<typeof authoriseWorker>[1] = {},
): AuthVerdict {
  return authoriseWorker(workerId, options).verdict;
}
