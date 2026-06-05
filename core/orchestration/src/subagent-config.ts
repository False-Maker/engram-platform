import type { SubagentPurpose } from "@engram/shared-types";

/**
 * Declarative configuration for a subagent type.
 * Derived from DeerFlow's SubagentConfig pattern.
 */
export type SubagentConfig = {
  /** Unique name, matches SubagentPurpose */
  name: SubagentPurpose;
  /** Human-readable description for prompt injection */
  description: string;
  /** System prompt prefix injected before task */
  systemPrompt: string;
  /** Tool names the subagent may use. undefined = inherit all from parent */
  toolAllowlist?: readonly string[];
  /** Tool names explicitly blocked, applied after allowlist */
  toolDenylist?: readonly string[];
  /** LLM model. "inherit" = use parent's model */
  model: string;
  /** Maximum conversation turns before forced termination */
  maxTurns: number;
  /** Execution timeout in milliseconds */
  timeoutMs: number;
};

export type SubagentConfigOverride = Partial<
  Pick<SubagentConfig, "toolAllowlist" | "toolDenylist" | "model" | "maxTurns" | "timeoutMs">
>;

/** Built-in subagent configurations. */
const BUILTIN_CONFIGS: Record<SubagentPurpose, SubagentConfig> = {
  analysis: {
    name: "analysis",
    description: "Performs deep analysis of code, data, or documents without making changes.",
    systemPrompt:
      "You are an analysis subagent. Examine the provided context thoroughly and return a structured analysis. Do not modify files or execute code unless explicitly instructed.",
    toolDenylist: ["bash", "edit", "write"],
    model: "inherit",
    maxTurns: 30,
    timeoutMs: 300_000,
  },
  coding: {
    name: "coding",
    description: "Executes coding tasks: edits files, runs commands, and validates changes.",
    systemPrompt:
      "You are a coding subagent. Implement the requested changes precisely. Follow existing code style. Run tests after making changes.",
    model: "inherit",
    maxTurns: 50,
    timeoutMs: 900_000,
  },
  research: {
    name: "research",
    description: "Researches a topic and returns a synthesized summary.",
    systemPrompt:
      "You are a research subagent. Gather relevant information and return a concise, cited summary. Do not modify files.",
    toolDenylist: ["bash", "edit", "write"],
    model: "inherit",
    maxTurns: 20,
    timeoutMs: 180_000,
  },
  memory_job: {
    name: "memory_job",
    description: "Performs memory maintenance: writes, syncs, or prunes memory records.",
    systemPrompt:
      "You are a memory maintenance subagent. Perform the requested memory operation accurately. Do not execute code or modify source files.",
    toolAllowlist: ["memory_write", "memory_search", "memory_delete"],
    model: "inherit",
    maxTurns: 10,
    timeoutMs: 60_000,
  },
};

export interface SubagentConfigRegistry {
  get(purpose: SubagentPurpose): SubagentConfig | undefined;
  list(): readonly SubagentConfig[];
  register(config: SubagentConfig): void;
  withOverride(purpose: SubagentPurpose, override: SubagentConfigOverride): SubagentConfig | undefined;
}

export function createSubagentConfigRegistry(
  extra?: readonly SubagentConfig[]
): SubagentConfigRegistry {
  const store = new Map<SubagentPurpose, SubagentConfig>(
    Object.values(BUILTIN_CONFIGS).map((c) => [c.name, c])
  );

  for (const config of extra ?? []) {
    store.set(config.name, config);
  }

  return {
    get(purpose) {
      return store.get(purpose);
    },
    list() {
      return [...store.values()];
    },
    register(config) {
      store.set(config.name, config);
    },
    withOverride(purpose, override) {
      const base = store.get(purpose);
      if (!base) return undefined;
      const merged: SubagentConfig = { ...base };
      if (override.model !== undefined) merged.model = override.model;
      if (override.maxTurns !== undefined) merged.maxTurns = override.maxTurns;
      if (override.timeoutMs !== undefined) merged.timeoutMs = override.timeoutMs;
      if (override.toolAllowlist !== undefined) merged.toolAllowlist = override.toolAllowlist;
      if (override.toolDenylist !== undefined) merged.toolDenylist = override.toolDenylist;
      return merged;
    },
  };
}

/** Default registry with all built-in subagent configs. */
export const defaultSubagentConfigRegistry: SubagentConfigRegistry =
  createSubagentConfigRegistry();
