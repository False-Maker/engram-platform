import type { Handler } from "hono";
import { Hono } from "hono";
import { stream } from "hono/streaming";

import { createSessionStreamRoutes } from "../routes/session.js";
import { createSessionRouteHandlersFromService, type SessionRouteService } from "../session-service.js";
import { ServerContextQuery } from "../contract.js";
import { toRouteErrorResponse } from "../error.js";
import { mountValidatedRoute } from "./validated.js";

type SessionStreamHandlers = { Prompt: Handler; PromptAsync: Handler };

export function createSessionStreamRouter(handlers: SessionStreamHandlers) {
  const app = new Hono();
  const routes = createSessionStreamRoutes({
    Prompt: async () => ({ body: { info: {} as any, parts: [] } }),
    PromptAsync: async () => ({ body: undefined, status: 204, headers: { "Content-Type": "application/json" } })
  } as any);
  mountValidatedRoute(app, routes.Prompt, handlers.Prompt);
  mountValidatedRoute(app, routes.PromptAsync, handlers.PromptAsync);
  return app;
}

export function createSessionStreamHandlersFromService(service: SessionRouteService): SessionStreamHandlers {
  const routes = createSessionStreamRoutes(createSessionRouteHandlersFromService(service));

  const execute = async (c: any, route: (typeof routes)[keyof typeof routes]) =>
    route.route.execute({
      params: c.req.valid("param"),
      body: c.req.valid("json"),
      context: resolveServerContext(c),
      requestUrl: c.req.url
    });

  return {
    Prompt: async (c: any) => {
      try {
        const result = await execute(c, routes.Prompt);
        applyHeaders(c, result.headers);
        c.status(result.status ?? 200);
        c.header("Content-Type", "application/json");
        return stream(c, async (output) => {
          output.write(JSON.stringify(result.body));
        });
      } catch (error) {
        const routeError = toRouteErrorResponse(error);
        if (routeError) {
          return c.json(routeError.body, routeError.status);
        }

        throw error;
      }
    },
    PromptAsync: async (c: any) => {
      try {
        const result = await execute(c, routes.PromptAsync);
        applyHeaders(c, result.headers);
        return c.body(null, result.status ?? 204);
      } catch (error) {
        const routeError = toRouteErrorResponse(error);
        if (routeError) {
          return c.json(routeError.body, routeError.status);
        }

        throw error;
      }
    }
  };
}

function applyHeaders(app: { header(name: string, value: string): void }, headers?: Record<string, string>) {
  if (!headers) {
    return;
  }

  for (const [name, value] of Object.entries(headers)) {
    app.header(name, value);
  }
}

function decodeHeaderValue(value: string | undefined) {
  if (!value) {
    return value;
  }

  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function resolveServerContext(c: any) {
  const directory = c.req.query("directory") ?? decodeHeaderValue(c.req.header("x-opencode-directory"));
  const workspace = c.req.query("workspace") ?? c.req.header("x-opencode-workspace");

  if (directory === undefined && workspace === undefined) {
    return undefined;
  }

  return ServerContextQuery.parse({
    directory,
    workspace
  });
}
