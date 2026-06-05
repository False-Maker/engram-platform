import z from "zod";

import { ServerContextQuery, mountPath } from "./contract.js";
import { ServerRouteRegistry, type ServerRouteGroup } from "./registry.js";

type AnySchema = z.ZodTypeAny;

type AnyRoute = {
  method: string;
  path: string;
  operationId: string;
  summary?: string;
  description?: string;
  tags?: readonly string[];
  deprecated?: boolean;
  params?: AnySchema;
  query?: AnySchema;
  body?: AnySchema;
  responses: Record<number, unknown>;
  responseHeaders?: unknown;
};

export const ValidatorTarget = {
  Param: "param",
  Query: "query",
  Json: "json"
} as const;

export type ValidatorTarget = (typeof ValidatorTarget)[keyof typeof ValidatorTarget];

export interface RouteValidatorSpec {
  target: ValidatorTarget;
  schema: AnySchema;
}

export interface RouteDescribeSpec {
  summary?: string;
  description?: string;
  tags?: readonly string[];
  deprecated?: boolean;
  operationId: string;
  responses: Record<number, unknown>;
  responseHeaders?: unknown;
}

export interface NormalizedRouteSpec extends RouteDescribeSpec {
  group: ServerRouteGroup;
  name: string;
  method: string;
  path: string;
  basePath: string;
  fullPath: string;
  usesServerContext: boolean;
  contextQuery?: typeof ServerContextQuery;
  validators: RouteValidatorSpec[];
}

export type RouteHandlerInput<Route extends AnyRoute> = {
  params: Route["params"] extends AnySchema ? z.output<Route["params"]> : undefined;
  query: Route["query"] extends AnySchema ? z.output<Route["query"]> : undefined;
  body: Route["body"] extends AnySchema ? z.output<Route["body"]> : undefined;
  context?: z.output<typeof ServerContextQuery>;
  requestUrl?: string;
};

export interface RouteExecutionResult<Body = unknown, Headers = Record<string, string> | undefined> {
  status?: number;
  headers?: Headers;
  body: Body;
}

export interface BoundRoute<Route extends AnyRoute = AnyRoute, Result extends RouteExecutionResult = RouteExecutionResult> {
  spec: Route & { validators: RouteValidatorSpec[] };
  execute(input?: {
    params?: unknown;
    query?: unknown;
    body?: unknown;
    context?: unknown;
    requestUrl?: string;
  }): Promise<Result>;
}

export function describeRouteSpec(route: AnyRoute): RouteDescribeSpec {
  return {
    summary: route.summary,
    description: route.description,
    tags: route.tags,
    deprecated: route.deprecated,
    operationId: route.operationId,
    responses: route.responses,
    responseHeaders: route.responseHeaders
  };
}

export interface ExecutableRouteEntry<Route extends AnyRoute = AnyRoute, Result extends RouteExecutionResult = RouteExecutionResult> {
  method: Route["method"];
  path: Route["path"];
  operationId: Route["operationId"];
  route: BoundRoute<Route, Result>;
}

export function validatorSpecs(route: AnyRoute): RouteValidatorSpec[] {
  const result: RouteValidatorSpec[] = [];

  if (route.params) {
    result.push({
      target: ValidatorTarget.Param,
      schema: route.params
    });
  }

  if (route.query) {
    result.push({
      target: ValidatorTarget.Query,
      schema: route.query
    });
  }

  if (route.body) {
    result.push({
      target: ValidatorTarget.Json,
      schema: route.body
    });
  }

  return result;
}

export function normalizeRoutes(): NormalizedRouteSpec[] {
  return Object.entries(ServerRouteRegistry).flatMap(([group, entry]) =>
    Object.entries(entry.routes as Record<string, AnyRoute>).map(([name, route]) => ({
      group: group as ServerRouteGroup,
      name,
      method: route.method,
      path: route.path,
      basePath: entry.basePath,
      fullPath: mountPath(entry.basePath, route.path),
      usesServerContext: entry.usesServerContext,
      contextQuery: entry.usesServerContext ? ServerContextQuery : undefined,
      validators: validatorSpecs(route),
      ...describeRouteSpec(route)
    }))
  );
}

export function routeCatalog() {
  return Object.fromEntries(
    normalizeRoutes().map((route) => [[route.method, route.fullPath].join(" "), route] as const)
  );
}

export function operationCatalog() {
  return Object.fromEntries(normalizeRoutes().map((route) => [route.operationId, route] as const));
}

export function getRouteSpecByOperationId(operationId: string) {
  return operationCatalog()[operationId];
}

export function getRouteSpec(method: string, fullPath: string) {
  return routeCatalog()[[method, fullPath].join(" ")];
}

export function jsonResult<Body, Headers = Record<string, string> | undefined>(
  body: Body,
  init?: {
    status?: number;
    headers?: Headers;
  }
): RouteExecutionResult<Body, Headers> {
  return {
    body,
    status: init?.status,
    headers: init?.headers
  };
}

export function noContentResult<Headers = Record<string, string> | undefined>(
  status = 204,
  headers?: Headers
): RouteExecutionResult<undefined, Headers> {
  return {
    body: undefined,
    status,
    headers
  };
}

export function bindRoute<Route extends AnyRoute, Result extends RouteExecutionResult>(
  spec: Route,
  handler: (input: RouteHandlerInput<Route>) => Result | Promise<Result>
): BoundRoute<Route, Result> {
  const validators = validatorSpecs(spec);

  return {
    spec: {
      ...spec,
      validators
    },
    async execute(input) {
      const params = spec.params ? spec.params.parse(input?.params ?? {}) : undefined;
      const query = spec.query ? spec.query.parse(input?.query ?? {}) : undefined;
      const body = spec.body ? spec.body.parse(input?.body) : undefined;
      const context = input?.context ? ServerContextQuery.parse(input.context) : undefined;
      return handler({
        params,
        query,
        body,
        context,
        requestUrl: input?.requestUrl
      } as RouteHandlerInput<Route>);
    }
  };
}

export function routeEntry<Route extends AnyRoute, Result extends RouteExecutionResult>(
  route: BoundRoute<Route, Result>
): ExecutableRouteEntry<Route, Result> {
  return {
    method: route.spec.method,
    path: route.spec.path,
    operationId: route.spec.operationId,
    route
  };
}

export function routeEntries<Routes extends Record<string, BoundRoute>>(routes: Routes) {
  return Object.fromEntries(
    Object.entries(routes).map(([name, route]) => [name, routeEntry(route)] as const)
  ) as {
    [Name in keyof Routes]: Routes[Name] extends BoundRoute<infer Route, infer Result>
      ? ExecutableRouteEntry<Route, Result>
      : never;
  };
}
