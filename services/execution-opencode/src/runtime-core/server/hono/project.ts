import { Hono } from "hono";

import { mountJsonRoutes } from "./json.js";
import { createProjectRoutes } from "../routes/project.js";
import type { ProjectRouteHandlers } from "../project-module.js";

export function createProjectRouter(handlers: ProjectRouteHandlers) {
  const app = new Hono();
  return mountJsonRoutes(app, createProjectRoutes(handlers));
}
