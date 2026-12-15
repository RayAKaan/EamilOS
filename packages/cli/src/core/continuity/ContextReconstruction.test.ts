import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildEngineeringState, type EngineeringState } from './EngineeringState.js';
import { captureWorkspaceState, type WorkspaceState } from './WorkspaceReconciliation.js';
import { reconstructContext, type ValidationEvidenceInput } from './ContextReconstruction.js';
import {
  charBasedEstimator,
  isUsable,
  measureUsage,
  prepareContext,
  type ContextItem,
} from './ContextBudget.js';

/**
 * CP-07 (§Y.7) and CP-08 (§Y.8) — context reconstruction and budgeting.
 *
 * These are tested together because they are one pipeline: reconstruct derives items from
 * authoritative state, budget decides what fits. Testing the budget against hand-written items and the
 * reconstruction separately would leave the join untested, and the join is where mandatory context
 * gets silently dropped.
 */

const NOW = '2026-12-10T10:00:00.000Z';
const user = { authority: 'user_instruction' as const, at: NOW, basis: 'founder instruction' };

const scratch = mkdtempSync(join(tmpdir(), 'eamilos-cp07-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const workspace: WorkspaceState = captureWorkspaceState({ now: NOW, root: scratch });

function state(overrides: Partial<Parameters<typeof buildEngineeringState>[0]> = {}): EngineeringState {
  return buildEngineeringState({
    missionId: 'mission-7',
    objective: { text: 'Deliver Phase 05 continuity', provenance: user },
    now: NOW,
    requirements: [
      { id: 'P05-AC-095', text: 'Context reconstruction operates without previous conversation access.', status: 'open', provenance: user },
      { id: 'P05-AC-096', text: 'Current objective included.', status: 'satisfied', provenance: user },
    ],
    constraints: [
      { id: 'c1', text: 'Never force-push or rewrite history.', mandatory: true, provenance: user },
      { id: 'c2', text: 'Prefer tabs in the legacy directory.', mandatory: false, provenance: user },
    ],
    acceptanceCriteria: [
      { id: 'ac1', text: 'A replacement harness can continue with no transcript.', met: false, evidenceRefs: [], provenance: user },
      { id: 'ac2', text: 'Objective is present.', met: true, evidenceRefs: [], provenance: user },
    ],
    tasks: [{ id: 't1', title: 'Wire the handoff coordinator', state: 'READY', dependsOn: [], provenance: user }],
    decisions: [
      { id: 'd1', text: 'Use SQLite for memory.', provenance: { ...user, authority: 'system_authority' }, supersedes: null, supersededBy: null, effective: true },
    ],
    ...overrides,
  });
}

const evidence: ValidationEvidenceInput[] = [
  { id: 'v1', check: 'tsc --noEmit', outcome: 'pass', strength: 'verified', commit: 'a'.repeat(40) },
];

describe('CP-07 — context reconstruction', () => {
  it('P05-AC-095: reconstruction is a function of authoritative state alone — there is no parameter that could carry a conversation', () => {
    const result = reconstructContext({ state: state(), workspace, evidence });
    // The input type has no conversation, transcript or message field; the assertion is on behaviour:
    // the same state produces the same text, twice, with nothing carried over between calls.
    const again = reconstructContext({ state: state(), workspace, evidence });
    expect(again.text).toBe(result.text);
    expect(result.usable).toBe(true);
  });

  it('P05-AC-096/P05-AC-097: the objective and the current task appear, labelled with their source', () => {
    const result = reconstructContext({ state: state(), workspace, evidence });
    expect(result.text).toContain('Deliver Phase 05 continuity');
    expect(result.text).toContain('t1: Wire the handoff coordinator');
    expect(result.text).toContain('state: READY');
  });

  it('P05-AC-098/P05-AC-119: mandatory constraints are included, and an unmet acceptance criterion is treated as mandatory', () => {
    const result = reconstructContext({ state: state(), workspace, evidence });
    expect(result.text).toContain('Never force-push or rewrite history.');
    expect(result.manifest.sections.find((s) => s.section === 'mandatory-constraints')?.itemCount).toBe(1);

    const acEntry = result.manifest.entries.find((e) => e.id === 'ac-ac1');
    const metEntry = result.manifest.entries.find((e) => e.id === 'ac-ac2');
    expect(acEntry?.priority).toBe('mandatory');
    expect(metEntry?.priority).toBe('authoritative');
  });

  it('P05-AC-099/P05-AC-100: acceptance criteria and effective decisions are present with their identifiers', () => {
    const result = reconstructContext({ state: state(), workspace, evidence });
    expect(result.text).toContain('ac1 [unmet]');
    expect(result.text).toContain('d1: Use SQLite for memory.');
  });

  it('P05-AC-101/P05-AC-102: workspace state and validation evidence are included, with cleanliness stated explicitly', () => {
    const result = reconstructContext({ state: state(), workspace, evidence });
    expect(result.text).toContain(`workspace: ${workspace.identity.workspaceId}`);
    expect(result.text).toContain('cleanliness: unknown');
    expect(result.text).toContain('tsc --noEmit: pass (verified');
  });

  it('P05-AC-103: remaining work is included, listing only open requirements', () => {
    const result = reconstructContext({ state: state(), workspace, evidence });
    expect(result.text).toContain('P05-AC-095');
    expect(result.text).not.toContain('P05-AC-096');
  });

  it('P05-AC-104/P05-AC-105: a lower-authority decision superseding a higher-authority one is reported, not silently applied', () => {
    const withConflict = state({
      decisions: [
        { id: 'd1', text: 'Use SQLite for memory.', provenance: { ...user, authority: 'system_authority' }, supersedes: null, supersededBy: 'd2', effective: false },
        { id: 'd2', text: 'Use a JSON file instead.', provenance: { ...user, authority: 'harness_claim', harnessId: 'claude' }, supersedes: 'd1', supersededBy: null, effective: true },
      ],
    });
    const result = reconstructContext({ state: withConflict, workspace, evidence });

    expect(result.manifest.contradictions).toHaveLength(1);
    expect(result.manifest.contradictions[0]?.subject).toBe('decision:d2');
    expect(result.manifest.contradictions[0]?.resolvedBy).toContain('outranks');
    // Both positions remain visible to the reader; neither was deleted.
    expect(result.text).toContain('Use a JSON file instead.');
  });

  it('P05-AC-106: missing mandatory context is detected and blocks continuation', () => {
    const empty = buildEngineeringState({
      missionId: 'mission-empty',
      objective: { text: '   ', provenance: user },
      now: NOW,
    });
    const result = reconstructContext({ state: empty, workspace, evidence });

    expect(result.usable).toBe(false);
    const blocking = result.manifest.missing.filter((m) => m.blocking).map((m) => m.section);
    expect(blocking).toContain('objective');
    expect(blocking).toContain('acceptance-criteria');
    expect(result.violations.some((v) => v.includes('missing mandatory context'))).toBe(true);

    // The workspace is a plain directory here, not a repository: no tracked state exists, so the
    // absence is recorded but is *not* blocking (`P05-AC-091`). A repository whose status cannot be
    // read is the unsafe case, and that is exercised below.
    expect(blocking).not.toContain('workspace-state');
    expect(result.manifest.missing.find((m) => m.section === 'workspace-state')?.reason).toContain('not a git repository');
  });

  it('P05-AC-093/P05-AC-091: an unreadable repository blocks continuation, while a non-repository workspace does not', () => {
    const repoRoot = mkdtempSync(join(tmpdir(), 'eamilos-cp07-repo-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: repoRoot });
      const real = captureWorkspaceState({ now: NOW, root: repoRoot });
      expect(real.cleanliness).toBe('clean');

      // Simulate the repository that cannot report its status — the condition the capture records as
      // `unknown` with `isRepository: true`.
      const unreadable: WorkspaceState = { ...real, cleanliness: 'unknown', gaps: ['git status failed'] };
      const blocked = reconstructContext({ state: state(), workspace: unreadable, evidence });
      expect(blocked.manifest.missing.find((m) => m.section === 'workspace-state')?.blocking).toBe(true);
      expect(blocked.usable).toBe(false);
      expect(blocked.violations.join(' ')).toContain('continuation is unsafe');
    } finally {
      rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it('P05-AC-107: relevance selection is deterministic — identical input yields byte-identical output across instances', () => {
    const a = reconstructContext({ state: state(), workspace, evidence });
    const b = reconstructContext({ state: state(), workspace, evidence });
    expect(a.text).toBe(b.text);
    expect(JSON.stringify(a.manifest.entries)).toBe(JSON.stringify(b.manifest.entries));
  });

  it('P05-AC-108/P05-AC-109: a manifest is generated and every exclusion carries a reason', () => {
    const result = reconstructContext({
      state: state(),
      workspace,
      evidence,
      capacity: { tokens: 40, source: 'declared' },
    });
    expect(result.manifest.exclusionsTotal).toBeGreaterThan(0);
    expect(result.manifest.exclusionsWithReasons).toBe(result.manifest.exclusionsTotal);
    for (const entry of result.manifest.entries.filter((e) => e.decision !== 'included')) {
      expect(entry.reason.length).toBeGreaterThan(0);
    }
  });

  it('P05-AC-110: unauthorized context cannot enter — inferred claims are marked as such and never presented as verified', () => {
    const result = reconstructContext({
      state: state(),
      workspace,
      evidence: [{ id: 'v2', check: 'manual review', outcome: 'pass', strength: 'inferred' }],
    });
    expect(result.text).toContain('manual review: pass (inferred');
    expect(result.text).not.toContain('manual review: pass (verified');
  });
});

describe('CP-08 — context budgeting', () => {
  const item = (id: string, priority: ContextItem['priority'], content: string, extra: Partial<ContextItem> = {}): ContextItem => ({
    id, section: 'test', priority, content, dedupeKey: `k-${id}`, sequence: 0, ...extra,
  });

  it('P05-AC-111/P05-AC-112: known and unknown capacity are both representable, and unknown is not treated as unlimited', () => {
    const known = prepareContext([item('a', 'optional', 'x'.repeat(100))], { capacity: { tokens: 5, source: 'declared' } });
    expect(known.capacity.tokens).toBe(5);
    expect(known.included).toHaveLength(0);

    const unknown = prepareContext([item('a', 'optional', 'x'.repeat(100))], { capacity: { tokens: null, source: 'unknown' } });
    expect(unknown.capacity.source).toBe('unknown');
    // With no declared capacity everything is included, but the manifest says the capacity was unknown
    // rather than claiming the fit was verified.
    expect(unknown.included).toHaveLength(1);
    expect(unknown.usage.basis).toBe('estimated');
  });

  it('P05-AC-113: measured usage and estimated usage are never conflated in one field', () => {
    const measured = measureUsage('one two three', { count: () => 3 }, charBasedEstimator);
    expect(measured.measuredTokens).toBe(3);
    expect(measured.estimatedTokens).toBeNull();
    expect(measured.basis).toBe('measured');

    const estimated = measureUsage('one two three', null, charBasedEstimator);
    expect(estimated.measuredTokens).toBeNull();
    expect(estimated.estimatedTokens).not.toBeNull();
    expect(estimated.basis).toBe('estimated');

    const neither = measureUsage('one two three', null, null);
    expect(neither.basis).toBe('unavailable');
  });

  it('P05-AC-114: priorities are established — mandatory survives a budget that excludes everything optional', () => {
    const prepared = prepareContext(
      [
        item('m', 'mandatory', 'MANDATORY CONSTRAINT'),
        item('o', 'optional', 'x'.repeat(400)),
        item('s', 'supporting', 'y'.repeat(200)),
      ],
      { capacity: { tokens: 12, source: 'declared' } },
    );
    expect(prepared.included.map((i) => i.id)).toEqual(['m']);
    expect(prepared.manifest.find((m) => m.id === 'o')?.reason).toContain('would exceed capacity');
    expect(isUsable(prepared)).toBe(true);
  });

  it('P05-AC-115: deduplication is deterministic and keeps the highest-priority occurrence', () => {
    const prepared = prepareContext(
      [
        item('low', 'optional', 'same text', { dedupeKey: 'shared', sequence: 5 }),
        item('high', 'mandatory', 'same text', { dedupeKey: 'shared', sequence: 9 }),
      ],
      { capacity: { tokens: 50, source: 'declared' } },
    );
    expect(prepared.included.map((i) => i.id)).toEqual(['high']);
    expect(prepared.manifest.find((m) => m.id === 'low')?.reason).toContain('duplicate of high');
  });

  it('P05-AC-116: superseded context is excluded before budgeting, so it cannot consume capacity', () => {
    const prepared = prepareContext(
      [
        item('old', 'authoritative', 'OLD DECISION '.repeat(50), { supersededBy: 'new' }),
        item('new', 'authoritative', 'NEW DECISION'),
      ],
      { capacity: { tokens: 40, source: 'declared' } },
    );
    expect(prepared.included.map((i) => i.id)).toEqual(['new']);
    expect(prepared.manifest.find((m) => m.id === 'old')?.reason).toContain('superseded by new');
  });

  it('P05-AC-117/P05-AC-118: large logs are bounded, and an artifact reference is inlined as a pointer rather than content', () => {
    const log = item('log', 'optional', 'LINE\n'.repeat(2000));
    const prepared = prepareContext([log], { capacity: { tokens: 100000, source: 'declared' }, maxLogChars: 100 });
    const bounded = prepared.included[0]!;
    expect(bounded.content.length).toBeLessThan(300);
    expect(bounded.content).toContain('characters omitted');

    const referenced = prepareContext(
      [item('big', 'optional', 'IGNORED', { artifactRef: 'artifacts/build.log' })],
      { capacity: { tokens: 20, source: 'declared' } },
    );
    expect(referenced.text).toContain('see artifact artifacts/build.log');
    expect(referenced.text).not.toContain('IGNORED');
    expect(referenced.manifest[0]?.decision).toBe('referenced');
  });

  it('P05-AC-119/P05-AC-120: mandatory context is never truncated — an impossible budget is refused loudly, not satisfied cheaply', () => {
    const prepared = prepareContext(
      [item('m', 'mandatory', 'CRITICAL: '.repeat(100))],
      { capacity: { tokens: 10, source: 'declared' } },
    );

    expect(prepared.violation).not.toBeNull();
    expect(prepared.violation?.reason).toContain('mandatory context is never truncated');
    expect(prepared.text).toBe('');
    expect(prepared.included).toEqual([]);
    expect(isUsable(prepared)).toBe(false);
  });

  it('P05-AC-121/P05-AC-122: summarisation respects policy, and when it is used the original is preserved by reference', () => {
    const candidate = item('long', 'supporting', 'word '.repeat(400));

    const disallowed = prepareContext([candidate], {
      capacity: { tokens: 20, source: 'declared' },
      summarise: () => 'short summary',
      summarisationAllowed: false,
    });
    expect(disallowed.included).toHaveLength(0);
    expect(disallowed.manifest[0]?.decision).toBe('excluded');

    const allowed = prepareContext([candidate], {
      capacity: { tokens: 20, source: 'declared' },
      summarise: () => 'short summary',
    });
    expect(allowed.included).toHaveLength(1);
    expect(allowed.included[0]?.content).toBe('short summary');
    // The full text is not lost: it is addressable.
    expect(allowed.included[0]?.artifactRef).toBe('artifact:long');
    expect(allowed.manifest[0]?.reason).toContain('original preserved');
  });

  it('P05-AC-123: reduction is measured, not asserted', () => {
    const prepared = prepareContext(
      [item('a', 'optional', 'x'.repeat(4000))],
      { capacity: { tokens: 10, source: 'declared' } },
    );
    expect(prepared.reductions.droppedItems).toBe(1);
    expect(prepared.reductions.tokensSaved).toBeGreaterThan(0);
  });

  it('P05-AC-124: preparation operates with no external intelligence — no summariser, no counter, no network', () => {
    const prepared = prepareContext(
      [item('a', 'mandatory', 'A'), item('b', 'optional', 'B'.repeat(100))],
      { capacity: { tokens: 5, source: 'declared' } },
    );
    // No summarise, no counter, no estimator supplied: still deterministic and still correct.
    expect(prepared.included.map((i) => i.id)).toEqual(['a']);
    expect(prepared.violation).toBeNull();
  });
});
