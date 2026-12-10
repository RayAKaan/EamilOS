import { z } from 'zod';
import {
  AUTHORITY_RANK,
  currentObjective,
  effectiveDecisions,
  mandatoryConstraints,
  openRequirements,
  type EngineeringState,
} from './EngineeringState.js';
import type { WorkspaceState } from './WorkspaceReconciliation.js';
import type { ValidationClaim } from './WorkspaceReconciliation.js';
import {
  prepareContext,
  type ContextCapacity,
  type ContextItem,
  type ContextPriority,
  type PreparedContext,
  type PrepareOptions,
  type TokenCounter,
  type TokenEstimator,
} from './ContextBudget.js';

/**
 * EAM-P05 CP-07 — context reconstruction (MD-005 §Y.7, §X.30).
 *
 * ## The governing rule
 *
 * A replacement harness receives a **reconstruction**, not a summary of a summary. §X.30 is explicit:
 * repeated continuation must rebuild from authoritative state. This module therefore takes the
 * authorities as inputs — `EngineeringState` (CP-03), `WorkspaceState` (CP-06), validation evidence —
 * and derives everything. It holds **no** conversation, no transcript, and no memory of what a previous
 * harness said about itself.
 *
 * `P05-AC-095` is a property of the *input types*: there is nothing in `ReconstructInput` that could
 * carry a conversation, so a caller cannot accidentally make continuation depend on one.
 *
 * ## Authority precedence is applied, not documented
 *
 * `P05-AC-104` — user instruction outranks repository evidence, which outranks harness claims, which
 * outrank inference. Where a lower authority contradicts a higher one, the contradiction is **reported**
 * (`P05-AC-105`) and the higher authority wins. Silently preferring one and hiding the conflict is the
 * failure mode this phase exists to prevent.
 */

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export const ValidationEvidenceInputSchema = z.object({
  id: z.string().min(1),
  check: z.string().min(1),
  outcome: z.enum(['pass', 'fail', 'not_run']),
  commit: z.string().min(1).optional(),
  /** Strength is a controlled term (`P05-AC-110`): unverified claims do not become evidence. */
  strength: z.enum(['verified', 'unverified', 'inferred']),
});
export type ValidationEvidenceInput = z.infer<typeof ValidationEvidenceInputSchema>;

export interface ReconstructInput {
  state: EngineeringState;
  workspace: WorkspaceState;
  evidence: readonly ValidationEvidenceInput[];
  /** Capacity of the target harness, if known (`P05-AC-112` permits unknown). */
  capacity?: ContextCapacity;
  counter?: TokenCounter | null;
  estimator?: TokenEstimator | null;
  prepareOptions?: Omit<PrepareOptions, 'capacity' | 'counter' | 'estimator'>;
}

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

export interface Contradiction {
  subject: string;
  /** Higher authority's position. */
  authoritative: string;
  /** Lower authority's position. */
  subordinate: string;
  /** Which authority won, by rank. */
  resolvedBy: string;
}

export interface MissingContext {
  /** Which section is absent. */
  section: string;
  /** Why it is required, so an operator can decide what to do. */
  reason: string;
  /** `true` when continuation must not proceed without it. */
  blocking: boolean;
}

export interface ContextManifest {
  generatedAt: string;
  missionId: string;
  workspaceId: string;
  /** Every section considered, whether or not it produced items. */
  sections: Array<{ section: string; itemCount: number; priority: ContextPriority }>;
  entries: PreparedContext['manifest'];
  usage: PreparedContext['usage'];
  capacity: ContextCapacity;
  reductions: PreparedContext['reductions'];
  contradictions: Contradiction[];
  missing: MissingContext[];
  /** `P05-AC-109`: every exclusion carries a reason; this asserts it in one place. */
  exclusionsWithReasons: number;
  exclusionsTotal: number;
}

export interface ReconstructedContext {
  text: string;
  manifest: ContextManifest;
  /** `true` only when nothing blocks continuation. */
  usable: boolean;
  violations: string[];
}

// ---------------------------------------------------------------------------
// Derivation
// ---------------------------------------------------------------------------

const SECTION_OF = {
  objective: 'objective',
  task: 'current-task',
  constraints: 'mandatory-constraints',
  acceptance: 'acceptance-criteria',
  decisions: 'decisions',
  workspace: 'workspace-state',
  evidence: 'validation-evidence',
  remaining: 'remaining-work',
} as const;

/**
 * Everything below is derived from authoritative state. Note what is *not* here: no field is filled
 * from a previous harness's description of its own work. A harness claim reaches this module only
 * through `EngineeringMemoryStore` with `authority: 'harness_claim'`, and CP-04 refuses to let it
 * assert a fact kind it does not own.
 */
