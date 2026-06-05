import type { Handler } from "hono";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";

import { Bus } from "../../bus/index.js";
import { Event } from "../event.js";
import { createEventRoutes } from "../routes/event.js";
import { ServerContextQuery } from "../contract.js";
import { mountValidatedRoute } from "./validated.js";
import { AsyncQueue } from "./sse.js";

export function createEventStreamRouter(handlers: { Subscribe: Handler }) {
  const app = new Hono();
  const routes = createEventRoutes({ Subscribe: async () => ({ body: undefined }) } as any);
  mountValidatedRoute(app, routes.Subscribe, handlers.Subscribe);
  return app;
}

export function createBusEventStreamHandlers() {
  return {
    Subscribe: async (c: any) => {
      const context = resolveServerContext(c);
      const queue = new AsyncQueue<string>();
      const bus = Bus.scoped(context ?? {});
      let closed = false;

      const stop = () => {
        if (closed) {
          return;
        }

        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        queue.close();
      };

      queue.push(
        JSON.stringify({
          type: Event.Connected.type,
          properties: {}
        })
      );

      const heartbeat = setInterval(() => {
        queue.push(
          JSON.stringify({
            type: Event.Heartbeat.type,
            properties: {}
          })
        );
      }, 10_000);

      const unsubscribe = bus.subscribeAll((event) => {
        queue.push(JSON.stringify(event));
        if (event.type === Bus.InstanceDisposed.type) {
          stop();
        }
      });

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

function decodeHeaderValue(value: string | undefined) {
  if (!value) {
    return value;
  }

  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function resolveServerContext(c: any) {
  const directory = c.req.query("directory") ?? decodeHeaderValue(c.req.header("x-opencode-directory"));
  const workspace = c.req.query("workspace") ?? c.req.header("x-opencode-workspace");

  if (directory === undefined && workspace === undefined) {
    return undefined;
  }

  return ServerContextQuery.parse({
    directory,
    workspace
  });
}
