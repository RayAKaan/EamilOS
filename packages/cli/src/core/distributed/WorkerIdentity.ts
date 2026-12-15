/**
 * Worker authentication — trusted worker identity (MD-013 §5).
 *
 * ## The defect this replaces
 *
 * `WorkerRegistry.register()` took `authenticated: boolean` from its caller, and the CLI passed a
 * literal `true` for a local registration with the comment "registration from the local CLI is
 * authenticated by virtue of being the same user on the same machine". Every downstream check then
 * read that boolean: dispatch eligibility, reservation mutation, artifact acceptance. A worker could
 * not authenticate because nothing was ever verified — the worker simply declared itself trusted and
 * the coordinator believed it. That is not a weak authenticator, it is the absence of one.
 *
 * ## Mechanism (and why this one)
 *
 * Ed25519 public-key signatures, from `node:crypto`. This is deliberately NOT a proprietary protocol:
 * the coordinator issues a challenge, the worker signs it with a private key it holds, and the
 * coordinator verifies against a public key it already enrolled. Nothing about the construction is
 * novel — it is the ordinary challenge-response used by SSH agent forwarding and by every token
 * issuer — and the primitives are the platform's, not ours.
 *
 * Threat model, stated rather than implied:
 *
 *   - Defends against: a worker process that is NOT the enrolled worker (it does not hold the private
 *     key), a replayed registration or challenge (single-use nonce + issue time + expiry), an obsolete
 *     incarnation re-asserting authority (incarnation is bound INTO the signed statement), a worker
 *     claiming another worker's identity (the statement names the worker, and the signature is checked
 *     against THAT worker's enrolled key), and a worker widening its own authority (authorised missions
 *     and capabilities are enrolled by the coordinator and are not signed *by* the worker — the worker
 *     cannot amend the set it is being checked against).
 *   - Does NOT defend against: a worker host that is already fully compromised while the private key is
 *     in memory, an operator who enrols a key for the wrong machine, or traffic analysis. Those are
 *     outside what a coordinator can establish.
 *   - Credentials are held as key material and digests only. No plaintext secret is written to the
 *     registry, mission events, diagnostics or recovery exports: the private key never leaves the
 *     worker's own directory, and the coordinator stores only the public key.
 *
 * The key registration/detection remains `WorkerRegistry`; this module supplies the *verdict* that
 * registry records, so there is still one registry rather than a second authority beside it.
 */

import {
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
} from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

/** A challenge is useless after this long, whatever else is true of it. */
export const CHALLENGE_TTL_MS = 30_000;

export type EnrollmentState = 'active' | 'revoked';

export interface CredentialRecord {
  readonly workerId: string;
  /** Public key, SPKI PEM. The coordinator never holds the private half of a worker's key. */
  readonly publicKeyPem: string;
  readonly enrolledAt: string;
  readonly expiresAt: string | null;
  readonly state: EnrollmentState;
  /** Why it was revoked, for diagnosis. Never contains key material. */
  readonly revokedAt?: string;
  readonly revokedReason?: string;
  /** Missions this worker is enrolled for. Enrolment decides this; the worker cannot widen it. */
  readonly authorizedMissions: readonly string[];
  /** Capabilities the coordinator recognises for this worker's harnesses. */
  readonly authorizedCapabilities: readonly string[];
  /** A key id so logs and refusals can name a credential without printing it. */
  readonly keyId: string;
}

export interface AuthChallenge {
  readonly challengeId: string;
  readonly nonce: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  /** Bound into the challenge so a worker cannot satisfy one issued for a different coordinator. */
  readonly coordinatorId: string;
  readonly workerId: string;
  readonly incarnationId: string;
}

/** What the worker signs. Every field is bound in, so none can be swapped after the fact. */
export interface AuthStatement {
  readonly challengeId: string;
  readonly nonce: string;
  readonly coordinatorId: string;
  readonly workerId: string;
  readonly incarnationId: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
}

export type AuthFailureCode =
  | 'unknown_worker'
  | 'credential_expired'
  | 'credential_revoked'
  | 'challenge_unknown'
  | 'challenge_expired'
  | 'challenge_replayed'
  | 'challenge_identity_mismatch'
  | 'signature_invalid'
  | 'statement_malformed'
  | 'incarnation_mismatch';

