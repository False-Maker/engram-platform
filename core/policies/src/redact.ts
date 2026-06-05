export type RedactPattern = {
  name: string;
  pattern: RegExp;
  replacement: string;
};

const DEFAULT_PATTERNS: RedactPattern[] = [
  { name: "api_key", pattern: /(?:api[_-]?key|token|secret)["']?\s*[:=]\s*["']?([A-Za-z0-9_\-]{20,})/gi, replacement: "[REDACTED_API_KEY]" },
  { name: "email", pattern: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, replacement: "[REDACTED_EMAIL]" },
  { name: "ip_address", pattern: /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, replacement: "[REDACTED_IP]" },
  { name: "password", pattern: /(?:password|passwd|pwd)["']?\s*[:=]\s*["']?([^\s"']+)/gi, replacement: "[REDACTED_PASSWORD]" },
];

export function redactSensitive(
  text: string,
  extraPatterns?: RedactPattern[]
): { redacted: string; redactedCount: number } {
  let result = text;
  let count = 0;
  const allPatterns = [...(extraPatterns ?? []), ...DEFAULT_PATTERNS];

  for (const p of allPatterns) {
    const before = result;
    result = result.replace(p.pattern, p.replacement);
    if (result !== before) count++;
  }

  return { redacted: result, redactedCount: count };
}
