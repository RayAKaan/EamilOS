/**
 * Continuing engineering work on a DIFFERENT harness executable — MD-014 WP-03.
 *
 * ## Why worker-to-worker continuation was not enough
 *
 * MD-013 demonstrated that the work of one attempt could be continued by a different *worker*. Both workers
 * ran the same harness, so the thing that actually executes engineering work never changed. A continuation
 * that keeps the same executor only proves the context travelled, not that the work can move to a different
 * tool — which is the capability the requirement asks for, because a harness becomes unavailable precisely
 * when you need to finish its work somewhere else.
 *
 * ## Native first, portable always
 *
 * `planResume()` decides between a native session resume and the portable package. This module is its
 * production caller — until now it had none, which is why native continuation was "decision-only". The rule
 * it must not break: **a resumed session is only a continuation if the harness reports back the session id it
 * was asked to resume** (`confirmContinuation`). A harness answering fluently from a fresh session has
 * continued nothing, and counting that as success is how silent context loss becomes invisible.
 *
 * Fallback is not failure. Most controlled harnesses cannot resume a native session at all; when
 * `planResume` says portable, the work continues from the durable package and the outcome says so.
 */

import { planResume, confirmContinuation, type NativeSessionRef, type ResumePlan, type ResumeResult } from './NativeSessionContinuation.js';
import type { AdapterCapabilities } from '../execution/UniversalAdapterContract.js';
import { readContinuationPackage, renderContinuationPrompt, type ContinuationPackage } from '../distributed/DistributedContinuation.js';
import { decideReplacement, permitsReissue, type LivenessSignal } from '../distributed/ReplacementGate.js';
import type { ReplicatedTerminalRecord } from '../distributed/ReplicationLedger.js';

export type CrossHarnessOutcome =
  | {
      readonly ok: true;
      readonly strategy: 'native' | 'portable';
      /** What the target harness is given. `args` for native; `prompt` for portable. Null for the other. */
      readonly args: readonly string[] | null;
      readonly prompt: string | null;
      readonly plan: ResumePlan | null;
      readonly package: ContinuationPackage;
      readonly sourceAttemptId: string;
      readonly targetHarnessId: string;
    }
  | {
      readonly ok: false;
      readonly code: 'termination_unknown' | 'same_harness' | 'package_unreadable';
      readonly detail: string;
      readonly resolvesWith?: string;
    };

export interface CrossHarnessRequest {
  readonly source: {
    readonly attemptId: string;
    readonly harnessId: string;
    readonly workerId: string;
    readonly incarnationId: string;
    readonly nativeSessionId?: string;
    readonly completedWork?: readonly string[];
    readonly remainingWork?: readonly string[];
    readonly harnessClaims?: readonly string[];
  };
  readonly recorded?: ReplicatedTerminalRecord;
  readonly signal: LivenessSignal;
  readonly target: {
    readonly harnessId: string;
    /** The target's advertised capabilities. A harness that cannot resume says so here. */
    readonly capabilities: AdapterCapabilities;
    readonly workspaceId: string;
    readonly accountRef?: string;
  };
  readonly packagePath: string;
  readonly policy: { readonly resourceAllowed: boolean; readonly resourceReason?: string };
  readonly now: string;
}

/**
 * Plan a continuation onto a different harness.
 *
 * Refuses a same-harness continuation because that is a retry wearing a different name — MD-013 already
 * covers worker-to-worker continuation, and reporting one as the other would overstate what ran.
 */
