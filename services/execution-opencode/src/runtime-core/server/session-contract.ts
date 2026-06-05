import z from "zod";

import { Command } from "../command/index.js";
import { HttpMethod, JSON_CONTENT_TYPE_HEADERS, jsonResponse, noContentResponse } from "./contract.js";
import { BadRequestError, ErrorResponse } from "./error.js";
import { errors } from "./error.js";
import { Permission } from "../permission/index.js";
import { PermissionID } from "../permission/schema.js";
import { ModelID, ProviderID } from "../provider/schema.js";
import { SessionCompaction } from "../session/compaction.js";
import { MessageV2 } from "../session/message-v2.js";
import { SessionPrompt } from "../session/prompt.js";
import { SessionRevert } from "../session/revert.js";
import { SessionID } from "../session/schema.js";
import { Session } from "../session/session.js";
import { SessionStatus } from "../session/status.js";
import { SessionSummary } from "../session/summary.js";
import { Todo } from "../session/todo.js";
import { Snapshot } from "../snapshot/index.js";

export namespace SessionRouteContract {
  export const Method = {
    Get: HttpMethod.enum.GET,
    Post: HttpMethod.enum.POST,
    Patch: HttpMethod.enum.PATCH,
    Delete: HttpMethod.enum.DELETE
  } as const;

  export const Path = {
    List: "/",
    Status: "/status",
    Get: "/:sessionID",
    Children: "/:sessionID/children",
    Todo: "/:sessionID/todo",
    Create: "/",
    Delete: "/:sessionID",
    Update: "/:sessionID",
    Initialize: "/:sessionID/init",
    Fork: "/:sessionID/fork",
    Abort: "/:sessionID/abort",
    Share: "/:sessionID/share",
    Diff: "/:sessionID/diff",
    Unshare: "/:sessionID/share",
    Summarize: "/:sessionID/summarize",
    Messages: "/:sessionID/message",
    Message: "/:sessionID/message/:messageID",
    RuntimeToolState: "/:sessionID/runtime/tool/:callID",
    DeleteMessage: "/:sessionID/message/:messageID",
    DeletePart: "/:sessionID/message/:messageID/part/:partID",
    UpdatePart: "/:sessionID/message/:messageID/part/:partID",
    Prompt: "/:sessionID/message",
    PromptAsync: "/:sessionID/prompt_async",
    Command: "/:sessionID/command",
    Shell: "/:sessionID/shell",
    Revert: "/:sessionID/revert",
    Unrevert: "/:sessionID/unrevert",
    PermissionRespond: "/:sessionID/permissions/:permissionID"
  } as const;

  export const Tags = {
    Session: ["Session"] as const
  };

  export const buildMessagePageHeaders = MessageV2.pageHeaders;
  export const shouldListAllMessages = MessageV2.shouldListAll;
  export const findLastUserMessage = MessageV2.findLastUser;
  export const findLastUserAgent = MessageV2.lastUserAgent;
  export const MessagePageHeaderNames = MessageV2.PageHeaderNames;
  export const MessagePageExposeHeaders = MessageV2.PAGE_HEADER_EXPOSE_VALUE;
  export const MessagePageLinkRelation = MessageV2.PAGE_LINK_RELATION;
  export const JsonContentTypeHeaders = JSON_CONTENT_TYPE_HEADERS;
  export const PromptAccepted = {
    status: 204,
    description: "Prompt accepted"
  } as const;

  export function resolveSummarizeAgent(messages: MessageV2.WithParts[], fallback: string) {
    return findLastUserAgent(messages) ?? fallback;
  }

  export const ListQuery = Session.ListInput.omit({
    workspaceID: true
  }).extend({
    directory: Session.ListInput.shape.directory.meta({ description: "Filter sessions by project directory" }),
    roots: z.coerce.boolean().optional().meta({ description: "Only return root sessions (no parentID)" }),
    start: z.coerce
      .number()
      .optional()
      .meta({ description: "Filter sessions updated on or after this timestamp (milliseconds since epoch)" }),
    search: Session.ListInput.shape.search.meta({ description: "Filter sessions by title (case-insensitive)" }),
    limit: z.coerce.number().optional().meta({ description: "Maximum number of sessions to return" })
  });
  export type ListQuery = z.infer<typeof ListQuery>;

