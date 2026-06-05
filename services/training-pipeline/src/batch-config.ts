export type BatchRunConfig = {
  concurrency: number;
  model: string;
  provider?: string;
  outputDir: string;
  maxTokenBudget?: number;
  saveFailedTrajectories: boolean;
};

export function loadBatchConfig(): BatchRunConfig {
  const config: BatchRunConfig = {
    concurrency: Number(process.env.ENGRAM_BATCH_CONCURRENCY ?? "4"),
    model: process.env.ENGRAM_BATCH_MODEL ?? "anthropic/claude-sonnet-4-20250514",
    outputDir: process.env.ENGRAM_BATCH_OUTPUT_DIR ?? "./trajectories",
    saveFailedTrajectories: process.env.ENGRAM_BATCH_SAVE_FAILED !== "false"
  };
  if (process.env.ENGRAM_BATCH_PROVIDER) {
    config.provider = process.env.ENGRAM_BATCH_PROVIDER;
  }
  if (process.env.ENGRAM_BATCH_MAX_TOKENS) {
    config.maxTokenBudget = Number(process.env.ENGRAM_BATCH_MAX_TOKENS);
  }
  return config;
}
