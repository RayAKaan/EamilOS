import { z } from 'zod';

/**
 * EAM-P05 CP-03 — the canonical engineering state (MD-005 §Y.3, X.1, X.4, X.30).
 *
 * ## What this is, and what it deliberately is not
 *
 * This is **not** a mission engine, an execution runtime, a resource router, a verification authority
 * or a Git authority (§D.3). It is a *record*: a schema for what a replacement harness must be told,
 * built only from what the existing authorities decided and what was actually observed.
 *
 * Every field is one of:
 *   (a) **stated by the user** — objective, constraints, acceptance criteria; or
 *   (b) **derived from an authority** — task identities, git, validation; or
 *   (c) **carried with provenance** — decisions and claims, each with how it came to be known.
 *
 * Nothing is inferred. Where the product does not know something the field is absent rather than
 * filled with a plausible value, because a plausible value here becomes an instruction to the next
 * harness.
 */

// ---------------------------------------------------------------------------
// Authority and provenance
// ---------------------------------------------------------------------------

/**
 * How an assertion came to be known, ordered most → least authoritative.
 *
 * This ordering is the substance of `P05-AC-040`, `-035` and §C.3. It is explicit rather than a bare
 * enum so that "which of two contradictory statements wins" is answerable from the type, not from
 * whoever wrote the merge.
 */
export const AuthoritySchema = z.enum([
  /** The user said it. Overrides every other source (§C.3, P05-AC-104). */
  'user_instruction',
  /** An authority in the product decided it: mission engine, router, verification pipeline. */
  'system_authority',
  /** Established by running something and reading the result. */
  'observed_execution',
  /** Read from the workspace or repository as it actually is. */
  'observed_workspace',
  /** A documentation source, with a citation. */
  'documented',
  /** A harness asserted it. **Advisory. Never verifies anything on its own** (§C.4). */
  'harness_claim',
  /** Nothing established it. Present so absence can be represented, never filled in. */
  'unestablished',
]);
export type Authority = z.infer<typeof AuthoritySchema>;

export const AUTHORITY_RANK: Record<Authority, number> = {
  user_instruction: 6,
  system_authority: 5,
  observed_execution: 4,
  observed_workspace: 3,
  documented: 2,
  harness_claim: 1,
  unestablished: 0,
};

/** True when `challenger` may override `incumbent` — i.e. is at least as authoritative. */
export function overrides(challenger: Authority, incumbent: Authority): boolean {
  return AUTHORITY_RANK[challenger] >= AUTHORITY_RANK[incumbent];
}

/**
 * Where an assertion came from.
 *
 * `harnessId` is present exactly when a harness made the claim. That pairing is what makes
 * `P05-AC-040` checkable: a claim with a harness attached is visibly a claim, and a fact verified by
 * the pipeline has no harness attached to its verification.
 */
