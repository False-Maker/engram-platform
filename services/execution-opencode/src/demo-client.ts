import type {
  EnsureOpencodeSessionInput,
  OpencodeRuntimeClient,
  OpencodeRuntimeSession,
  PromptOpencodeSessionInput,
  PromptOpencodeSessionOutput
} from "./types.js";

export class DemoOpencodeRuntimeClient implements OpencodeRuntimeClient {
  async ensureSession(input: EnsureOpencodeSessionInput): Promise<OpencodeRuntimeSession> {
    const session: OpencodeRuntimeSession = {
      id: input.sessionId ?? "demo-opencode-session",
      directory: input.directory
    };

    if (input.title) {
      session.title = input.title;
    }

    return session;
  }

  async prompt(
    input: PromptOpencodeSessionInput,
    _hooks?: import("./types.js").PromptOpencodeSessionHooks
  ): Promise<PromptOpencodeSessionOutput> {
    const timestamp = new Date().toISOString();
    const textPart = input.parts.find((part) => part.type === "text");
    const fileCount = input.parts.filter((part) => part.type === "file").length;

    return {
      sessionId: input.sessionId,
      assistantText: `Service transport handled prompt: ${(textPart?.text ?? "").slice(0, 120)}`,
      events: [
        {
          type: "session.status",
          timestamp,
          properties: {
            sessionID: input.sessionId,
            status: {
              type: "busy",
              message: "Service transport demo execution started"
            }
          }
        },
        {
          type: "todo.updated",
          timestamp,
          properties: {
            sessionID: input.sessionId,
            todos: [
              {
                id: "todo_demo",
                content: "Handle prompt via service transport",
                status: "completed",
                priority: "high"
              }
            ]
          }
        },
        {
          type: "session.diff",
          timestamp,
          properties: {
            sessionID: input.sessionId,
            diff: fileCount > 0 ? [{ file: "demo-artifact.txt" }] : []
          }
        }
      ],
      diff: fileCount > 0 ? [{ file: "demo-artifact.txt" }] : [],
      completedAt: timestamp
    };
  }
}
