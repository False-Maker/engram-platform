import { routeEntries } from "../adapter.js";
import { createGlobalRouteModule, type GlobalRouteHandlers } from "../global-module.js";

export function createGlobalRoutes(handlers: GlobalRouteHandlers) {
  const module = createGlobalRouteModule(handlers);
  return routeEntries({
    Health: module.Health,
    Event: module.Event,
    Dispose: module.Dispose,
    Upgrade: module.Upgrade
  });
}
