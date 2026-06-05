import { Hono } from "hono";

import { mountJsonRoutes } from "./json.js";
import { createExperimentalRoutes } from "../routes/experimental.js";
import type { ExperimentalRouteHandlers } from "../experimental-module.js";

export function createExperimentalJsonRouter(handlers: ExperimentalRouteHandlers) {
  const app = new Hono();
  return mountJsonRoutes(app, createExperimentalRoutes(handlers));
}
