import { z } from 'zod';

/**
 * EAM-P04 CP-05 (P04-AC §W.4, V.7–V.9, V.15) — availability state machine.
 *
 * ## Why `HarnessStatus` was not enough
 *
 * Phase 03's `HarnessStatusSchema` is a single enum: `DISCOVERED | AVAILABLE | UNAVAILABLE |
 * NOT_INSTALLED | AUTH_REQUIRED | AUTH_FAILED | QUOTA_EXHAUSTED | COOLDOWN`. It is a fine
 * *presentation* type and a bad *decision* type, because it forces genuinely independent facts into
 * one slot:
 *
 *   - A harness can be **installed and authenticated but out of allowance**. The enum says
 *     `QUOTA_EXHAUSTED`, and the information that it is installed, authenticated, and will work
 *     again at 09:00 tomorrow is destroyed.
 *   - A harness can be **installed, authenticated, with allowance, in a billing class the policy
 *     forbids**. The enum has no way to say this at all, so it says `AVAILABLE` and the router
 *     routes into a policy violation.
 *   - `AUTH_REQUIRED` and `AUTH_FAILED` are different problems with different fixes, and the enum
 *     merges them into a family.
 *
 * So availability is modelled as **six orthogonal axes**. Each axis answers one question that a
 * different part of the system can actually answer:
 *
 *   installation   — is there a program to run?          (filesystem probe)
 *   authentication — does the account work?              (probe / observed 401)
 *   billing        — may this be used under policy?      (registry + policy, per request)
 *   allowance      — will it accept a request now?       (observation store)
 *   health         — is it failing repeatedly?           (failure history)
 *   policy         — does the user permit it?            (user controls)
 *
 * The coarse status is **derived**, never stored as the source of truth — and it is derived with a
 * stated precedence so two callers cannot disagree.
 *
 * ## V.15 lives here
 *
 * The transition `allowance_exhausted → available` **requires a confirming observation**, not the
 * passage of a reset timestamp. `ObservedReset` is the only event that permits it. A clock crossing
 * `resetAt` moves the resource to `reset_pending`, which is still not routable. If a real request
 * then succeeds, the observation confirms it; if it fails, the resource returns to exhausted with
 * the new evidence. That is the difference between "the timer says so" and "it actually works".
 */

// ---------------------------------------------------------------------------
// Axes
// ---------------------------------------------------------------------------

export const InstallationStateSchema = z.enum([
  'not_probed',
  'not_installed',
  'installed',
  'installed_unexecutable', // present but not runnable — different fix from "install it"
  'version_incompatible',
]);
export type InstallationState = z.infer<typeof InstallationStateSchema>;

export const AuthenticationStateSchema = z.enum([
  'not_probed',
  'authenticated',
  'not_authenticated',
  'expired',
  'invalid_credentials',
  'permission_insufficient',
]);
export type AuthenticationState = z.infer<typeof AuthenticationStateSchema>;

/**
 * Billing eligibility is a *runtime* fact: it depends on the policy in force for this request, so
 * the same resource can be `eligible` under Best Available and `ineligible` under Free Only.
 */
export const BillingEligibilityStateSchema = z.enum([
  'eligible',
  'ineligible_by_policy',
  'ineligible_unknown_class', // billing class unknown — Free Only treats this as ineligible (V.3)
  'ineligible_unverified_evidence',
  'ineligible_spending_limit',
]);
export type BillingEligibilityState = z.infer<typeof BillingEligibilityStateSchema>;

export const AllowanceStateSchema = z.enum([
  'unknown',
  'ample',
  'low',
  'exhausted',
  'reset_pending', // reset time has passed, restoration NOT confirmed (V.15)
  'throttled_short_term', // retry-after seconds, not an exhaustion
]);
export type AllowanceState = z.infer<typeof AllowanceStateSchema>;

export const HealthStateSchema = z.enum(['healthy', 'degraded', 'failing', 'circuit_open']);
export type HealthState = z.infer<typeof HealthStateSchema>;

export const PermissionStateSchema = z.enum(['permitted', 'disabled_by_user', 'not_authorised']);
export type PermissionState = z.infer<typeof PermissionStateSchema>;