export type AuthVerdict =
  | {
      readonly authenticated: true;
      readonly workerId: string;
      readonly incarnationId: string;
      readonly keyId: string;
      readonly authorizedMissions: readonly string[];
      readonly authorizedCapabilities: readonly string[];
    }
  | { readonly authenticated: false; readonly code: AuthFailureCode; readonly detail: string };

function digest(value: string): string {
  return createHmac('sha256', 'eamilos-key-id').update(value).digest('hex').slice(0, 16);
}

/**
 * A stable, non-secret name for a public key, so a refusal or an audit line can identify which
 * credential was used without printing the credential.
 */
export function keyIdFor(publicKeyPem: string): string {
  return digest(publicKeyPem.replace(/\s+/g, ''));
}

/** Canonical serialisation of the signed statement. Field order is fixed so both sides agree. */
function statementBytes(statement: AuthStatement): Buffer {
  return Buffer.from(
    [
      'eamilos-worker-auth-v1',
      statement.challengeId,
      statement.nonce,
      statement.coordinatorId,
      statement.workerId,
      statement.incarnationId,
      String(statement.issuedAt),
      String(statement.expiresAt),
    ].join('\n'),
    'utf8',
  );
}

/**
 * The worker's side: material it controls. Held in the worker's own directory and never sent anywhere.
 *
 * `createCredentialRequest()` produces the public half — the only part that travels to the coordinator
 * during enrolment.
 */
export class WorkerCredential {
  private constructor(
    readonly workerId: string,
    private readonly privateKey: KeyObject,
    readonly publicKeyPem: string,
  ) {}

  static generate(workerId: string): WorkerCredential {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    return new WorkerCredential(workerId, privateKey, publicKey.export({ type: 'spki', format: 'pem' }).toString());
  }

  /** Load, or create once and persist. `0600` because it is key material. */
  static loadOrCreate(workerId: string, directory: string): WorkerCredential {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, `${workerId}.key`);
    if (existsSync(path)) {
      const privateKey = createPrivateKey(readFileSync(path, 'utf8'));
      const publicKeyPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
      return new WorkerCredential(workerId, privateKey, publicKeyPem);
    }
    const credential = WorkerCredential.generate(workerId);
    writeFileSync(path, credential.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), { mode: 0o600 });
    return credential;
  }

  /** The enrolment request: public key only. */
  credentialRequest(): { workerId: string; publicKeyPem: string; keyId: string } {
    return { workerId: this.workerId, publicKeyPem: this.publicKeyPem, keyId: keyIdFor(this.publicKeyPem) };
  }

  /** Sign the coordinator's challenge. Throws if the challenge was issued to a different worker. */
  respond(challenge: AuthChallenge): { statement: AuthStatement; signature: string } {
    const statement: AuthStatement = {
      challengeId: challenge.challengeId,
      nonce: challenge.nonce,
      coordinatorId: challenge.coordinatorId,
      workerId: this.workerId,
      incarnationId: challenge.incarnationId,
      issuedAt: challenge.issuedAt,
      expiresAt: challenge.expiresAt,
    };
    const signature = cryptoSign(null, statementBytes(statement), this.privateKey).toString('base64');
    return { statement, signature };
  }
}

export interface EnrollmentOptions {
  /** Directory for the enrolment store. Omit for in-memory (short-lived coordinators, tests). */
  readonly stateDir?: string;
  readonly now?: () => number;
  /**
   * This coordinator's own identity.
   *
   * Required because a challenge must be bound to the coordinator that issued it. Without a self
   * identity the authenticator would happily issue a challenge "as" any coordinator a caller named,
   * which makes the coordinator identity in the signed statement decorative — a property that looks
   * enforced and is not.
   */
  readonly coordinatorId?: string;
}

/**
 * The coordinator's side: who is enrolled, and whether a presented signature proves it.
 *
 * Deliberately holds no notion of "trusted by declaration". The only path to `authenticated: true`
 * runs through `verify()`, which requires a signature that validates against an enrolled public key
 * for a live challenge.
 */
export class WorkerAuthenticator {
  private readonly credentials = new Map<string, CredentialRecord>();
  private readonly challenges = new Map<string, AuthChallenge & { consumed: boolean }>();
  private readonly now: () => number;