function deriveItems(input: ReconstructInput, sequenceStart: number): { items: ContextItem[]; contradictions: Contradiction[]; missing: MissingContext[] } {
  const { state, workspace, evidence } = input;
  const items: ContextItem[] = [];
  const contradictions: Contradiction[] = [];
  const missing: MissingContext[] = [];
  let sequence = sequenceStart;

  // --- Objective (mandatory)
  if (state.objective.original.text.trim().length > 0) {
    const objective = currentObjective(state);
    items.push({
      id: 'objective', section: SECTION_OF.objective, priority: 'mandatory',
      content: `Mission ${state.missionId}: ${objective.text} (authority: ${objective.provenance.authority})`,
      dedupeKey: 'objective', sequence: sequence++,
    });
  } else {
    missing.push({ section: SECTION_OF.objective, reason: 'the mission has no recorded objective', blocking: true });
  }

  // --- Mandatory constraints (mandatory) — never droppable, never truncated
  // `mandatoryConstraints` is imported rather than re-derived: `P05-AC-119` needs exactly one
  // definition of "mandatory", so a budget cannot reinterpret it for its own convenience.
  for (const constraint of mandatoryConstraints(state)) {
    items.push({
      id: `constraint-${constraint.id}`, section: SECTION_OF.constraints, priority: 'mandatory',
      content: constraint.text,
      dedupeKey: `constraint:${constraint.id}`, sequence: sequence++,
    });
  }

  // --- Current task (authoritative)
  const active = state.tasks.filter((t) => t.state === 'RUNNING' || t.state === 'READY' || t.state === 'CLAIMED' || t.state === 'VALIDATING');
  if (active.length > 0) {
    const task = active[0]!;
    items.push({
      id: `task-${task.id}`, section: SECTION_OF.task, priority: 'authoritative',
      content: `${task.id}: ${task.title} (state: ${task.state})`,
      dedupeKey: `task:${task.id}`, sequence: sequence++,
    });
  } else {
    missing.push({ section: SECTION_OF.task, reason: 'no task is READY, CLAIMED, RUNNING or VALIDATING', blocking: false });
  }

  // --- Acceptance criteria (authoritative)
  state.acceptanceCriteria.forEach((criterion) => {
    items.push({
      id: `ac-${criterion.id}`, section: SECTION_OF.acceptance,
      // An unmet criterion is mandatory: dropping it to fit a window is exactly the silent weakening
      // `P05-AC-119` forbids. A met one is authoritative — still ranked, but reducible last.
      priority: criterion.met ? 'authoritative' : 'mandatory',
      content: `${criterion.id} [${criterion.met ? 'met' : 'unmet'}]: ${criterion.text}`,
      dedupeKey: `ac:${criterion.id}`, sequence: sequence++,
    });
  });
  if (state.acceptanceCriteria.length === 0) {
    missing.push({ section: SECTION_OF.acceptance, reason: 'no acceptance criteria are recorded', blocking: true });
  }

  // --- Effective decisions (authoritative), superseded ones excluded by construction
  for (const decision of effectiveDecisions(state)) {
    items.push({
      id: `decision-${decision.id}`, section: SECTION_OF.decisions, priority: 'authoritative',
      content: `${decision.id}: ${decision.text}`,
      dedupeKey: `decision:${decision.id}`, sequence: sequence++,
    });
  }
  // A decision was superseded by one of *lower* authority. That is a contradiction a reader must see,
  // not a silent override (`P05-AC-105`): being newer does not make an assertion stronger, so the
  // higher-authority decision remains the one in force and the disagreement travels with the state.
  const byId = new Map(state.decisions.map((d) => [d.id, d]));
  for (const decision of state.decisions) {
    if (decision.supersededBy === null) continue;
    const superseder = byId.get(decision.supersededBy);
    if (superseder === undefined) continue;
    if (AUTHORITY_RANK[decision.provenance.authority] > AUTHORITY_RANK[superseder.provenance.authority]) {
      contradictions.push({
        subject: `decision:${decision.supersededBy}`,
        authoritative: `${decision.id} (${decision.provenance.authority}): ${decision.text}`,
        subordinate: `${superseder.id} (${superseder.provenance.authority}): ${superseder.text}`,
        resolvedBy: `${decision.provenance.authority} outranks ${superseder.provenance.authority}`,
      });
    }
  }

  // --- Workspace state (supporting) — actual state over stale description (§X.10)
  items.push({
    id: 'workspace', section: SECTION_OF.workspace, priority: 'supporting',
    content: [
      `workspace: ${workspace.identity.workspaceId}`,
      `repository: ${workspace.git.repositoryRoot ?? '(none)'}`,
      `branch: ${workspace.git.branch ?? '(detached or none)'}`,
      `HEAD: ${workspace.git.commit ?? '(unborn)'}`,
      `cleanliness: ${workspace.cleanliness}`,
      `staged: ${workspace.staged.length}, unstaged: ${workspace.unstaged.length}, untracked: ${workspace.untracked.length}, conflicted: ${workspace.conflicted.length}`,
      ...(workspace.gaps.length > 0 ? [`gaps: ${workspace.gaps.join('; ')}`] : []),
    ].join('\n'),
    dedupeKey: 'workspace', sequence: sequence++,
  });
  // Two different unknowns, and conflating them made every non-git workspace unable to continue —
  // which contradicts `P05-AC-091` (non-git workspaces are supported). A workspace that is not a
  // repository has no git-tracked state to be wrong about, so the absence is recorded and does not
  // block. A workspace that *is* a repository but whose status could not be read is unsafe: there may
  // be changes nobody can see, and continuing would write on top of them (`P05-AC-093`).
  if (workspace.cleanliness === 'unknown') {
    missing.push({
      section: SECTION_OF.workspace,
      reason: workspace.identity.isRepository
        ? 'repository status could not be read; cleanliness is unknown and continuation is unsafe'
        : 'workspace is not a git repository; there is no tracked state to verify (supported)',
      blocking: workspace.identity.isRepository,
    });
  }

  // --- Validation evidence (supporting) — only verified and unverified, never inferred alone
  if (evidence.length === 0) {
    missing.push({ section: SECTION_OF.evidence, reason: 'no validation evidence recorded', blocking: false });
  }
  evidence.forEach((item) => {
    items.push({
      id: `evidence-${item.id}`, section: SECTION_OF.evidence, priority: 'supporting',
      content: `${item.check}: ${item.outcome} (${item.strength}${item.commit ? `, ${item.commit.slice(0, 8)}` : ''})`,
      dedupeKey: `evidence:${item.id}`, sequence: sequence++,
    });
  });

  // --- Remaining work (authoritative)
  const remaining = openRequirements(state);
  if (remaining.length > 0) {
    items.push({
      id: 'remaining', section: SECTION_OF.remaining, priority: 'authoritative',
      content: remaining.map((r) => `- ${r.id}: ${r.text}`).join('\n'),
      dedupeKey: 'remaining', sequence: sequence++,
    });
  }

  return { items, contradictions, missing };
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

/**
 * Reconstruct a continuation package.
 *
 * `P05-AC-110` — unauthorized context is excluded structurally: this function accepts no harness
 * claims, no transcripts and no unverified narrative. The only path by which a harness assertion
 * enters is through CP-04 memory, which enforces authority at write time.
 */
export function reconstructContext(input: ReconstructInput): ReconstructedContext {
  const capacity: ContextCapacity = input.capacity ?? { tokens: null, source: 'unknown' };
  const { items, contradictions, missing } = deriveItems(input, 0);

  const prepared = prepareContext(items, {
    ...(input.prepareOptions ?? {}),
    capacity,
    counter: input.counter ?? null,
    estimator: input.estimator ?? null,
  });

  const violations: string[] = [];
  if (prepared.violation !== null) violations.push(prepared.violation.reason);

  const blockingMissing = missing.filter((m) => m.blocking);
  for (const item of blockingMissing) {
    violations.push(`missing mandatory context: ${item.section} — ${item.reason}`);
  }

  const exclusions = prepared.manifest.filter((m) => m.decision === 'excluded' || m.decision === 'summarized');
  const sections = new Map<string, { itemCount: number; priority: ContextPriority }>();
  for (const item of prepared.included) {
    const existing = sections.get(item.section);
    sections.set(item.section, { itemCount: (existing?.itemCount ?? 0) + 1, priority: item.priority });
  }

  const manifest: ContextManifest = {
    generatedAt: input.state.updatedAt,
    missionId: input.state.missionId,
    workspaceId: input.workspace.identity.workspaceId,
    sections: [...sections.entries()]
      .map(([section, value]) => ({ section, ...value }))
      .sort((a, b) => a.section.localeCompare(b.section)),
    entries: prepared.manifest,
    usage: prepared.usage,
    capacity,
    reductions: prepared.reductions,
    contradictions,
    missing,
    exclusionsWithReasons: exclusions.filter((e) => e.reason.length > 0).length,
    exclusionsTotal: exclusions.length,
  };

  return {
    text: prepared.text,
    manifest,
    usable: violations.length === 0,
    violations,
  };
}

/** Resolve a stale-evidence list into context evidence inputs, preserving `not_run` (`P05-AC-092`). */
export function evidenceFromClaims(claims: readonly ValidationClaim[], strengthOf: (claim: ValidationClaim) => 'verified' | 'unverified' | 'inferred' = () => 'verified'): ValidationEvidenceInput[] {
  return claims.map((claim) => ({
    id: claim.id,
    check: claim.check,
    outcome: claim.outcome,
    ...(claim.commit !== undefined ? { commit: claim.commit } : {}),
    strength: strengthOf(claim),
  }));
}
