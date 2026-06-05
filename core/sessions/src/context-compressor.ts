export type CompressibleMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tokenEstimate?: number;
};

export type CompressionResult = {
  messages: CompressibleMessage[];
  compressedCount: number;
  summaryInserted: boolean;
  previousSummary?: string;
};

export type CompressionConfig = {
  maxContextTokens: number;
  thresholdPercent: number;
  protectFirstN: number;
  protectLastTokenBudget: number;
  summaryRatio: number;
  minSummaryTokens: number;
  maxSummaryTokens: number;
};

const DEFAULT_CONFIG: CompressionConfig = {
  maxContextTokens: 128_000,
  thresholdPercent: 0.50,
  protectFirstN: 3,
  protectLastTokenBudget: 20_000,
  summaryRatio: 0.20,
  minSummaryTokens: 2_000,
  maxSummaryTokens: 12_000,
};

const CHARS_PER_TOKEN = 4;
const SUMMARY_PREFIX =
  "[CONTEXT COMPACTION] Earlier turns were compacted. " +
  "The summary below describes completed work. " +
  "Use it and the current state to continue. Avoid repeating work:";

function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function shouldCompress(
  messages: CompressibleMessage[],
  config?: Partial<CompressionConfig>
): boolean {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const totalTokens = messages.reduce(
    (sum, m) => sum + (m.tokenEstimate ?? estimateTokens(m.content)),
    0
  );
  return totalTokens > cfg.maxContextTokens * cfg.thresholdPercent;
}

export function compressContext(
  messages: CompressibleMessage[],
  summaryText: string,
  config?: Partial<CompressionConfig>
): CompressionResult {
  const cfg = { ...DEFAULT_CONFIG, ...config };

  const head = messages.slice(0, cfg.protectFirstN);

  let tailStart = messages.length;
  let tailTokens = 0;
  for (let i = messages.length - 1; i >= cfg.protectFirstN; i--) {
    const message = messages[i];
    if (!message) continue;
    const tokens = message.tokenEstimate ?? estimateTokens(message.content);
    if (tailTokens + tokens > cfg.protectLastTokenBudget) break;
    tailTokens += tokens;
    tailStart = i;
  }
  const tail = messages.slice(tailStart);

  const compressedCount = tailStart - cfg.protectFirstN;

  const summaryMessage: CompressibleMessage = {
    role: "assistant",
    content: `${SUMMARY_PREFIX}\n\n${summaryText}`,
    tokenEstimate: estimateTokens(summaryText) + estimateTokens(SUMMARY_PREFIX)
  };

  return {
    messages: [...head, summaryMessage, ...tail],
    compressedCount,
    summaryInserted: true,
    previousSummary: summaryText
  };
}
