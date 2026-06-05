export type LoopDetectionConfig = {
  warnThreshold: number;
  hardLimit: number;
};

export type LoopDetectionDecision = {
  repeatedCount: number;
  shouldWarn: boolean;
  shouldStop: boolean;
};

const DEFAULT_LOOP_CONFIG: LoopDetectionConfig = {
  warnThreshold: 3,
  hardLimit: 5
};

export function detectLoopPattern(
  recentEntries: readonly string[],
  config?: Partial<LoopDetectionConfig>
): LoopDetectionDecision {
  const cfg = { ...DEFAULT_LOOP_CONFIG, ...config };
  const counts = new Map<string, number>();
  for (const entry of recentEntries) {
    counts.set(entry, (counts.get(entry) ?? 0) + 1);
  }
  const repeatedCount = Math.max(0, ...counts.values());
  return {
    repeatedCount,
    shouldWarn: repeatedCount >= cfg.warnThreshold,
    shouldStop: repeatedCount >= cfg.hardLimit
  };
}
