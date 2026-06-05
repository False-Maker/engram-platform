import z from "zod";

import { bindRoute, type RouteExecutionResult, type RouteHandlerInput } from "./adapter.js";
import { RootRouteContract } from "./root-contract.js";

type AsyncResult<Body = unknown> = RouteExecutionResult<Body> | Promise<RouteExecutionResult<Body>>;

export interface RootRouteHandlers {
  InstanceDispose(
    input: RouteHandlerInput<typeof RootRouteContract.Route.InstanceDispose>
  ): AsyncResult<z.infer<typeof RootRouteContract.DisposeResponse>>;
  Paths(input: RouteHandlerInput<typeof RootRouteContract.Route.Paths>): AsyncResult<z.infer<typeof RootRouteContract.PathInfo>>;
  Vcs(input: RouteHandlerInput<typeof RootRouteContract.Route.Vcs>): AsyncResult<z.infer<typeof RootRouteContract.Route.Vcs.responses[200]["content"]["application/json"]["schema"]>>;
}

export function createRootRouteModule(handlers: RootRouteHandlers) {
  return {
    InstanceDispose: bindRoute(RootRouteContract.Route.InstanceDispose, handlers.InstanceDispose),
    Paths: bindRoute(RootRouteContract.Route.Paths, handlers.Paths),
    Vcs: bindRoute(RootRouteContract.Route.Vcs, handlers.Vcs)
  } as const;
}
