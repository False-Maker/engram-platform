import { Hono } from "hono";

import { createExperimentalJsonRouter } from "./experimental.js";
import { createGlobalEventRouter } from "./global-event.js";
import { createGlobalJsonRouter } from "./global.js";
import { createEventStreamRouter } from "./event.js";
import { createPermissionRouter } from "./permission.js";
import { createProjectRouter } from "./project.js";
import { createPtyConnectRouter } from "./pty-connect.js";
import { createPtyJsonRouter } from "./pty.js";
import { createRootRouter } from "./root.js";
import { createSessionJsonRouter } from "./session.js";
import { createSessionStreamRouter } from "./session-stream.js";
import type { ExperimentalRouteHandlers } from "../experimental-module.js";
import type { GlobalRouteHandlers } from "../global-module.js";
import type { PermissionRouteHandlers } from "../permission-module.js";
import type { ProjectRouteHandlers } from "../project-module.js";
import type { PtyRouteHandlers } from "../pty-module.js";
import type { RootRouteHandlers } from "../root-module.js";
import { ServerRouteMount } from "../registry.js";
import type { SessionRouteHandlers } from "../session-module.js";

export interface JsonServerAppHandlers {
  global?: GlobalRouteHandlers;
  project?: ProjectRouteHandlers;
  pty?: PtyRouteHandlers;
  experimental?: ExperimentalRouteHandlers;
  session?: SessionRouteHandlers;
  permission?: PermissionRouteHandlers;
  root?: RootRouteHandlers;
}

export function createJsonServerApp(handlers: JsonServerAppHandlers) {
  const app = new Hono();

  if (handlers.global) {
    app.route(ServerRouteMount.Global, createGlobalJsonRouter(handlers.global));
  }

  if (handlers.project) {
    app.route(ServerRouteMount.Project, createProjectRouter(handlers.project));
  }

  if (handlers.pty) {
    app.route(ServerRouteMount.Pty, createPtyJsonRouter(handlers.pty));
  }

  if (handlers.experimental) {
    app.route(ServerRouteMount.Experimental, createExperimentalJsonRouter(handlers.experimental));
  }

  if (handlers.session) {
    app.route(ServerRouteMount.Session, createSessionJsonRouter(handlers.session));
  }

  if (handlers.permission) {
    app.route(ServerRouteMount.Permission, createPermissionRouter(handlers.permission));
  }

  if (handlers.root) {
    app.route(ServerRouteMount.Root, createRootRouter(handlers.root));
  }

  return app;
}

export interface StreamServerAppHandlers {
  event?: { Subscribe: import("hono").Handler };
  global?: { Event: import("hono").Handler };
  session?: { Prompt: import("hono").Handler; PromptAsync: import("hono").Handler };
  pty?: { Connect: import("hono").Handler };
}

export function createStreamServerApp(handlers: StreamServerAppHandlers) {
  const app = new Hono();

  if (handlers.event) {
    app.route(ServerRouteMount.Event, createEventStreamRouter(handlers.event));
  }

  if (handlers.global) {
    app.route(ServerRouteMount.Global, createGlobalEventRouter(handlers.global));
  }

  if (handlers.session) {
    app.route(ServerRouteMount.Session, createSessionStreamRouter(handlers.session));
  }

  if (handlers.pty) {
    app.route(ServerRouteMount.Pty, createPtyConnectRouter(handlers.pty));
  }

  return app;
}
