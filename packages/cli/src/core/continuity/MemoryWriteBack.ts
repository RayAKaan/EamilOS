/**
 * Writing engineering memory back from observed collaboration — MD-014 WP-04 (P07-AC-160).
 *
 * ## The gap
 *
 * MD-013 wired *retrieval*: a role reads what earlier work established. Nothing wrote. The store was
 * therefore only ever populated by hand or by earlier phases, so "collaborative memory" was reuse of memory
 * that happened to exist — not a collaboration in which the implementation role's findings informed the
 * review role. That is the difference the requirement names, and it is why reuse alone was not the whole
 * requirement.
 *
 * ## The authority rule, which is the whole design
 *
 * A harness's claim is **advisory**. `assertMemoryAuthorityAllowed` already enforces this: `verified_work`
 * demands an authority at least as strong as `observed_execution`, so a harness claiming its own success
 * cannot record it as verified. This module does not soften that; it works within it:
 *
 *   - what the RUNTIME observed (exit code, duration, artifacts on disk) is recorded as
 *     `observed_execution` — established by running something and reading the result;
 *   - what the HARNESS said about its own work is recorded as `unverified_work` with the harness named in
 *     provenance, which is exactly what it is;
 *   - a failure is recorded as `execution_failure` — a fact about the attempt, not a verdict on the mission.
 *
 * A harness must not be able to promote its own output to engineering knowledge, and the only way to
 * guarantee that is to have the promotion decision live where the harness cannot reach it: here, driven by
 * the runtime's own observations.
 */

import { EngineeringMemoryStore, type MemoryKind } from './EngineeringMemory.js';
import type { ReplicatedTerminalRecord } from '../distributed/ReplicationLedger.js';

export interface WriteBackInput {
  readonly store: EngineeringMemoryStore;
  readonly missionId: string;
  readonly workspaceId: string;
  readonly taskId?: string;
  readonly attemptId: string;
  /** The role the attempt played, so a later role can see who established what. */
  readonly role: 'implementation' | 'review' | 'remediation' | 'verification';
  readonly harnessId: string;
  /**
   * What the runtime observed about the process.
   *
   * `artifacts` is optional because the local execution path does not enumerate a workspace the way the
   * worker daemon does. Requiring it would force callers to fabricate one.
   */
  readonly terminal: Pick<ReplicatedTerminalRecord, 'status' | 'exitCode' | 'durationMs'> & {
    readonly artifacts?: ReadonlyArray<{ path: string; bytes: number }>;
  };
  /** Anything independent verification established about the output, if it ran. */
  readonly verification?: { readonly passed: boolean; readonly detail: string; readonly evidenceRef?: string };
  readonly now: string;
}

export interface WriteBackOutcome {
  readonly recorded: Array<{ kind: MemoryKind; status: 'inserted' | 'duplicate'; id: string }>;
  /** What was deliberately NOT recorded, and why. Reported rather than silently dropped. */
  readonly withheld: Array<{ kind: MemoryKind; reason: string }>;
}

/**
 * Record what an attempt established.
 *
 * Idempotent by deterministic record identity: re-running the same attempt is not a second fact. That
 * matters because recovery re-observes attempts, and a memory that grew every time it was reviewed would be
 * a memory you cannot trust the size of.
 */
