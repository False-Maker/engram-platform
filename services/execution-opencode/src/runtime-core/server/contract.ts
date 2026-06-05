import z from "zod";

import { WorkspaceID } from "../control-plane/schema.js";

export const JSON_MEDIA_TYPE = "application/json" as const;
export const EVENT_STREAM_MEDIA_TYPE = "text/event-stream" as const;
export const HttpMethod = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).meta({
  ref: "HttpMethod"
});
export type HttpMethod = z.infer<typeof HttpMethod>;
export const JSON_CONTENT_TYPE_HEADERS = {
  "Content-Type": JSON_MEDIA_TYPE
} as const;
export const SSE_STREAM_HEADERS = {
  "X-Accel-Buffering": "no",
  "X-Content-Type-Options": "nosniff"
} as const;

export function jsonContent<T extends z.ZodTypeAny>(schema: T) {
  return {
    [JSON_MEDIA_TYPE]: {
      schema
    }
  } as const;
}

export function jsonResponse<T extends z.ZodTypeAny>(description: string, schema: T) {
  return {
    description,
    content: jsonContent(schema)
  } as const;
}

export function eventStreamContent<T extends z.ZodTypeAny>(schema: T) {
  return {
    [EVENT_STREAM_MEDIA_TYPE]: {
      schema
    }
  } as const;
}

export function eventStreamResponse<T extends z.ZodTypeAny>(description: string, schema: T) {
  return {
    description,
    content: eventStreamContent(schema)
  } as const;
}

export function noContentResponse(description: string) {
  return {
    description
  } as const;
}

export const ServerContextQuery = z.object({
  directory: z.string().optional(),
  workspace: WorkspaceID.zod.optional()
});
export type ServerContextQuery = z.infer<typeof ServerContextQuery>;

export function mountPath(basePath: string, routePath: string) {
  if (basePath === "/" || basePath === "") {
    return routePath;
  }
  if (routePath === "/") {
    return basePath;
  }
  return `${basePath}${routePath}`;
}
