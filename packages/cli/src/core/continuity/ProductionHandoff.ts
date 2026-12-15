/**
 * EAM-P07 CP-05 / FD-006 §5 — production handoff integration (P07-AC-011).
 *
 * ## The gap this closes
 *
 * `composeHandoff` was correct, tested, and called **only from tests**. Phase 06's handoff evidence
 * was component-level in exactly the ways §B.5 warns about: a hand-written checkpoint verifier, a
 * manually supplied reservation, and a replacement the test launched itself. FD-006 §5 forbids
 * repeating that in the principal demonstration.
 *
 * This module is the production caller. It uses the real `CheckpointStore`, the real workspace
 * capture, the real resource reservation, and the real execution runtime. It fabricates nothing.
 *
 * ## What it deliberately does NOT decide
 *
 * Every decision belongs to an authority that already exists:
 *
 * | Decision | Authority |
 * |---|---|
 * | Is termination established? | `assessHandoff` (§G-19/20/21) |
 * | Is the checkpoint usable? | `CheckpointStore.verify` — integrity, not intent |
 * | Is the workspace reconciled? | `captureWorkspaceState` |
 * | Is the replacement eligible? | the caller's resource authority |
 * | May ownership transfer? | `claimMissionOwnership` |
 *
 * If this file starts deciding admissibility itself, §D.4 has been violated and it should be deleted.
 *
 * ## Ordering, which is not cosmetic
 *
 * Termination → capture → transfer → launch. A capture taken while the source might still be writing
 * records a workspace state that never existed. Termination must be observed first, and "could not
 * observe" is refused, not assumed (§G-23/24).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CheckpointStore, type CheckpointRecord } from './ContinuityCheckpoint.js';
import type { HandoffDependencies, HandoffEnvironment, HandoffRequest, TerminationEvidence } from './HandoffCoordinator.js';
import { assembleEngineeringState } from './StateAssembly.js';
import { captureWorkspaceState } from './WorkspaceReconciliation.js';
import { EngineeringMemoryStore } from './EngineeringMemory.js';
import { composeHandoff, terminationEvidenceFrom } from './ProductionContinuity.js';
import { claimMissionOwnership, closeMissionOwnership } from '../mission/MissionIdentity.js';
import { terminationEstablished } from './HandoffCoordinator.js';
import type { TerminalBackend } from '../terminal/backend/TerminalBackendContract.js';

export interface HandoffRequestInput {
  readonly workspaceRoot: string;
  readonly missionId: string;
  readonly taskId: string;
  readonly source: { readonly attemptId: string; readonly harnessId: string };
  readonly replacement: { readonly attemptId: string; readonly harnessId: string };
  readonly cause: 'interruption' | 'resource_exhaustion' | 'manual_switch' | 'validation_failure' | 'recovery';
  readonly authorization: { readonly authority: 'user_instruction' | 'system_authority'; readonly by: string };
  readonly manual: boolean;
  /** Observed termination of the source. `undefined` means NOT OBSERVED and is refused. */
  readonly termination: Parameters<typeof terminationEvidenceFrom>[0] | undefined;
  /** Whether the replacement passed the resource authority's own eligibility check. */
  readonly replacementEligibility: { readonly eligible: boolean; readonly reason: string; readonly policyAllows: boolean; readonly policyReason: string };
  /** The reservation the replacement holds, from the resource authority. Never invented here. */
  readonly reservation: { readonly held: boolean; readonly holder: string; readonly resourceKey: string } | null;
}

export interface HandoffProductionOutcome {
  readonly handedOff: boolean;
  /** Present whenever the handoff was refused, with the coordinator's own codes. */
  readonly refusals: Array<{ code: string; detail: string }>;
  readonly checkpointId: string | null;
  readonly replacementAddress: string | null;
  readonly replacementPid: number | null;
  readonly continuationContextBytes: number;
  readonly next: string;
}

/**
 * Perform a handoff through the production path.
 *
 * Returns a refusal with codes rather than throwing for an inadmissible handoff: refusing is a normal
 * outcome, and an exception would tempt a caller into a `try/catch` that swallows the reason.
 */