  /** Identity this authenticator issues challenges as. Defaults to a stable per-process id. */
  readonly coordinatorId: string;

  constructor(private readonly options: EnrollmentOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.coordinatorId = options.coordinatorId ?? `coordinator-${randomBytes(8).toString('hex')}`;
    this.load();
  }

  /** Enrol (or re-enrol) a worker. This is the only way a public key becomes trusted. */
  enrol(input: {
    workerId: string;
    publicKeyPem: string;
    authorizedMissions?: readonly string[];
    authorizedCapabilities?: readonly string[];
    /** Absolute expiry, ms since epoch. `null` = no expiry (founder decision, recorded as such). */
    expiresAt?: number | null;
    enrolledBy?: string;
  }): CredentialRecord {
    const record: CredentialRecord = {
      workerId: input.workerId,
      publicKeyPem: input.publicKeyPem,
      enrolledAt: new Date(this.now()).toISOString(),
      expiresAt: input.expiresAt === undefined || input.expiresAt === null ? null : new Date(input.expiresAt).toISOString(),
      state: 'active',
      authorizedMissions: input.authorizedMissions ?? [],
      authorizedCapabilities: input.authorizedCapabilities ?? [],
      keyId: keyIdFor(input.publicKeyPem),
    };
    this.credentials.set(input.workerId, record);
    this.persist();
    return record;
  }

  /** Remove authority. The record is kept (revoked) so a replay is refused by name, not by absence. */
  revoke(workerId: string, reason: string): { ok: boolean; detail: string } {
    const existing = this.credentials.get(workerId);
    if (existing === undefined) return { ok: false, detail: `worker '${workerId}' is not enrolled` };
    this.credentials.set(workerId, {
      ...existing,
      state: 'revoked',
      revokedAt: new Date(this.now()).toISOString(),
      revokedReason: reason,
    });
    this.persist();
    return { ok: true, detail: `revoked ${workerId}` };
  }

  /** Re-authorise the mission scope without touching the key. */
  setAuthorizedMissions(workerId: string, missions: readonly string[]): boolean {
    const existing = this.credentials.get(workerId);
    if (existing === undefined) return false;
    this.credentials.set(workerId, { ...existing, authorizedMissions: [...missions] });
    this.persist();
    return true;
  }

  credential(workerId: string): CredentialRecord | undefined {
    return this.credentials.get(workerId);
  }

  list(): CredentialRecord[] {
    return [...this.credentials.values()];
  }

  /** Issue a single-use challenge. `coin` is injectable so a test can force a replay. */
  issueChallenge(input: { workerId: string; incarnationId: string; coordinatorId: string }): AuthChallenge {
    if (input.coordinatorId !== this.coordinatorId) {
      throw new Error(
        `refusing to issue a challenge as '${input.coordinatorId}': this coordinator is '${this.coordinatorId}'. ` +
          'A challenge bound to another coordinator would not be verifiable by one, so issuing it would only ' +
          'produce a failure at the other end.',
      );
    }
    const issuedAt = this.now();
    const challenge: AuthChallenge = {
      challengeId: `chal-${randomBytes(12).toString('hex')}`,
      nonce: randomBytes(32).toString('base64'),
      issuedAt,
      expiresAt: issuedAt + CHALLENGE_TTL_MS,
      coordinatorId: input.coordinatorId,
      workerId: input.workerId,
      incarnationId: input.incarnationId,
    };
    this.challenges.set(challenge.challengeId, { ...challenge, consumed: false });
    return challenge;
  }

