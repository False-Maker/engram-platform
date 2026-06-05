import { mountPath } from "./contract.js";
import { createJsonServerApp } from "./hono/app.js";
import { ServerRouteMount } from "./registry.js";
import { ExperimentalRouteContract } from "./experimental-contract.js";
import { GlobalRouteContract } from "./global-contract.js";
import { PermissionRouteContract } from "./permission-contract.js";
import { ProjectRouteContract } from "./project-contract.js";
import { PtyRouteContract } from "./pty-contract.js";
import { RootRouteContract } from "./root-contract.js";
import { SessionRouteContract } from "./session-contract.js";
import type { ExperimentalRouteHandlers } from "./experimental-module.js";
import type { GlobalRouteHandlers } from "./global-module.js";
import type { PermissionRouteHandlers } from "./permission-module.js";
import type { ProjectRouteHandlers } from "./project-module.js";
import type { PtyRouteHandlers } from "./pty-module.js";
import type { RootRouteHandlers } from "./root-module.js";
import type { SessionRouteHandlers } from "./session-module.js";

export interface UpstreamHttpOptions {
  baseUrl: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
}

type ContextInput = { context?: { directory?: string; workspace?: string } };

type RequestInitInput = {
  method: string;
  path: string;
  params?: Record<string, string | number>;
  query?: Record<string, unknown>;
  body?: unknown;
};

function trimTrailingSlash(value: string) {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}

function replacePathParams(pathname: string, params?: Record<string, string | number>) {
  if (!params) {
    return pathname;
  }

  return Object.entries(params).reduce(
    (result, [key, value]) => result.replaceAll(`:${key}`, encodeURIComponent(String(value))),
    pathname
  );
}

function appendQuery(url: URL, query?: Record<string, unknown>) {
  if (!query) {
    return;
  }

  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        if (item === undefined || item === null) {
          continue;
        }
        url.searchParams.append(key, String(item));
      }
      continue;
    }

    url.searchParams.set(key, String(value));
  }
}

function contextQuery(input: ContextInput) {
  return {
    directory: input.context?.directory,
    workspace: input.context?.workspace
  };
}

