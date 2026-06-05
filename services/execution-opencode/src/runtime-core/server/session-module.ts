import z from "zod";

import { bindRoute, type RouteExecutionResult, type RouteHandlerInput } from "./adapter.js";
import { SessionRouteContract } from "./session-contract.js";

type AsyncResult<Body = unknown, Headers = Record<string, string> | undefined> =
  | RouteExecutionResult<Body, Headers>
  | Promise<RouteExecutionResult<Body, Headers>>;

export interface SessionRouteHandlers {
  List(input: RouteHandlerInput<typeof SessionRouteContract.Route.List>): AsyncResult<z.infer<typeof SessionRouteContract.SessionListResponse>>;
  Status(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Status>
  ): AsyncResult<z.infer<typeof SessionRouteContract.StatusResponse>>;
  Get(input: RouteHandlerInput<typeof SessionRouteContract.Route.Get>): AsyncResult<z.infer<typeof SessionRouteContract.SessionInfoResponse>>;
  Children(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Children>
  ): AsyncResult<z.infer<typeof SessionRouteContract.SessionChildrenResponse>>;
  Todo(input: RouteHandlerInput<typeof SessionRouteContract.Route.Todo>): AsyncResult<z.infer<typeof SessionRouteContract.TodoListResponse>>;
  Create(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Create>
  ): AsyncResult<z.infer<typeof SessionRouteContract.SessionInfoResponse>>;
  Delete(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Delete>
  ): AsyncResult<z.infer<typeof SessionRouteContract.BooleanResponse>>;
  Update(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Update>
  ): AsyncResult<z.infer<typeof SessionRouteContract.SessionInfoResponse>>;
  Initialize(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Initialize>
  ): AsyncResult<z.infer<typeof SessionRouteContract.BooleanResponse>>;
  Fork(input: RouteHandlerInput<typeof SessionRouteContract.Route.Fork>): AsyncResult<z.infer<typeof SessionRouteContract.SessionInfoResponse>>;
  Abort(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Abort>
  ): AsyncResult<z.infer<typeof SessionRouteContract.BooleanResponse>>;
  Share(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Share>
  ): AsyncResult<z.infer<typeof SessionRouteContract.SessionInfoResponse>>;
  Diff(input: RouteHandlerInput<typeof SessionRouteContract.Route.Diff>): AsyncResult<z.infer<typeof SessionRouteContract.DiffResponse>>;
  Unshare(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Unshare>
  ): AsyncResult<z.infer<typeof SessionRouteContract.SessionInfoResponse>>;
  Summarize(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Summarize>
  ): AsyncResult<z.infer<typeof SessionRouteContract.BooleanResponse>>;
  Messages(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Messages>
  ): AsyncResult<
    z.infer<typeof SessionRouteContract.MessageListResponse>,
    z.infer<typeof SessionRouteContract.MessagePageHeaders> | undefined
  >;
  Message(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Message>
  ): AsyncResult<z.infer<typeof SessionRouteContract.MessageResponse>>;
  RuntimeToolState(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.RuntimeToolState>
  ): AsyncResult<z.infer<typeof SessionRouteContract.PendingRuntimeToolStateResponse>>;
  DeleteMessage(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.DeleteMessage>
  ): AsyncResult<z.infer<typeof SessionRouteContract.DeleteMessageResponse>>;
  DeletePart(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.DeletePart>
  ): AsyncResult<z.infer<typeof SessionRouteContract.DeletePartResponse>>;
  UpdatePart(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.UpdatePart>
  ): AsyncResult<z.infer<typeof SessionRouteContract.UpdatePartResponse>>;
  Prompt(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Prompt>
  ): AsyncResult<z.infer<typeof SessionRouteContract.PromptResponse>>;
  PromptAsync(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.PromptAsync>
  ): AsyncResult<undefined, typeof SessionRouteContract.JsonContentTypeHeaders>;
  Command(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Command>
  ): AsyncResult<z.infer<typeof SessionRouteContract.CommandResponse>>;
  Shell(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Shell>
  ): AsyncResult<z.infer<typeof SessionRouteContract.AssistantResponse>>;
  Revert(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Revert>
  ): AsyncResult<z.infer<typeof SessionRouteContract.SessionInfoResponse>>;
  Unrevert(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.Unrevert>
  ): AsyncResult<z.infer<typeof SessionRouteContract.SessionInfoResponse>>;
  PermissionRespond(
    input: RouteHandlerInput<typeof SessionRouteContract.Route.PermissionRespond>
  ): AsyncResult<z.infer<typeof SessionRouteContract.BooleanResponse>>;
}

export function createSessionRouteModule(handlers: SessionRouteHandlers) {
  return {
    List: bindRoute(SessionRouteContract.Route.List, handlers.List),
    Status: bindRoute(SessionRouteContract.Route.Status, handlers.Status),
    Get: bindRoute(SessionRouteContract.Route.Get, handlers.Get),
    Children: bindRoute(SessionRouteContract.Route.Children, handlers.Children),
    Todo: bindRoute(SessionRouteContract.Route.Todo, handlers.Todo),
    Create: bindRoute(SessionRouteContract.Route.Create, handlers.Create),
    Delete: bindRoute(SessionRouteContract.Route.Delete, handlers.Delete),
    Update: bindRoute(SessionRouteContract.Route.Update, handlers.Update),
    Initialize: bindRoute(SessionRouteContract.Route.Initialize, handlers.Initialize),
    Fork: bindRoute(SessionRouteContract.Route.Fork, handlers.Fork),
    Abort: bindRoute(SessionRouteContract.Route.Abort, handlers.Abort),
    Share: bindRoute(SessionRouteContract.Route.Share, handlers.Share),
    Diff: bindRoute(SessionRouteContract.Route.Diff, handlers.Diff),
    Unshare: bindRoute(SessionRouteContract.Route.Unshare, handlers.Unshare),
    Summarize: bindRoute(SessionRouteContract.Route.Summarize, handlers.Summarize),
    Messages: bindRoute(SessionRouteContract.Route.Messages, handlers.Messages),
    Message: bindRoute(SessionRouteContract.Route.Message, handlers.Message),
    RuntimeToolState: bindRoute(SessionRouteContract.Route.RuntimeToolState, handlers.RuntimeToolState),
    DeleteMessage: bindRoute(SessionRouteContract.Route.DeleteMessage, handlers.DeleteMessage),
    DeletePart: bindRoute(SessionRouteContract.Route.DeletePart, handlers.DeletePart),
    UpdatePart: bindRoute(SessionRouteContract.Route.UpdatePart, handlers.UpdatePart),
    Prompt: bindRoute(SessionRouteContract.Route.Prompt, handlers.Prompt),
    PromptAsync: bindRoute(SessionRouteContract.Route.PromptAsync, handlers.PromptAsync),
    Command: bindRoute(SessionRouteContract.Route.Command, handlers.Command),
    Shell: bindRoute(SessionRouteContract.Route.Shell, handlers.Shell),
    Revert: bindRoute(SessionRouteContract.Route.Revert, handlers.Revert),
    Unrevert: bindRoute(SessionRouteContract.Route.Unrevert, handlers.Unrevert),
    PermissionRespond: bindRoute(SessionRouteContract.Route.PermissionRespond, handlers.PermissionRespond)
  } as const;
}