export const ProvenanceSchema = z.object({
  authority: AuthoritySchema,
  /** Module or subsystem that produced it, e.g. `ResourceRouter`, `vitest`, `git`. */
  source: z.string().min(1).optional(),
  /** The harness that made the assertion, when one did. Its presence marks advisory content. */
  harnessId: z.string().min(1).optional(),
  /** When it was established. ISO-8601; injected clock, never `Date.now()` inline. */
  at: z.string().min(1),
  /** Free-text basis: the command run, the file read, the document cited. */
  basis: z.string().min(1).optional(),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

// ---------------------------------------------------------------------------
// Objective
// ---------------------------------------------------------------------------

export const ObjectiveRevisionSchema = z.object({
  revisionId: z.string().min(1),
  text: z.string().min(1),
  provenance: ProvenanceSchema,
  /** The revision this replaced, `null` for the original. */
  supersedes: z.string().min(1).nullable(),
  /** Why it changed. Required on a revision, absent on the original, because a silent change of
   * objective is the failure mode `P05-AC-028` exists to prevent. */
  reason: z.string().min(1).optional(),
});
export type ObjectiveRevision = z.infer<typeof ObjectiveRevisionSchema>;

export const ObjectiveSchema = z.object({
  /** The objective as first authorised. Immutable by construction: revisions point at it. */
  original: ObjectiveRevisionSchema,
  /** Every revision in order, oldest first. The last element is the current objective. */
  revisions: z.array(ObjectiveRevisionSchema).min(1),
});
export type Objective = z.infer<typeof ObjectiveSchema>;

// ---------------------------------------------------------------------------
// Requirements, constraints, acceptance criteria
// ---------------------------------------------------------------------------

export const RequirementRefSchema = z.object({
  id: z.string().min(1),
  /** Verbatim requirement text. A paraphrase is a silent weakening (§Y). */
  text: z.string().min(1),
  /** Where the verbatim text lives, so it can be re-read rather than trusted. */
  sourceRef: z.string().min(1).optional(),
  status: z.enum(['open', 'satisfied', 'failed', 'deferred', 'not_applicable']),
  provenance: ProvenanceSchema,
});
export type RequirementRef = z.infer<typeof RequirementRefSchema>;

export const ConstraintSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  /** Mandatory constraints cannot be dropped by any reduction (`X.4`, `P05-AC-119`). */
  mandatory: z.boolean(),
  provenance: ProvenanceSchema,
});
export type Constraint = z.infer<typeof ConstraintSchema>;

export const AcceptanceCriterionSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  met: z.boolean(),
  evidenceRefs: z.array(z.string().min(1)).default([]),
  provenance: ProvenanceSchema,
});
export type AcceptanceCriterion = z.infer<typeof AcceptanceCriterionSchema>;

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export const TaskRefSchema = z.object({
  /** The mission's own task id. Preserved, not remapped (`P05-AC-032`). */
  id: z.string().min(1),
  title: z.string().min(1),
  /**
   * The mission's own task states, in full.
   *
   * `MissionEngine` uses thirteen; an earlier version of this schema modelled eight. Collapsing
   * `CHECKPOINTED` into `RUNNING` or `ESCALATED` into `BLOCKED` would have been the exact
   * information loss this record exists to prevent — and it would have been invisible, because a
   * coerced state looks like a legitimate state.
   */
  state: z.enum([
    'PENDING', 'READY', 'CLAIMED', 'RUNNING', 'CHECKPOINTED', 'VALIDATING',
    'COMPLETED', 'SKIPPED', 'FAILED', 'RECOVERABLE', 'BLOCKED', 'ESCALATED', 'CANCELLED',
  ]),
  /** Task ids this one depends on (`P05-AC-033`). */
  dependsOn: z.array(z.string().min(1)).default([]),
  provenance: ProvenanceSchema,
});
export type TaskRef = z.infer<typeof TaskRefSchema>;

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

export const DecisionSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  /** Who had the authority to make it (`P05-AC-035`). */
  provenance: ProvenanceSchema,
  /** The decision this one replaced. Superseded decisions remain, with attribution (`P05-AC-036`). */
  supersedes: z.string().min(1).nullable(),
  supersededBy: z.string().min(1).nullable().default(null),
  /** Whether it still governs. Superseded decisions are retained but not applied. */
  effective: z.boolean(),
});
export type Decision = z.infer<typeof DecisionSchema>;

// ---------------------------------------------------------------------------
// Workspace, git, evidence
// ---------------------------------------------------------------------------

export const WorkspaceRefSchema = z.object({
  /** Path only — content never lives here (§K.7, `P05-AC-118`). */
  path: z.string().min(1),
  /** What this path is, so a reader is not guessing from the name. */
  role: z.string().min(1).optional(),
  /** Content hash at capture, when the file existed: lets staleness be detected without storing it. */
  contentHash: z.string().min(1).optional(),
  provenance: ProvenanceSchema,
});
export type WorkspaceRef = z.infer<typeof WorkspaceRefSchema>;

