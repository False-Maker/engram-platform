import type {
  ArtifactKind,
  ArtifactScope,
  ExecutionFileChangeKind,
  ExecutionResultStatus,
  ExecutionUsage,
  JsonObject,
  Timestamp
} from "@engram/shared-types";

export type OpencodeMessagePartInput =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "file";
      artifactId?: string;
      url?: string;
      mime?: string;
      filename?: string;
    };

export type OpencodePromptRequest = {
  sessionId?: string;
  directory?: string;
  system?: string;
  messageId?: string;
  noReply?: boolean;
  parts: OpencodeMessagePartInput[];
  context?: {
    taskId: string;
    runId: string;
    sessionId: string;
    threadId?: string;
    workspaceId?: string;
    title?: string;
    objective?: string;
    instruction: string;
    metadata?: JsonObject;
  };
};

export type OpencodePermission = {
  id: string;
  title: string;
  sessionId: string;
  metadata: JsonObject;
};

export type OpencodeTodo = {
  id: string;
  content: string;
  status: string;
  priority: string;
};

export type OpencodeFileDiff = {
  file: string;
  kind?: ExecutionFileChangeKind;
  additions?: number;
  deletions?: number;
};

export type OpencodeRuntimeArtifact = {
  id?: string;
  kind: ArtifactKind;
  scope?: ArtifactScope;
  label: string;
  description?: string;
  mimeType?: string;
  path?: string;
  uri?: string;
  content?: string;
  metadata?: JsonObject;
};

export type OpencodeEvent =
  | {
      type: "message.delta";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        messageID: string;
        partID: string;
        field: string;
        delta: string;
      };
    }
  | {
      type: "session.status";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        status: {
          type: string;
          message?: string;
        };
      };
    }
  | {
      type: "message.reasoning";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        text: string;
      };
    }
  | {
      type: "tool.updated";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        callID: string;
        tool: string;
        status: string;
        title?: string;
        output?: string;
        error?: string;
      };
    }
  | {
      type: "step.started";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        snapshot?: string;
      };
    }
  | {
      type: "step.finished";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        reason: string;
        snapshot?: string;
      };
    }
  | {
      type: "patch.generated";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        files: string[];
        hash: string;
      };
    }
  | {
      type: "retry.updated";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        attempt: number;
        message: string;
      };
    }
  | {
      type: "compaction.performed";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
      };
    }
  | {
      type: "todo.updated";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        todos: OpencodeTodo[];
      };
    }
  | {
      type: "permission.updated";
      timestamp: Timestamp;
      properties: OpencodePermission;
    }
  | {
      type: "command.executed";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        name: string;
        arguments: string;
      };
    }
  | {
      type: "file.edited";
      timestamp: Timestamp;
      properties: {
        file: string;
      };
    }
  | {
      type: "session.diff";
      timestamp: Timestamp;
      properties: {
        sessionID: string;
        diff: OpencodeFileDiff[];
      };
    };

export type OpencodeRuntimeResult = {
  sessionId: string;
  status?: ExecutionResultStatus;
  summary?: string;
  assistantText?: string;
  events: OpencodeEvent[];
  diff?: OpencodeFileDiff[];
  artifacts?: OpencodeRuntimeArtifact[];
  usage?: ExecutionUsage;
  exitCode?: number;
  aggregatedOutput?: string;
  completedAt: Timestamp;
  metadata?: JsonObject;
};

export type OpencodePromptHooks = {
  onSessionReady?(sessionId: string): void;
  onEvent?(event: OpencodeEvent): Promise<void> | void;
};

export interface OpencodeTransport {
  prompt(request: OpencodePromptRequest, hooks?: OpencodePromptHooks): Promise<OpencodeRuntimeResult>;
  cancelSession?(sessionId: string, directory: string): Promise<void>;
}
