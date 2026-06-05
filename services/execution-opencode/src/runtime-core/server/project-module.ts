import z from "zod";

import { bindRoute, type RouteExecutionResult, type RouteHandlerInput } from "./adapter.js";
import { ProjectRouteContract } from "./project-contract.js";

type AsyncResult<Body = unknown> = RouteExecutionResult<Body> | Promise<RouteExecutionResult<Body>>;

export interface ProjectRouteHandlers {
  List(input: RouteHandlerInput<typeof ProjectRouteContract.Route.List>): AsyncResult<z.infer<typeof ProjectRouteContract.ListResponse>>;
  Current(
    input: RouteHandlerInput<typeof ProjectRouteContract.Route.Current>
  ): AsyncResult<z.infer<typeof ProjectRouteContract.CurrentResponse>>;
  InitGit(
    input: RouteHandlerInput<typeof ProjectRouteContract.Route.InitGit>
  ): AsyncResult<z.infer<typeof ProjectRouteContract.InitGitResponse>>;
  Update(
    input: RouteHandlerInput<typeof ProjectRouteContract.Route.Update>
  ): AsyncResult<z.infer<typeof ProjectRouteContract.UpdateResponse>>;
}

export function createProjectRouteModule(handlers: ProjectRouteHandlers) {
  return {
    List: bindRoute(ProjectRouteContract.Route.List, handlers.List),
    Current: bindRoute(ProjectRouteContract.Route.Current, handlers.Current),
    InitGit: bindRoute(ProjectRouteContract.Route.InitGit, handlers.InitGit),
    Update: bindRoute(ProjectRouteContract.Route.Update, handlers.Update)
  } as const;
}
