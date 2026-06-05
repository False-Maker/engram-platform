import z from "zod";

import { bindRoute, type RouteExecutionResult, type RouteHandlerInput } from "./adapter.js";
import { EventRouteContract } from "./event-contract.js";

type AsyncResult<Body = unknown, Headers = Record<string, string> | undefined> =
  | RouteExecutionResult<Body, Headers>
  | Promise<RouteExecutionResult<Body, Headers>>;

export interface EventRouteHandlers {
  Subscribe(
    input: RouteHandlerInput<typeof EventRouteContract.Route.Subscribe>
  ): AsyncResult<z.infer<typeof EventRouteContract.StreamResponse>, typeof EventRouteContract.StreamHeaders>;
}

export function createEventRouteModule(handlers: EventRouteHandlers) {
  return {
    Subscribe: bindRoute(EventRouteContract.Route.Subscribe, handlers.Subscribe)
  } as const;
}
