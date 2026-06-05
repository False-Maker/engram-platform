import type { JsonObject, Timestamp } from "./common.js";

export type TrajectoryTurnRole = "system" | "user" | "assistant" | "tool";

export type TrajectoryTurn = {
  role: TrajectoryTurnRole;
  content: string;
  toolCallId?: string;
  toolName?: string;
  metadata?: JsonObject;
};

export type TrajectoryRecord = {
  id: string;
  taskId: string;
  sessionId: string;
  workspaceId?: string;
  model: string;
  provider?: string;
  conversations: TrajectoryTurn[];
  completed: boolean;
  tokenCount?: number;
  costEstimate?: number;
  metadata?: JsonObject;
  createdAt: Timestamp;
};
