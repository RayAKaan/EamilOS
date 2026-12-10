/**
 * EAM-P04 — resource intelligence.
 *
 * The routing authority (V.1) lives here. Nothing outside this directory decides which resource
 * runs a task; everything outside supplies facts to it or consumes its decision.
 */
export * from './ResourceIdentity.js';
export * from './ResourceObservation.js';
export * from './AvailabilityState.js';
export * from './ResourcePolicy.js';
export * from './EligibilityAndRanking.js';
export * from './Reservations.js';
export * from './Fallback.js';
export * from './Waiting.js';
export * from './ResourceRouter.js';
export * from './ResourceStore.js';
export * from './ProviderSignals.js';