export const GitRefSchema = z.object({
  /** `HEAD` commit. Absent — not empty — when the workspace is not a repository. */
  commit: z.string().min(1).optional(),
  branch: z.string().min(1).optional(),
  /** Worktrees are distinct; two worktrees of one repository are not the same workspace. */
  worktree: z.string().min(1).optional(),
  dirty: z.boolean().optional(),
  provenance: ProvenanceSchema,
});
export type GitRef = z.infer<typeof GitRefSchema>;

export const ValidationEvidenceSchema = z.object({
  id: z.string().min(1),
  /** What was checked, e.g. `tsc --noEmit`. */
  check: z.string().min(1),
  outcome: z.enum(['pass', 'fail', 'not_run']),
  /** The commit the check ran against. Evidence about another commit is stale (`P05-AC-092`). */
  commit: z.string().min(1).optional(),
  summary: z.string().min(1).optional(),
  /** Citation into a file or log, not a copy of it. */
  evidenceRef: z.string().min(1).optional(),
  provenance: ProvenanceSchema,
});
export type ValidationEvidence = z.infer<typeof ValidationEvidenceSchema>;

// ---------------------------------------------------------------------------
// Causal relationships
// ---------------------------------------------------------------------------

/**
 * A directed relationship between two state elements (`P05-AC-042`).
 *
 * Deliberately narrow. This is not a knowledge graph and there is no inference over it: it records
 * statements of the form "this task was blocked *because* that decision" that a human or an authority
 * already made. `relevance` forces the recorder to say why the edge is worth carrying — an
 * unexplained graph edge is a claim that something matters without saying what.
 */
export const CausalEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  relation: z.enum(['caused', 'blocked', 'enabled', 'superseded', 'verified', 'depends_on']),
  relevance: z.string().min(1),
  provenance: ProvenanceSchema,
});
export type CausalEdge = z.infer<typeof CausalEdgeSchema>;

// ---------------------------------------------------------------------------
// The state itself
// ---------------------------------------------------------------------------

export const EngineeringStateSchema = z.object({
  /** A reader that does not understand the version must refuse, not guess. */
  schemaVersion: z.literal(1),
  /** Mission identity, stable across harnesses (`X.1`). */
  missionId: z.string().min(1),
  /** Monotonic revision (`P05-AC-041`). A stale writer is refused. */
  revision: z.number().int().nonnegative(),
  updatedAt: z.string().min(1),

  objective: ObjectiveSchema,
  requirements: z.array(RequirementRefSchema).default([]),
  constraints: z.array(ConstraintSchema).default([]),
  acceptanceCriteria: z.array(AcceptanceCriterionSchema).default([]),
  tasks: z.array(TaskRefSchema).default([]),
  decisions: z.array(DecisionSchema).default([]),
  workspace: z.array(WorkspaceRefSchema).default([]),
  git: GitRefSchema.nullable().default(null),
  evidence: z.array(ValidationEvidenceSchema).default([]),
  causal: z.array(CausalEdgeSchema).default([]),

  /** Which harness recorded this state, if one did. Advisory, and labelled as such. */
  recordedBy: ProvenanceSchema.optional(),
});
export type EngineeringState = z.infer<typeof EngineeringStateSchema>;

// ---------------------------------------------------------------------------
// Construction and queries
// ---------------------------------------------------------------------------

export interface BuildStateInput {
  missionId: string;
  objective: { text: string; provenance: Provenance };
  now: string;
  revision?: number;
  requirements?: RequirementRef[];
  constraints?: Constraint[];
  acceptanceCriteria?: AcceptanceCriterion[];
  tasks?: TaskRef[];
  decisions?: Decision[];
  workspace?: WorkspaceRef[];
  git?: GitRef | null;
  evidence?: ValidationEvidence[];
  causal?: CausalEdge[];
  recordedBy?: Provenance;
}

