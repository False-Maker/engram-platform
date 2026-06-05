import z from "zod";

import { Permission } from "../permission/index.js";
import { PermissionID } from "../permission/schema.js";
import { HttpMethod, jsonResponse } from "./contract.js";
import { BadRequestError, ErrorResponse, errors } from "./error.js";

export namespace PermissionRouteContract {
  export const Method = {
    Get: HttpMethod.enum.GET,
    Post: HttpMethod.enum.POST
  } as const;

  export const Path = {
    List: "/",
    Reply: "/:requestID/reply"
  } as const;

  export const RequestParams = z.object({
    requestID: PermissionID.zod
  });
  export type RequestParams = z.infer<typeof RequestParams>;

  export const ReplyBody = Permission.ReplyInput.omit({
    requestID: true
  });
  export type ReplyBody = z.infer<typeof ReplyBody>;

  export const ListResponse = Permission.Request.array();
  export const ReplyResponse = z.boolean();
  export const BadRequestErrorResponse = BadRequestError;
  export const ErrorResponseUnion = ErrorResponse;

  export const Route = {
    Reply: {
      method: Method.Post,
      path: Path.Reply,
      summary: "Respond to permission request",
      description: "Approve or deny a permission request from the AI assistant.",
      operationId: "permission.reply",
      params: RequestParams,
      body: ReplyBody,
      responses: {
        200: jsonResponse("Permission processed successfully", ReplyResponse),
        ...errors(400, 404)
      }
    },
    List: {
      method: Method.Get,
      path: Path.List,
      summary: "List pending permissions",
      description: "Get all pending permission requests across all sessions.",
      operationId: "permission.list",
      responses: {
        200: jsonResponse("List of pending permissions", ListResponse)
      }
    }
  } as const;
}
