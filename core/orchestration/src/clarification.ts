export type ClarificationRequest = {
  question: string;
  context?: string;
  options?: string[];
};

export function formatClarificationRequest(input: ClarificationRequest): string {
  const lines: string[] = [];
  if (input.context) {
    lines.push(input.context, "");
  }
  lines.push(input.question);
  if (input.options?.length) {
    lines.push("", ...input.options.map((option, index) => `${index + 1}. ${option}`));
  }
  return lines.join("\n");
}
