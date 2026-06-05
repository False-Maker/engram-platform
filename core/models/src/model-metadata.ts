import type { JsonObject } from "@engram/shared-types";

export type ModelProvider = "openai" | "anthropic" | "openrouter" | "deepseek" | "google" | string;

export type ModelCapability = "tool_use" | "vision" | "streaming" | "reasoning" | "long_context";

export type ModelMetadata = {
  id: string;
  provider: ModelProvider;
  displayName: string;
  contextLength: number;
  maxOutputTokens?: number;
  capabilities: ModelCapability[];
  costPer1kInput?: number;
  costPer1kOutput?: number;
  metadata?: JsonObject;
};

export interface ModelRegistry {
  get(id: string): ModelMetadata | undefined;
  getByProvider(provider: ModelProvider): readonly ModelMetadata[];
  register(model: ModelMetadata): void;
  listAll(): readonly ModelMetadata[];
}

export function createModelRegistry(): ModelRegistry {
  const models = new Map<string, ModelMetadata>();

  return {
    get(id) { return models.get(id); },
    getByProvider(provider) {
      return [...models.values()].filter(m => m.provider === provider);
    },
    register(model) { models.set(model.id, model); },
    listAll() { return [...models.values()]; }
  };
}
