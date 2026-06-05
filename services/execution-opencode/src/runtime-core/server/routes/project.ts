import { routeEntries } from "../adapter.js";
import { createProjectRouteModule, type ProjectRouteHandlers } from "../project-module.js";

export function createProjectRoutes(handlers: ProjectRouteHandlers) {
  const module = createProjectRouteModule(handlers);
  return routeEntries({
    List: module.List,
    Current: module.Current,
    InitGit: module.InitGit,
    Update: module.Update
  });
}
