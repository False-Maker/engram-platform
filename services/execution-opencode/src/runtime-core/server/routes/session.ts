import { routeEntries } from "../adapter.js";
import { createSessionRouteModule, type SessionRouteHandlers } from "../session-module.js";

export const SESSION_JSON_ROUTE_NAMES = [
  "List",
  "Status",
  "Get",
  "Children",
  "Todo",
  "Create",
  "Delete",
  "Update",
  "Initialize",
  "Fork",
  "Abort",
  "Share",
  "Diff",
  "Unshare",
  "Summarize",
  "Messages",
  "Message",
  "RuntimeToolState",
  "DeleteMessage",
  "DeletePart",
  "UpdatePart",
  "Command",
  "Shell",
  "Revert",
  "Unrevert",
  "PermissionRespond"
] as const;

export const SESSION_STREAM_ROUTE_NAMES = [
  "Prompt",
  "PromptAsync"
] as const;

export type SessionJsonRouteName = (typeof SESSION_JSON_ROUTE_NAMES)[number];
export type SessionStreamRouteName = (typeof SESSION_STREAM_ROUTE_NAMES)[number];

export function createSessionJsonRoutes(handlers: SessionRouteHandlers) {
  const module = createSessionRouteModule(handlers);
  return routeEntries({
    List: module.List,
    Status: module.Status,
    Get: module.Get,
    Children: module.Children,
    Todo: module.Todo,
    Create: module.Create,
    Delete: module.Delete,
    Update: module.Update,
    Initialize: module.Initialize,
    Fork: module.Fork,
    Abort: module.Abort,
    Share: module.Share,
    Diff: module.Diff,
    Unshare: module.Unshare,
    Summarize: module.Summarize,
    Messages: module.Messages,
    Message: module.Message,
    RuntimeToolState: module.RuntimeToolState,
    DeleteMessage: module.DeleteMessage,
    DeletePart: module.DeletePart,
    UpdatePart: module.UpdatePart,
    Command: module.Command,
    Shell: module.Shell,
    Revert: module.Revert,
    Unrevert: module.Unrevert,
    PermissionRespond: module.PermissionRespond
  });
}

export function createSessionStreamRoutes(handlers: SessionRouteHandlers) {
  const module = createSessionRouteModule(handlers);
  return routeEntries({
    Prompt: module.Prompt,
    PromptAsync: module.PromptAsync
  });
}
