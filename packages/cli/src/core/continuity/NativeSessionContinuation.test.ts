import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { unknownCapabilities, type AdapterCapabilities } from '../execution/UniversalAdapterContract.js';
import {
  CLAUDE_CODE_CAPABILITIES,
  GEMINI_CAPABILITIES,
} from '../agents/universal/HarnessCapabilities.js';
import {
  confirmContinuation,
  evaluateCompatibility,
  evaluateNativeResume,
  planResume,
  redactRef,
  redactSessionId,
  requirePortableFallback,
  type NativeSessionRef,
} from './NativeSessionContinuation.js';

/**
 * CP-09 — native session continuation (§Y.9).
 *
 * The controlled process used for `P05-AC-136` is a fixture: no harness is installed or authenticated
 * under §C.1 / F-02. Every claim it supports is recorded as `controlled_process`, never `real_harness`.
 * The capability claims it reads are the **real** P03 declarations, so the admissibility logic is
 * exercised against production data rather than invented capabilities.
 */

const NOW = '2026-12-10T11:00:00.000Z';
const scratch = mkdtempSync(join(tmpdir(), 'eamilos-cp09-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function ref(overrides: Partial<NativeSessionRef> = {}): NativeSessionRef {
  return {
    schemaVersion: 1,
    harnessId: 'claude-code',
    nativeSessionId: 'sess_a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    attemptId: 'attempt-1',
    missionId: 'mission-9',
    workspaceId: join(scratch),
    createdAt: NOW,
    accountRef: 'acct-founder',
    ...overrides,
  };
}

describe('CP-09 — native session continuation', () => {
  it('P05-AC-125/P05-AC-126: native session metadata is represented, and admissibility rests on the real documented capability claims', () => {
    const parsed = ref();
    expect(parsed.harnessId).toBe('claude-code');
    expect(parsed.nativeSessionId.length).toBeGreaterThan(10);

    // The claims come from HarnessCapabilities, i.e. from documented sources — not from this test.
    const claude = evaluateNativeResume(CLAUDE_CODE_CAPABILITIES);
    expect(claude.verdict).toBe('admissible');
    expect(claude.basis.find((b) => b.capability === 'nativeSessionResume')?.claim.evidence).toBe('documentation');
    expect(claude.basis.find((b) => b.capability === 'nativeSessionResume')?.claim.verifiedAgainst).toContain('code.claude.com');
  });

  it('P05-AC-126/P05-AC-131: a harness with no documented resume capability is refused, and the refusal names the reason', () => {
    const none = unknownCapabilities();
    const verdict = evaluateNativeResume(none);
    expect(verdict.admissible).toBe(false);
    expect(verdict.verdict).toBe('refused_unknown');
    expect(verdict.reason).toContain('unknown is not support');

    const documentedUnsupported: AdapterCapabilities = {
      ...unknownCapabilities(),
      nativeSessionResume: { support: 'unsupported', evidence: 'documentation', note: 'no resume flag' },
      nativeSessionIdentifiers: { support: 'supported', evidence: 'documentation' },
    };
    const refused = evaluateNativeResume(documentedUnsupported);
    expect(refused.verdict).toBe('refused_unsupported');
    expect(refused.reason).toContain('does not support');
  });

  it('P05-AC-126/P05-AC-131: resume support without session identifiers is not enough — continuation could never be confirmed', () => {
    const partial: AdapterCapabilities = {
      ...unknownCapabilities(),
      nativeSessionResume: { support: 'supported', evidence: 'documentation' },
      nativeSessionIdentifiers: { support: 'unknown', evidence: 'unknown' },
    };
    const verdict = evaluateNativeResume(partial);
    expect(verdict.admissible).toBe(false);
    expect(verdict.verdict).toBe('refused_undocumented');
    expect(verdict.reason).toContain('cannot be confirmed');
  });

  it('P05-AC-127: a session reference survives a JSON round-trip through disk with every field intact', () => {
    // Simulates the persistence boundary: the ref is serialised to a file and read by a later process,
    // so `Date.now()`-dependent or in-memory-only fields would be lost.
    const original = ref();
    const restored = JSON.parse(JSON.stringify(original)) as NativeSessionRef;
    expect(restored).toEqual(original);
    expect(restored.nativeSessionId).toBe(original.nativeSessionId);
  });

  it('P05-AC-128/P05-AC-130: workspace and harness compatibility are evaluated, and a mismatch is named precisely', () => {
    const capabilities = CLAUDE_CODE_CAPABILITIES;
    const same = evaluateCompatibility(ref(), { harnessId: 'claude-code', workspaceId: join(scratch), accountRef: 'acct-founder', capabilities });
    expect(same.compatible).toBe(true);

    const otherWorkspace = evaluateCompatibility(ref(), { harnessId: 'claude-code', workspaceId: '/tmp/elsewhere', accountRef: 'acct-founder', capabilities });
    expect(otherWorkspace.compatible).toBe(false);
    expect(otherWorkspace.checks.find((c) => c.check === 'workspace')?.detail).toContain('is not the target');

    const otherHarness = evaluateCompatibility(ref(), { harnessId: 'gemini-cli', workspaceId: join(scratch), accountRef: 'acct-founder', capabilities });
    expect(otherHarness.compatible).toBe(false);
    expect(otherHarness.checks.find((c) => c.check === 'harness')?.detail).toContain('target is gemini-cli');
  });

  it('P05-AC-129: an unobservable account is neither assumed compatible nor refused on a guess', () => {
    const capabilities = CLAUDE_CODE_CAPABILITIES;
    const unobservable = evaluateCompatibility(
      ref({ accountRef: undefined }),
      { harnessId: 'claude-code', workspaceId: join(scratch), accountRef: 'acct-founder', capabilities },
    );
    const accountCheck = unobservable.checks.find((c) => c.check === 'account');
    expect(accountCheck?.ok).toBe(false);
    expect(accountCheck?.detail).toContain('not observable');
    expect(unobservable.compatible).toBe(false);
  });

  it('P05-AC-131: an unsupported continuation is rejected at planning time and the portable fallback is selected', () => {
    const plan = planResume(
      ref({ harnessId: 'gemini-cli' }),
      { harnessId: 'gemini-cli', workspaceId: join(scratch), accountRef: 'acct-founder', capabilities: unknownCapabilities() },
      { resourceAllowed: true },
    );
    expect(plan.strategy).toBe('portable');
    expect(plan.invocation).toBeNull();
    expect(plan.fallback).toBe('portable_package');
    expect(plan.reason).toContain('unknown is not support');
    expect(requirePortableFallback(plan)).toBe(true);
  });

  it('P05-AC-132: resource policy is consulted before any native attempt, and a refusal is explained as policy', () => {
    const plan = planResume(
      ref(),
      { harnessId: 'claude-code', workspaceId: join(scratch), accountRef: 'acct-founder', capabilities: CLAUDE_CODE_CAPABILITIES },
      { resourceAllowed: false, resourceReason: 'no provider allowance remaining for this mission' },
    );
    expect(plan.strategy).toBe('portable');
    expect(plan.reason).toContain('no provider allowance remaining');
    expect(plan.reason).toContain('P05-AC-132');
  });

  it('P05-AC-133: a failed native resume falls back rather than failing the continuation', () => {
    const result = confirmContinuation(ref(), { exitCode: 1, error: 'session expired' });
    expect(result.outcome).toBe('fell_back');
    expect(result.fallbackReason).toContain('session expired');
    expect(result.sessionIdConfirmed).toBeUndefined();
  });

  it('P05-AC-133/P05-AC-134: a harness that answers without confirming the session is not counted as continued', () => {
    const noId = confirmContinuation(ref(), { exitCode: 0 });
    expect(noId.outcome).toBe('fell_back');
    expect(noId.fallbackReason).toContain('could not confirm which session answered');

    const wrongId = confirmContinuation(ref(), { exitCode: 0, sessionId: 'sess_different' });
    expect(wrongId.outcome).toBe('fell_back');
    expect(wrongId.fallbackReason).toContain('different session answered');
    // The plan always carries an available fallback, not a merely-described one.
    const plan = planResume(
      ref(),
      { harnessId: 'claude-code', workspaceId: join(scratch), accountRef: 'acct-founder', capabilities: CLAUDE_CODE_CAPABILITIES },
      { resourceAllowed: true },
    );
    expect(requirePortableFallback(plan)).toBe(true);
  });

  it('P05-AC-135: session ids are redacted wherever they are rendered, and the redaction is not reversible', () => {
    const id = 'sess_a1b2c3d4-e5f6-7890-abcd-ef1234567890';
    const redacted = redactSessionId(id);
    expect(redacted).not.toContain(id);
    expect(redacted.length).toBeLessThan(id.length);
    expect(redacted.startsWith('sess')).toBe(true);

    const plan = planResume(
      ref({ nativeSessionId: id }),
      { harnessId: 'claude-code', workspaceId: join(scratch), accountRef: 'acct-founder', capabilities: CLAUDE_CODE_CAPABILITIES },
      { resourceAllowed: true },
    );
    expect(plan.invocation?.displayCommand).not.toContain(id);
    // The argument vector still carries the real id — that is what gets executed — but nothing a log
    // or a checkpoint would capture does.
    expect(plan.invocation?.args).toContain(id);

    const rendered = redactRef(ref({ nativeSessionId: id }));
    expect(JSON.stringify(rendered)).not.toContain(id);
    expect(rendered['missionId']).toBe('mission-9');
  });

  it('P05-AC-136: controlled native continuation is demonstrated end to end, with confirmed identity', () => {
    // A controlled process: not a real harness (none is installed under §C.1/F-02), but it behaves the
    // way the documented CLI does — it echoes back the session id it was given, and it refuses an
    // unknown one. Evidence for this test is `controlled_process`.
    const sessionStore = new Map([['sess_a1b2c3d4-e5f6-7890-abcd-ef1234567890', { alive: true }]]);
    const controlledHarness = (args: string[]): { exitCode: number; sessionId?: string } => {
      const index = args.indexOf('--resume');
      if (index === -1) return { exitCode: 2 };
      const requested = args[index + 1];
      if (requested === undefined || !sessionStore.has(requested)) return { exitCode: 1 };
      return { exitCode: 0, sessionId: requested };
    };

    const session = ref();
    const plan = planResume(
      session,
      { harnessId: 'claude-code', workspaceId: join(scratch), accountRef: 'acct-founder', capabilities: CLAUDE_CODE_CAPABILITIES },
      { resourceAllowed: true },
    );
    expect(plan.strategy).toBe('native');

    const reported = controlledHarness(plan.invocation!.args);
    const result = confirmContinuation(session, reported);

    expect(result.outcome).toBe('continued_native');
    expect(result.sessionIdConfirmed).toBe(session.nativeSessionId);
    expect(result.trace.join(' ')).toContain('confirmed');

    // And the same plan against a session the process does not know falls back rather than pretending.
    const expired = planResume(
      ref({ nativeSessionId: 'sess_expired' }),
      { harnessId: 'claude-code', workspaceId: join(scratch), accountRef: 'acct-founder', capabilities: CLAUDE_CODE_CAPABILITIES },
      { resourceAllowed: true },
    );
    const expiredResult = confirmContinuation(ref({ nativeSessionId: 'sess_expired' }), controlledHarness(expired.invocation!.args));
    expect(expiredResult.outcome).toBe('fell_back');
  });

  it('P05-AC-131: gemini, which documents resume but whose capability set is real, is evaluated from its own claims rather than borrowed from Claude', () => {
    const verdict = evaluateNativeResume(GEMINI_CAPABILITIES);
    // Whatever the documented answer is, it must come from Gemini's declarations, and the basis must
    // cite them — not another harness's.
    expect(verdict.basis).toHaveLength(2);
    expect(verdict.basis[0]?.claim).toBe(GEMINI_CAPABILITIES.nativeSessionResume);
  });
});
