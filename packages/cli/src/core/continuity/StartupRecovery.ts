/**
 * EAM-P07 CP-05b / FD-006 §5 — STARTUP RECOVERY.
 *
 * ## The limit this closes
 *
 * CP-05 gave the handoff a production caller, but the boundary it reached was
 * `MissionRuntimeDriver.recover` — which only runs when the runtime itself observes a `RECOVERABLE`,
 * `QUOTA_EXHAUSTED` or `WORKER_LOST` result and enters `RECOVERING`. A process that simply died
 * (SIGKILL, a closed laptop, a killed CI job) never reaches that transition, so the next invocation
 * of the product found an interrupted mission and did nothing about it.
 *
 * This module is the ordinary-entry-point scan that closes it. `mission run` calls it before doing
 * any new work, so recovery happens on the same command a user already types.
 *
 * ## What "interrupted" means here, and what it does not
 *
 * A mission is considered interrupted when **all** of the following hold:
 *
 * 1. its ownership claim is still open on the durable record — a process that ended cleanly closes
 *    its claim, so an open claim means nobody said goodbye;
 * 2. at least one task is in `RUNNING`, `CHECKPOINTED`, `CLAIMED` or `RECOVERABLE`.
 *
 * An open claim whose tasks are all READY or terminal is not interrupted; it is a stale claim, which
 * is reported as such and left for the ownership path rather than being "recovered" into a state it
 * never left. Reporting a stale claim as a recovery would inflate the count without doing anything.
 *
 * ## The refusals that are deliberately NOT special-cased
 *
 * Every safety decision still belongs to `attemptRecoveryHandoff` → `assessHandoff`. This module does
 * not decide that a source is dead, that a checkpoint is good, or that a replacement is eligible. If
 * those authorities refuse, the task is re-queued by the ordinary recovery path and the refusal is
 * reported. Startup recovery makes the handoff *reachable*; it does not make it *assume*.
 */

import type { MissionEngine } from '../mission/MissionEngine.js';
import { missionOwnership } from '../mission/MissionIdentity.js';
import type { MissionRuntimeDriver } from '../runtime/MissionRuntimeDriver.js';
import type { RecoveryHandoffReport } from './ProductionRecoveryHandoff.js';

/** Task states that mean work was in flight when the process stopped. */
const INTERRUPTED_STATES = ['RUNNING', 'CHECKPOINTED', 'CLAIMED', 'RECOVERABLE'] as const;

export interface StartupRecoveryMissionReport {
  readonly missionId: string;
  /** Tasks that were in flight. */
  readonly interruptedTaskIds: readonly string[];
  /** Tasks whose continuation was handed to a replacement. */
  readonly continuedTaskIds: readonly string[];
  /** Tasks returned to the queue by the ordinary path. */
  readonly requeuedTaskIds: readonly string[];
  /** Refusals and skips, verbatim, so a caller can print them without interpreting. */
  readonly notes: readonly string[];
  /** The driver's own recovery message. */
  readonly driverMessage?: string;
}

export interface StartupRecoveryReport {
  readonly scannedMissions: number;
  readonly interruptedMissions: readonly StartupRecoveryMissionReport[];
  /** Open claims with no in-flight work: reported, never "recovered". */
  readonly staleClaimMissionIds: readonly string[];
  /** Missions whose ownership record could not be read at all. Never silently skipped. */
  readonly unreadableMissionIds: readonly string[];
  /** Set when no handoff authority could be composed, with the authority's own reason. */
  readonly handoffUnavailableReason?: string;
  /** Restricts the scan to these missions, when a caller is recovering one mission. */
  readonly onlyMissionIds?: readonly string[];
  readonly summary: string;
}

export interface StartupRecoveryOptions {
  readonly workspaceRoot: string;
  readonly missions: MissionEngine;
  /** Builds (or returns) the runtime driver configured with the handoff authority. */
  readonly driverFor: (workspaceRoot: string) => MissionRuntimeDriver;
  /**
   * Restrict the scan to specific missions.
   *
   * NOT yet used by the principal flow: startup recovery scans every mission in the workspace,
   * which is the behaviour an ordinary `mission run` performs. The option exists so a caller that
   * must recover one mission does not silently recover others.
   */
  readonly onlyMissionIds?: readonly string[];
}

/**
 * Scan for interrupted missions and continue each one through the ordinary recovery path.
 *
 * Never throws for a per-mission failure: one unreadable mission must not prevent the rest from
 * being recovered, and it must not be silently counted as either recovered or absent.
 */