export const AvailabilityAxesSchema = z.object({
  installation: InstallationStateSchema,
  authentication: AuthenticationStateSchema,
  billing: BillingEligibilityStateSchema,
  allowance: AllowanceStateSchema,
  health: HealthStateSchema,
  permission: PermissionStateSchema,
});
export type AvailabilityAxes = z.infer<typeof AvailabilityAxesSchema>;

// ---------------------------------------------------------------------------
// Derived status
// ---------------------------------------------------------------------------

/**
 * Derived, coarse status for display and for `HarnessDescriptor.status` compatibility.
 *
 * Precedence is **most-blocking first**, because a report that says `AVAILABLE` while anything is
 * blocking is the failure mode we are eliminating. Within blockers, ordering puts the ones a human
 * can act on ahead of the ones that resolve themselves.
 */
export const DerivedStatusSchema = z.enum([
  'PERMISSION_DENIED',
  'NOT_INSTALLED',
  'INEXECUTABLE',
  'VERSION_INCOMPATIBLE',
  'NOT_AUTHENTICATED',
  'AUTH_EXPIRED',
  'AUTH_INVALID',
  'INSUFFICIENT_PERMISSION',
  'INELIGIBLE_BILLING',
  'QUOTA_EXHAUSTED',
  'RESET_PENDING',
  'THROTTLED',
  'DEGRADED',
  'CIRCUIT_OPEN',
  'UNKNOWN',
  'AVAILABLE',
]);
export type DerivedStatus = z.infer<typeof DerivedStatusSchema>;

export interface StatusExplanation {
  status: DerivedStatus;
  /** Every blocking axis with its state, in evaluation order. Empty when AVAILABLE. */
  blockers: Array<{ axis: keyof AvailabilityAxes; state: string; detail: string }>;
  /** The next thing that could unblock it, when we know. Usually a user action. */
  remedy?: string;
}

/**
 * Derive status, with an explanation.
 *
 * `allowance: 'unknown'` is **not** AVAILABLE. It degrades to `UNKNOWN`, because a router that
 * reports a resource as available on the strength of never having looked is reporting a wish.
 * (Policies may still elect to use it — that decision belongs to the policy, and it is recorded
 * there as an assumption, not laundered through this function.)
 */
