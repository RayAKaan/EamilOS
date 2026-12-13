/**
 * EAM-P05 CP-03 — canonical engineering state, §Y.3 requirements 026–042.
 *
 * Each test names the requirement it establishes. The tests that matter most are the ones about
 * *refusal*: this schema is what a replacement harness is told, so a field that quietly acquires a
 * plausible value is an instruction invented on the user's behalf.
 */
import { describe, it, expect } from 'vitest';
import {
  AUTHORITY_RANK, buildEngineeringState, currentObjective, effectiveDecisions,
  mandatoryConstraints, openRequirements, overrides, resolveContradiction, reviseObjective,
  EngineeringStateSchema, type Provenance, type Decision,
} from './EngineeringState.js';

const NOW = '2026-12-10T00:00:00.000Z';
const user = (basis = 'user message'): Provenance => ({ authority: 'user_instruction', at: NOW, basis });
const system = (basis = 'MissionEngine'): Provenance => ({ authority: 'system_authority', source: basis, at: NOW });
const harness = (id = 'claude-code', basis = 'summary'): Provenance => ({ authority: 'harness_claim', harnessId: id, at: NOW, basis });
const observed = (basis = 'tsc --noEmit'): Provenance => ({ authority: 'observed_execution', at: NOW, basis });

const base = () => buildEngineeringState({
  missionId: 'mission-1',
  objective: { text: 'Make the mission survive the loss of its harness', provenance: user() },
  now: NOW,
});

