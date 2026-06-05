import z from "zod";

import { jsonResult, noContentResult } from "./adapter.js";
import { SessionRouteContract } from "./session-contract.js";
import type { SessionRouteHandlers } from "./session-module.js";
import type { WorkspaceID } from "../control-plane/schema.js";
import type { PermissionID } from "../permission/schema.js";
import type { Permission } from "../permission/index.js";
import { Snapshot } from "../snapshot/index.js";
import { MessageV2 } from "../session/message-v2.js";
import type { SessionID } from "../session/schema.js";
import { Session } from "../session/session.js";
import { SessionStatus } from "../session/status.js";
import { Todo } from "../session/todo.js";
import type {
  SessionLocalPendingShellRuntimeActiveExecutionSnapshot,
  SessionLocalPendingShellRuntimeResumeRecord,
} from "./pending-shell-runtime-resume-session-local.js";
import type {
  SessionLocalPendingToolRuntimeActiveExecutionSnapshot,
  SessionLocalPendingToolRuntimeResumeRecord
} from "./pending-tool-runtime-resume-session-local.js";

export interface SessionPendingRuntimeToolEventView {
  kind: "runtime_event";
  // Opaque runtime event identifier. Pollers should prefer this over `sequence`
  // when correlating repeated active-runtime queries for the same callID.
  id: string;
  // Monotonic ordering key within the current runtime event source.
  // It may restart when the backing/origin changes, so it is not a global identifier.
  sequence: number;
  origin: "active_execution" | "runtime_record";
  category: "status" | "log" | "error";
  status: "pending" | "running" | "completed" | "error" | "aborted";
  terminal: boolean;
  text: string;
  createdAt?: number;
  stage?: "starting" | "running";
}

export interface SessionPendingRuntimeToolStateView {
  scope: "session_local";
  kind: "tool" | "shell";
  sessionID: SessionID;
  callID: string;
  tool: string;
  command?: string;
  cwd?: string;
  shell?: string;
  stateKind: "active_execution" | "runtime_record";
  backing: "active_execution" | "runtime_record" | "terminal_record";
  resolution: "active_execution" | "pending_record" | "running_record" | "terminal_record";
  status: "pending" | "running" | "completed" | "error" | "aborted";
  terminal: boolean;
  output?: string;
  error?: string;
  events: SessionPendingRuntimeToolEventView[];
  progress?: {
    stage?: "starting" | "running";
    latestEvent?: SessionPendingRuntimeToolEventView;
    eventCount: number;
  };
}

export type SessionPendingRuntimeToolState =
  | ({
      stateKind: "active_execution";
      backing: "active_execution";
      resolution: "active_execution";
      view: SessionPendingRuntimeToolStateView;
    } & SessionLocalPendingToolRuntimeActiveExecutionSnapshot)
  | ({
      stateKind: "active_execution";
      backing: "active_execution";
      resolution: "active_execution";
      view: SessionPendingRuntimeToolStateView;
    } & SessionLocalPendingShellRuntimeActiveExecutionSnapshot)
  | ({
      stateKind: "runtime_record";
      backing: "runtime_record" | "terminal_record";
      resolution: "pending_record" | "running_record" | "terminal_record";
      view: SessionPendingRuntimeToolStateView;
    } & SessionLocalPendingToolRuntimeResumeRecord)
  | ({
      stateKind: "runtime_record";
      backing: "runtime_record" | "terminal_record";
      resolution: "pending_record" | "running_record" | "terminal_record";
      view: SessionPendingRuntimeToolStateView;
    } & SessionLocalPendingShellRuntimeResumeRecord);

export interface SessionRouteContext {
  directory?: string;
  workspace?: WorkspaceID;
}

export interface SessionMessageListResult {
  body: MessageV2.WithParts[];
  headers?: z.infer<typeof SessionRouteContract.MessagePageHeaders>;
}