export function deriveStatus(axes: AvailabilityAxes): StatusExplanation {
  const blockers: StatusExplanation['blockers'] = [];
  const block = (axis: keyof AvailabilityAxes, state: string, detail: string) =>
    blockers.push({ axis, state, detail });

  if (axes.permission !== 'permitted') {
    block('permission', axes.permission, 'the user has not permitted this resource');
    return {
      status: 'PERMISSION_DENIED',
      blockers,
      remedy: 'enable the resource in user configuration',
    };
  }

  switch (axes.installation) {
    case 'not_installed':
      block('installation', axes.installation, 'no executable present');
      return { status: 'NOT_INSTALLED', blockers, remedy: 'install the harness' };
    case 'installed_unexecutable':
      block('installation', axes.installation, 'present but not runnable');
      return { status: 'INEXECUTABLE', blockers, remedy: 'check file permissions and interpreter' };
    case 'version_incompatible':
      block('installation', axes.installation, 'installed version does not match the documented interface');
      return { status: 'VERSION_INCOMPATIBLE', blockers, remedy: 'upgrade or pin the harness version' };
    case 'not_probed':
      block('installation', axes.installation, 'installation has not been probed');
      return { status: 'UNKNOWN', blockers, remedy: 'run discovery' };
    case 'installed':
      break;
  }

  switch (axes.authentication) {
    case 'not_authenticated':
      block('authentication', axes.authentication, 'no credential is configured');
      return { status: 'NOT_AUTHENTICATED', blockers, remedy: 'authenticate the account' };
    case 'expired':
      block('authentication', axes.authentication, 'credential has expired');
      return { status: 'AUTH_EXPIRED', blockers, remedy: 're-authenticate the account' };
    case 'invalid_credentials':
      block('authentication', axes.authentication, 'provider rejected the credential');
      return { status: 'AUTH_INVALID', blockers, remedy: 'correct or replace the credential' };
    case 'permission_insufficient':
      block('authentication', axes.authentication, 'credential lacks a required scope');
      return { status: 'INSUFFICIENT_PERMISSION', blockers, remedy: 'grant the missing scope' };
    case 'not_probed':
      block('authentication', axes.authentication, 'authentication has not been probed');
      return { status: 'UNKNOWN', blockers, remedy: 'run a probe' };
    case 'authenticated':
      break;
  }

  if (axes.billing !== 'eligible') {
    block('billing', axes.billing, `billing is ${axes.billing}`);
    return {
      status: 'INELIGIBLE_BILLING',
      blockers,
      remedy: axes.billing === 'ineligible_unknown_class' ? 'obtain documented billing evidence' : 'change the resource policy or the account',
    };
  }

  switch (axes.health) {
    case 'circuit_open':
      block('health', axes.health, 'circuit is open after repeated failures');
      return { status: 'CIRCUIT_OPEN', blockers, remedy: 'wait for the circuit cooldown' };
    case 'failing':
      block('health', axes.health, 'recent attempts have failed');
      return { status: 'DEGRADED', blockers, remedy: 'inspect recent failures' };
    case 'degraded':
      block('health', axes.health, 'partially failing');
      break; // degraded does not block; it is recorded
    case 'healthy':
      break;
  }

  switch (axes.allowance) {
    case 'exhausted':
      block('allowance', axes.allowance, 'allowance is exhausted');
      return { status: 'QUOTA_EXHAUSTED', blockers, remedy: 'wait for the documented reset' };
    case 'reset_pending':
      block('allowance', axes.allowance, 'reset time passed but restoration is not confirmed');
      return { status: 'RESET_PENDING', blockers, remedy: 'a confirming observation is required' };
    case 'throttled_short_term':
      block('allowance', axes.allowance, 'short-term throttle in force');
      return { status: 'THROTTLED', blockers, remedy: 'wait for retry-after' };
    case 'unknown':
      // Reported as UNKNOWN, but not gated — see `mayAttempt`. The policy decides.
      blockers.push({ axis: 'allowance', state: axes.allowance, detail: 'allowance has never been observed' });
      return { status: 'UNKNOWN', blockers, remedy: 'observe the allowance, or choose a policy that permits an unobserved allowance' };
    case 'low':
    case 'ample':
      break;
  }

  if (axes.health === 'degraded') return { status: 'DEGRADED', blockers };
  return { status: 'AVAILABLE', blockers };
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

export type AvailabilityEvent =
  | { type: 'installation_probed'; state: InstallationState }
  | { type: 'authentication_probed'; state: AuthenticationState }
  | { type: 'permission_changed'; state: PermissionState }
  | { type: 'billing_evaluated'; state: BillingEligibilityState }
  | { type: 'allowance_observed'; state: Exclude<AllowanceState, 'reset_pending'>; observedAt: string }
  | { type: 'reset_time_passed' }
  | { type: 'health_changed'; state: HealthState }
  | { type: 'execution_succeeded' }
  | { type: 'execution_failed'; repeatCount: number };

export interface TransitionResult {
  axes: AvailabilityAxes;
  /** Events that were refused, with the reason. Empty when the event applied cleanly. */
  rejected: string[];
}

/** After this many consecutive failures the health axis degrades; double it to open the circuit. */
export const DEGRADE_AFTER_FAILURES = 3;
export const CIRCUIT_OPEN_AFTER_FAILURES = 6;

/**
 * Apply one event.
 *
 * Refusals are returned rather than thrown: an event arriving out of order is normal in a
 * distributed-ish system, and a transition function that throws would make the caller abandon the
 * whole update. The refused event is reported so it is not silently lost.
 */
export function applyEvent(
  axes: AvailabilityAxes,
  event: AvailabilityEvent,
  context: { clockNow: number } = { clockNow: 0 },
): TransitionResult {
  const next: AvailabilityAxes = { ...axes };
  const rejected: string[] = [];

  switch (event.type) {
    case 'installation_probed':
      next.installation = event.state;
      break;

    case 'authentication_probed':
      next.authentication = event.state;
      break;

    case 'permission_changed':
      next.permission = event.state;
      break;

    case 'billing_evaluated':
      next.billing = event.state;
      break;

    case 'allowance_observed': {
      // V.15 — an observation is the ONLY thing that clears a pending reset, and it clears it
      // whichever way it reports. If the observer says 'exhausted', the reset did not happen.
      if (axes.allowance === 'reset_pending' && event.state === 'exhausted') {
        rejected.push('reset_pending → exhausted: the reset did not restore the allowance');
      }
      next.allowance = event.state;
      break;
    }

    case 'reset_time_passed': {
      // Only a routable-when-exhausted resource can go pending, and only from `exhausted`.
      if (axes.allowance !== 'exhausted') {
        rejected.push(`reset_time_passed is meaningless while allowance is '${axes.allowance}'`);
        break;
      }
      // V.14/V.15 — becoming routable is NOT what happens here.
      next.allowance = 'reset_pending';
      break;
    }

    case 'health_changed':
      next.health = event.state;
      break;

    case 'execution_succeeded':
      next.health = 'healthy';
      // A success is itself an observation that the allowance was not actually exhausted.
      if (next.allowance === 'reset_pending' || next.allowance === 'exhausted') {
        next.allowance = 'ample';
      }
      break;

    case 'execution_failed': {
      if (event.repeatCount >= CIRCUIT_OPEN_AFTER_FAILURES) next.health = 'circuit_open';
      else if (event.repeatCount >= DEGRADE_AFTER_FAILURES) next.health = 'degraded';
      break;
    }
  }

  void context;
  return { axes: next, rejected };
}

/**
 * Whether a resource may be attempted, given its axes.
 *
 * This is the **mechanical gate**: everything that can be decided without knowing the founder's
 * policy. It is separate from ranking, and a caller must never rank a resource it has not passed
 * through here first.
 *
 * `reset_pending` blocks. That is intentional and load-bearing — it is the requirement V.15
 * codifies, and it is the one place where being conservative costs a wait rather than money.
 *
 * `allowance: 'unknown'` deliberately **does not block here**. Whether an unobserved allowance is
 * acceptable is exactly what the six policies disagree about — Subscription Included and Best
 * Available say yes, Free Only says no — so deciding it in the mechanical gate would make the
 * policy layer's stated uncertainty rules unreachable. `deriveStatus` still reports `UNKNOWN` for
 * display, so nothing pretends the resource has been observed.
 */
export function mayAttempt(axes: AvailabilityAxes): { allowed: boolean; reason: string } {
  // Health is checked explicitly rather than inferred from the derived status, because `failing`
  // and `circuit_open` both degrade the status but must *block*: a resource that has failed every
  // recent attempt is not a candidate, however good its other axes look.
  if (axes.health === 'failing') {
    return { allowed: false, reason: 'health: recent attempts have failed repeatedly' };
  }
  if (axes.health === 'circuit_open') {
    return { allowed: false, reason: 'health: circuit is open after repeated failures' };
  }
  const { status, blockers } = deriveStatus(axes);
  if (status === 'AVAILABLE' || status === 'DEGRADED') {
    return { allowed: true, reason: status === 'AVAILABLE' ? 'all axes clear' : 'usable with degraded health' };
  }
  if (status === 'UNKNOWN' && axes.allowance === 'unknown'
      && axes.installation === 'installed' && axes.authentication === 'authenticated') {
    return { allowed: true, reason: 'allowance is unobserved; whether that is acceptable is the active policy\'s decision' };
  }
  const first = blockers[0];
  return { allowed: false, reason: first === undefined ? status : `${first.axis}: ${first.detail}` };
}

/** Initial axes for a resource we know nothing about — every axis at its honest default. */
export const unknownAxes = (permission: PermissionState = 'permitted'): AvailabilityAxes => ({
  installation: 'not_probed',
  authentication: 'not_probed',
  billing: 'ineligible_unknown_class',
  allowance: 'unknown',
  health: 'healthy',
  permission,
});