describe('CP-03 — canonical engineering state', () => {
  it('P05-AC-026: the original objective is preserved and cannot be overwritten by a revision', () => {
    const revised = reviseObjective(base(), {
      revisionId: 'obj-1',
      text: 'Make the mission survive the loss of its harness, without losing mandatory constraints',
      provenance: user(),
      reason: 'the founder narrowed the acceptance criterion',
    });
    expect(revised.objective.original.text).toBe('Make the mission survive the loss of its harness');
    expect(revised.objective.revisions).toHaveLength(2);
    expect(currentObjective(revised).revisionId).toBe('obj-1');
  });

  it('P05-AC-027: the current authorized objective is the last revision, provenance attached', () => {
    const revised = reviseObjective(base(), { revisionId: 'obj-1', text: 'second', provenance: user(), reason: 'changed' });
    const current = currentObjective(revised);
    expect(current.text).toBe('second');
    expect(current.provenance.authority).toBe('user_instruction');
  });

  it('P05-AC-028: a revision with no stated reason is refused', () => {
    expect(() => reviseObjective(base(), { revisionId: 'obj-1', text: 'x', provenance: user(), reason: '   ' })).toThrow(/reason/);
  });

  it('P05-AC-028: a revision chain records what replaced what', () => {
    const one = reviseObjective(base(), { revisionId: 'obj-1', text: 'b', provenance: user(), reason: 'r1' });
    const two = reviseObjective(one, { revisionId: 'obj-2', text: 'c', provenance: user(), reason: 'r2' });
    expect(two.objective.revisions.map((r) => [r.revisionId, r.supersedes])).toEqual([
      ['obj-0', null], ['obj-1', 'obj-0'], ['obj-2', 'obj-1'],
    ]);
  });

  it('P05-AC-029: requirements carry verbatim text and a source reference, never a paraphrase flag', () => {
    const state = EngineeringStateSchema.parse({
      ...base(),
      requirements: [
        { id: 'P05-AC-030', text: 'Mandatory constraints represented.', sourceRef: 'docs/programme/phase-05/ACCEPTANCE-REQUIREMENTS-MD005-SECTION-Y.md', status: 'open', provenance: system() },
        { id: 'P05-AC-031', text: 'Acceptance criteria represented.', status: 'satisfied', provenance: observed() },
      ],
    });
    expect(state.requirements[0].text).toBe('Mandatory constraints represented.');
    expect(openRequirements(state).map((r) => r.id)).toEqual(['P05-AC-030']);
  });

  it('P05-AC-030: mandatory constraints are distinguishable from optional ones', () => {
    const state = EngineeringStateSchema.parse({
      ...base(),
      constraints: [
        { id: 'c1', text: 'Never incur AI usage charges', mandatory: true, provenance: user() },
        { id: 'c2', text: 'Prefer short commit messages', mandatory: false, provenance: user() },
      ],
    });
    expect(mandatoryConstraints(state).map((c) => c.id)).toEqual(['c1']);
  });

  it('P05-AC-031: acceptance criteria record whether met and by what evidence', () => {
    const state = EngineeringStateSchema.parse({
      ...base(),
      acceptanceCriteria: [{ id: 'ac1', text: 'routes after restart', met: false, evidenceRefs: [], provenance: system() }],
    });
    expect(state.acceptanceCriteria[0].met).toBe(false);
    expect(state.acceptanceCriteria[0].evidenceRefs).toEqual([]);
  });

  it('P05-AC-032: task identities are the mission\'s own ids, not remapped', () => {
    const state = EngineeringStateSchema.parse({
      ...base(),
      tasks: [{ id: 'task_7f3a-mission-1', title: 'Route the TUI', state: 'COMPLETED', dependsOn: [], provenance: system() }],
    });
    expect(state.tasks[0].id).toBe('task_7f3a-mission-1');
  });

  it('P05-AC-033: task dependencies are represented', () => {
    const state = EngineeringStateSchema.parse({
      ...base(),
      tasks: [
        { id: 't1', title: 'a', state: 'COMPLETED', dependsOn: [], provenance: system() },
        { id: 't2', title: 'b', state: 'READY', dependsOn: ['t1'], provenance: system() },
      ],
    });
    expect(state.tasks[1].dependsOn).toEqual(['t1']);
  });

  it('P05-AC-034: engineering decisions are represented with their text', () => {
    const state = EngineeringStateSchema.parse({
      ...base(),
      decisions: [{ id: 'D-05-06', text: 'P05-D-01 is an operational gap', provenance: user(), supersedes: null, supersededBy: null, effective: true }],
    });
    expect(state.decisions[0].text).toMatch(/operational gap/);
  });

  it('P05-AC-035: decision authority is recorded, and ranks user above harness', () => {
    expect(overrides('user_instruction', 'harness_claim')).toBe(true);
    expect(overrides('harness_claim', 'user_instruction')).toBe(false);
    expect(AUTHORITY_RANK.user_instruction).toBeGreaterThan(AUTHORITY_RANK.system_authority);
    expect(AUTHORITY_RANK.harness_claim).toBeLessThan(AUTHORITY_RANK.observed_workspace);
  });

  it('P05-AC-036: a superseded decision is retained but no longer applied', () => {
    const decisions: Decision[] = [
      { id: 'd1', text: 'old', provenance: user(), supersedes: null, supersededBy: 'd2', effective: false },
      { id: 'd2', text: 'new', provenance: user(), supersedes: 'd1', supersededBy: null, effective: true },
    ];
    const state = EngineeringStateSchema.parse({ ...base(), decisions });
    expect(effectiveDecisions(state).map((d) => d.id)).toEqual(['d2']);
    // Retained: the history is still in the state.
    expect(state.decisions.map((d) => d.id)).toEqual(['d1', 'd2']);
  });

  it('P05-AC-037: workspace references carry paths and hashes, never content', () => {
    const state = EngineeringStateSchema.parse({
      ...base(),
      workspace: [{ path: 'packages/cli/src/core/session/SessionOrchestrator.ts', role: 'execution entry', contentHash: 'sha256:abc', provenance: observed() }],
    });
    expect(state.workspace[0].path).toMatch(/SessionOrchestrator/);
    expect(JSON.stringify(state.workspace[0])).not.toMatch(/class SessionOrchestrator/);
  });

  it('P05-AC-038: git references are absent rather than falsified when there is no repository', () => {
    expect(base().git).toBeNull();
    const withGit = EngineeringStateSchema.parse({
      ...base(),
      git: { commit: '56692b8', branch: 'engineering/phase-05-cross-harness-continuity', worktree: '/home/user/eamilos', dirty: false, provenance: observed('git rev-parse HEAD') },
    });
    expect(withGit.git?.commit).toBe('56692b8');
  });

  it('P05-AC-039: validation evidence records the commit it applies to', () => {
    const state = EngineeringStateSchema.parse({
      ...base(),
      evidence: [{ id: 'e1', check: 'vitest run', outcome: 'pass', commit: '56692b8', summary: '1055 passed', provenance: observed('vitest run') }],
    });
    expect(state.evidence[0].commit).toBe('56692b8');
    expect(state.evidence[0].outcome).toBe('pass');
  });

  it('P05-AC-040: a harness claim is distinguishable from a verified fact by construction', () => {
    const claim = harness('codex-cli', 'I completed the migration');
    const fact = observed('vitest run');
    // The discriminator is the authority, and the harness id is attached exactly to claims.
    expect(claim.authority).toBe('harness_claim');
    expect(claim.harnessId).toBe('codex-cli');
    expect(fact.authority).toBe('observed_execution');
    expect(fact.harnessId).toBeUndefined();
    // A claim can never outrank the observation that would confirm it.
    expect(overrides(fact.authority, claim.authority)).toBe(true);
  });

  it('P05-AC-041: state revisions are represented and monotonic', () => {
    const state = buildEngineeringState({ missionId: 'm', objective: { text: 'o', provenance: user() }, now: NOW, revision: 4 });
    expect(state.revision).toBe(4);
    expect(() => EngineeringStateSchema.parse({ ...state, revision: -1 })).toThrow();
  });

  it('P05-AC-042: causal relationships carry a stated relevance, not just an edge', () => {
    const state = EngineeringStateSchema.parse({
      ...base(),
      causal: [{ from: 'P04-D-02', to: 'P05-AC-010', relation: 'enabled', relevance: 'the repair is what made the requirement satisfiable', provenance: system() }],
    });
    expect(state.causal[0].relation).toBe('enabled');
    expect(() => EngineeringStateSchema.parse({
      ...base(),
      causal: [{ from: 'a', to: 'b', relation: 'caused', relevance: '', provenance: system() }],
    })).toThrow();
  });
});

