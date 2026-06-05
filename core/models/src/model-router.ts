import type { ModelMetadata } from "./model-metadata.js";

export type ModelRouteDecision = {
  model: ModelMetadata;
  reason: "cheap_route" | "primary" | "fallback";
};

export type ModelRoutingConfig = {
  enabled: boolean;
  primaryModelId: string;
  cheapModelId?: string;
  complexityKeywords?: string[];
  maxCheapMessageLength?: number;
};

const DEFAULT_COMPLEX_KEYWORDS = new Set([
  "debug", "implement", "refactor", "patch", "traceback", "error",
  "analyze", "architecture", "design", "optimize", "review",
  "terminal", "shell", "test", "plan", "delegate", "docker"
]);

export function chooseModelRoute(
  userMessage: string,
  config: ModelRoutingConfig,
  getModel: (id: string) => ModelMetadata | undefined
): ModelRouteDecision | undefined {
  if (!config.enabled || !config.cheapModelId) return undefined;

  const cheap = getModel(config.cheapModelId);
  const primary = getModel(config.primaryModelId);
  if (!cheap || !primary) return undefined;

  const text = userMessage.trim().toLowerCase();
  const maxLen = config.maxCheapMessageLength ?? 500;

  if (text.length > maxLen) return { model: primary, reason: "primary" };
  if (text.includes("```")) return { model: primary, reason: "primary" };
  if (/https?:\/\//.test(text)) return { model: primary, reason: "primary" };

  const keywords = config.complexityKeywords
    ? new Set(config.complexityKeywords)
    : DEFAULT_COMPLEX_KEYWORDS;

  const words = text.split(/\s+/);
  for (const w of words) {
    if (keywords.has(w)) return { model: primary, reason: "primary" };
  }

  return { model: cheap, reason: "cheap_route" };
}