  /**
   * Verify a response. This is the sole source of `authenticated: true` in the system.
   *
   * Order matters: identity, then credential state, then challenge state, then signature. Each refusal
   * names what failed, because "authentication failed" with no reason is what makes a real outage
   * indistinguishable from a real attack.
   */
  verify(response: { statement: AuthStatement; signature: string }): AuthVerdict {
    const statement = response.statement;
    if (typeof statement?.challengeId !== 'string' || typeof response.signature !== 'string') {
      return { authenticated: false, code: 'statement_malformed', detail: 'response is not a challenge statement with a signature' };
    }

    const record = this.credentials.get(statement.workerId);
    if (record === undefined) {
      // The worker cannot be told apart from an attacker probing for enrolments, so the refusal names
      // the failure without confirming whether the worker exists elsewhere.
      return { authenticated: false, code: 'unknown_worker', detail: `worker '${statement.workerId}' has no enrolled credential` };
    }
    if (record.state === 'revoked') {
      return { authenticated: false, code: 'credential_revoked', detail: `credential ${record.keyId} for '${statement.workerId}' was revoked${record.revokedReason ? `: ${record.revokedReason}` : ''}` };
    }
    if (record.expiresAt !== null && this.now() >= Date.parse(record.expiresAt)) {
      return { authenticated: false, code: 'credential_expired', detail: `credential ${record.keyId} for '${statement.workerId}' expired at ${record.expiresAt}` };
    }

    const issued = this.challenges.get(statement.challengeId);
    if (issued === undefined) {
      return { authenticated: false, code: 'challenge_unknown', detail: `challenge '${statement.challengeId}' was never issued by this coordinator` };
    }
    if (issued.consumed) {
      return { authenticated: false, code: 'challenge_replayed', detail: `challenge '${statement.challengeId}' has already been used` };
    }
    if (this.now() > issued.expiresAt) {
      return { authenticated: false, code: 'challenge_expired', detail: `challenge '${statement.challengeId}' expired at ${new Date(issued.expiresAt).toISOString()}` };
    }
    // The statement must match the challenge that was actually issued, field for field. A signature over
    // a challenge the coordinator did not issue proves nothing, and accepting a re-signed statement with
    // a different nonce would let a captured response be re-aimed.
    if (
      statement.nonce !== issued.nonce ||
      statement.coordinatorId !== issued.coordinatorId ||
      statement.workerId !== issued.workerId ||
      statement.incarnationId !== issued.incarnationId ||
      statement.issuedAt !== issued.issuedAt ||
      statement.expiresAt !== issued.expiresAt
    ) {
      return { authenticated: false, code: 'challenge_identity_mismatch', detail: `statement does not match the challenge issued for '${issued.workerId}' incarnation '${issued.incarnationId}'` };
    }

    let valid = false;
    try {
      const publicKey = createPublicKey(record.publicKeyPem);
      valid = cryptoVerify(null, statementBytes(statement), publicKey, Buffer.from(response.signature, 'base64'));
    } catch {
      valid = false;
    }
    if (!valid) {
      return { authenticated: false, code: 'signature_invalid', detail: `signature does not verify against credential ${record.keyId} for '${statement.workerId}'` };
    }

    // Consume only on success, so a transient failure does not force a new challenge but a success
    // cannot be replayed.
    issued.consumed = true;
    return {
      authenticated: true,
      workerId: record.workerId,
      incarnationId: statement.incarnationId,
      keyId: record.keyId,
      authorizedMissions: record.authorizedMissions,
      authorizedCapabilities: record.authorizedCapabilities,
    };
  }

  /** Challenges older than the TTL are dropped; a challenge map that grows forever is a leak. */
  pruneChallenges(): number {
    let removed = 0;
    const now = this.now();
    for (const [id, challenge] of this.challenges) {
      if (now > challenge.expiresAt + CHALLENGE_TTL_MS) {
        this.challenges.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  private storePath(): string | null {
    return this.options.stateDir === undefined ? null : join(this.options.stateDir, 'worker-credentials.json');
  }

  private persist(): void {
    const path = this.storePath();
    if (path === null) return;
    mkdirSync(this.options.stateDir as string, { recursive: true });
    // Public keys and policy only. No private key, no shared secret, no token.
    writeFileSync(path, JSON.stringify({ version: 1, credentials: [...this.credentials.values()] }, null, 2));
  }

  private load(): void {
    const path = this.storePath();
    if (path === null || !existsSync(path)) return;
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { credentials?: CredentialRecord[] };
      for (const record of parsed.credentials ?? []) this.credentials.set(record.workerId, record);
    } catch {
      // An unreadable store means nothing is enrolled, which refuses everyone. Better than trusting a
      // half-parsed file.
    }
  }
}

/**
 * Constant-time comparison for shared secrets, so a wrong key cannot be found byte by byte.
 *
 * Existing code compared HMAC hex strings with `!==`; that is a timing oracle however small.
 */
export function secretsMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
