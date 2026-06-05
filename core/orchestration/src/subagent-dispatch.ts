import type { JsonObject, SubagentPurpose, SubagentRun } from "@engram/shared-types";
import { createSubagentRun } from "./subagent-lifecycle.js";
import type { SubagentConfig, SubagentConfigRegistry } from "./subagent-config.js";

export type SubagentDispatchTask = {
  purpose: SubagentPurpose;
  metadata?: JsonObject;
  executionTarget?: SubagentRun["executionTarget"];
  /** Per-task config override. Merged over registry lookup if provided. */
  configOverride?: Partial<Pick<SubagentConfig, "maxTurns" | "timeoutMs" | "model">>;
};

export type SubagentDispatchMode = "serial" | "parallel";

export async function dispatchSubagentRuns(input: {
  parentTaskId: string;
  sessionId: string;
  threadId?: string;
  workspaceId?: string;
  depth: number;
  now: string;
  tasks: readonly SubagentDispatchTask[];
  nextId(prefix: string): string;
  mode?: SubagentDispatchMode;
  /** Optional config registry used to merge timeoutMs/maxTurns into run metadata. */
  configRegistry?: SubagentConfigRegistry;
}): Promise<SubagentRun[]> {
  const createRun = (task: SubagentDispatchTask) => {
    // Resolve config for this purpose and merge metadata
    const baseConfig = input.configRegistry?.get(task.purpose);
    const resolvedConfig = baseConfig && task.configOverride
      ? { ...baseConfig, ...task.configOverride }
      : baseConfig;

    const configMeta: JsonObject = {};
    if (resolvedConfig) {
      if (resolvedConfig.maxTurns !== undefined) configMeta.maxTurns = resolvedConfig.maxTurns;
      if (resolvedConfig.timeoutMs !== undefined) configMeta.timeoutMs = resolvedConfig.timeoutMs;
      if (resolvedConfig.model !== undefined) configMeta.model = resolvedConfig.model;
    }
    const mergedMetadata: JsonObject | undefined =
      Object.keys(configMeta).length > 0 || task.metadata
        ? { ...configMeta, ...task.metadata }
        : undefined;

    const params: Parameters<typeof createSubagentRun>[0] = {
      id: input.nextId("subagent"),
      parentTaskId: input.parentTaskId,
      purpose: task.purpose,
      ownerLayer: "platform",
      sessionId: input.sessionId,
      depth: input.depth,
      now: input.now
    };
    if (input.threadId) params.threadId = input.threadId;
    if (input.workspaceId) params.workspaceId = input.workspaceId;
    if (task.executionTarget) params.executionTarget = task.executionTarget;
    if (mergedMetadata) params.metadata = mergedMetadata;
    return createSubagentRun(params);
  };

  if (input.mode === "parallel") {
    return Promise.all(input.tasks.map(async (task) => createRun(task)));
  }

  return input.tasks.map((task) => createRun(task));
}
