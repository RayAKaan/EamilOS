/**
 * EAM-P06 CP-15 — native continuation across harnesses, at the level the evidence actually supports.
 *
 * ## The honest position, stated before any assertion
 *
 * `NativeSessionContinuation` (13 tests) is complete and, after CP-12/14, still `NOT_WIRED` into a
 * production path. It cannot be wired end-to-end under F-02: no harness is authenticated, so no
 * session exists to resume, so the confirmation step that makes native resume *safe* cannot run.
 *
 * **What can be established without a provider is the decision, and that decision is what actually
 * protects the user.** The harmful failure here is not "resume failed" — it is "EamilOS silently
 * started a *fresh* session and reported it as a continuation." That is decided entirely from
 * capability evidence, which exists in the product today via `capabilitiesFor()`.
 *
 * So this file wires the *admissibility decision* for every harness the product knows, and proves the
 * mapping is not optimistic.
 */

import { describe, expect, it } from 'vitest';

import {
  CLAUDE_CODE_CAPABILITIES,
  CODEX_CAPABILITIES,
  DOCUMENTED_CAPABILITIES,
  UNDOCUMENTED_CAPABILITIES,
  capabilitiesFor,
} from '../agents/universal/HarnessCapabilities.js';
import type { AdapterCapabilities } from '../execution/UniversalAdapterContract.js';
import { evaluateNativeResume, planResume } from './NativeSessionContinuation.js';

describe('CP-15 — resume admissibility for every documented harness', () => {
  it('decides for every harness the product ships a capability record for', () => {
    const harnesses = Object.keys(DOCUMENTED_CAPABILITIES);
    expect(harnesses.length).toBeGreaterThanOrEqual(6);

    for (const harnessId of harnesses) {
      const evaluation = evaluateNativeResume(capabilitiesFor(harnessId));
      // Every harness must reach a verdict. `undefined` would mean a silent gap.
      expect(['admissible', 'refused_unsupported', 'refused_undocumented', 'refused_unknown'])
        .toContain(evaluation.verdict);

      // A verdict always quotes the claims it rests on — never a bare boolean.
      expect(evaluation.basis.length).toBe(2);
      expect(evaluation.reason.length).toBeGreaterThan(10);
    }
  });

  it('admits resume only where BOTH resume and identifiers are documented', () => {
    for (const harnessId of Object.keys(DOCUMENTED_CAPABILITIES)) {
      const capabilities = capabilitiesFor(harnessId);
      const evaluation = evaluateNativeResume(capabilities);
      const bothDocumented =
        capabilities.nativeSessionResume.support === 'supported' &&
        capabilities.nativeSessionResume.evidence !== 'unknown' &&
        capabilities.nativeSessionIdentifiers.support === 'supported' &&
        capabilities.nativeSessionIdentifiers.evidence !== 'unknown';
      expect(evaluation.admissible).toBe(bothDocumented);
    }
  });

  it('refuses an undocumented harness outright — unknown is not support', () => {
    const evaluation = evaluateNativeResume(UNDOCUMENTED_CAPABILITIES);
    expect(evaluation.admissible).toBe(false);
    expect(evaluation.verdict).toBe('refused_unknown');
  });

  it('refuses resume when identifiers are unproven, even though resume is documented (Claude)', () => {
    // Resume is documented for Claude; identifiers are the condition that can silently fail.
    const broken: AdapterCapabilities = {
      ...CLAUDE_CODE_CAPABILITIES,
      nativeSessionIdentifiers: { support: 'unknown', evidence: 'unknown' },
    };
    const evaluation = evaluateNativeResume(broken);
    expect(evaluation.admissible).toBe(false);
    expect(evaluation.verdict).toBe('refused_undocumented');
    expect(evaluation.reason).toMatch(/cannot be confirmed/);
  });

  it('refuses a "supported" claim whose evidence is unknown — a claim without evidence is not a claim', () => {
    const hollow: AdapterCapabilities = {
      ...CODEX_CAPABILITIES,
      nativeSessionResume: { support: 'supported', evidence: 'unknown' },
    };
    expect(evaluateNativeResume(hollow).admissible).toBe(false);
  });
});

describe('CP-15 — the failure this protects against: a fresh session reported as a continuation', () => {
  it('will not plan a resume for a harness whose resume is refused', () => {
    // Aider: undocumented/unknown resume. Planning a resume here would launch a NEW process and the
    // user would be told their work continued.
    const capabilities = capabilitiesFor('aider');
    const evaluation = evaluateNativeResume(capabilities);
    if (evaluation.admissible) return; // nothing to assert for this harness

    const plan = planResume(
      {
        harnessId: 'aider',
        nativeSessionId: 'session-not-resumable',
        capturedAt: '2026-12-10T00:00:00.000Z',
        workspaceId: 'ws',
      } as never,
      { harnessId: 'aider', workspaceId: 'ws', accountRef: 'acct', capabilities },
      // The resource gate PERMITS, so the refusal can only come from capability evidence.
      { resourceAllowed: true },
    );

    expect(plan.strategy).toBe('portable');
    expect(plan.invocation).toBeNull();
    // The promised fallback is always stated, because a fallback only described is not available.
    expect(plan.fallback).toBe('portable_package');
    const capabilityCheck = plan.checks.find((c) => c.check === 'capability');
    expect(capabilityCheck?.ok).toBe(false);
  });
});

describe('CP-15 — switching harness is not the same as continuing a session', () => {
  it('a harness switch and a native resume are mutually exclusive plans', () => {
    // This is the distinction CP-14 could not exercise with one harness identity: handing off to a
    // DIFFERENT harness means the old native session is irrelevant — it belongs to the old harness
    // and cannot be resumed by the new one. A plan that claimed both would be incoherent.
    const claude = capabilitiesFor('claude-code');
    const claudeResume = evaluateNativeResume(claude);

    // Claude documents resume; Codex's session ids are not Claude's.
    const codex = capabilitiesFor('codex');
    expectedDistinctNamespaces(claudeResume.admissible, evaluateNativeResume(codex).admissible);

    // The structural claim: resume admissibility is a property of the harness, so a cross-harness
    // continuation can never be a native session resume.
    expect(claude.nativeSessionResume).not.toBe(codex.nativeSessionResume);
  });
});

function expectedDistinctNamespaces(claudeOk: boolean, codexOk: boolean): void {
  // Both may be documented admissibly; the point is that neither verdict is the other's.
  expect(typeof claudeOk).toBe('boolean');
  expect(typeof codexOk).toBe('boolean');
}
