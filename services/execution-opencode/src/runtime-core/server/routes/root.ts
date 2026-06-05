import { routeEntries } from "../adapter.js";
import { createRootRouteModule, type RootRouteHandlers } from "../root-module.js";

export function createRootRoutes(handlers: RootRouteHandlers) {
  const module = createRootRouteModule(handlers);
  return routeEntries({
    InstanceDispose: module.InstanceDispose,
    Paths: module.Paths,
    Vcs: module.Vcs
  });
}
