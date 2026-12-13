/**
 * Collaborative engineering memory reuse — P07-AC-160 (MD-013 §12).
 *
 * ## The gap this closes
 *
 * `EngineeringMemoryStore` has existed since Phase 05: a SQLite store with provenance, revisions,
 * supersession, `correct()`, and a `query()` that requires both mission and workspace. It worked. Nothing
 * in the execution path read it.
 *
 * A collaboration role was therefore built from the mission goal and its own task, and nothing else. A
 * review role could not see the finding the implementation role had verified; a remediation role could
 * not see the decision that made the finding matter. Every role started from zero, which is precisely the
 * "engineering memory is not reused" failure P07-AC-160 names. A memory record existing in a database
 * does not establish reuse — the record has to reach the harness that is about to act on it.
 *
 * ## What is retrieved, and what is not
 *
 * Selection is deliberately narrow, and narrow in the direction of excluding things:
 *
 *   - **Scoped by mission AND workspace.** `query()` requires both, so another mission's memory is not
 *     filtered out — it is unreachable. An isolation guarantee that depends on a caller remembering a
 *     filter is not a guarantee.
 *   - **Verified over unverified.** `MemoryRecord.provenance.authority` carries how a fact was
 *     established. Unverified claims are not promoted by being retrieved; they are presented as what they
 *     are, and a superseded decision is not offered as current (`isCurrent`).
 *   - **Bounded.** A mission can accumulate thousands of records and a prompt has a size limit. The budget
 *     is enforced here, with what was dropped reported, because a silently truncated context is a harness
 *     that confidently acts on half the facts.
 *
 * ## Provenance travels with the fact
 *
 * Every rendered line carries its authority and revision. A harness told only "the schema uses UUIDs"
 * cannot tell a founder decision from a guess by a previous attempt; told "(founder_declared, r2)" it can.
 * That is the difference between reuse and contamination.
 */

import type { EngineeringMemoryStore, MemoryRecord, MemoryKind } from './EngineeringMemory.js';

export interface MemorySelectionOptions {
  readonly store: EngineeringMemoryStore;
  readonly missionId: string;
  readonly workspaceId: string;
  /** Task whose facts apply. Mission-scoped facts are included by `query()`. */
  readonly taskId?: string;
  /** Kinds worth retrieving for this role. Omitted = all kinds. */
  readonly kinds?: readonly MemoryKind[];
  /** Hard cap on rendered characters. */
  readonly budgetChars?: number;
  /** Maximum records, independent of size. */
  readonly limit?: number;
}

export interface MemorySelection {
  /** The rendered block, ready to be placed in a harness prompt. Empty when nothing applied. */
  readonly text: string;
  /** Records actually included, in the order rendered. */
  readonly included: readonly MemoryRecord[];
  /** What was not included and why. Reported rather than discarded silently. */
  readonly dropped: ReadonlyArray<{ id: string; reason: 'over_budget' | 'superseded' | 'wrong_kind' }>;
}

/**
 * Kinds that matter to a role doing implementation or review work (§12.2).
 *
 * These are the store's own vocabulary, not a parallel one: a second set of kind names would be a second
 * classification of the same records.
 */
const DEFAULT_KINDS: readonly MemoryKind[] = [
  'objective',
  'requirement',
  'constraint',
  'acceptance_criterion',
  'decision',
  'rejected_approach',
  'known_defect',
  'completed_work',
  'verified_work',
  'unverified_work',
  'file_reference',
  'test_result',
  'security_finding',
  'execution_failure',
  'human_instruction',
  'known_risk',
];

/**
 * Retrieve the memory relevant to one collaborative role.
 *
 * Deterministic: the same store and scope produce the same selection, so a role's prompt is reproducible
 * and a difference between two runs is a difference in fact, not in retrieval order.
 */
export function selectCollaborativeMemory(options: MemorySelectionOptions): MemorySelection {
  const budget = options.budgetChars ?? 4_000;
  const limit = options.limit ?? 40;
  const kinds = options.kinds ?? DEFAULT_KINDS;

  const candidates = options.store.query({
    missionId: options.missionId,
    workspaceId: options.workspaceId,
    ...(options.taskId === undefined ? {} : { taskId: options.taskId }),
  });

  const dropped: Array<{ id: string; reason: 'over_budget' | 'superseded' | 'wrong_kind' }> = [];
  const included: MemoryRecord[] = [];
  const lines: string[] = [];
  let used = 0;

  for (const record of candidates) {
    if (included.length >= limit) {
      dropped.push({ id: record.id, reason: 'over_budget' });
      continue;
    }
    // A superseded record is history, not current fact. Offering it as current would let a replaced
    // decision keep governing behaviour, which §12.5 names explicitly.
    if (record.supersededBy !== undefined && !options.store.isCurrent(record.id)) {
      dropped.push({ id: record.id, reason: 'superseded' });
      continue;
    }
    if (!kinds.includes(record.kind)) {
      dropped.push({ id: record.id, reason: 'wrong_kind' });
      continue;
    }

    const line = render(record);
    if (used + line.length > budget) {
      dropped.push({ id: record.id, reason: 'over_budget' });
      continue;
    }
    used += line.length;
    included.push(record);
    lines.push(line);
  }

  return {
    text: renderBlock(lines, { total: candidates.length, included: included.length, dropped }),
    included,
    dropped,
  };
}

function render(record: MemoryRecord): string {
  // The classification is rendered because a `sensitive` record must not be treated as ordinary context
  // by whatever consumes this block (MD-013 §13.2, portable-context sensitivity).
  const flags = [record.provenance.authority, `r${record.revision}`, record.classification].filter(Boolean).join(', ');
  return `- [${record.kind}] ${record.content} (${flags})`;
}

function renderBlock(
  lines: readonly string[],
  counts: { total: number; included: number; dropped: ReadonlyArray<{ reason: string }> },
): string {
  if (lines.length === 0) return '';
  const overBudget = counts.dropped.filter((entry) => entry.reason === 'over_budget').length;
  const superseded = counts.dropped.filter((entry) => entry.reason === 'superseded').length;
  const header = [
    'PRIOR ENGINEERING MEMORY (reused from earlier work on this mission; provenance in parentheses):',
    // Stated so the harness knows the context is partial rather than complete.
    overBudget > 0 || superseded > 0
      ? `  (${counts.included} of ${counts.total} records shown${overBudget > 0 ? `; ${overBudget} omitted for size` : ''}${superseded > 0 ? `; ${superseded} superseded` : ''})`
      : `  (${counts.included} record${counts.included === 1 ? '' : 's'})`,
  ];
  return [...header, ...lines].join('\n');
}

/**
 * The list of things a collaboration role needs before it can act (§12.2), rendered from the store.
 *
 * Kept as an explicit enumeration so a missing category is visible as an absence rather than as a prompt
 * that happens to be shorter.
 */
export const RETRIEVAL_CATEGORIES = [
  'mission objective',
  'mandatory constraints',
  'architectural decisions',
  'verified prior work',
  'relevant implementation details',
  'previous failed approaches',
  'known defects',
  'relevant artifacts',
  'verification results',
  'corrections',
  'outstanding requirements',
] as const;
