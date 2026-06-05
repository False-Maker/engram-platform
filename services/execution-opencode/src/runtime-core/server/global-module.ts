import z from "zod";

import { bindRoute, type RouteExecutionResult, type RouteHandlerInput } from "./adapter.js";
import { GlobalRouteContract } from "./global-contract.js";

type AsyncResult<Body = unknown, Headers = Record<string, string> | undefined> =
  | RouteExecutionResult<Body, Headers>
  | Promise<RouteExecutionResult<Body, Headers>>;

export interface GlobalRouteHandlers {
  Health(
    input: RouteHandlerInput<typeof GlobalRouteContract.Route.Health>
  ): AsyncResult<z.infer<typeof GlobalRouteContract.HealthResponse>>;
  Event(
    input: RouteHandlerInput<typeof GlobalRouteContract.Route.Event>
  ): AsyncResult<z.infer<typeof GlobalRouteContract.EventResponse>, typeof GlobalRouteContract.StreamHeaders>;
  Dispose(
    input: RouteHandlerInput<typeof GlobalRouteContract.Route.Dispose>
  ): AsyncResult<z.infer<typeof GlobalRouteContract.DisposeResponse>>;
  Upgrade(
    input: RouteHandlerInput<typeof GlobalRouteContract.Route.Upgrade>
  ): AsyncResult<z.infer<typeof GlobalRouteContract.UpgradeResponse>>;
}

export function createGlobalRouteModule(handlers: GlobalRouteHandlers) {
  return {
    Health: bindRoute(GlobalRouteContract.Route.Health, handlers.Health),
    Event: bindRoute(GlobalRouteContract.Route.Event, handlers.Event),
    Dispose: bindRoute(GlobalRouteContract.Route.Dispose, handlers.Dispose),
    Upgrade: bindRoute(GlobalRouteContract.Route.Upgrade, handlers.Upgrade)
  } as const;
}
