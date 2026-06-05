import { Hono } from "hono";

import { mountJsonRoutes } from "./json.js";
import { createSessionJsonRoutes } from "../routes/session.js";
import type { SessionRouteHandlers } from "../session-module.js";

export function createSessionJsonRouter(handlers: SessionRouteHandlers) {
  const app = new Hono();
  return mountJsonRoutes(app, createSessionJsonRoutes(handlers));
}
