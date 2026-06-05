import type { Handler } from "hono";
import { Hono } from "hono";

import { createPtyRoutes } from "../routes/pty.js";
import { mountValidatedRoute } from "./validated.js";

export function createPtyConnectRouter(handlers: { Connect: Handler }) {
  const app = new Hono();
  const routes = createPtyRoutes({
    List: async () => ({ body: [] }),
    Create: async () => ({ body: {} as any }),
    Get: async () => ({ body: {} as any }),
    Update: async () => ({ body: {} as any }),
    Remove: async () => ({ body: true }),
    Connect: async () => ({ body: true })
  } as any);
  mountValidatedRoute(app, routes.Connect, handlers.Connect);
  return app;
}
