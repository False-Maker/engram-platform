import z from "zod";

import { HttpMethod, jsonResponse } from "./contract.js";
import { errors } from "./error.js";
import { Pty, PtyID } from "../pty/index.js";

export namespace PtyRouteContract {
  export const Method = {
    Get: HttpMethod.enum.GET,
    Post: HttpMethod.enum.POST,
    Put: HttpMethod.enum.PUT,
    Delete: HttpMethod.enum.DELETE
  } as const;

  export const Path = {
    List: "/",
    Create: "/",
    Get: "/:ptyID",
    Update: "/:ptyID",
    Remove: "/:ptyID",
    Connect: "/:ptyID/connect"
  } as const;

  export const Params = z.object({
    ptyID: PtyID.zod
  });
  export type Params = z.infer<typeof Params>;

  export const ConnectQuery = z.object({
    cursor: z.string().optional()
  });
  export type ConnectQuery = z.infer<typeof ConnectQuery>;

  export const ListResponse = Pty.Info.array();
  export const CreateResponse = Pty.Info;
  export const GetResponse = Pty.Info;
  export const UpdateResponse = Pty.Info;
  export const RemoveResponse = z.boolean();
  export const ConnectResponse = z.boolean();

  export const Route = {
    List: {
      method: Method.Get,
      path: Path.List,
      summary: "List PTY sessions",
      description: "Get a list of all active pseudo-terminal (PTY) sessions managed by OpenCode.",
      operationId: "pty.list",
      responses: {
        200: jsonResponse("List of sessions", ListResponse)
      }
    },
    Create: {
      method: Method.Post,
      path: Path.Create,
      summary: "Create PTY session",
      description: "Create a new pseudo-terminal (PTY) session for running shell commands and processes.",
      operationId: "pty.create",
      body: Pty.CreateInput,
      responses: {
        200: jsonResponse("Created session", CreateResponse),
        ...errors(400)
      }
    },
    Get: {
      method: Method.Get,
      path: Path.Get,
      summary: "Get PTY session",
      description: "Retrieve detailed information about a specific pseudo-terminal (PTY) session.",
      operationId: "pty.get",
      params: Params,
      responses: {
        200: jsonResponse("Session info", GetResponse),
        ...errors(404)
      }
    },
    Update: {
      method: Method.Put,
      path: Path.Update,
      summary: "Update PTY session",
      description: "Update properties of an existing pseudo-terminal (PTY) session.",
      operationId: "pty.update",
      params: Params,
      body: Pty.UpdateInput,
      responses: {
        200: jsonResponse("Updated session", UpdateResponse),
        ...errors(400)
      }
    },
    Remove: {
      method: Method.Delete,
      path: Path.Remove,
      summary: "Remove PTY session",
      description: "Remove and terminate a specific pseudo-terminal (PTY) session.",
      operationId: "pty.remove",
      params: Params,
      responses: {
        200: jsonResponse("Session removed", RemoveResponse),
        ...errors(404)
      }
    },
    Connect: {
      method: Method.Get,
      path: Path.Connect,
      summary: "Connect to PTY session",
      description: "Establish a WebSocket connection to interact with a pseudo-terminal (PTY) session in real-time.",
      operationId: "pty.connect",
      params: Params,
      query: ConnectQuery,
      responses: {
        200: jsonResponse("Connected session", ConnectResponse),
        ...errors(404)
      }
    }
  } as const;
}
