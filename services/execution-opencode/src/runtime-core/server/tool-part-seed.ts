import { MessageV2 } from "../session/message-v2.js";
import { MessageID, PartID, SessionID } from "../session/schema.js";

export type ToolPartSeed = Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">;

export function createPendingToolPartSeed(input: {
  callID: string;
  tool: string;
  toolInput: Record<string, unknown>;
  raw: string;
  metadata?: Record<string, unknown>;
}): ToolPartSeed {
  return {
    type: "tool",
    callID: input.callID,
    tool: input.tool,
    ...(input.metadata ? { metadata: input.metadata } : {}),
    state: {
      status: "pending",
      input: input.toolInput,
      raw: input.raw
    }
  };
}

export function attachToolPartIdentity(
  seed: ToolPartSeed,
  input: {
    sessionID: SessionID;
    messageID: MessageID;
    id?: PartID;
  }
): MessageV2.ToolPart {
  return {
    id: input.id ?? PartID.ascending(),
    sessionID: input.sessionID,
    messageID: input.messageID,
    ...seed
  };
}

export function createRunningToolPartSeed(input: {
  callID: string;
  tool: string;
  toolInput: Record<string, unknown>;
  startedAt: number;
  title?: string;
  metadata?: Record<string, unknown>;
}): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return {
    type: "tool",
    callID: input.callID,
    tool: input.tool,
    state: {
      status: "running",
      input: input.toolInput,
      ...(input.title ? { title: input.title } : {}),
      ...(input.metadata ? { metadata: input.metadata } : {}),
      time: {
        start: input.startedAt
      }
    }
  };
}

export function createCompletedToolPartSeed(input: {
  callID: string;
  tool: string;
  toolInput: Record<string, unknown>;
  output: string;
  title: string;
  metadata: Record<string, unknown>;
  startedAt: number;
  completedAt: number;
  attachments?: MessageV2.FilePart[];
}): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return {
    type: "tool",
    callID: input.callID,
    tool: input.tool,
    state: {
      status: "completed",
      input: input.toolInput,
      output: input.output,
      title: input.title,
      metadata: input.metadata,
      ...(input.attachments ? { attachments: input.attachments } : {}),
      time: {
        start: input.startedAt,
        end: input.completedAt
      }
    }
  };
}

export function createErroredToolPartSeed(input: {
  callID: string;
  tool: string;
  toolInput: Record<string, unknown>;
  error: string;
  startedAt: number;
  completedAt: number;
  metadata?: Record<string, unknown>;
}): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return {
    type: "tool",
    callID: input.callID,
    tool: input.tool,
    state: {
      status: "error",
      input: input.toolInput,
      error: input.error,
      ...(input.metadata ? { metadata: input.metadata } : {}),
      time: {
        start: input.startedAt,
        end: input.completedAt
      }
    }
  };
}

export function withToolPartSeedMetadata(
  seed: ToolPartSeed,
  metadata: Record<string, unknown>
): ToolPartSeed {
  if (seed.state.status === "pending") {
    return seed;
  }

  return {
    ...seed,
    state: {
      ...seed.state,
      metadata: {
        ...(seed.state.metadata ?? {}),
        ...metadata
      }
    }
  };
}
