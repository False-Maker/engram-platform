import z from "zod";

import { Bus, BusEvent } from "../bus/index.js";
import { EVENT_STREAM_MEDIA_TYPE, HttpMethod, SSE_STREAM_HEADERS, eventStreamResponse, jsonResponse } from "./contract.js";
import { BadRequestError, ErrorResponse, errors } from "./error.js";
import { Event } from "./event.js";

void Bus.InstanceDisposed;
void Event.Connected;
void Event.Heartbeat;
void Event.Disposed;

export namespace GlobalRouteContract {
  export const Method = {
    Get: HttpMethod.enum.GET,
    Post: HttpMethod.enum.POST
  } as const;

  export const Path = {
    Health: "/health",
    Event: "/event",
    Dispose: "/dispose",
    Upgrade: "/upgrade"
  } as const;

  export const HealthResponse = z
    .object({
      healthy: z.literal(true),
      version: z.string()
    })
    .meta({
      ref: "GlobalHealth"
    });
  export type HealthResponse = z.infer<typeof HealthResponse>;

  export const EventResponse = z
    .object({
      directory: z.string(),
      payload: BusEvent.payloads()
    })
    .meta({
      ref: "GlobalEvent"
    });
  export type EventResponse = z.infer<typeof EventResponse>;

  export const DisposeResponse = z.boolean();

  export const UpgradeBody = z.object({
    target: z.string().optional()
  });
  export type UpgradeBody = z.infer<typeof UpgradeBody>;

  export const UpgradeSuccess = z.object({
    success: z.literal(true),
    version: z.string()
  });
  export type UpgradeSuccess = z.infer<typeof UpgradeSuccess>;

  export const UpgradeFailure = z.object({
    success: z.literal(false),
    error: z.string()
  });
  export type UpgradeFailure = z.infer<typeof UpgradeFailure>;

  export const UpgradeResponse = z.union([UpgradeSuccess, UpgradeFailure]).meta({
    ref: "GlobalUpgradeResult"
  });
  export type UpgradeResponse = z.infer<typeof UpgradeResponse>;

  export const StreamHeaders = SSE_STREAM_HEADERS;
  export const StreamMediaType = EVENT_STREAM_MEDIA_TYPE;
  export const BadRequestErrorResponse = BadRequestError;
  export const ErrorResponseUnion = ErrorResponse;

  export const Route = {
    Health: {
      method: Method.Get,
      path: Path.Health,
      summary: "Get health",
      description: "Get health information about the OpenCode server.",
      operationId: "global.health",
      responses: {
        200: jsonResponse("Health information", HealthResponse)
      }
    },
    Event: {
      method: Method.Get,
      path: Path.Event,
      summary: "Get global events",
      description: "Subscribe to global events from the OpenCode system using server-sent events.",
      operationId: "global.event",
      responseHeaders: StreamHeaders,
      responses: {
        200: eventStreamResponse("Event stream", EventResponse)
      }
    },
    Dispose: {
      method: Method.Post,
      path: Path.Dispose,
      summary: "Dispose instance",
      description: "Clean up and dispose all OpenCode instances, releasing all resources.",
      operationId: "global.dispose",
      responses: {
        200: jsonResponse("Global disposed", DisposeResponse)
      }
    },
    Upgrade: {
      method: Method.Post,
      path: Path.Upgrade,
      summary: "Upgrade opencode",
      description: "Upgrade opencode to the specified version or latest if not specified.",
      operationId: "global.upgrade",
      body: UpgradeBody,
      responses: {
        200: jsonResponse("Upgrade result", UpgradeResponse),
        ...errors(400)
      }
    }
  } as const;
}