export interface SessionRouteService {
  listSessions(input: Session.ListInput, context?: SessionRouteContext): Promise<Session.Info[]>;
  getSessionStatus(context?: SessionRouteContext): Promise<Record<string, SessionStatus.Info>>;
  getSession(sessionID: SessionID, context?: SessionRouteContext): Promise<Session.Info>;
  listSessionChildren(sessionID: SessionID, context?: SessionRouteContext): Promise<Session.Info[]>;
  getSessionTodos(sessionID: SessionID, context?: SessionRouteContext): Promise<Todo.Info[]>;
  // Returns `undefined` when cleanup already removed the runtime-backed state.
  // The HTTP route intentionally serializes that absence as `null` instead of inventing an empty placeholder view.
  getPendingRuntimeToolState(
    input: {
      sessionID: SessionID;
      callID: string;
    },
    context?: SessionRouteContext
  ): Promise<SessionPendingRuntimeToolState | undefined>;
  createSession(input: Session.CreateInput, context?: SessionRouteContext): Promise<Session.Info>;
  deleteSession(sessionID: SessionID, context?: SessionRouteContext): Promise<boolean>;
  updateSession(
    sessionID: SessionID,
    input: SessionRouteContract.UpdateSessionBody,
    context?: SessionRouteContext
  ): Promise<Session.Info>;
  initializeSession(
    sessionID: SessionID,
    input: SessionRouteContract.InitializeBody,
    context?: SessionRouteContext
  ): Promise<boolean>;
  forkSession(
    sessionID: SessionID,
    input: SessionRouteContract.ForkBody,
    context?: SessionRouteContext
  ): Promise<Session.Info>;
  abortSession(sessionID: SessionID, context?: SessionRouteContext): Promise<boolean>;
  shareSession(sessionID: SessionID, context?: SessionRouteContext): Promise<Session.Info>;
  diffSession(
    sessionID: SessionID,
    input: SessionRouteContract.DiffQuery,
    context?: SessionRouteContext
  ): Promise<Snapshot.FileDiff[]>;
  unshareSession(sessionID: SessionID, context?: SessionRouteContext): Promise<Session.Info>;
  summarizeSession(
    sessionID: SessionID,
    input: SessionRouteContract.SummarizeBody,
    context?: SessionRouteContext
  ): Promise<boolean>;
  listMessages(
    sessionID: SessionID,
    query: MessageV2.ListQuery,
    context?: SessionRouteContext,
    requestUrl?: string
  ): Promise<SessionMessageListResult>;
  getMessage(input: MessageV2.GetInput, context?: SessionRouteContext): Promise<MessageV2.WithParts>;
  deleteMessage(input: MessageV2.RemoveInput, context?: SessionRouteContext): Promise<boolean>;
  deletePart(input: MessageV2.RemovePartInput, context?: SessionRouteContext): Promise<boolean>;
  updatePart(input: MessageV2.UpdatePartInput, context?: SessionRouteContext): Promise<MessageV2.Part>;
  promptSession(
    sessionID: SessionID,
    input: SessionRouteContract.PromptBody,
    context?: SessionRouteContext
  ): Promise<MessageV2.AssistantWithParts>;
  promptSessionAsync(
    sessionID: SessionID,
    input: SessionRouteContract.PromptAsyncBody,
    context?: SessionRouteContext
  ): Promise<void>;
  executeCommand(
    sessionID: SessionID,
    input: SessionRouteContract.CommandBody,
    context?: SessionRouteContext
  ): Promise<MessageV2.AssistantWithParts>;
  runShell(
    sessionID: SessionID,
    input: SessionRouteContract.ShellBody,
    context?: SessionRouteContext
  ): Promise<MessageV2.Assistant>;
  revertSession(
    sessionID: SessionID,
    input: SessionRouteContract.RevertBody,
    context?: SessionRouteContext
  ): Promise<Session.Info>;
  unrevertSession(sessionID: SessionID, context?: SessionRouteContext): Promise<Session.Info>;
  respondPermission(
    input: {
      sessionID: SessionID;
      permissionID: PermissionID;
      response: Permission.Reply;
    },
    context?: SessionRouteContext
  ): Promise<boolean>;
}

export function createSessionRouteHandlersFromService(service: SessionRouteService): SessionRouteHandlers {
  return {
    List: async (input) => jsonResult(await service.listSessions(input.query, input.context)),
    Status: async (input) => jsonResult(await service.getSessionStatus(input.context)),
    Get: async (input) => jsonResult(await service.getSession(input.params.sessionID, input.context)),
    Children: async (input) => jsonResult(await service.listSessionChildren(input.params.sessionID, input.context)),
    Todo: async (input) => jsonResult(await service.getSessionTodos(input.params.sessionID, input.context)),
    Create: async (input) => jsonResult(await service.createSession(input.body, input.context)),
    Delete: async (input) => jsonResult(await service.deleteSession(input.params.sessionID, input.context)),
    Update: async (input) => jsonResult(await service.updateSession(input.params.sessionID, input.body, input.context)),
    Initialize: async (input) =>
      jsonResult(await service.initializeSession(input.params.sessionID, input.body, input.context)),
    Fork: async (input) => jsonResult(await service.forkSession(input.params.sessionID, input.body, input.context)),
    Abort: async (input) => jsonResult(await service.abortSession(input.params.sessionID, input.context)),
    Share: async (input) => jsonResult(await service.shareSession(input.params.sessionID, input.context)),
    Diff: async (input) => jsonResult(await service.diffSession(input.params.sessionID, input.query, input.context)),
    Unshare: async (input) => jsonResult(await service.unshareSession(input.params.sessionID, input.context)),
    Summarize: async (input) =>
      jsonResult(await service.summarizeSession(input.params.sessionID, input.body, input.context)),
    Messages: async (input) => {
      const result = await service.listMessages(
        input.params.sessionID,
        input.query,
        input.context,
        input.requestUrl
      );
      return jsonResult(result.body, {
        headers: result.headers
      });
    },
    Message: async (input) => jsonResult(await service.getMessage(input.params, input.context)),
    RuntimeToolState: async (input) =>
      jsonResult(await service.getPendingRuntimeToolState(input.params, input.context) ?? null),
    DeleteMessage: async (input) => jsonResult(await service.deleteMessage(input.params, input.context)),
    DeletePart: async (input) => jsonResult(await service.deletePart(input.params, input.context)),
    UpdatePart: async (input) => jsonResult(await service.updatePart(input.body, input.context)),
    Prompt: async (input) => jsonResult(await service.promptSession(input.params.sessionID, input.body, input.context)),
    PromptAsync: async (input) => {
      await service.promptSessionAsync(input.params.sessionID, input.body, input.context);
      return noContentResult(204, SessionRouteContract.JsonContentTypeHeaders);
    },
    Command: async (input) => jsonResult(await service.executeCommand(input.params.sessionID, input.body, input.context)),
    Shell: async (input) => jsonResult(await service.runShell(input.params.sessionID, input.body, input.context)),
    Revert: async (input) => jsonResult(await service.revertSession(input.params.sessionID, input.body, input.context)),
    Unrevert: async (input) => jsonResult(await service.unrevertSession(input.params.sessionID, input.context)),
    PermissionRespond: async (input) =>
      jsonResult(
        await service.respondPermission(
          {
            sessionID: input.params.sessionID,
            permissionID: input.params.permissionID,
            response: input.body.response
          },
          input.context
        )
      )
  };
}
