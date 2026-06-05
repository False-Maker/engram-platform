import { EventRouteContract } from "./event-contract.js";
import { ExperimentalRouteContract } from "./experimental-contract.js";
import { GlobalRouteContract } from "./global-contract.js";
import { PermissionRouteContract } from "./permission-contract.js";
import { ProjectRouteContract } from "./project-contract.js";
import { PtyRouteContract } from "./pty-contract.js";
import { RootRouteContract } from "./root-contract.js";
import { SessionRouteContract } from "./session-contract.js";
import { ServerContextQuery, mountPath } from "./contract.js";

type RouteCollection = Record<string, { method: string; path: string; operationId: string }>;

export type ServerRouteGroup = keyof typeof ServerRouteRegistry;

export const ServerRoutePhase = {
  PreContext: "pre_context",
  InstanceContext: "instance_context"
} as const;

export type ServerRoutePhase = (typeof ServerRoutePhase)[keyof typeof ServerRoutePhase];

export interface ServerRouteDescriptor {
  group: ServerRouteGroup;
  name: string;
  basePath: string;
  fullPath: string;
  method: string;
  operationId: string;
  phase: ServerRoutePhase;
  usesServerContext: boolean;
  contextQuery?: typeof ServerContextQuery;
}

export const ServerRouteMount = {
  Global: "/global",
  Project: "/project",
  Pty: "/pty",
  Experimental: "/experimental",
  Session: "/session",
  Permission: "/permission",
  Event: "/",
  Root: "/"
} as const;

export const ServerRouteRegistry = {
  global: {
    basePath: ServerRouteMount.Global,
    phase: ServerRoutePhase.PreContext,
    usesServerContext: false,
    routes: GlobalRouteContract.Route
  },
  project: {
    basePath: ServerRouteMount.Project,
    phase: ServerRoutePhase.InstanceContext,
    usesServerContext: true,
    routes: ProjectRouteContract.Route
  },
  pty: {
    basePath: ServerRouteMount.Pty,
    phase: ServerRoutePhase.InstanceContext,
    usesServerContext: true,
    routes: PtyRouteContract.Route
  },
  experimental: {
    basePath: ServerRouteMount.Experimental,
    phase: ServerRoutePhase.InstanceContext,
    usesServerContext: true,
    routes: ExperimentalRouteContract.Route
  },
  session: {
    basePath: ServerRouteMount.Session,
    phase: ServerRoutePhase.InstanceContext,
    usesServerContext: true,
    routes: SessionRouteContract.Route
  },
  permission: {
    basePath: ServerRouteMount.Permission,
    phase: ServerRoutePhase.InstanceContext,
    usesServerContext: true,
    routes: PermissionRouteContract.Route
  },
  event: {
    basePath: ServerRouteMount.Event,
    phase: ServerRoutePhase.InstanceContext,
    usesServerContext: true,
    routes: EventRouteContract.Route
  },
  root: {
    basePath: ServerRouteMount.Root,
    phase: ServerRoutePhase.InstanceContext,
    usesServerContext: true,
    routes: RootRouteContract.Route
  }
} as const;

export const ServerRouteOrder = [
  "global",
  "project",
  "pty",
  "experimental",
  "session",
  "permission",
  "event",
  "root"
] as const satisfies readonly ServerRouteGroup[];

export function flattenRoutes() {
  return Object.entries(ServerRouteRegistry).flatMap(([group, entry]) =>
    Object.entries(entry.routes as RouteCollection).map(([name, route]) => ({
      group: group as ServerRouteGroup,
      name,
      basePath: entry.basePath,
      fullPath: mountPath(entry.basePath, route.path),
      method: route.method,
      operationId: route.operationId,
      phase: entry.phase,
      usesServerContext: entry.usesServerContext,
      contextQuery: entry.usesServerContext ? ServerContextQuery : undefined
    }))
  );
}

export function getRouteByOperationId(operationId: string) {
  return flattenRoutes().find((route) => route.operationId === operationId);
}

export function listOperationIds() {
  return flattenRoutes().map((route) => route.operationId);
}

export function orderedRouteGroups() {
  return ServerRouteOrder.map((name) => ({
    name,
    ...ServerRouteRegistry[name]
  }));
}
