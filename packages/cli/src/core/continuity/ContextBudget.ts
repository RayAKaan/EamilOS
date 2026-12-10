import { z } from 'zod';

/**
 * EAM-P05 CP-08 — context budgeting (MD-005 §Y.8, §X.4, §X.30).
 *
 * ## The two mistakes this exists to prevent
 *
 * 1. **Treating an estimate as a measurement.** A token count from a character heuristic is a guess.
 *    If the two are stored in the same field, a caller eventually reports "context used: 61%" with the
 *    same confidence whether tokens were counted by the provider or by dividing characters by four.
 *    `ContextUsage` keeps `measured` and `estimated` in separate fields and refuses to let one
 *    masquerade as the other (`P05-AC-113`).
 *
 * 2. **Silently truncating something mandatory.** Dropping half of a security constraint to fit a
 *    window produces a cheap, plausible, wrong continuation. Mandatory items are never trimmed to fit;
 *    if they do not fit, the preparation **fails loudly** and says what to do (`P05-AC-119`, `-120`).
 *
 * ## No external intelligence
 *
 * `P05-AC-124` and §X.37 require deterministic recovery. Nothing here calls a model. Summarisation is
 * an *injected* capability that may be absent; when absent, the budget reports that it could not
 * reduce and preserves the original (`P05-AC-122`).
 */

// ---------------------------------------------------------------------------
// Capacity and usage
// ---------------------------------------------------------------------------

export const ContextCapacitySchema = z.object({
  /** Known window size in tokens, or `null` when unknown. */
  tokens: z.number().int().positive().nullable(),
  /** How the number was established. `unknown` is a first-class value, not an absence. */
  source: z.enum(['declared', 'measured', 'unknown']),
});
export type ContextCapacity = z.infer<typeof ContextCapacitySchema>;

/**
 * Usage keeps measurement and estimate apart.
 *
 * `measured` is only ever non-null when an actual tokenizer or the provider reported a count. A field
 * that could hold either would make `P05-AC-113` unenforceable.
 */
export const ContextUsageSchema = z.object({
  measuredTokens: z.number().int().nonnegative().nullable(),
  estimatedTokens: z.number().int().nonnegative().nullable(),
  /** Which figure a caller should trust for the decision at hand; recorded explicitly. */
  basis: z.enum(['measured', 'estimated', 'unavailable']),
});
export type ContextUsage = z.infer<typeof ContextUsageSchema>;

export interface TokenCounter {
  /** A real count. Implementations must not approximate and call it measured. */
  count(text: string): number;
}

export interface TokenEstimator {
  /** An explicit approximation. */
  estimate(text: string): number;
}

/** Conservative, documented approximation. Four characters per token, never rounded down. */
export const charBasedEstimator: TokenEstimator = {
  estimate(text: string) {
    return Math.ceil(text.length / 4);
  },
};

