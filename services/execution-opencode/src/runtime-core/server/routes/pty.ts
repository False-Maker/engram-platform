import { routeEntries } from "../adapter.js";
import { createPtyRouteModule, type PtyRouteHandlers } from "../pty-module.js";

export function createPtyRoutes(handlers: PtyRouteHandlers) {
  const module = createPtyRouteModule(handlers);
  return routeEntries({
    List: module.List,
    Create: module.Create,
    Get: module.Get,
    Update: module.Update,
    Remove: module.Remove,
    Connect: module.Connect
  });
}
