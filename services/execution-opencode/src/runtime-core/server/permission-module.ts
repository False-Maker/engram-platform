import z from "zod";

import { bindRoute, type RouteExecutionResult, type RouteHandlerInput } from "./adapter.js";
import { PermissionRouteContract } from "./permission-contract.js";

type AsyncResult<Body = unknown> = RouteExecutionResult<Body> | Promise<RouteExecutionResult<Body>>;

export interface PermissionRouteHandlers {
  Reply(
    input: RouteHandlerInput<typeof PermissionRouteContract.Route.Reply>
  ): AsyncResult<z.infer<typeof PermissionRouteContract.ReplyResponse>>;
  List(input: RouteHandlerInput<typeof PermissionRouteContract.Route.List>): AsyncResult<z.infer<typeof PermissionRouteContract.ListResponse>>;
}

export function createPermissionRouteModule(handlers: PermissionRouteHandlers) {
  return {
    Reply: bindRoute(PermissionRouteContract.Route.Reply, handlers.Reply),
    List: bindRoute(PermissionRouteContract.Route.List, handlers.List)
  } as const;
}
