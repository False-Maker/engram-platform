export type SummarizationInput = {
  title?: string;
  messages: string[];
  maxChars?: number;
};

export type SummarizationResult = {
  summary: string;
  truncated: boolean;
};

export function summarizeMessages(input: SummarizationInput): SummarizationResult {
  const header = input.title ? `${input.title}\n\n` : "";
  const joined = `${header}${input.messages.join("\n")}`.trim();
  const maxChars = input.maxChars ?? 1200;
  if (joined.length <= maxChars) {
    return { summary: joined, truncated: false };
  }
  return {
    summary: `${joined.slice(0, maxChars).trimEnd()}...`,
    truncated: true
  };
}
