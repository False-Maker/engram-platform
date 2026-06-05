import type { Handler } from "hono";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";

import { createGlobalRouteModule } from "../global-module.js";
import { routeEntries } from "../adapter.js";
import { Event } from "../event.js";
import { GlobalBus } from "../../bus/global.js";
import { mountValidatedRoute } from "./validated.js";
import { AsyncQueue } from "./sse.js";

export function createGlobalEventRouter(handlers: { Event: Handler }) {
  const app = new Hono();
  const module = createGlobalRouteModule({
    Health: async () => ({ body: { healthy: true, version: "" } }),
    Event: async () => ({ body: { directory: "", payload: { type: "", properties: {} } } as any }),
    Dispose: async () => ({ body: true }),
    Upgrade: async () => ({ body: { success: false, error: "" } as const })
  });
  const routes = routeEntries({
    Event: module.Event
  });
  mountValidatedRoute(app, routes.Event, handlers.Event);
  return app;
}

export function createGlobalEventStreamHandlers() {
  return {
    Event: async (c: any) => {
      const queue = new AsyncQueue<string>();
      let closed = false;

      const stop = () => {
        if (closed) {
          return;
        }

        closed = true;
        clearInterval(heartbeat);
        GlobalBus.off("event", handler);
        queue.close();
      };

      const pushEnvelope = (payload: { type: string; properties: unknown }, directory = "") => {
        queue.push(
          JSON.stringify({
            directory,
            payload
          })
        );
      };

      pushEnvelope({
        type: Event.Connected.type,
        properties: {}
      });

      const heartbeat = setInterval(() => {
        pushEnvelope({
          type: Event.Heartbeat.type,
          properties: {}
        });
      }, 10_000);

      const handler = (event: { directory?: string; payload: { type: string; properties: unknown } }) => {
        pushEnvelope(event.payload, event.directory ?? "");
      };

      GlobalBus.on("event", handler);

      c.header("X-Accel-Buffering", "no");
      c.header("X-Content-Type-Options", "nosniff");

      return streamSSE(c, async (stream) => {
        stream.onAbort(stop);

        try {
          for await (const data of queue) {
            await stream.writeSSE({ data });
          }
        } finally {
          stop();
        }
      });
    }
  } as const;
}
