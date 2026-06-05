import { Hono } from "hono";

import { mountJsonRoutes } from "./json.js";
import { createRootRoutes } from "../routes/root.js";
import type { RootRouteHandlers } from "../root-module.js";

export function createRootRouter(handlers: RootRouteHandlers) {
  const app = new Hono();
  return mountJsonRoutes(app, createRootRoutes(handlers));
}
