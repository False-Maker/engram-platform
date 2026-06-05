import z from "zod";

import { bindRoute, type RouteExecutionResult, type RouteHandlerInput } from "./adapter.js";
import { PtyRouteContract } from "./pty-contract.js";

type AsyncResult<Body = unknown> = RouteExecutionResult<Body> | Promise<RouteExecutionResult<Body>>;

export interface PtyRouteHandlers {
  List(input: RouteHandlerInput<typeof PtyRouteContract.Route.List>): AsyncResult<z.infer<typeof PtyRouteContract.ListResponse>>;
  Create(input: RouteHandlerInput<typeof PtyRouteContract.Route.Create>): AsyncResult<z.infer<typeof PtyRouteContract.CreateResponse>>;
  Get(input: RouteHandlerInput<typeof PtyRouteContract.Route.Get>): AsyncResult<z.infer<typeof PtyRouteContract.GetResponse>>;
  Update(
    input: RouteHandlerInput<typeof PtyRouteContract.Route.Update>
  ): AsyncResult<z.infer<typeof PtyRouteContract.UpdateResponse>>;
  Remove(
    input: RouteHandlerInput<typeof PtyRouteContract.Route.Remove>
  ): AsyncResult<z.infer<typeof PtyRouteContract.RemoveResponse>>;
  Connect(
    input: RouteHandlerInput<typeof PtyRouteContract.Route.Connect>
  ): AsyncResult<z.infer<typeof PtyRouteContract.ConnectResponse>>;
}

export function createPtyRouteModule(handlers: PtyRouteHandlers) {
  return {
    List: bindRoute(PtyRouteContract.Route.List, handlers.List),
    Create: bindRoute(PtyRouteContract.Route.Create, handlers.Create),
    Get: bindRoute(PtyRouteContract.Route.Get, handlers.Get),
    Update: bindRoute(PtyRouteContract.Route.Update, handlers.Update),
    Remove: bindRoute(PtyRouteContract.Route.Remove, handlers.Remove),
    Connect: bindRoute(PtyRouteContract.Route.Connect, handlers.Connect)
  } as const;
}
