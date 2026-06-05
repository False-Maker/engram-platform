import { Hono } from "hono";

import { mountJsonRoutes } from "./json.js";
import { createPtyRouteModule, type PtyRouteHandlers } from "../pty-module.js";
import { routeEntries } from "../adapter.js";

export function createPtyJsonRouter(handlers: PtyRouteHandlers) {
  const app = new Hono();
  const module = createPtyRouteModule(handlers);
  return mountJsonRoutes(
    app,
    routeEntries({
      List: module.List,
      Create: module.Create,
      Get: module.Get,
      Update: module.Update,
      Remove: module.Remove
    })
  );
}