describe('CP-03 — contradiction resolution never silently deletes a side (P05-AC-105)', () => {
  it('a user instruction beats a harness claim, and the claim is retained', () => {
    const { winner, contradicted } = resolveContradiction('is the build green?', [
      { assertion: 'green', provenance: harness('claude-code', 'I ran the build') },
      { assertion: 'not green', provenance: user('I saw it fail') },
    ]);
    expect(winner?.assertion).toBe('not green');
    expect(contradicted).toHaveLength(1);
    expect(contradicted[0].assertion).toBe('green');
  });

  it('two equally authoritative assertions resolve deterministically, by establishment time', () => {
    const older = { value: 'a', provenance: { authority: 'observed_execution' as const, at: '2026-12-10T00:00:00.000Z' } };
    const newer = { value: 'b', provenance: { authority: 'observed_execution' as const, at: '2026-12-10T01:00:00.000Z' } };
    const forward = resolveContradiction('v', [older, newer]);
    const reverse = resolveContradiction('v', [newer, older]);
    expect(forward.winner?.value).toBe('b');
    expect(reverse.winner?.value).toBe('b');
  });

  it('requires a subject — an unnamed contradiction is not resolvable', () => {
    expect(() => resolveContradiction('  ', [])).toThrow(/subject/);
  });
});

describe('CP-03 — assembly reads the authorities and reports gaps instead of filling them', () => {
  it('reads real git state from this repository', async () => {
    const { readGitRef } = await import('./StateAssembly.js');
    const git = readGitRef(process.cwd(), NOW);
    expect(git).not.toBeNull();
    expect(git?.commit).toMatch(/^[0-9a-f]{7,40}$/);
    expect(git?.provenance.authority).toBe('observed_workspace');
  });

  it('reports no git reference for a directory that is not a repository', async () => {
    const { readGitRef } = await import('./StateAssembly.js');
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'norepo-'));
    // Not a repository: null, not a fabricated object with an empty commit.
    expect(readGitRef(dir, NOW)).toBeNull();
  });

  it('hashes a real file and reports absence rather than a hash of nothing', async () => {
    const { hashWorkspaceFile } = await import('./StateAssembly.js');
    const real = hashWorkspaceFile(process.cwd(), 'src/core/continuity/EngineeringState.ts');
    expect(real).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(hashWorkspaceFile(process.cwd(), 'src/core/continuity/does-not-exist.ts')).toBeUndefined();
  });

  it('preserves mission task ids, states and dependencies verbatim', async () => {
    const { tasksFromMission } = await import('./StateAssembly.js');
    const snapshot = {
      mission: { id: 'm1' },
      tasks: [
        { id: 'task-a', title: 'A', state: 'COMPLETED', dependencies: [] },
        { id: 'task-b', title: 'B', state: 'CHECKPOINTED', dependencies: ['task-a'] },
      ],
    } as never;
    const tasks = tasksFromMission(snapshot, NOW);
    expect(tasks.map((t) => [t.id, t.state, t.dependsOn])).toEqual([
      ['task-a', 'COMPLETED', []],
      ['task-b', 'CHECKPOINTED', ['task-a']],
    ]);
  });

  it('reports a gap when no mission snapshot was supplied', async () => {
    const { assembleEngineeringState } = await import('./StateAssembly.js');
    const { state, gaps } = assembleEngineeringState({
      missionId: 'm1', objective: 'o', objectiveProvenance: user(), now: NOW, workingDir: process.cwd(),
    });
    expect(state.tasks).toEqual([]);
    expect(gaps.join(' ')).toMatch(/no mission snapshot/);
  });

  it('a full assembly is schema-valid and cites the workspace', async () => {
    const { assembleEngineeringState } = await import('./StateAssembly.js');
    const { state } = assembleEngineeringState({
      missionId: 'm1', objective: 'ship CP-03', objectiveProvenance: user(), now: NOW,
      workingDir: process.cwd(),
      workspacePaths: [{ path: 'package.json', role: 'package manifest' }],
    });
    expect(() => EngineeringStateSchema.parse(state)).not.toThrow();
    expect(state.workspace[0].contentHash).toMatch(/^sha256:/);
    expect(state.git?.commit).toMatch(/^[0-9a-f]{7,40}$/);
  });
});
