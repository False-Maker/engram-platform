import { Hono } from "hono";

import { mountJsonRoutes } from "./json.js";
import { createPermissionRoutes } from "../routes/permission.js";
import type { PermissionRouteHandlers } from "../permission-module.js";

export function createPermissionRouter(handlers: PermissionRouteHandlers) {
  const app = new Hono();
  return mountJsonRoutes(app, createPermissionRoutes(handlers));
}