  export const StatusResponse = z.record(z.string(), SessionStatus.Info);
  export type StatusResponse = z.infer<typeof StatusResponse>;

  export const SessionParams = z.object({
    sessionID: Session.GetInput
  });
  export type SessionParams = z.infer<typeof SessionParams>;

  export const ChildrenParams = SessionParams;
  export type ChildrenParams = z.infer<typeof ChildrenParams>;

  export const TodoParams = SessionParams;
  export type TodoParams = z.infer<typeof TodoParams>;

  export const DeleteSessionParams = SessionParams;
  export type DeleteSessionParams = z.infer<typeof DeleteSessionParams>;

  export const UpdateSessionParams = SessionParams;
  export type UpdateSessionParams = z.infer<typeof UpdateSessionParams>;

  export const InitializeParams = SessionParams;
  export type InitializeParams = z.infer<typeof InitializeParams>;

  export const ForkParams = SessionParams;
  export type ForkParams = z.infer<typeof ForkParams>;

  export const AbortParams = SessionParams;
  export type AbortParams = z.infer<typeof AbortParams>;

  export const ShareParams = SessionParams;
  export type ShareParams = z.infer<typeof ShareParams>;

  export const DiffParams = SessionParams;
  export type DiffParams = z.infer<typeof DiffParams>;

  export const UnshareParams = SessionParams;
  export type UnshareParams = z.infer<typeof UnshareParams>;

  export const SummarizeParams = SessionParams;
  export type SummarizeParams = z.infer<typeof SummarizeParams>;

  export const MessageListParams = SessionParams;
  export type MessageListParams = z.infer<typeof MessageListParams>;

  export const PromptParams = SessionParams;
  export type PromptParams = z.infer<typeof PromptParams>;

  export const PromptAsyncParams = SessionParams;
  export type PromptAsyncParams = z.infer<typeof PromptAsyncParams>;

  export const CommandParams = SessionParams;
  export type CommandParams = z.infer<typeof CommandParams>;

  export const ShellParams = SessionParams;
  export type ShellParams = z.infer<typeof ShellParams>;

  export const RevertParams = SessionParams;
  export type RevertParams = z.infer<typeof RevertParams>;

  export const UnrevertParams = SessionParams;
  export type UnrevertParams = z.infer<typeof UnrevertParams>;

  export const PermissionParams = z.object({
    sessionID: Session.GetInput,
    permissionID: PermissionID.zod
  });
  export type PermissionParams = z.infer<typeof PermissionParams>;

  export const MessageParams = MessageV2.GetInput;
  export type MessageParams = z.infer<typeof MessageParams>;

  export const RuntimeToolStateParams = z.object({
    sessionID: Session.GetInput,
    callID: z.string()
  });
  export type RuntimeToolStateParams = z.infer<typeof RuntimeToolStateParams>;

  export const DeleteMessageParams = MessageV2.RemoveInput;
  export type DeleteMessageParams = z.infer<typeof DeleteMessageParams>;

  export const PartParams = MessageV2.PartIdentity;
  export type PartParams = z.infer<typeof PartParams>;

  export const DeletePartParams = PartParams;
  export type DeletePartParams = z.infer<typeof DeletePartParams>;

  export const UpdatePartParams = PartParams;
  export type UpdatePartParams = z.infer<typeof UpdatePartParams>;

  export const CreateBody = Session.CreateInput;
  export type CreateBody = z.infer<typeof CreateBody>;

  export const UpdateSessionBody = Session.SetTitleInput.pick({
    title: true
  }).extend({
    time: z
      .object({
        archived: Session.SetArchivedInput.shape.time
      })
      .optional()
  });
  export type UpdateSessionBody = z.infer<typeof UpdateSessionBody>;