export function recordAttemptOutcome(input: WriteBackInput): WriteBackOutcome {
  const scope = {
    missionId: input.missionId,
    workspaceId: input.workspaceId,
    ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
    attemptId: input.attemptId,
  };
  const recorded: WriteBackOutcome['recorded'] = [];
  const withheld: WriteBackOutcome['withheld'] = [];

  const status = input.terminal.status;
  const exitCode = input.terminal.exitCode;
  const durationMs = input.terminal.durationMs;
  const artifacts = input.terminal.artifacts ?? [];

  // 1. The observation itself. `observed_execution` is truthful: the runtime watched the process exit.
  const observation = `attempt ${input.attemptId} (${input.role}, ${input.harnessId}) exited ${String(exitCode)} after ${durationMs}ms`;
  recorded.push(
    ingest(input.store, {
      kind: status === 'COMPLETED' ? 'completed_work' : 'execution_failure',
      scope,
      content: observation,
      provenance: { authority: 'observed_execution', source: 'worker-runtime', at: input.now },
      evidenceRef: `attempt:${input.attemptId}`,
      classification: 'internal',
      now: input.now,
    }),
  );

  // 2. Artifacts, as the worker saw them. A file reference is a fact about the workspace, not a claim.
  if (artifacts.length > 0) {
    const listed = artifacts.map((artifact) => `${artifact.path} (${artifact.bytes} bytes)`).join(', ');
    recorded.push(
      ingest(input.store, {
        kind: 'file_reference',
        scope,
        content: `attempt ${input.attemptId} produced: ${listed}`,
        provenance: { authority: 'observed_workspace', source: 'worker-runtime', at: input.now },
        classification: 'internal',
        now: input.now,
      }),
    );
  }

  // 3. Independent verification, but only when it actually ran. `verified_work` without a verification is
  //    precisely the promotion the authority guard exists to refuse, so nothing is recorded here.
  if (input.verification === undefined) {
    withheld.push({
      kind: 'verified_work',
      reason: 'no independent verification ran for this attempt; a completed exit is not a verified outcome',
    });
  } else {
    recorded.push(
      ingest(input.store, {
        kind: input.verification.passed ? 'verified_work' : 'unverified_work',
        scope,
        content: input.verification.passed
          ? `independent verification passed for ${input.taskId ?? input.attemptId}: ${input.verification.detail}`
          : `independent verification FAILED for ${input.taskId ?? input.attemptId}: ${input.verification.detail}`,
        provenance: { authority: 'observed_execution', source: 'verification-pipeline', at: input.now },
        ...(input.verification.evidenceRef === undefined ? {} : { evidenceRef: input.verification.evidenceRef }),
        classification: 'internal',
        now: input.now,
      }),
    );
  }

  return { recorded, withheld };
}

/**
 * Record something a HARNESS asserted about its own work.
 *
 * Always `unverified_work`, never anything stronger, whatever the harness says. Keeping this as a separate
 * entry point — rather than a flag on the function above — makes the advisory nature visible at every call
 * site instead of depending on a caller remembering to pass it.
 */
export function recordHarnessClaim(input: {
  readonly store: EngineeringMemoryStore;
  readonly missionId: string;
  readonly workspaceId: string;
  readonly taskId?: string;
  readonly attemptId: string;
  readonly harnessId: string;
  readonly claim: string;
  readonly now: string;
}): WriteBackOutcome['recorded'][number] {
  return ingest(input.store, {
    kind: 'unverified_work',
    scope: {
      missionId: input.missionId,
      workspaceId: input.workspaceId,
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      attemptId: input.attemptId,
    },
    content: input.claim,
    // `harness_claim` is below `observed_execution` in the authority ranking, so this record cannot be read
    // as established fact by any later role that checks provenance.
    provenance: { authority: 'harness_claim', harnessId: input.harnessId, at: input.now },
    classification: 'internal',
    now: input.now,
  });
}

function ingest(
  store: EngineeringMemoryStore,
  input: Parameters<EngineeringMemoryStore['ingest']>[0],
): WriteBackOutcome['recorded'][number] {
  const outcome = store.ingest(input);
  if (outcome.status === 'inserted') return { kind: input.kind, status: 'inserted', id: outcome.record.id };
  if (outcome.status === 'duplicate') return { kind: input.kind, status: 'duplicate', id: outcome.existing.id };
  // A correction is a distinct fact; report it as inserted under the corrected id.
  return { kind: input.kind, status: 'inserted', id: outcome.record.id };
}