async function requestJson(
  options: UpstreamHttpOptions,
  input: RequestInitInput
) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const url = new URL(trimTrailingSlash(options.baseUrl) + replacePathParams(input.path, input.params));
  appendQuery(url, input.query);

  const response = await fetchImpl(url.toString(), {
    method: input.method,
    headers: {
      ...(input.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.headers ?? {})
    },
    body: input.body !== undefined ? JSON.stringify(input.body) : undefined
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(text || `Upstream request failed: ${response.status} ${response.statusText}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json() : undefined;

  return {
    body,
    response
  };
}

async function parseJson<T>(
  schema: { parse(input: unknown): T },
  options: UpstreamHttpOptions,
  input: RequestInitInput
) {
  const result = await requestJson(options, input);
  return {
    body: schema.parse(result.body),
    response: result.response
  };
}

function messagePageHeaders(response: Response) {
  const cursor = response.headers.get("x-next-cursor") ?? undefined;
  const link = response.headers.get("link") ?? undefined;
  if (!cursor || !link) {
    return;
  }

  return SessionRouteContract.MessagePageHeaders.parse({
    [SessionRouteContract.MessagePageHeaderNames.Expose]: SessionRouteContract.MessagePageExposeHeaders,
    [SessionRouteContract.MessagePageHeaderNames.Link]: link,
    [SessionRouteContract.MessagePageHeaderNames.NextCursor]: cursor
  });
}

function globalSessionHeaders(response: Response) {
  const cursor = response.headers.get("x-next-cursor") ?? undefined;
  return ExperimentalRouteContract.buildGlobalSessionHeaders(cursor ? Number(cursor) : undefined);
}

function path(base: string, routePath: string) {
  return mountPath(base, routePath);
}

export function createUpstreamSessionHandlers(options: UpstreamHttpOptions): SessionRouteHandlers {
  return {
    async List(input) {
      const result = await parseJson(
        SessionRouteContract.SessionListResponse,
        options,
        {
          method: SessionRouteContract.Route.List.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.List.path),
          query: {
            ...contextQuery(input),
            ...input.query
          }
        }
      );
      return { body: result.body };
    },
    async Status(input) {
      const result = await parseJson(
        SessionRouteContract.StatusResponse,
        options,
        {
          method: SessionRouteContract.Route.Status.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Status.path),
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Get(input) {
      const result = await parseJson(
        SessionRouteContract.SessionInfoResponse,
        options,
        {
          method: SessionRouteContract.Route.Get.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Get.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Children(input) {
      const result = await parseJson(
        SessionRouteContract.SessionChildrenResponse,
        options,
        {
          method: SessionRouteContract.Route.Children.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Children.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Todo(input) {
      const result = await parseJson(
        SessionRouteContract.TodoListResponse,
        options,
        {
          method: SessionRouteContract.Route.Todo.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Todo.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Create(input) {
      const result = await parseJson(
        SessionRouteContract.SessionInfoResponse,
        options,
        {
          method: SessionRouteContract.Route.Create.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Create.path),
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Delete(input) {
      const result = await parseJson(
        SessionRouteContract.BooleanResponse,
        options,
        {
          method: SessionRouteContract.Route.Delete.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Delete.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Update(input) {
      const result = await parseJson(
        SessionRouteContract.SessionInfoResponse,
        options,
        {
          method: SessionRouteContract.Route.Update.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Update.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Initialize(input) {
      const result = await parseJson(
        SessionRouteContract.BooleanResponse,
        options,
        {
          method: SessionRouteContract.Route.Initialize.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Initialize.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Fork(input) {
      const result = await parseJson(
        SessionRouteContract.SessionInfoResponse,
        options,
        {
          method: SessionRouteContract.Route.Fork.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Fork.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Abort(input) {
      const result = await parseJson(
        SessionRouteContract.BooleanResponse,
        options,
        {
          method: SessionRouteContract.Route.Abort.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Abort.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Share(input) {
      const result = await parseJson(
        SessionRouteContract.SessionInfoResponse,
        options,
        {
          method: SessionRouteContract.Route.Share.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Share.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Diff(input) {
      const result = await parseJson(
        SessionRouteContract.DiffResponse,
        options,
        {
          method: SessionRouteContract.Route.Diff.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Diff.path),
          params: { sessionID: input.params!.sessionID },
          query: {
            ...contextQuery(input),
            ...input.query
          }
        }
      );
      return { body: result.body };
    },
    async Unshare(input) {
      const result = await parseJson(
        SessionRouteContract.SessionInfoResponse,
        options,
        {
          method: SessionRouteContract.Route.Unshare.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Unshare.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Summarize(input) {
      const result = await parseJson(
        SessionRouteContract.BooleanResponse,
        options,
        {
          method: SessionRouteContract.Route.Summarize.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Summarize.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Messages(input) {
      const result = await parseJson(
        SessionRouteContract.MessageListResponse,
        options,
        {
          method: SessionRouteContract.Route.Messages.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Messages.path),
          params: { sessionID: input.params!.sessionID },
          query: {
            ...contextQuery(input),
            ...input.query
          }
        }
      );
      return {
        body: result.body,
        headers: messagePageHeaders(result.response)
      };
    },
    async Message(input) {
      const result = await parseJson(
        SessionRouteContract.MessageResponse,
        options,
        {
          method: SessionRouteContract.Route.Message.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Message.path),
          params: {
            sessionID: input.params!.sessionID,
            messageID: input.params!.messageID
          },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async RuntimeToolState(input) {
      const result = await parseJson(
        SessionRouteContract.PendingRuntimeToolStateResponse,
        options,
        {
          method: SessionRouteContract.Route.RuntimeToolState.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.RuntimeToolState.path),
          params: {
            sessionID: input.params!.sessionID,
            callID: input.params!.callID
          },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async DeleteMessage(input) {
      const result = await parseJson(
        SessionRouteContract.DeleteMessageResponse,
        options,
        {
          method: SessionRouteContract.Route.DeleteMessage.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.DeleteMessage.path),
          params: {
            sessionID: input.params!.sessionID,
            messageID: input.params!.messageID
          },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async DeletePart(input) {
      const result = await parseJson(
        SessionRouteContract.DeletePartResponse,
        options,
        {
          method: SessionRouteContract.Route.DeletePart.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.DeletePart.path),
          params: {
            sessionID: input.params!.sessionID,
            messageID: input.params!.messageID,
            partID: input.params!.partID
          },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async UpdatePart(input) {
      const result = await parseJson(
        SessionRouteContract.UpdatePartResponse,
        options,
        {
          method: SessionRouteContract.Route.UpdatePart.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.UpdatePart.path),
          params: {
            sessionID: input.params!.sessionID,
            messageID: input.params!.messageID,
            partID: input.params!.partID
          },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Prompt() {
      throw new Error("Use stream handlers for session.prompt");
    },
    async PromptAsync() {
      throw new Error("Use stream handlers for session.prompt_async");
    },
    async Command(input) {
      const result = await parseJson(
        SessionRouteContract.CommandResponse,
        options,
        {
          method: SessionRouteContract.Route.Command.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Command.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Shell(input) {
      const result = await parseJson(
        SessionRouteContract.AssistantResponse,
        options,
        {
          method: SessionRouteContract.Route.Shell.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Shell.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Revert(input) {
      const result = await parseJson(
        SessionRouteContract.SessionInfoResponse,
        options,
        {
          method: SessionRouteContract.Route.Revert.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Revert.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Unrevert(input) {
      const result = await parseJson(
        SessionRouteContract.SessionInfoResponse,
        options,
        {
          method: SessionRouteContract.Route.Unrevert.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.Unrevert.path),
          params: { sessionID: input.params!.sessionID },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async PermissionRespond(input) {
      const result = await parseJson(
        SessionRouteContract.BooleanResponse,
        options,
        {
          method: SessionRouteContract.Route.PermissionRespond.method,
          path: path(ServerRouteMount.Session, SessionRouteContract.Route.PermissionRespond.path),
          params: {
            sessionID: input.params!.sessionID,
            permissionID: input.params!.permissionID
          },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    }
  };
}

export function createUpstreamProjectHandlers(options: UpstreamHttpOptions): ProjectRouteHandlers {
  return {
    async List(input) {
      const result = await parseJson(
        ProjectRouteContract.ListResponse,
        options,
        {
          method: ProjectRouteContract.Route.List.method,
          path: path(ServerRouteMount.Project, ProjectRouteContract.Route.List.path),
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Current(input) {
      const result = await parseJson(
        ProjectRouteContract.CurrentResponse,
        options,
        {
          method: ProjectRouteContract.Route.Current.method,
          path: path(ServerRouteMount.Project, ProjectRouteContract.Route.Current.path),
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async InitGit(input) {
      const result = await parseJson(
        ProjectRouteContract.InitGitResponse,
        options,
        {
          method: ProjectRouteContract.Route.InitGit.method,
          path: path(ServerRouteMount.Project, ProjectRouteContract.Route.InitGit.path),
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Update(input) {
      const result = await parseJson(
        ProjectRouteContract.UpdateResponse,
        options,
        {
          method: ProjectRouteContract.Route.Update.method,
          path: path(ServerRouteMount.Project, ProjectRouteContract.Route.Update.path),
          params: { projectID: input.params!.projectID },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    }
  };
}

export function createUpstreamPermissionHandlers(options: UpstreamHttpOptions): PermissionRouteHandlers {
  return {
    async Reply(input) {
      const result = await parseJson(
        PermissionRouteContract.ReplyResponse,
        options,
        {
          method: PermissionRouteContract.Route.Reply.method,
          path: path(ServerRouteMount.Permission, PermissionRouteContract.Route.Reply.path),
          params: { requestID: input.params!.requestID },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async List(input) {
      const result = await parseJson(
        PermissionRouteContract.ListResponse,
        options,
        {
          method: PermissionRouteContract.Route.List.method,
          path: path(ServerRouteMount.Permission, PermissionRouteContract.Route.List.path),
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    }
  };
}

export function createUpstreamPtyHandlers(options: UpstreamHttpOptions): PtyRouteHandlers {
  return {
    async List(input) {
      const result = await parseJson(
        PtyRouteContract.ListResponse,
        options,
        {
          method: PtyRouteContract.Route.List.method,
          path: path(ServerRouteMount.Pty, PtyRouteContract.Route.List.path),
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Create(input) {
      const result = await parseJson(
        PtyRouteContract.CreateResponse,
        options,
        {
          method: PtyRouteContract.Route.Create.method,
          path: path(ServerRouteMount.Pty, PtyRouteContract.Route.Create.path),
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Get(input) {
      const result = await parseJson(
        PtyRouteContract.GetResponse,
        options,
        {
          method: PtyRouteContract.Route.Get.method,
          path: path(ServerRouteMount.Pty, PtyRouteContract.Route.Get.path),
          params: { ptyID: input.params!.ptyID },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Update(input) {
      const result = await parseJson(
        PtyRouteContract.UpdateResponse,
        options,
        {
          method: PtyRouteContract.Route.Update.method,
          path: path(ServerRouteMount.Pty, PtyRouteContract.Route.Update.path),
          params: { ptyID: input.params!.ptyID },
          query: contextQuery(input),
          body: input.body
        }
      );
      return { body: result.body };
    },
    async Remove(input) {
      const result = await parseJson(
        PtyRouteContract.RemoveResponse,
        options,
        {
          method: PtyRouteContract.Route.Remove.method,
          path: path(ServerRouteMount.Pty, PtyRouteContract.Route.Remove.path),
          params: { ptyID: input.params!.ptyID },
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Connect() {
      throw new Error("Use websocket handlers for pty.connect");
    }
  };
}

export function createUpstreamRootHandlers(options: UpstreamHttpOptions): RootRouteHandlers {
  return {
    async InstanceDispose(input) {
      const result = await parseJson(
        RootRouteContract.DisposeResponse,
        options,
        {
          method: RootRouteContract.Route.InstanceDispose.method,
          path: path(ServerRouteMount.Root, RootRouteContract.Route.InstanceDispose.path),
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Paths(input) {
      const result = await parseJson(
        RootRouteContract.PathInfo,
        options,
        {
          method: RootRouteContract.Route.Paths.method,
          path: path(ServerRouteMount.Root, RootRouteContract.Route.Paths.path),
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    },
    async Vcs(input) {
      const result = await parseJson(
        RootRouteContract.Route.Vcs.responses[200].content["application/json"].schema,
        options,
        {
          method: RootRouteContract.Route.Vcs.method,
          path: path(ServerRouteMount.Root, RootRouteContract.Route.Vcs.path),
          query: contextQuery(input)
        }
      );
      return { body: result.body };
    }
  };
}

export function createUpstreamJsonServerApp(options: UpstreamHttpOptions) {
  return createJsonServerApp({
    project: createUpstreamProjectHandlers(options),
    pty: createUpstreamPtyHandlers(options),
    session: createUpstreamSessionHandlers(options),
    permission: createUpstreamPermissionHandlers(options),
    root: createUpstreamRootHandlers(options)
  });
}