export async function recoverInterruptedMissions(
  options: StartupRecoveryOptions,
): Promise<StartupRecoveryReport> {
  const all = options.missions.store
    .list()
    .filter(
      (mission) => options.onlyMissionIds === undefined || options.onlyMissionIds.includes(mission.id),
    );
  const interrupted: StartupRecoveryMissionReport[] = [];
  const staleClaims: string[] = [];
  const unreadable: string[] = [];

  for (const mission of all) {
    let ownership;
    try {
      ownership = missionOwnership(options.workspaceRoot, mission.id);
    } catch (error) {
      // A corrupt ownership record throws rather than minting a claim (P07-D-04 territory). That is
      // correct, and it means this mission must be reported, not skipped.
      unreadable.push(
        `${mission.id} (${error instanceof Error ? error.message : String(error)})`,
      );
      continue;
    }

    // A closed claim is a clean end, not an interruption. Nothing to do.
    if (!ownership.owned) continue;

    let snapshot;
    try {
      snapshot = options.missions.snapshot(mission.id);
    } catch {
      unreadable.push(`${mission.id} (mission state could not be read)`);
      continue;
    }

    const inFlight = snapshot.tasks
      .filter((task) => (INTERRUPTED_STATES as readonly string[]).includes(task.state))
      .map((task) => task.id);

    if (inFlight.length === 0) {
      // Open claim, no work in flight. Reported as stale; recovering it would be theatre.
      staleClaims.push(mission.id);
      continue;
    }

    const driver = options.driverFor(options.workspaceRoot);
    const result = await driver.recover(mission.id);
    const handoff: RecoveryHandoffReport | null = driver.recoveryHandoffReport;

    const notes: string[] = [];
    if (!result.recovered) {
      notes.push(result.message ?? 'recovery did not complete');
    }

    // Why no continuation happened, in every case where one did not.
    //
    // `handoff === null` is NOT "nothing to say": it means the driver was built without a handoff
    // authority, so no continuation was attempted at all. Reporting that as silence made a
    // configuration gap look like a considered decision — the first end-to-end run printed
    // "0 task(s) continued" with no explanation, which is exactly the kind of unaccounted gap
    // FD-006 §2 exists to stop.
    if (handoff === null) {
      notes.push('no handoff authority was configured for this driver; the task was re-queued cold');
    } else if (!handoff.performed) {
      notes.push(handoff.skippedReason ?? 'handoff not performed');
      for (const refusal of handoff.outcome?.refusals ?? []) {
        notes.push(`${refusal.code}: ${refusal.detail}`);
      }
    }

    const continuedTaskIds =
      handoff?.performed === true && handoff.continuationWorkload !== undefined
        ? [handoff.continuationWorkload.taskId]
        : [];
    const requeuedTaskIds = inFlight.filter((taskId) => !continuedTaskIds.includes(taskId));

    interrupted.push({
      missionId: mission.id,
      interruptedTaskIds: inFlight,
      continuedTaskIds,
      requeuedTaskIds,
      notes,
      driverMessage: result.message,
    });
  }

  return {
    scannedMissions: all.length,
    interruptedMissions: interrupted,
    staleClaimMissionIds: staleClaims,
    unreadableMissionIds: unreadable,
    summary: describe(interrupted, staleClaims, unreadable, all.length),
  };
}

function describe(
  interrupted: readonly StartupRecoveryMissionReport[],
  staleClaims: readonly string[],
  unreadable: readonly string[],
  scanned: number,
): string {
  if (scanned === 0) return 'No missions exist in this workspace; nothing to recover.';
  if (interrupted.length === 0 && staleClaims.length === 0 && unreadable.length === 0) {
    return `Scanned ${scanned} mission(s); none were interrupted.`;
  }

  const continued = interrupted.reduce((total, entry) => total + entry.continuedTaskIds.length, 0);
  const requeued = interrupted.reduce((total, entry) => total + entry.requeuedTaskIds.length, 0);

  const parts = [`Scanned ${scanned} mission(s).`];
  if (interrupted.length > 0) {
    parts.push(
      `${interrupted.length} interrupted: ${continued} task(s) continued in a replacement, ` +
        `${requeued} returned to the queue.`,
    );
  }
  if (staleClaims.length > 0) {
    parts.push(`${staleClaims.length} open claim(s) with no work in flight (not recovered).`);
  }
  if (unreadable.length > 0) {
    parts.push(`${unreadable.length} mission(s) could not be read: ${unreadable.join('; ')}.`);
  }
  return parts.join(' ');
}
