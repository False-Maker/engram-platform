import type { ExecutionEvent } from "@engram/shared-types";

import type { OpencodeEvent } from "./types.js";

export function mapOpencodeEvent(event: OpencodeEvent): ExecutionEvent {
  switch (event.type) {
    case "message.delta":
      return {
        type: "stdout",
        message: event.properties.delta,
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID,
          messageId: event.properties.messageID,
          partId: event.properties.partID,
          field: event.properties.field
        }
      };
    case "session.status":
      return {
        type: "status",
        message: event.properties.status.message ?? event.properties.status.type,
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID,
          status: event.properties.status.type
        }
      };
    case "message.reasoning":
      return {
        type: "reasoning",
        message: event.properties.text,
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID
        }
      };
    case "tool.updated":
      return {
        type: "tool",
        message: `${event.properties.tool} (${event.properties.status})`,
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID,
          callId: event.properties.callID,
          tool: event.properties.tool,
          status: event.properties.status,
          ...(event.properties.title ? { title: event.properties.title } : {}),
          ...(event.properties.output ? { output: event.properties.output } : {}),
          ...(event.properties.error ? { error: event.properties.error } : {})
        }
      };
    case "step.started":
      return {
        type: "status",
        message: "step started",
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID,
          ...(event.properties.snapshot ? { snapshot: event.properties.snapshot } : {})
        }
      };
    case "step.finished":
      return {
        type: "status",
        message: `step finished (${event.properties.reason})`,
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID,
          reason: event.properties.reason,
          ...(event.properties.snapshot ? { snapshot: event.properties.snapshot } : {})
        }
      };
    case "patch.generated":
      return {
        type: "diff",
        message: `patch.generated (${event.properties.files.length})`,
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID,
          files: event.properties.files,
          hash: event.properties.hash
        }
      };
    case "retry.updated":
      return {
        type: "status",
        message: event.properties.message,
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID,
          attempt: event.properties.attempt
        }
      };
    case "compaction.performed":
      return {
        type: "status",
        message: "session compaction performed",
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID
        }
      };
    case "todo.updated":
      return {
        type: "todo",
        message: `todo.updated (${event.properties.todos.length})`,
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID,
          count: event.properties.todos.length
        }
      };
    case "permission.updated":
      return {
        type: "approval",
        message: event.properties.title,
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionId,
          permissionId: event.properties.id
        }
      };
    case "command.executed":
      return {
        type: "tool",
        message: `${event.properties.name} ${event.properties.arguments}`.trim(),
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID,
          command: event.properties.name
        }
      };
    case "file.edited":
      return {
        type: "diff",
        message: event.properties.file,
        timestamp: event.timestamp,
        data: {
          file: event.properties.file
        }
      };
    case "session.diff":
      return {
        type: "diff",
        message: `session.diff (${event.properties.diff.length})`,
        timestamp: event.timestamp,
        data: {
          sessionId: event.properties.sessionID,
          files: event.properties.diff.map((diff) => diff.file)
        }
      };
  }
}
