import { describe, expect, it } from 'vitest';
import {
  ADAPTER_CONTRACT_VERSION,
  CAPABILITY_KEYS,
  deriveReadiness,
  unknownCapabilities,
  unsupported,
  ObservationSchema,
  InvocationSchema,
  OperationOutcomeSchema,
  type ReadinessDimensions,
} from './UniversalAdapterContract.js';

/**
 * EAM-P03 CP-03 — the contract's own guarantees.
 *
 * These tests keep the contract honest rather than testing a harness. The two properties
 * that matter most: an adapter cannot express false capability, and readiness is never a
 * single boolean.
 */

const readyDimensions = (over: Partial<ReadinessDimensions> = {}): ReadinessDimensions => ({
  catalogPresent: true,
  installation: 'installed',
  versionCompatibility: 'compatible',
  adapterAvailability: 'available',
  userEnablement: 'enabled',
  authentication: 'reported_valid',
  requiredCapabilities: 'satisfied',
  runtimeDependencies: 'satisfied',
  temporaryAvailability: 'available',
  resourceEligibility: 'eligible',
  verificationEvidence: 'controlled_process',
  ...over,
});

describe('EAM-P03 CP-03: universal adapter contract', () => {
  it('every capability is unknown by default — absence of evidence is not evidence of support', () => {
    const caps = unknownCapabilities();
    expect(Object.keys(caps)).toHaveLength(CAPABILITY_KEYS.length);
    for (const key of CAPABILITY_KEYS) {
      expect(caps[key].support).toBe('unknown');
      expect(caps[key].evidence).toBe('unknown');
    }
  });

  it('unsupported requires a reason and a detail — an adapter cannot silently decline', () => {
    const outcome = unsupported('harness_does_not_support', 'no --output-format flag');
    expect(OperationOutcomeSchema.safeParse(outcome).success).toBe(true);
    expect(OperationOutcomeSchema.safeParse({ supported: false }).success).toBe(false);
    expect(OperationOutcomeSchema.safeParse({ supported: false, reason: 'not_documented' }).success).toBe(false);
  });

  it('there is no operation outcome that carries a "did nothing" success flag', () => {
    const parsed = OperationOutcomeSchema.parse({ supported: true, didNothing: true });
    expect(Object.keys(parsed)).toEqual(['supported']);
  });

  it('readiness reports every reason rather than collapsing to one boolean', () => {
    const verdict = deriveReadiness(
      readyDimensions({ installation: 'not_installed', authentication: 'unknown' }),
    );
    expect(verdict.ready).toBe(false);
    expect(verdict.reasons).toContain('not_installed');
    expect(verdict.reasons).toContain('authentication_unknown');
  });

  it('a fully healthy harness is ready with no reasons', () => {
    const verdict = deriveReadiness(readyDimensions());
    expect(verdict.ready).toBe(true);
    expect(verdict.reasons).toEqual([]);
  });

  it('unknown authentication is NOT ready — installation is not authentication', () => {
    const verdict = deriveReadiness(readyDimensions({ authentication: 'unknown' }));
    expect(verdict.ready).toBe(false);
    expect(verdict.reasons).toContain('authentication_unknown');
  });

  it('a disabled harness is not ready however healthy it is', () => {
    const verdict = deriveReadiness(readyDimensions({ userEnablement: 'disabled' }));
    expect(verdict.ready).toBe(false);
    expect(verdict.reasons).toContain('disabled_by_user');
  });

  it('an installed but incompatible version is not ready', () => {
    const verdict = deriveReadiness(
      readyDimensions({ installation: 'installed', versionCompatibility: 'incompatible' }),
    );
    expect(verdict.ready).toBe(false);
    expect(verdict.reasons).toContain('version_incompatible');
  });

  it('unknown required-capability state is not silently treated as satisfied', () => {
    const verdict = deriveReadiness(readyDimensions({ requiredCapabilities: 'unknown' }));
    expect(verdict.ready).toBe(false);
    expect(verdict.reasons).toContain('capability_unknown');
  });

  it('an invocation carries argv as an array and never a shell string', () => {
    const parsed = InvocationSchema.parse({
      executable: '/usr/local/bin/claude',
      argv: ['-p', 'summarise the diff; rm -rf /'],
      cwd: '/tmp/ws',
      promptDelivery: 'argv',
    });
    expect(Array.isArray(parsed.argv)).toBe(true);
    expect(parsed.argv[1]).toBe('summarise the diff; rm -rf /');
    expect(parsed.argv).toHaveLength(2);
  });

  it('observations are a closed set and none of them is a verdict', () => {
    expect(ObservationSchema.safeParse({ kind: 'exit_observed', exitCode: 0, signal: null }).success).toBe(true);
    expect(ObservationSchema.safeParse({ kind: 'completed' }).success).toBe(false);
    expect(ObservationSchema.safeParse({ kind: 'verified' }).success).toBe(false);
  });

  it('the contract is versioned', () => {
    expect(ADAPTER_CONTRACT_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