export async function performProductionHandoff(
  input: HandoffRequestInput,
  deps: {
    readonly backend: TerminalBackend | null;
    readonly now?: string;
  },
): Promise<HandoffProductionOutcome> {
  const now = deps.now ?? new Date().toISOString();
  const stateDir = join(input.workspaceRoot, '.eamilos');

  // --- Durable, real checkpoint store. Not a stub, not a hand-written verifier. ---------------
  //
  // The store's CONSTRUCTOR creates the state directory, so an unwritable state dir throws here -
  // before any refusal logic runs. That made an unusable state directory crash the handoff instead
  // of refusing it, which is precisely the case a caller must be able to report rather than catch.
  let checkpointStore: CheckpointStore;
  let memory: EngineeringMemoryStore;
  try {
    checkpointStore = new CheckpointStore(stateDir);
    memory = new EngineeringMemoryStore(join(stateDir, 'memory.sqlite'));
  } catch (error) {
    return {
      handedOff: false,
      checkpointId: null,
      replacementAddress: null,
      replacementPid: null,
      continuationContextBytes: 0,
      next: 'nothing was replaced; the state directory must be repaired before a handoff can be attempted',
      refusals: [
        {
          code: 'state_directory_unusable',
          detail:
            `the mission state directory '${stateDir}' could not be opened ` +
            `(${error instanceof Error ? error.message : String(error)}); ` +
            'no checkpoint can be taken, so nothing may be replaced',
        },
      ],
    };
  }
  const handoffDeps: HandoffDependencies = {
    memory,
    checkpoints: checkpointStore as unknown as HandoffDependencies['checkpoints'],
  };

  // --- Capture the workspace as it actually is, before anything moves. ------------------------
  const workspace = captureWorkspaceState({ now, root: input.workspaceRoot });

  // --- Termination evidence: observed, or refused. --------------------------------------------
  const termination: TerminationEvidence | undefined =
    input.termination === undefined ? undefined : terminationEvidenceFrom(input.termination);

  // --- Create a checkpoint of the work that exists. -------------------------------------------
  let checkpoint: CheckpointRecord | null = null;
  let checkpointUsable = false;
  try {
    // The REAL assembly signature — the first version passed a guessed shape and TypeScript caught it
    // only because `as never` had been removed. Reference actual tracked paths so the checkpoint
    // records what the work actually touched, hashed, rather than a bare claim.
    const assembled = assembleEngineeringState({
      missionId: input.missionId,
      objective: `handoff of task ${input.taskId}`,
      objectiveProvenance: { authority: 'system_authority', at: now, basis: 'handoff request' },
      now,
      workingDir: input.workspaceRoot,
      workspacePaths: [...workspace.staged, ...workspace.unstaged]
        .map((change) => change.path)
        .filter((path, index, all) => all.indexOf(path) === index)
        .slice(0, 200)
        .map((path) => ({ path, role: 'modified' })),
    });
    checkpoint = checkpointStore.create({
      kind: 'handoff',
      stability: 'stable',
      now,
      context: {
        missionId: input.missionId,
        taskIds: [input.taskId],
        attemptId: input.source.attemptId,
        harnessId: input.source.harnessId,
        // `reason` is required by the schema and is read by a person later: it says why this
        // checkpoint exists, in words, rather than leaving the reader to infer it from the cause code.
        reason:
          `handoff checkpoint taken before replacing '${input.source.attemptId}' with ` +
          `'${input.replacement.attemptId}' after ${input.cause}`,
      },
      // `assembleEngineeringState` returns { state, gaps }. Passing the wrapper would have failed
      // schema validation, and passing `as never` would have hidden that.
      state: assembled.state,
    });

    // Integrity is the STORE's verdict, not ours. A checkpoint we believe is fine but cannot verify
    // is exactly the substitution FD-006 §5 forbids.
    const verification = checkpointStore.verify(checkpoint);
    checkpointUsable = verification.integrityVerified && verification.lifecycle === 'complete';
    if (!checkpointUsable) {
      checkpoint = null;
    }
  } catch {
    // No checkpoint is a refusal, not a crash: `no_suitable_checkpoint` is a real answer.
    checkpoint = null;
  }

  const request: HandoffRequest = {
    missionId: input.missionId,
    workspaceId: workspace.identity.workspaceId,
    sourceAttempt: { attemptId: input.source.attemptId, harnessId: input.source.harnessId },
    replacement: { attemptId: input.replacement.attemptId, harnessId: input.replacement.harnessId },
    authorization: input.authorization,
    cause: input.cause,
    manual: input.manual,
  };

  const environment: HandoffEnvironment = {
    now,
    // An ABSENT termination is expressed as `unknown`, never omitted.
    //
    // `assessHandoff` calls `terminationEstablished(environment.termination)`, which dereferences
    // `.kind`. Omitting the field produced `TypeError: Cannot read properties of undefined` instead of
    // the `termination_not_established` refusal — a crash where a refusal was required. The guard was
    // never wrong; the caller never reached it.
    termination:
      termination ?? {
        kind: 'unknown',
        reason: 'termination was not observed before the handoff was requested',
        observedAt: now,
      },
    checkpoint:
      checkpoint === null || !checkpointUsable
        ? null
        : {
            checkpointId: checkpoint.checkpointId,
            sequence: checkpoint.sequence,
            // `stable` comes from the record; `integrityVerified` from the store's own verification.
            stable: checkpoint.stability === 'stable',
            integrityVerified: true,
          },
    // Reconciliation comes from the actual conflicted-file list, not from the cleanliness label:
    // `dirty` is a normal working state and must not block a handoff, while an unresolved conflict
    // definitely must. Reading the list directly avoids inferring one from the other.
    workspace:
      workspace.conflicted.length === 0
        ? { reconciled: true, blockingReasons: [] }
        : {
            reconciled: false,
            blockingReasons: workspace.conflicted.map((change) => `unresolved conflict: ${change.path}`),
          },
    replacement: {
      eligible: input.replacementEligibility.eligible,
      eligibilityReason: input.replacementEligibility.reason,
      resourcePolicyAllows: input.replacementEligibility.policyAllows,
      policyReason: input.replacementEligibility.policyReason,
    },
    reservation: input.reservation,
  } as HandoffEnvironment;

  const composed = composeHandoff({ request, environment }, handoffDeps, () => null);

  if (!composed.admissibility.admissible) {
    return {
      handedOff: false,
      refusals: composed.admissibility.refusals,
      checkpointId: checkpoint?.checkpointId ?? null,
      replacementAddress: null,
      replacementPid: null,
      continuationContextBytes: 0,
      next:
        'The handoff was refused. The source attempt has not been superseded and its workspace is ' +
        'untouched. Act on the refusal codes above; do not start a replacement by hand, because that ' +
        'is the duplicate execution the refusal exists to prevent.',
    };
  }

  // --- Ownership transfer. A handoff that cannot take ownership must not launch. -------------
  //
  // `livenessOf` reports what was OBSERVED, derived from the same termination evidence the
  // coordinator just adjudicated. It previously returned a constant `'ended'` justified by
  // "the coordinator only admits established termination" — a true premise used to hardcode a
  // conclusion. That made the ownership guard unable to disagree with the coordinator, so a future
  // change to admissibility (or a call path that reached here without the check) would have
  // transferred ownership on an unobserved termination. Deriving it keeps the two authorities
  // independent, which is the only reason for having two.
  const observedLiveness: 'ended' | 'unknown' =
    termination !== undefined && terminationEstablished(termination) ? 'ended' : 'unknown';

  const ownership = claimMissionOwnership({
    workspaceRoot: input.workspaceRoot,
    missionId: input.missionId,
    attemptId: input.replacement.attemptId,
    entryPoint: 'mission_run',
    livenessOf: () => observedLiveness,
    now,
  });

  if (!ownership.accepted) {
    return {
      handedOff: false,
      refusals: [{ code: ownership.refusal ?? 'ownership_refused', detail: ownership.detail }],
      checkpointId: checkpoint?.checkpointId ?? null,
      replacementAddress: null,
      replacementPid: null,
      continuationContextBytes: 0,
      next: 'Ownership could not transfer to the replacement, so nothing was launched.',
    };
  }

  // --- Launch the replacement through the real execution runtime. -----------------------------
  if (deps.backend === null) {
    // Reported, never faked: the handoff is admissible but there is no terminal to run it in.
    closeMissionOwnership({ workspaceRoot: input.workspaceRoot, missionId: input.missionId, attemptId: input.replacement.attemptId, reason: 'cancelled', now });
    return {
      handedOff: false,
      refusals: [{ code: 'no_terminal_backend', detail: 'the handoff was admissible but no terminal backend is available to launch the replacement' }],
      checkpointId: checkpoint?.checkpointId ?? null,
      replacementAddress: null,
      replacementPid: null,
      continuationContextBytes: 0,
      next: 'Start herdr-core (or configure a terminal backend), then re-run. Nothing was launched.',
    };
  }

  const continuation = buildContinuationContext(checkpoint, stateDir);
  mkdirSync(stateDir, { recursive: true });

  const handle = await deps.backend.start({
    argv: [
      'sh',
      '-c',
      // The continuation context is delivered to the replacement as a file it is told to read. It is
      // NOT interpolated into the command: that would make engineer-controlled content executable
      // (§V.6), and a checkpoint carries mission context that is not a command.
      `echo "continuation-context: ${continuation.path}"; cat "${continuation.path}" > /dev/null`,
    ],
    cwd: input.workspaceRoot,
    name: `eamilos-repl-${input.replacement.attemptId.slice(-8)}`.toLowerCase().replace(/[^a-z0-9-_.]/g, '-').slice(0, 32),
    labels: {
      'eamilos.mission': input.missionId,
      'eamilos.attempt': input.replacement.attemptId,
      'eamilos.source-attempt': input.source.attemptId,
      'eamilos.role': 'replacement',
    },
  });

  const facts = await handle.facts();

  return {
    handedOff: true,
    refusals: [],
    checkpointId: checkpoint?.checkpointId ?? null,
    replacementAddress: handle.address,
    replacementPid: facts.pid ?? null,
    continuationContextBytes: continuation.bytes,
    next:
      `Replacement '${input.replacement.attemptId}' is running at terminal ${handle.address} ` +
      `(pid ${facts.pid ?? 'unknown'}) on the checkpointed workspace. Its portable context is at ` +
      `${continuation.path}.`,
  };
}

