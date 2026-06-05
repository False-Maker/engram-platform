import { zValidator } from "@hono/zod-validator";
import type { Handler } from "hono";
import { Hono } from "hono";

import type { ExecutableRouteEntry, RouteValidatorSpec } from "../adapter.js";

type AnyRouteEntry = ExecutableRouteEntry<any, any>;

function validatorMiddleware(validator: RouteValidatorSpec) {
  return zValidator(validator.target as "param" | "query" | "json", validator.schema as any);
}

export function mountValidatedRoute(app: Hono, entry: AnyRouteEntry, handler: Handler) {
  const middlewares = entry.route.spec.validators.map(validatorMiddleware);
  const method = entry.method.toLowerCase();
  (app as any)[method](entry.path, ...middlewares, handler);
  return app;
}
