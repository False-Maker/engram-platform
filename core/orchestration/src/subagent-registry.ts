import type { SubagentRun, SubagentRunStatus } from "@engram/shared-types";

export interface SubagentRegistry {
  register(run: SubagentRun): void;
  get(id: string): SubagentRun | undefined;
  list(parentTaskId?: string): readonly SubagentRun[];
  updateStatus(id: string, status: SubagentRunStatus): SubagentRun | undefined;
}

export function createSubagentRegistry(): SubagentRegistry {
  const runs = new Map<string, SubagentRun>();
  return {
    register(run) {
      runs.set(run.id, run);
    },
    get(id) {
      return runs.get(id);
    },
    list(parentTaskId) {
      const items = [...runs.values()];
      return parentTaskId ? items.filter((run) => run.parentTaskId === parentTaskId) : items;
    },
    updateStatus(id, status) {
      const existing = runs.get(id);
      if (!existing) {
        return undefined;
      }
      const next = { ...existing, status };
      runs.set(id, next);
      return next;
    }
  };
}