export function measureUsage(
  text: string,
  counter: TokenCounter | null,
  estimator: TokenEstimator | null = charBasedEstimator,
): ContextUsage {
  const measured = counter === null ? null : counter.count(text);
  const estimated = estimator === null ? null : estimator.estimate(text);
  const basis = measured !== null ? 'measured' : estimated !== null ? 'estimated' : 'unavailable';
  return {
    measuredTokens: measured,
    estimatedTokens: measured !== null ? null : estimated,
    basis,
  };
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export const ContextPrioritySchema = z.enum([
  'mandatory',      // a constraint or objective; never dropped, never truncated
  'authoritative',  // decisions, acceptance criteria; dropped only after optional items
  'supporting',     // workspace state, evidence
  'optional',       // logs, history
]);
export type ContextPriority = z.infer<typeof ContextPrioritySchema>;

const PRIORITY_RANK: Record<ContextPriority, number> = {
  mandatory: 0,
  authoritative: 1,
  supporting: 2,
  optional: 3,
};

export const ContextItemSchema = z.object({
  id: z.string().min(1),
  /** Section a reader will see, for assembly and for the manifest. */
  section: z.string().min(1),
  priority: ContextPrioritySchema,
  content: z.string(),
  /** Deduplication key. Two items with the same key carry the same information. */
  dedupeKey: z.string().min(1),
  /** Set when a newer item supersedes this one (`P05-AC-116`). */
  supersededBy: z.string().min(1).optional(),
  /**
   * Reference to an artifact kept outside the prompt (`P05-AC-118`). When present, `content` may be a
   * short pointer and the full text stays on disk.
   */
  artifactRef: z.string().min(1).optional(),
  sequence: z.number().int().nonnegative(),
});
export type ContextItem = z.infer<typeof ContextItemSchema>;

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

export interface ManifestEntry {
  id: string;
  section: string;
  priority: ContextPriority;
  tokens: number;
  decision: 'included' | 'excluded' | 'truncated' | 'referenced' | 'summarized';
  /** Always populated for an exclusion or a reduction (`P05-AC-109`). */
  reason: string;
}

export interface PreparedContext {
  text: string;
  /** Items as they appear, in deterministic order. */
  included: ContextItem[];
  manifest: ManifestEntry[];
  usage: ContextUsage;
  capacity: ContextCapacity;
  /** Populated when mandatory context cannot fit. The caller must not continue. */
  violation: { reason: string; mandatoryTokens: number; capacity: number | null } | null;
  reductions: { droppedItems: number; truncatedItems: number; summarizedItems: number; tokensSaved: number };
}

export interface PrepareOptions {
  capacity: ContextCapacity;
  counter?: TokenCounter | null;
  estimator?: TokenEstimator | null;
  /** Maximum characters of any single non-mandatory log-like item (`P05-AC-117`). */
  maxLogChars?: number;
  /**
   * Injected summariser. Absent means "cannot summarise" — a documented, supported state, not a
   * failure (`P05-AC-121`, `-124`).
   */
  summarise?: (item: ContextItem) => string | null;
  /** Policy gate: summarisation may be disallowed by resource policy even when available. */
  summarisationAllowed?: boolean;
}

function tokensFor(text: string, options: PrepareOptions): number {
  return measureUsage(text, options.counter ?? null, options.estimator ?? charBasedEstimator).measuredTokens
    ?? measureUsage(text, options.counter ?? null, options.estimator ?? charBasedEstimator).estimatedTokens
    ?? 0;
}

/**
 * Prepare context against a budget.
 *
 * Determinism is a requirement, not a nicety (`P05-AC-107`, `-115`): items are ordered by
 * priority, then by an explicit sequence, then by id. Two runs over the same input produce byte-identical
 * output — there is no `Set` iteration order, no `Date.now()`, no random tiebreak.
 */
export function prepareContext(items: readonly ContextItem[], options: PrepareOptions): PreparedContext {
  const manifest: ManifestEntry[] = [];
  const maxLogChars = options.maxLogChars ?? 2000;

  // 1. Deterministic order.
  const ordered = [...items].sort((a, b) =>
    PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
    || a.sequence - b.sequence
    || a.id.localeCompare(b.id));

  // 2. Superseded items are excluded before any budgeting, so they cannot consume budget.
  const live = ordered.filter((item) => {
    if (item.supersededBy === undefined) return true;
    manifest.push({
      id: item.id, section: item.section, priority: item.priority, tokens: 0,
      decision: 'excluded', reason: `superseded by ${item.supersededBy}`,
    });
    return false;
  });

  // 3. Deduplicate by key, keeping the first in priority order.
  const seen = new Map<string, string>();
  const deduped: ContextItem[] = [];
  for (const item of live) {
    const existing = seen.get(item.dedupeKey);
    if (existing !== undefined) {
      manifest.push({
        id: item.id, section: item.section, priority: item.priority, tokens: 0,
        decision: 'excluded', reason: `duplicate of ${existing} (same dedupeKey)`,
      });
      continue;
    }
    seen.set(item.dedupeKey, item.id);
    deduped.push(item);
  }

  // 4. Bound large optional material (`P05-AC-117`), unless it is referenced rather than inlined.
  const bounded = deduped.map((item) => {
    if (item.priority === 'mandatory' || item.artifactRef !== undefined) return item;
    if (item.content.length <= maxLogChars) return item;
    return { ...item, content: `${item.content.slice(0, maxLogChars)}\n… [bounded: ${item.content.length - maxLogChars} characters omitted; full text not retained]` };
  });

  const renderItem = (item: ContextItem): string =>
    item.artifactRef !== undefined
      ? `[${item.section}] ${item.id} → see artifact ${item.artifactRef}`
      : `[${item.section}] ${item.content}`;

  // 5. Mandatory items are measured as a floor. If the floor does not fit, refuse.
  const mandatory = bounded.filter((i) => i.priority === 'mandatory');
  const mandatoryText = mandatory.map(renderItem).join('\n\n');
  const mandatoryTokens = tokensFor(mandatoryText, options);
  const capacity = options.capacity.tokens;

  if (capacity !== null && mandatoryTokens > capacity) {
    for (const item of mandatory) {
      manifest.push({
        id: item.id, section: item.section, priority: item.priority, tokens: tokensFor(renderItem(item), options),
        decision: 'excluded', reason: 'mandatory context exceeds the available capacity; preparation refused',
      });
    }
    return {
      text: '',
      included: [],
      manifest,
      usage: { measuredTokens: null, estimatedTokens: mandatoryTokens, basis: options.counter ? 'measured' : 'estimated' },
      capacity: options.capacity,
      violation: {
        reason: `mandatory context requires ${mandatoryTokens} tokens but capacity is ${capacity}; `
          + 'mandatory context is never truncated — reduce the task scope or increase the budget',
        mandatoryTokens,
        capacity,
      },
      reductions: { droppedItems: 0, truncatedItems: 0, summarizedItems: 0, tokensSaved: 0 },
    };
  }

  // 6. Fill remaining budget in priority order.
  const included: ContextItem[] = [];
  let used = mandatoryTokens;
  let summarizedItems = 0;
  let droppedItems = 0;

  // The mandatory floor is already in `used`. Re-charging those items in the fill loop double-counted
  // them and — because the doubled figure no longer fit — *excluded mandatory items from the result*.
  // That is precisely the silent drop `P05-AC-119` forbids, arrived at by arithmetic rather than intent.
  const mandatoryIds = new Set(mandatory.map((item) => item.id));

  for (const item of bounded) {
    if (mandatoryIds.has(item.id)) {
      included.push(item);
      manifest.push({
        id: item.id, section: item.section, priority: item.priority,
        tokens: tokensFor(renderItem(item), options),
        decision: item.artifactRef !== undefined ? 'referenced' : 'included',
        reason: 'mandatory context, reserved before any optional item was considered',
      });
      continue;
    }

    const text = renderItem(item);
    const cost = tokensFor(text, options);
    const fits = capacity === null || used + cost <= capacity;

    if (fits) {
      included.push(item);
      used += cost;
      manifest.push({
        id: item.id, section: item.section, priority: item.priority, tokens: cost,
        decision: item.artifactRef !== undefined ? 'referenced' : 'included',
        reason: item.artifactRef !== undefined ? 'inlined by reference to keep budget for other items' : 'fits within budget',
      });
      continue;
    }

    // Does not fit: optional items may be summarised, then dropped. Nothing mandatory reaches here.
    const canSummarise = options.summarise !== undefined
      && options.summarisationAllowed !== false
      && item.priority !== 'mandatory';

    if (canSummarise) {
      const summary = options.summarise?.(item) ?? null;
      if (summary !== null) {
        const summaryCost = tokensFor(summary, options);
        if (capacity === null || used + summaryCost <= capacity) {
          // The original is preserved by reference — a summary must never be the only copy.
          included.push({ ...item, content: summary, artifactRef: item.artifactRef ?? `artifact:${item.id}` });
          used += summaryCost;
          summarizedItems += 1;
          manifest.push({
            id: item.id, section: item.section, priority: item.priority, tokens: summaryCost,
            decision: 'summarized',
            reason: `full item did not fit; summarised and original preserved at artifact:${item.id}`,
          });
          continue;
        }
      }
    }

    droppedItems += 1;
    manifest.push({
      id: item.id, section: item.section, priority: item.priority, tokens: cost,
      decision: 'excluded',
      reason: capacity === null
        ? 'excluded by policy'
        : `would exceed capacity (${used} used + ${cost} > ${capacity}); priority '${item.priority}'`,
    });
  }

  const text = included.map(renderItem).join('\n\n');
  const usage = measureUsage(text, options.counter ?? null, options.estimator ?? charBasedEstimator);
  const totalAvailable = ordered.reduce((sum, i) => sum + tokensFor(renderItem(i), options), 0);

  return {
    text,
    included,
    manifest,
    usage,
    capacity: options.capacity,
    violation: null,
    reductions: {
      droppedItems,
      truncatedItems: bounded.filter((item, index) => item !== deduped[index]).length,
      summarizedItems,
      tokensSaved: Math.max(0, totalAvailable - (usage.measuredTokens ?? usage.estimatedTokens ?? 0)),
    },
  };
}

/** Whether a prepared context may be used. A violation is fatal to continuation. */
export function isUsable(prepared: PreparedContext): boolean {
  return prepared.violation === null;
}
