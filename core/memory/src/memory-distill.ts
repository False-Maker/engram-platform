import type { MemoryRecord, MemoryScope } from "@engram/shared-types";

/**
 * Scopes ordered from lowest (most ephemeral) to highest (most durable).
 * Records flow upward during distillation.
 */
const SCOPE_RANK: Record<MemoryScope, number> = {
  turn_local: 0,
  task: 1,
  session: 2,
  workspace: 3,
  user: 4
};

/**
 * Target scopes that distillation can promote records into.
 */
export type DistillTargetScope = "workspace" | "user";

export type DistillInput = {
  /** Source records from lower scopes (typically turn_local / task). */
  sourceRecords: readonly MemoryRecord[];
  /** The scope to promote qualifying records into. */
  targetScope: DistillTargetScope;
};

export type DistillCandidate = {
  record: MemoryRecord;
  /** Which keyword(s) triggered promotion eligibility. */
  matchedKeywords: string[];
};

export type DistillResult = {
  /** Whether any records qualified for promotion. */
  distilled: boolean;
  /** Number of records that should be promoted. */
  promotedCount: number;
  /** The target scope that was evaluated. */
  targetScope: DistillTargetScope;
  /** The records eligible for promotion with their match metadata. */
  candidates: DistillCandidate[];
};

/**
 * Keywords that indicate a record contains durable, promotable knowledge.
 * Checked case-insensitively against `record.content` (and `record.summary`
 * when present).
 */
const PROMOTION_KEYWORDS: readonly string[] = [
  "always",
  "never",
  "important",
  "remember",
  "preference",
  "config",
  "path",
  "env",
  "rule",
  "convention",
  "standard",
  "require",
  "must",
  "forbidden"
];

/**
 * Record types that are inherently promotable regardless of keyword matches.
 */
const PROMOTABLE_TYPES = new Set<string>(["preference", "fact", "decision"]);

/**
 * Returns `true` when the source scope is strictly lower than the target scope.
 */
function isScopeLower(source: MemoryScope, target: DistillTargetScope): boolean {
  const sourceRank = SCOPE_RANK[source];
  const targetRank = SCOPE_RANK[target];
  return sourceRank < targetRank;
}

/**
 * Scans `text` for any of the promotion keywords and returns those that match.
 */
function findMatchingKeywords(text: string): string[] {
  const lower = text.toLowerCase();
  const matched: string[] = [];
  for (const keyword of PROMOTION_KEYWORDS) {
    if (lower.includes(keyword)) {
      matched.push(keyword);
    }
  }
  return matched;
}

/**
 * Evaluate a set of source records and identify which ones contain durable
 * knowledge suitable for promotion to a higher-level scope.
 *
 * Heuristics (V1 — no LLM call):
 * 1. The record's current scope must be strictly lower than `targetScope`.
 * 2. At least one of:
 *    a. The record's `content` or `summary` contains a promotion keyword.
 *    b. The record's `type` is inherently promotable (preference, fact, decision).
 *    c. The record is pinned.
 *
 * The caller is responsible for actually persisting promoted records;
 * this function only identifies candidates.
 */
export function distillMemory(input: DistillInput): DistillResult {
  const { sourceRecords, targetScope } = input;
  const candidates: DistillCandidate[] = [];

  for (const record of sourceRecords) {
    // Only promote from lower scopes.
    if (!isScopeLower(record.scope, targetScope)) {
      continue;
    }

    const textToScan = record.summary
      ? `${record.content} ${record.summary}`
      : record.content;

    const matchedKeywords = findMatchingKeywords(textToScan);

    const isPromotableType = PROMOTABLE_TYPES.has(record.type);
    const isPinned = record.pinned;
    const hasKeywordMatch = matchedKeywords.length > 0;

    if (hasKeywordMatch || isPromotableType || isPinned) {
      // For records promoted via type or pinned status without keyword matches,
      // annotate the reason so callers have audit context.
      const effectiveKeywords = [...matchedKeywords];
      if (isPromotableType && effectiveKeywords.length === 0) {
        effectiveKeywords.push(`type:${record.type}`);
      }
      if (isPinned && effectiveKeywords.length === 0) {
        effectiveKeywords.push("pinned");
      }

      candidates.push({ record, matchedKeywords: effectiveKeywords });
    }
  }

  return {
    distilled: candidates.length > 0,
    promotedCount: candidates.length,
    targetScope,
    candidates
  };
}