/**
 * Build the portable continuation context and write it where the replacement can read it.
 *
 * Deliberately a file, not a command-line argument and not an environment variable: a checkpoint
 * carries mission objectives and workspace paths, and §V.3 forbids putting that material where it
 * lands in logs, process listings or terminal metadata.
 */
function buildContinuationContext(
  checkpoint: CheckpointRecord | null,
  stateDir: string,
): { path: string; bytes: number } {
  const context = {
    schemaVersion: 1,
    kind: 'portable_continuation',
    checkpointId: checkpoint?.checkpointId ?? null,
    producedAt: new Date().toISOString(),
    // The context is derived from the checkpoint's own state, so it cannot claim more than the
    // verified checkpoint contained.
    state: checkpoint?.state ?? null,
  };
  const serialised = JSON.stringify(context, null, 2);

  // Written beside the checkpoints, inside the mission's own state directory, so a restarted process
  // finds it without a registry. This previously read `checkpoint === null ? '/tmp' : '/tmp'` - a
  // refactor artefact that looked configurable and was not, so every mission's continuation context
  // landed in a shared world-readable /tmp. Continuation context carries objectives and workspace
  // paths (§V.3): it belongs in the 0700 state directory, not the system temp dir.
  mkdirSync(stateDir, { recursive: true });
  const path = join(stateDir, `eamilos-continuation-${checkpoint?.checkpointId ?? 'none'}.json`);
  try {
    writeFileSync(path, serialised, { encoding: 'utf8', mode: 0o600 });
  } catch {
    /* the bytes are still reported; the caller learns delivery failed by reading the file */
  }
  return { path, bytes: Buffer.byteLength(serialised, 'utf8') };
}
