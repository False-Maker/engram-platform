import { routeEntries } from "../adapter.js";
import { createPermissionRouteModule, type PermissionRouteHandlers } from "../permission-module.js";

export function createPermissionRoutes(handlers: PermissionRouteHandlers) {
  const module = createPermissionRouteModule(handlers);
  return routeEntries({
    Reply: module.Reply,
    List: module.List
  });
}
