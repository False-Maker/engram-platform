import type { JsonObject, SessionContext, TaskRequest, Timestamp } from "@engram/shared-types";

export type InboundChannelMessage = {
  platform: string;
  userId: string;
  channelId: string;
  content: string;
  timestamp: Timestamp;
  metadata?: JsonObject;
};

export type ChannelAdapter = {
  toTaskRequest(msg: InboundChannelMessage, session: SessionContext, nextId: (prefix: string) => string): TaskRequest;
};

export function createHermesChannelAdapter(): ChannelAdapter {
  return {
    toTaskRequest(msg, session, nextId) {
      const now = new Date().toISOString();
      const request: TaskRequest = {
        id: nextId("task"),
        sessionId: session.id,
        threadId: session.threadId,
        taskTypeHint: "conversation",
        priority: "normal",
        instruction: msg.content,
        requester: {
          source: "user",
          userId: msg.userId,
          channelId: msg.channelId
        },
        inputArtifactIds: [],
        metadata: {
          platform: msg.platform,
          ...(msg.metadata ?? {})
        },
        createdAt: now
      };
      if (session.workspaceId) {
        request.workspace = { workspaceId: session.workspaceId };
      }
      return request;
    }
  };
}