  export const InitializeBody = Session.InitializeInput.omit({
    sessionID: true
  });
  export type InitializeBody = z.infer<typeof InitializeBody>;

  export const ForkBody = Session.ForkInput.omit({
    sessionID: true
  });
  export type ForkBody = z.infer<typeof ForkBody>;

  export const DiffQuery = SessionSummary.DiffInput.omit({
    sessionID: true
  });
  export type DiffQuery = z.infer<typeof DiffQuery>;

  export const SummarizeBody = z.object({
    providerID: ProviderID.zod,
    modelID: ModelID.zod,
    auto: z.boolean().optional().default(false)
  });
  export type SummarizeBody = z.infer<typeof SummarizeBody>;

  export const MessageListQuery = MessageV2.ListQuery;
  export type MessageListQuery = z.infer<typeof MessageListQuery>;

  export const PartBody = MessageV2.Part;
  export type PartBody = z.infer<typeof PartBody>;

  export const UpdatePartBody = MessageV2.UpdatePartInput;
  export type UpdatePartBody = z.infer<typeof UpdatePartBody>;

  export const PromptBody = SessionPrompt.PromptInput.omit({
    sessionID: true
  });
  export type PromptBody = z.infer<typeof PromptBody>;

  export const PromptAsyncBody = PromptBody;
  export type PromptAsyncBody = z.infer<typeof PromptAsyncBody>;

  export const CommandBody = Command.ExecuteInput.omit({
    sessionID: true
  });
  export type CommandBody = z.infer<typeof CommandBody>;

  export const ShellBody = Command.ShellInput.omit({
    sessionID: true
  });
  export type ShellBody = z.infer<typeof ShellBody>;

  export const RevertBody = SessionRevert.RevertInput.omit({
    sessionID: true
  });
  export type RevertBody = z.infer<typeof RevertBody>;

  export const PermissionRespondBody = z.object({
    response: Permission.Reply
  });
  export type PermissionRespondBody = z.infer<typeof PermissionRespondBody>;

  export const CompactionCreateBody = SessionCompaction.CreateInput.omit({
    sessionID: true
  });
  export type CompactionCreateBody = z.infer<typeof CompactionCreateBody>;

