import { HttpMethod, jsonResponse } from "./contract.js";
import { errors } from "./error.js";
import { Session } from "../session/index.js";
import { Worktree } from "../worktree/index.js";
import z from "zod";

export namespace ExperimentalRouteContract {
  export const Method = {
    Get: HttpMethod.enum.GET,
    Post: HttpMethod.enum.POST,
    Delete: HttpMethod.enum.DELETE
  } as const;

  export const Path = {
    WorktreeCreate: "/worktree",
    WorktreeList: "/worktree",
    WorktreeRemove: "/worktree",
    WorktreeReset: "/worktree/reset",
    SessionList: "/session"
  } as const;

  export const buildGlobalSessionHeaders = Session.globalListHeaders;

  export const WorktreeListResponse = z.array(z.string());
  export const WorktreeRemoveResponse = z.boolean();
  export const WorktreeResetResponse = z.boolean();

  export const SessionListQuery = Session.GlobalListInput.extend({
    roots: z.coerce.boolean().optional().meta({ description: "Only return root sessions (no parentID)" }),
    start: z.coerce
      .number()
      .optional()
      .meta({ description: "Filter sessions updated on or after this timestamp (milliseconds since epoch)" }),
    cursor: z.coerce
      .number()
      .optional()
      .meta({ description: "Return sessions updated before this timestamp (milliseconds since epoch)" }),
    limit: z.coerce.number().optional().meta({ description: "Maximum number of sessions to return" }),
    archived: z.coerce.boolean().optional().meta({ description: "Include archived sessions (default false)" }),
    directory: Session.GlobalListInput.shape.directory.meta({ description: "Filter sessions by project directory" }),
    search: Session.GlobalListInput.shape.search.meta({ description: "Filter sessions by title (case-insensitive)" })
  });
  export type SessionListQuery = z.infer<typeof SessionListQuery>;

  export const Route = {
    WorktreeCreate: {
      method: Method.Post,
      path: Path.WorktreeCreate,
      summary: "Create worktree",
      description: "Create a new git worktree for the current project and run any configured startup scripts.",
      operationId: "worktree.create",
      body: Worktree.CreateInput,
      responses: {
        200: jsonResponse("Worktree created", Worktree.Info),
        ...errors(400)
      }
    },
    WorktreeList: {
      method: Method.Get,
      path: Path.WorktreeList,
      summary: "List worktrees",
      description: "List all sandbox worktrees for the current project.",
      operationId: "worktree.list",
      responses: {
        200: jsonResponse("List of worktree directories", WorktreeListResponse)
      }
    },
    WorktreeRemove: {
      method: Method.Delete,
      path: Path.WorktreeRemove,
      summary: "Remove worktree",
      description: "Remove a git worktree and delete its branch.",
      operationId: "worktree.remove",
      body: Worktree.RemoveInput,
      responses: {
        200: jsonResponse("Worktree removed", WorktreeRemoveResponse),
        ...errors(400)
      }
    },
    WorktreeReset: {
      method: Method.Post,
      path: Path.WorktreeReset,
      summary: "Reset worktree",
      description: "Reset a worktree branch to the primary default branch.",
      operationId: "worktree.reset",
      body: Worktree.ResetInput,
      responses: {
        200: jsonResponse("Worktree reset", WorktreeResetResponse),
        ...errors(400)
      }
    },
    SessionList: {
      method: Method.Get,
      path: Path.SessionList,
      summary: "List sessions",
      description:
        "Get a list of all OpenCode sessions across projects, sorted by most recently updated. Archived sessions are excluded by default.",
      operationId: "experimental.session.list",
      query: SessionListQuery,
      responseHeaders: Session.GlobalListHeaders,
      responses: {
        200: jsonResponse("List of sessions", Session.GlobalInfo.array())
      }
    }
  } as const;
}
