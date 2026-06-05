import z from "zod";

import { HttpMethod, jsonResponse } from "./contract.js";
import { Vcs } from "../project/index.js";

export namespace RootRouteContract {
  export const Method = {
    Get: HttpMethod.enum.GET,
    Post: HttpMethod.enum.POST
  } as const;

  export const Path = {
    InstanceDispose: "/instance/dispose",
    Paths: "/path",
    Vcs: "/vcs"
  } as const;

  export const DisposeResponse = z.boolean();

  export const PathInfo = z
    .object({
      home: z.string(),
      state: z.string(),
      config: z.string(),
      worktree: z.string(),
      directory: z.string()
    })
    .meta({
      ref: "Path"
    });
  export type PathInfo = z.infer<typeof PathInfo>;

  export const Route = {
    InstanceDispose: {
      method: Method.Post,
      path: Path.InstanceDispose,
      summary: "Dispose instance",
      description: "Clean up and dispose the current OpenCode instance, releasing all resources.",
      operationId: "instance.dispose",
      responses: {
        200: jsonResponse("Instance disposed", DisposeResponse)
      }
    },
    Paths: {
      method: Method.Get,
      path: Path.Paths,
      summary: "Get paths",
      description: "Retrieve the current working directory and related path information for the OpenCode instance.",
      operationId: "path.get",
      responses: {
        200: jsonResponse("Path", PathInfo)
      }
    },
    Vcs: {
      method: Method.Get,
      path: Path.Vcs,
      summary: "Get VCS info",
      description: "Retrieve version control system (VCS) information for the current project, such as git branch.",
      operationId: "vcs.get",
      responses: {
        200: jsonResponse("VCS info", Vcs.Info)
      }
    }
  } as const;
}