  export const SessionListResponse = Session.Info.array();
  export const SessionChildrenResponse = SessionListResponse;
  export const SessionInfoResponse = Session.Info;
  export const TodoListResponse = Todo.Info.array();
  export const DiffResponse = Snapshot.FileDiff.array();
  export const BadRequestErrorResponse = BadRequestError;
  export const ErrorResponseUnion = ErrorResponse;
  export const MessageListResponse = MessageV2.WithParts.array();
  export const MessagePageHeaders = MessageV2.PageHeaders;
  export const MessageResponse = MessageV2.WithParts;
  export const PendingRuntimeToolProgressEventResponse = z.object({
    type: z.enum(["status", "log"]),
    text: z.string(),
    createdAt: z.number(),
    stage: z.enum(["starting", "running"]).optional()
  });
  export const PendingRuntimeToolEventResponse = z.object({
    kind: z.literal("runtime_event"),
    id: z.string().meta({
      description: "Opaque runtime event identifier. Prefer this over sequence when correlating repeated active-runtime polls for the same call ID."
    }),
    sequence: z.number().int().nonnegative().meta({
      description: "Monotonic ordering key within the current runtime event source. It may restart when the backing/origin changes."
    }),
    origin: z.enum(["active_execution", "runtime_record"]),
    category: z.enum(["status", "log", "error"]),
    status: z.enum(["pending", "running", "completed", "error", "aborted"]),
    terminal: z.boolean(),
    text: z.string(),
    createdAt: z.number().optional(),
    stage: z.enum(["starting", "running"]).optional()
  });
  export const PendingRuntimeToolStateViewResponse = z.object({
    scope: z.literal("session_local"),
    kind: z.enum(["tool", "shell"]),
    sessionID: SessionID.zod,
    callID: z.string(),
    tool: z.string(),
    command: z.string().optional(),
    cwd: z.string().optional(),
    shell: z.string().optional(),
    stateKind: z.enum(["active_execution", "runtime_record"]),
    backing: z.enum(["active_execution", "runtime_record", "terminal_record"]),
    resolution: z.enum(["active_execution", "pending_record", "running_record", "terminal_record"]),
    status: z.enum(["pending", "running", "completed", "error", "aborted"]),
    terminal: z.boolean(),
    output: z.string().optional(),
    error: z.string().optional(),
    events: z.array(PendingRuntimeToolEventResponse),
    progress: z
      .object({
        stage: z.enum(["starting", "running"]).optional(),
        latestEvent: PendingRuntimeToolEventResponse.optional(),
        eventCount: z.number().int().nonnegative()
      })
      .optional()
  });
  export const PendingRuntimeToolActiveStateResponse = z.object({
    scope: z.literal("session_local"),
    kind: z.literal("tool"),
    sessionID: SessionID.zod,
    callID: z.string(),
    tool: z.string(),
    startedAt: z.number(),
    output: z.string(),
    stage: z.enum(["starting", "running"]),
    updates: z.array(PendingRuntimeToolProgressEventResponse),
    stateKind: z.literal("active_execution"),
    backing: z.literal("active_execution"),
    resolution: z.literal("active_execution"),
    view: PendingRuntimeToolStateViewResponse
  });
  export const PendingRuntimeToolRecordStateResponse = z.object({
    scope: z.literal("session_local"),
    kind: z.literal("tool"),
    sessionID: SessionID.zod,
    callID: z.string(),
    tool: z.string(),
    handler: z.string(),
    source: z.enum(["metadata", "session_local_default"]),
    status: z.enum(["pending", "running", "completed", "error", "aborted"]),
    startedAt: z.number().optional(),
    completedAt: z.number().optional(),
    output: z.string().optional(),
    error: z.string().optional(),
    stateKind: z.literal("runtime_record"),
    backing: z.enum(["runtime_record", "terminal_record"]),
    resolution: z.enum(["pending_record", "running_record", "terminal_record"]),
    view: PendingRuntimeToolStateViewResponse
  });
  export const PendingRuntimeShellActiveStateResponse = z.object({
    scope: z.literal("session_local"),
    kind: z.literal("shell"),
    tool: z.literal("bash"),
    sessionID: SessionID.zod,
    callID: z.string(),
    command: z.string(),
    cwd: z.string().optional(),
    shell: z.string().optional(),
    startedAt: z.number(),
    output: z.string(),
    timedOut: z.boolean(),
    truncated: z.boolean(),
    aborted: z.boolean(),
    stateKind: z.literal("active_execution"),
    backing: z.literal("active_execution"),
    resolution: z.literal("active_execution"),
    view: PendingRuntimeToolStateViewResponse
  });
  export const PendingRuntimeShellRecordStateResponse = z.object({
    scope: z.literal("session_local"),
    kind: z.literal("shell"),
    tool: z.literal("bash"),
    sessionID: SessionID.zod,
    callID: z.string(),
    command: z.string(),
    cwd: z.string().optional(),
    shell: z.string().optional(),
    handler: z.string(),
    source: z.enum(["metadata", "session_local_default"]),
    status: z.enum(["pending", "running", "completed", "error", "aborted"]),
    startedAt: z.number().optional(),
    completedAt: z.number().optional(),
    output: z.string().optional(),
    error: z.string().optional(),
    exitCode: z.number().nullable().optional(),
    signal: z.string().nullable().optional(),
    timedOut: z.boolean().optional(),
    truncated: z.boolean().optional(),
    stateKind: z.literal("runtime_record"),
    backing: z.enum(["runtime_record", "terminal_record"]),
    resolution: z.enum(["pending_record", "running_record", "terminal_record"]),
    view: PendingRuntimeToolStateViewResponse
  });
  export const PendingRuntimeToolStateResponse = z.union([
    PendingRuntimeToolActiveStateResponse,
    PendingRuntimeToolRecordStateResponse,
    PendingRuntimeShellActiveStateResponse,
    PendingRuntimeShellRecordStateResponse,
    z.null()
  ]);
  export const DeleteMessageResponse = z.boolean();
  export const DeletePartResponse = z.boolean();
  export const PartResponse = MessageV2.Part;
  export const UpdatePartResponse = PartResponse;
  export const AssistantResponse = MessageV2.Assistant;
  export const AssistantWithPartsResponse = MessageV2.AssistantWithParts;
  export const PromptResponse = AssistantWithPartsResponse;
  export const CommandResponse = AssistantWithPartsResponse;
  export const PromptAcceptedResponse = z.null().optional();
  export const BooleanResponse = z.boolean();

