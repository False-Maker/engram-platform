import z from "zod";

import { bindRoute, type RouteExecutionResult, type RouteHandlerInput } from "./adapter.js";
import { ExperimentalRouteContract } from "./experimental-contract.js";

type AsyncResult<Body = unknown, Headers = Record<string, string> | undefined> =
  | RouteExecutionResult<Body, Headers>
  | Promise<RouteExecutionResult<Body, Headers>>;

export interface ExperimentalRouteHandlers {
  WorktreeCreate(
    input: RouteHandlerInput<typeof ExperimentalRouteContract.Route.WorktreeCreate>
  ): AsyncResult<z.infer<typeof ExperimentalRouteContract.Route.WorktreeCreate.responses[200]["content"]["application/json"]["schema"]>>;
  WorktreeList(
    input: RouteHandlerInput<typeof ExperimentalRouteContract.Route.WorktreeList>
  ): AsyncResult<z.infer<typeof ExperimentalRouteContract.WorktreeListResponse>>;
  WorktreeRemove(
    input: RouteHandlerInput<typeof ExperimentalRouteContract.Route.WorktreeRemove>
  ): AsyncResult<z.infer<typeof ExperimentalRouteContract.WorktreeRemoveResponse>>;
  WorktreeReset(
    input: RouteHandlerInput<typeof ExperimentalRouteContract.Route.WorktreeReset>
  ): AsyncResult<z.infer<typeof ExperimentalRouteContract.WorktreeResetResponse>>;
  SessionList(
    input: RouteHandlerInput<typeof ExperimentalRouteContract.Route.SessionList>
  ): AsyncResult<
    z.infer<typeof ExperimentalRouteContract.Route.SessionList.responses[200]["content"]["application/json"]["schema"]>,
    z.infer<typeof import("../session/index.js").Session.GlobalListHeaders> | undefined
  >;
}

export function createExperimentalRouteModule(handlers: ExperimentalRouteHandlers) {
  return {
    WorktreeCreate: bindRoute(ExperimentalRouteContract.Route.WorktreeCreate, handlers.WorktreeCreate),
    WorktreeList: bindRoute(ExperimentalRouteContract.Route.WorktreeList, handlers.WorktreeList),
    WorktreeRemove: bindRoute(ExperimentalRouteContract.Route.WorktreeRemove, handlers.WorktreeRemove),
    WorktreeReset: bindRoute(ExperimentalRouteContract.Route.WorktreeReset, handlers.WorktreeReset),
    SessionList: bindRoute(ExperimentalRouteContract.Route.SessionList, handlers.SessionList)
  } as const;
}
