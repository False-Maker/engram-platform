export type ApprovalDecision = "allow" | "deny" | "ask";

export type ApprovalContext = {
  toolName: string;
  command?: string;
  workingDirectory?: string;
  isDestructive?: boolean;
};

export type ApprovalRule = {
  pattern: string | RegExp;
  decision: ApprovalDecision;
  reason: string;
};

const DANGEROUS_PATTERNS: ApprovalRule[] = [
  { pattern: /\brm\s+(-rf?|--recursive)/, decision: "ask", reason: "recursive delete" },
  { pattern: /\bgit\s+push\s+--force/, decision: "ask", reason: "force push" },
  { pattern: /\bgit\s+reset\s+--hard/, decision: "ask", reason: "hard reset" },
  { pattern: /\bdrop\s+(table|database)/i, decision: "deny", reason: "drop database object" },
  { pattern: /\bsudo\b/, decision: "ask", reason: "elevated privileges" },
  { pattern: /\bcurl\b.*\|.*\bsh\b/, decision: "deny", reason: "pipe to shell" },
];

export function evaluateApproval(
  context: ApprovalContext,
  extraRules?: ApprovalRule[]
): { decision: ApprovalDecision; matchedRule?: ApprovalRule } {
  const allRules = [...(extraRules ?? []), ...DANGEROUS_PATTERNS];
  const text = context.command ?? context.toolName;

  for (const rule of allRules) {
    const regex = typeof rule.pattern === "string" ? new RegExp(rule.pattern) : rule.pattern;
    if (regex.test(text)) {
      return { decision: rule.decision, matchedRule: rule };
    }
  }

  return { decision: "allow" };
}
