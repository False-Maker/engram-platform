import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";

import type { ExecutableRouteEntry, RouteExecutionResult, RouteValidatorSpec } from "../adapter.js";
import { ServerContextQuery } from "../contract.js";
import { toRouteErrorResponse } from "../error.js";
import { mountValidatedRoute } from "./validated.js";

type JsonRouteEntry = ExecutableRouteEntry<any, RouteExecutionResult<any, Record<string, string> | undefined>>;

function hasValidator(validators: RouteValidatorSpec[], target: RouteValidatorSpec["target"]) {
  return validators.some((validator) => validator.target === target);
}

function validatorMiddleware(validator: RouteValidatorSpec) {
  return zValidator(validator.target as "param" | "query" | "json", validator.schema as any);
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

export function mountJsonRoute(app: Hono, entry: JsonRouteEntry) {
  const handler = async (c: any) => {
    try {
      const result = await entry.route.execute({
        params: hasValidator(entry.route.spec.validators, "param") ? c.req.valid("param") : undefined,
        query: hasValidator(entry.route.spec.validators, "query") ? c.req.valid("query") : undefined,
        body: hasValidator(entry.route.spec.validators, "json") ? c.req.valid("json") : undefined,
        context: resolveServerContext(c),
        requestUrl: c.req.url
      });

      applyHeaders(c, result.headers);

      if (result.body === undefined && result.status === 204) {
        return c.body(null, 204);
      }

      return c.json(result.body, result.status ?? 200);
    } catch (error) {
      const routeError = toRouteErrorResponse(error);
      if (routeError) {
        return c.json(routeError.body, routeError.status);
      }

      throw error;
    }
  };

  return mountValidatedRoute(app, entry, handler);
}

export function mountJsonRoutes<Routes extends Record<string, JsonRouteEntry>>(app: Hono, routes: Routes) {
  for (const route of Object.values(routes)) {
    mountJsonRoute(app, route);
  }
  return app;
}
