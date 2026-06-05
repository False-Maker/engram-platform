import z from "zod";

import { Project } from "../project/index.js";
import { ProjectID } from "../project/schema.js";
import { HttpMethod, jsonResponse } from "./contract.js";
import { BadRequestError, ErrorResponse, errors } from "./error.js";

export namespace ProjectRouteContract {
  export const Method = {
    Get: HttpMethod.enum.GET,
    Post: HttpMethod.enum.POST,
    Patch: HttpMethod.enum.PATCH
  } as const;

  export const Path = {
    List: "/",
    Current: "/current",
    InitGit: "/git/init",
    Update: "/:projectID"
  } as const;

  export const Params = z.object({
    projectID: ProjectID.zod
  });
  export type Params = z.infer<typeof Params>;

  export const UpdateBody = Project.UpdateInput.omit({
    projectID: true
  });
  export type UpdateBody = z.infer<typeof UpdateBody>;

  export const ListResponse = Project.Info.array();
  export const CurrentResponse = Project.Info;
  export const InitGitResponse = Project.Info;
  export const UpdateResponse = Project.Info;
  export const BadRequestErrorResponse = BadRequestError;
  export const ErrorResponseUnion = ErrorResponse;

  export const Route = {
    List: {
      method: Method.Get,
      path: Path.List,
      summary: "List all projects",
      description: "Get a list of projects that have been opened with OpenCode.",
      operationId: "project.list",
      responses: {
        200: jsonResponse("List of projects", ListResponse)
      }
    },
    Current: {
      method: Method.Get,
      path: Path.Current,
      summary: "Get current project",
      description: "Retrieve the currently active project that OpenCode is working with.",
      operationId: "project.current",
      responses: {
        200: jsonResponse("Current project information", CurrentResponse)
      }
    },
    InitGit: {
      method: Method.Post,
      path: Path.InitGit,
      summary: "Initialize git repository",
      description: "Create a git repository for the current project and return the refreshed project info.",
      operationId: "project.initGit",
      responses: {
        200: jsonResponse("Project information after git initialization", InitGitResponse)
      }
    },
    Update: {
      method: Method.Patch,
      path: Path.Update,
      summary: "Update project",
      description: "Update project properties such as name, icon, and commands.",
      operationId: "project.update",
      params: Params,
      body: UpdateBody,
      responses: {
        200: jsonResponse("Updated project information", UpdateResponse),
        ...errors(400, 404)
      }
    }
  } as const;
}