export function planCrossHarnessContinuation(request: CrossHarnessRequest): CrossHarnessOutcome {
  const verdict = decideReplacement({
    attemptId: request.source.attemptId,
    signal: request.signal,
    ...(request.recorded === undefined ? {} : { recorded: request.recorded }),
    now: request.now,
  });
  if (!permitsReissue(verdict)) {
    return {
      ok: false,
      code: 'termination_unknown',
      detail: verdict.decision === 'SAFE_TO_REISSUE' ? 'replacement is not permitted' : verdict.detail,
      ...(verdict.decision === 'SAFE_TO_REISSUE' ? {} : { resolvesWith: verdict.resolvesWith }),
    };
  }

  // Same harness is a retry UNLESS there is a native session to resume on it — a native resume is exactly
  // the case where continuing on the same harness is meaningful, and refusing it would make native
  // continuation unreachable. The distinction is stated rather than inferred from a flag.
  const sameHarness = request.target.harnessId === request.source.harnessId;
  if (sameHarness && request.source.nativeSessionId === undefined) {
    return {
      ok: false,
      code: 'same_harness',
      detail:
        `target harness '${request.target.harnessId}' is the source harness and there is no session to ` +
        'resume; that is a retry, not a cross-harness continuation',
    };
  }

  let pkg: ContinuationPackage;
  try {
    pkg = readContinuationPackage(request.packagePath);
  } catch (error) {
    return {
      ok: false,
      code: 'package_unreadable',
      detail: `continuation package '${request.packagePath}' could not be read: ${(error as Error).message}`,
    };
  }

  // Native continuation is attempted only when the SOURCE actually has a session to resume. A package with
  // no session id means there is nothing native to resume, and pretending otherwise would fabricate one.
  if (request.source.nativeSessionId !== undefined) {
    const ref: NativeSessionRef = {
      harnessId: request.source.harnessId,
      nativeSessionId: request.source.nativeSessionId,
      workspaceId: request.target.workspaceId,
      ...(request.target.accountRef === undefined ? {} : { accountRef: request.target.accountRef }),
    } as NativeSessionRef;

    const plan = planResume(
      ref,
      {
        harnessId: request.target.harnessId,
        workspaceId: request.target.workspaceId,
        ...(request.target.accountRef === undefined ? {} : { accountRef: request.target.accountRef }),
        capabilities: request.target.capabilities,
      },
      {
        resourceAllowed: request.policy.resourceAllowed,
        ...(request.policy.resourceReason === undefined ? {} : { resourceReason: request.policy.resourceReason }),
      },
    );

    if (plan.strategy === 'native' && plan.invocation !== null) {
      return {
        ok: true,
        strategy: 'native',
        args: plan.invocation.args,
        prompt: null,
        plan,
        package: pkg,
        sourceAttemptId: request.source.attemptId,
        targetHarnessId: request.target.harnessId,
      };
    }
    // `planResume` decided portable. Carry its reason into the outcome rather than discarding it: an operator
    // needs to know WHY native continuation did not happen.
    return {
      ok: true,
      strategy: 'portable',
      args: null,
      prompt: renderContinuationPrompt(pkg),
      plan,
      package: pkg,
      sourceAttemptId: request.source.attemptId,
      targetHarnessId: request.target.harnessId,
    };
  }

  return {
    ok: true,
    strategy: 'portable',
    args: null,
    prompt: renderContinuationPrompt(pkg),
    plan: null,
    package: pkg,
    sourceAttemptId: request.source.attemptId,
    targetHarnessId: request.target.harnessId,
  };
}

/**
 * Interpret what the target harness reported.
 *
 * For native continuation this delegates to `confirmContinuation`, which refuses to call a response a
 * continuation unless the session id matches. For portable continuation there is no session to match, so
 * success rests on the process exit alone — and the result says `portable`, never `native`.
 */
export function interpretCrossHarnessOutcome(
  outcome: Extract<CrossHarnessOutcome, { ok: true }>,
  reported: { readonly exitCode: number; readonly sessionId?: string; readonly error?: string },
): { readonly continued: boolean; readonly strategy: 'native' | 'portable'; readonly detail: string; readonly resume?: ResumeResult } {
  if (outcome.strategy === 'native') {
    const ref = {
      harnessId: outcome.package.sourceWorkerId,
      nativeSessionId: outageSessionId(outcome),
      workspaceId: outcome.package.missionId,
    } as unknown as NativeSessionRef;
    const resume = confirmContinuation(ref, {
      exitCode: reported.exitCode,
      ...(reported.sessionId === undefined ? {} : { sessionId: reported.sessionId }),
      ...(reported.error === undefined ? {} : { error: reported.error }),
    });
    return {
      continued: resume.outcome === 'continued_native',
      strategy: 'native',
      detail:
        resume.outcome === 'continued_native'
          ? 'the target harness confirmed the same session id, so the session was genuinely continued'
          : resume.outcome === 'fell_back'
            ? `native continuation was not confirmed (${resume.fallbackReason}); the portable package remains available`
            : `native continuation failed (${resume.trace.join('; ')})`,
      resume,
    };
  }

  return {
    continued: reported.exitCode === 0,
    strategy: 'portable',
    detail:
      reported.exitCode === 0
        ? 'the portable package was delivered and the target harness exited 0; no native session was resumed'
        : `the target harness exited ${reported.exitCode}${reported.error === undefined ? '' : `: ${reported.error}`}`,
  };
}

/** The session id the native plan asked to resume, recovered from the invocation argv. */
function outageSessionId(outcome: Extract<CrossHarnessOutcome, { ok: true }>): string {
  const args = outcome.args ?? [];
  const index = args.indexOf('--resume');
  return index === -1 ? '' : (args[index + 1] ?? '');
}
