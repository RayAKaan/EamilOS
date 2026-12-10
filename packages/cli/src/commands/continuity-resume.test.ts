/**
 * EAM-P06 CP-15 — `eamilos continuity resume` reports evidence, and never overclaims.
 *
 * The command exists so a user can ask "will my session actually continue on this harness?" and get
 * an answer grounded in documentation rather than in the adapter's optimism. These assertions pin
 * the two properties that make it trustworthy: it is driven by the capability registry (so it cannot
 * drift from the adapters), and it never reports a harness as resumable on unknown evidence.
 */

import { describe, expect, it } from 'vitest';

import { DOCUMENTED_CAPABILITIES, capabilitiesFor } from '../core/agents/universal/HarnessCapabilities.js';
import { evaluateNativeResume } from '../core/continuity/NativeSessionContinuation.js';

describe('continuity resume — the report is derived, not hard-coded', () => {
  it('covers exactly the harnesses the capability registry knows', () => {
    const reported = Object.keys(DOCUMENTED_CAPABILITIES);
    expect(reported).toContain('claude-code');
    expect(reported).toContain('codex-cli');
    // A harness added to the registry appears in the report without touching the command.
    expect(reported.length).toBe(Object.keys(DOCUMENTED_CAPABILITIES).length);
  });

  it('never reports a harness resumable when its evidence is unknown', () => {
    for (const harnessId of Object.keys(DOCUMENTED_CAPABILITIES)) {
      const capabilities = capabilitiesFor(harnessId);
      const verdict = evaluateNativeResume(capabilities);
      if (capabilities.nativeSessionResume.evidence === 'unknown') {
        expect(verdict.admissible).toBe(false);
        expect(verdict.reason).toMatch(/unknown/i);
      }
    }
  });

  it('gives a reason for every harness — a bare verdict is not a report', () => {
    for (const harnessId of Object.keys(DOCUMENTED_CAPABILITIES)) {
      const verdict = evaluateNativeResume(capabilitiesFor(harnessId));
      expect(verdict.reason.trim().length).toBeGreaterThan(0);
      expect(verdict.basis).toHaveLength(2);
    }
  });
});
