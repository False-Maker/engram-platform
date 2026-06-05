import type { HumanApprovalMode, JsonObject, Timestamp } from "./common.js";
import type { MemoryScope } from "./memory.js";

export type SessionSource = "gateway" | "api" | "system" | "subagent";

export type SessionContext = {
  id: string;
  threadId: string;
  workspaceId?: string;
  userId?: string;
  channelId?: string;
  channelType?: string;
  source: SessionSource;
  rootDir?: string;
  cwd?: string;
  activeTaskId?: string;
  memoryScopeOrder: MemoryScope[];
  approvalMode: HumanApprovalMode;
  metadata?: JsonObject;
  createdAt: Timestamp;
  updatedAt: Timestamp;
};
