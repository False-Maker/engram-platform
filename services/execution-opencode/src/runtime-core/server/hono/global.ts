import { Hono } from "hono";

import { mountJsonRoutes } from "./json.js";
import { createGlobalRouteModule, type GlobalRouteHandlers } from "../global-module.js";
import { routeEntries } from "../adapter.js";

export function createGlobalJsonRouter(handlers: GlobalRouteHandlers) {
  const app = new Hono();
  const module = createGlobalRouteModule(handlers);
  return mountJsonRoutes(
    app,
    routeEntries({
      Health: module.Health,
      Dispose: module.Dispose,
      Upgrade: module.Upgrade
    })
  );
}
