import { Bus, BusEvent } from "../bus/index.js";
import { Event } from "./event.js";
import { HttpMethod, SSE_STREAM_HEADERS, eventStreamResponse } from "./contract.js";

void Bus.InstanceDisposed;
void Event.Connected;
void Event.Heartbeat;
void Event.Disposed;
void Event.RuntimeCleanup;
void Event.RuntimeWriteBlocked;

export namespace EventRouteContract {
  export const Method = {
    Get: HttpMethod.enum.GET
  } as const;

  export const Path = {
    Subscribe: "/event"
  } as const;

  export const StreamHeaders = SSE_STREAM_HEADERS;
  export const StreamResponse = BusEvent.payloads();

  export const Route = {
    Subscribe: {
      method: Method.Get,
      path: Path.Subscribe,
      summary: "Subscribe to events",
      description: "Get events",
      operationId: "event.subscribe",
      responseHeaders: StreamHeaders,
      responses: {
        200: eventStreamResponse("Event stream", StreamResponse)
      }
    }
  } as const;
}