/** Build a validated state. Refuses to construct one that does not match the schema. */
export function buildEngineeringState(input: BuildStateInput): EngineeringState {
  const original: ObjectiveRevision = {
    revisionId: 'obj-0',
    text: input.objective.text,
    provenance: input.objective.provenance,
    supersedes: null,
  };
  return EngineeringStateSchema.parse({
    schemaVersion: 1,
    missionId: input.missionId,
    revision: input.revision ?? 0,
    updatedAt: input.now,
    objective: { original, revisions: [original] },
    requirements: input.requirements ?? [],
    constraints: input.constraints ?? [],
    acceptanceCriteria: input.acceptanceCriteria ?? [],
    tasks: input.tasks ?? [],
    decisions: input.decisions ?? [],
    workspace: input.workspace ?? [],
    git: input.git ?? null,
    evidence: input.evidence ?? [],
    causal: input.causal ?? [],
    recordedBy: input.recordedBy,
  });
}

/**
 * Append an objective revision (`P05-AC-028`).
 *
 * The previous revision is retained, the new one cites it, and a reason is required. A revision with
 * no stated reason is the silent drift the requirement exists to catch.
 */
export function reviseObjective(
  state: EngineeringState,
  revision: { revisionId: string; text: string; provenance: Provenance; reason: string },
): EngineeringState {
  if (revision.reason.trim().length === 0) {
    throw new Error('an objective revision requires a stated reason (P05-AC-028)');
  }
  const previous = state.objective.revisions[state.objective.revisions.length - 1];
  if (state.objective.revisions.some((r) => r.revisionId === revision.revisionId)) {
    throw new Error(`objective revision '${revision.revisionId}' already exists`);
  }
  const next: ObjectiveRevision = {
    revisionId: revision.revisionId,
    text: revision.text,
    provenance: revision.provenance,
    supersedes: previous.revisionId,
    reason: revision.reason,
  };
  return {
    ...state,
    objective: { original: state.objective.original, revisions: [...state.objective.revisions, next] },
  };
}

/** The objective currently in force — the last revision, never a merge of them. */
export function currentObjective(state: EngineeringState): ObjectiveRevision {
  return state.objective.revisions[state.objective.revisions.length - 1];
}

/**
 * Decisions in force, most authoritative first, deterministic tie-break.
 *
 * Superseded decisions are **excluded from the result but retained in the state** (`P05-AC-036`):
 * they are history, and a replacement harness that cannot see them will re-litigate them.
 */
export function effectiveDecisions(state: EngineeringState): Decision[] {
  return state.decisions
    .filter((decision) => decision.effective && decision.supersededBy === null)
    .sort((a, b) => {
      const rank = AUTHORITY_RANK[b.provenance.authority] - AUTHORITY_RANK[a.provenance.authority];
      return rank !== 0 ? rank : a.id.localeCompare(b.id);
    });
}

/**
 * Resolve contradictory assertions on the same subject (`P05-AC-105`).
 *
 * Returns the winner **and every loser**, rather than silently picking one. The losers travel with the
 * state: a contradiction resolved by deleting one side is a contradiction nobody can audit.
 */
export function resolveContradiction<T extends { provenance: Provenance }>(
  subject: string,
  assertions: T[],
): { winner: T | null; contradicted: T[] } {
  if (subject.trim().length === 0) throw new Error('resolveContradiction requires a subject');
  if (assertions.length === 0) return { winner: null, contradicted: [] };
  const sorted = [...assertions].sort((a, b) => {
    const rank = AUTHORITY_RANK[b.provenance.authority] - AUTHORITY_RANK[a.provenance.authority];
    if (rank !== 0) return rank;
    return b.provenance.at.localeCompare(a.provenance.at);
  });
  const [winner, ...rest] = sorted;
  return { winner: winner ?? null, contradicted: rest };
}

/**
 * Mandatory constraints, in a stable order.
 *
 * Exported because `P05-AC-119` needs one definition of "mandatory" that context assembly cannot
 * reinterpret for its own convenience.
 */
export function mandatoryConstraints(state: EngineeringState): Constraint[] {
  return state.constraints
    .filter((constraint) => constraint.mandatory)
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Every requirement still open, in id order. */
export function openRequirements(state: EngineeringState): RequirementRef[] {
  return state.requirements.filter((r) => r.status === 'open').sort((a, b) => a.id.localeCompare(b.id));
}