  export const Route = {
    List: {
      method: Method.Get,
      path: Path.List,
      summary: "List sessions",
      description: "Get a list of all OpenCode sessions, sorted by most recently updated.",
      operationId: "session.list",
      query: ListQuery,
      responses: {
        200: jsonResponse("List of sessions", SessionListResponse)
      }
    },
    Status: {
      method: Method.Get,
      path: Path.Status,
      summary: "Get session status",
      description: "Retrieve the current status of all sessions, including active, idle, and completed states.",
      operationId: "session.status",
      responses: {
        200: jsonResponse("Get session status", StatusResponse),
        ...errors(400)
      }
    },
    Get: {
      method: Method.Get,
      path: Path.Get,
      summary: "Get session",
      description: "Retrieve detailed information about a specific OpenCode session.",
      tags: Tags.Session,
      operationId: "session.get",
      params: SessionParams,
      responses: {
        200: jsonResponse("Get session", SessionInfoResponse),
        ...errors(400, 404)
      }
    },
    Children: {
      method: Method.Get,
      path: Path.Children,
      summary: "Get session children",
      tags: Tags.Session,
      description: "Retrieve all child sessions that were forked from the specified parent session.",
      operationId: "session.children",
      params: ChildrenParams,
      responses: {
        200: jsonResponse("List of children", SessionChildrenResponse),
        ...errors(400, 404)
      }
    },
    Todo: {
      method: Method.Get,
      path: Path.Todo,
      summary: "Get session todos",
      description: "Retrieve the todo list associated with a specific session, showing tasks and action items.",
      operationId: "session.todo",
      params: TodoParams,
      responses: {
        200: jsonResponse("Todo list", TodoListResponse),
        ...errors(400, 404)
      }
    },
    Create: {
      method: Method.Post,
      path: Path.Create,
      summary: "Create session",
      description: "Create a new OpenCode session for interacting with AI assistants and managing conversations.",
      operationId: "session.create",
      body: CreateBody,
      responses: {
        ...errors(400),
        200: jsonResponse("Successfully created session", SessionInfoResponse)
      }
    },
    Delete: {
      method: Method.Delete,
      path: Path.Delete,
      summary: "Delete session",
      description: "Delete a session and permanently remove all associated data, including messages and history.",
      operationId: "session.delete",
      params: DeleteSessionParams,
      responses: {
        200: jsonResponse("Successfully deleted session", BooleanResponse),
        ...errors(400, 404)
      }
    },
    Update: {
      method: Method.Patch,
      path: Path.Update,
      summary: "Update session",
      description: "Update properties of an existing session, such as title or other metadata.",
      operationId: "session.update",
      params: UpdateSessionParams,
      body: UpdateSessionBody,
      responses: {
        200: jsonResponse("Successfully updated session", SessionInfoResponse),
        ...errors(400, 404)
      }
    },
    Initialize: {
      method: Method.Post,
      path: Path.Initialize,
      summary: "Initialize session",
      description:
        "Analyze the current application and create an AGENTS.md file with project-specific agent configurations.",
      operationId: "session.init",
      params: InitializeParams,
      body: InitializeBody,
      responses: {
        200: jsonResponse("200", BooleanResponse),
        ...errors(400, 404)
      }
    },
    Fork: {
      method: Method.Post,
      path: Path.Fork,
      summary: "Fork session",
      description: "Create a new session by forking an existing session at a specific message point.",
      operationId: "session.fork",
      params: ForkParams,
      body: ForkBody,
      responses: {
        200: jsonResponse("200", SessionInfoResponse)
      }
    },
    Abort: {
      method: Method.Post,
      path: Path.Abort,
      summary: "Abort session",
      description: "Abort an active session and stop any ongoing AI processing or command execution.",
      operationId: "session.abort",
      params: AbortParams,
      responses: {
        200: jsonResponse("Aborted session", BooleanResponse),
        ...errors(400, 404)
      }
    },
    Share: {
      method: Method.Post,
      path: Path.Share,
      summary: "Share session",
      description: "Create a shareable link for a session, allowing others to view the conversation.",
      operationId: "session.share",
      params: ShareParams,
      responses: {
        200: jsonResponse("Successfully shared session", SessionInfoResponse),
        ...errors(400, 404)
      }
    },
    Diff: {
      method: Method.Get,
      path: Path.Diff,
      summary: "Get message diff",
      description: "Get the file changes (diff) that resulted from a specific user message in the session.",
      operationId: "session.diff",
      params: DiffParams,
      query: DiffQuery,
      responses: {
        200: jsonResponse("Successfully retrieved diff", DiffResponse)
      }
    },
    Unshare: {
      method: Method.Delete,
      path: Path.Unshare,
      summary: "Unshare session",
      description: "Remove the shareable link for a session, making it private again.",
      operationId: "session.unshare",
      params: UnshareParams,
      responses: {
        200: jsonResponse("Successfully unshared session", SessionInfoResponse),
        ...errors(400, 404)
      }
    },
    Summarize: {
      method: Method.Post,
      path: Path.Summarize,
      summary: "Summarize session",
      description: "Generate a concise summary of the session using AI compaction to preserve key information.",
      operationId: "session.summarize",
      params: SummarizeParams,
      body: SummarizeBody,
      responses: {
        200: jsonResponse("Summarized session", BooleanResponse),
        ...errors(400, 404)
      }
    },
    Messages: {
      method: Method.Get,
      path: Path.Messages,
      summary: "Get session messages",
      description: "Retrieve all messages in a session, including user prompts and AI responses.",
      operationId: "session.messages",
      params: MessageListParams,
      query: MessageListQuery,
      responseHeaders: MessagePageHeaders,
      responses: {
        200: jsonResponse("List of messages", MessageListResponse),
        ...errors(400, 404)
      }
    },
    Message: {
      method: Method.Get,
      path: Path.Message,
      summary: "Get message",
      description: "Retrieve a specific message from a session by its message ID.",
      operationId: "session.message",
      params: MessageParams,
      responses: {
        200: jsonResponse("Message", MessageResponse),
        ...errors(400, 404)
      }
    },
    RuntimeToolState: {
      method: Method.Get,
      path: Path.RuntimeToolState,
      summary: "Get pending runtime tool state",
      description:
        "Retrieve the current session-local runtime state for a pending runtime tool or shell by call ID. The service returns undefined when cleanup already removed the backing state, and the HTTP route serializes that absence as null instead of inventing an empty runtime view. Active runtime events expose opaque event ids suitable for repeated poll correlation, while numeric sequences remain ordering keys. When runtime continuation stays in active consumer flow, this endpoint may continue reporting active_execution snapshots across repeated polls until terminal writeback lands.",
      operationId: "session.runtime_tool_state",
      params: RuntimeToolStateParams,
      responses: {
        200: jsonResponse("Pending runtime tool state", PendingRuntimeToolStateResponse),
        ...errors(400, 404)
      }
    },
    DeleteMessage: {
      method: Method.Delete,
      path: Path.DeleteMessage,
      summary: "Delete message",
      description:
        "Permanently delete a specific message (and all of its parts) from a session. This does not revert any file changes that may have been made while processing the message.",
      operationId: "session.deleteMessage",
      params: DeleteMessageParams,
      responses: {
        200: jsonResponse("Successfully deleted message", DeleteMessageResponse),
        ...errors(400, 404)
      }
    },
    DeletePart: {
      method: Method.Delete,
      path: Path.DeletePart,
      description: "Delete a part from a message",
      operationId: "part.delete",
      params: DeletePartParams,
      responses: {
        200: jsonResponse("Successfully deleted part", DeletePartResponse),
        ...errors(400, 404)
      }
    },
    UpdatePart: {
      method: Method.Patch,
      path: Path.UpdatePart,
      description: "Update a part in a message",
      operationId: "part.update",
      params: UpdatePartParams,
      body: UpdatePartBody,
      responses: {
        200: jsonResponse("Successfully updated part", UpdatePartResponse),
        ...errors(400, 404)
      }
    },
    Prompt: {
      method: Method.Post,
      path: Path.Prompt,
      summary: "Send message",
      description: "Create and send a new message to a session, streaming the AI response.",
      operationId: "session.prompt",
      params: PromptParams,
      body: PromptBody,
      responses: {
        200: jsonResponse("Created message", PromptResponse),
        ...errors(400, 404)
      }
    },
    PromptAsync: {
      method: Method.Post,
      path: Path.PromptAsync,
      summary: "Send async message",
      description:
        "Create and send a new message to a session asynchronously, starting the session if needed and returning immediately.",
      operationId: "session.prompt_async",
      params: PromptAsyncParams,
      body: PromptAsyncBody,
      responses: {
        204: noContentResponse(PromptAccepted.description),
        ...errors(400, 404)
      }
    },
    Command: {
      method: Method.Post,
      path: Path.Command,
      summary: "Send command",
      description: "Send a new command to a session for execution by the AI assistant.",
      operationId: "session.command",
      params: CommandParams,
      body: CommandBody,
      responses: {
        200: jsonResponse("Created message", CommandResponse),
        ...errors(400, 404)
      }
    },
    Shell: {
      method: Method.Post,
      path: Path.Shell,
      summary: "Run shell command",
      description: "Execute a shell command within the session context and return the AI's response.",
      operationId: "session.shell",
      params: ShellParams,
      body: ShellBody,
      responses: {
        200: jsonResponse("Created message", AssistantResponse),
        ...errors(400, 404)
      }
    },
    Revert: {
      method: Method.Post,
      path: Path.Revert,
      summary: "Revert message",
      description: "Revert a specific message in a session, undoing its effects and restoring the previous state.",
      operationId: "session.revert",
      params: RevertParams,
      body: RevertBody,
      responses: {
        200: jsonResponse("Updated session", SessionInfoResponse),
        ...errors(400, 404)
      }
    },
    Unrevert: {
      method: Method.Post,
      path: Path.Unrevert,
      summary: "Restore reverted messages",
      description: "Restore all previously reverted messages in a session.",
      operationId: "session.unrevert",
      params: UnrevertParams,
      responses: {
        200: jsonResponse("Updated session", SessionInfoResponse),
        ...errors(400, 404)
      }
    },
    PermissionRespond: {
      method: Method.Post,
      path: Path.PermissionRespond,
      summary: "Respond to permission",
      deprecated: true,
      description: "Approve or deny a permission request from the AI assistant.",
      operationId: "permission.respond",
      params: PermissionParams,
      body: PermissionRespondBody,
      responses: {
        200: jsonResponse("Permission processed successfully", BooleanResponse),
        ...errors(400, 404)
      }
    }
  } as const;
}
