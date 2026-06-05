import type { JsonObject, SubagentPurpose, SubagentRun, SubagentRunStatus, Timestamp } from "@engram/shared-types";

export function createSubagentRun(input: {
  id: string;
  parentTaskId: string;
  purpose: SubagentPurpose;
  ownerLayer: SubagentRun["ownerLayer"];
  sessionId: string;
  threadId?: string;
  workspaceId?: string;
  executionTarget?: SubagentRun["executionTarget"];
  depth: number;
  metadata?: JsonObject;
  now: Timestamp;
}): SubagentRun {
  const run: SubagentRun = {
    id: input.id,
    parentTaskId: input.parentTaskId,
    ownerLayer: input.ownerLayer,
    purpose: input.purpose,
    sessionId: input.sessionId,
    status: "pending",
    depth: input.depth,
    createdAt: input.now,
    updatedAt: input.now
  };
  if (input.threadId) {
    run.threadId = input.threadId;
  }
  if (input.workspaceId) {
    run.workspaceId = input.workspaceId;
  }
  if (input.executionTarget) {
    run.executionTarget = input.executionTarget;
  }
  if (input.metadata) {
    run.metadata = input.metadata;
  }
  return run;
}

export function transitionSubagentRun(
  run: SubagentRun,
  status: SubagentRunStatus,
  now: Timestamp,
  metadata?: JsonObject
): SubagentRun {
  const next: SubagentRun = {
    ...run,
    status,
    updatedAt: now
  };
  if (metadata) {
    next.metadata = metadata;
  }
  return next;
}
