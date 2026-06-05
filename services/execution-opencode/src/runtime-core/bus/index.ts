import z from "zod";

import type { BusEventPayload } from "./bus-event.js";
import { BusEvent } from "./bus-event.js";
import { GlobalBus } from "./global.js";

type Subscription<Event> = (event: Event) => void | Promise<void>;

interface ScopeState {
  subscriptions: Map<string, Set<Subscription<BusEventPayload>>>;
}

const DEFAULT_SCOPE_KEY = "__default__";

export namespace Bus {
  export interface Context {
    directory?: string;
  }

  export interface Scoped {
    publish<Definition extends BusEvent.Definition>(
      def: Definition,
      properties: BusEvent.Properties<Definition>
    ): Promise<unknown[]>;
    subscribe<Definition extends BusEvent.Definition>(
      def: Definition,
      callback: (event: BusEvent.Payload<Definition>) => void | Promise<void>
    ): () => void;
    once<Definition extends BusEvent.Definition>(
      def: Definition,
      callback: (event: BusEvent.Payload<Definition>) => "done" | undefined | Promise<"done" | undefined>
    ): void;
    subscribeAll(callback: (event: BusEventPayload) => void | Promise<void>): () => void;
    dispose(): Promise<void>;
  }

  export const InstanceDisposed = BusEvent.define(
    "server.instance.disposed",
    z.object({
      directory: z.string()
    })
  );

  const scopes = new Map<string, ScopeState>();

  export function scoped(context: Context): Scoped {
    return {
      publish(def, properties) {
        return publish(def, properties, context);
      },
      subscribe(def, callback) {
        return subscribe(def, callback, context);
      },
      once(def, callback) {
        return once(def, callback, context);
      },
      subscribeAll(callback) {
        return subscribeAll(callback, context);
      },
      dispose() {
        return dispose(context);
      }
    };
  }

  export async function publish<Definition extends BusEvent.Definition>(
    def: Definition,
    properties: BusEvent.Properties<Definition>,
    context?: Context
  ) {
    const payload: BusEvent.Payload<Definition> = {
      type: def.type,
      properties
    };

    const pending: Array<void | Promise<void>> = [];
    const subscriptions = getState(context).subscriptions;

    for (const key of [def.type, "*"]) {
      const listeners = subscriptions.get(key);
      if (!listeners) {
        continue;
      }

      for (const listener of Array.from(listeners)) {
        pending.push(listener(payload));
      }
    }

    GlobalBus.emit("event", {
      directory: context?.directory,
      payload
    });

    return Promise.all(pending);
  }

  export function subscribe<Definition extends BusEvent.Definition>(
    def: Definition,
    callback: (event: BusEvent.Payload<Definition>) => void | Promise<void>,
    context?: Context
  ) {
    return raw(def.type, callback as Subscription<BusEventPayload>, context);
  }

  export function once<Definition extends BusEvent.Definition>(
    def: Definition,
    callback: (event: BusEvent.Payload<Definition>) => "done" | undefined | Promise<"done" | undefined>,
    context?: Context
  ) {
    const unsub = subscribe(
      def,
      async (event) => {
        if ((await callback(event)) === "done") {
          unsub();
        }
      },
      context
    );
  }

  export function subscribeAll(callback: (event: BusEventPayload) => void | Promise<void>, context?: Context) {
    return raw("*", callback, context);
  }

  export async function dispose(context?: Context) {
    const key = scopeKey(context);
    const state = scopes.get(key);
    if (!state) {
      return;
    }

    scopes.delete(key);

    const directory = context?.directory;
    if (!directory) {
      return;
    }

    const event: BusEventPayload<typeof InstanceDisposed> = {
      type: InstanceDisposed.type,
      properties: {
        directory
      }
    };

    const listeners = state.subscriptions.get("*");
    if (listeners) {
      for (const listener of Array.from(listeners)) {
        await listener(event);
      }
    }

    GlobalBus.emit("event", {
      directory,
      payload: event
    });
  }

  function raw(type: string, callback: Subscription<BusEventPayload>, context?: Context) {
    const state = getState(context);
    const listeners = state.subscriptions.get(type) ?? new Set<Subscription<BusEventPayload>>();
    listeners.add(callback);
    state.subscriptions.set(type, listeners);

    return () => {
      const current = scopes.get(scopeKey(context));
      const activeListeners = current?.subscriptions.get(type);
      if (!activeListeners) {
        return;
      }

      activeListeners.delete(callback);
      if (activeListeners.size === 0) {
        current?.subscriptions.delete(type);
      }

      if (current && current.subscriptions.size === 0) {
        scopes.delete(scopeKey(context));
      }
    };
  }

  function getState(context?: Context): ScopeState {
    const key = scopeKey(context);
    const existing = scopes.get(key);
    if (existing) {
      return existing;
    }

    const created: ScopeState = {
      subscriptions: new Map()
    };
    scopes.set(key, created);
    return created;
  }

  function scopeKey(context?: Context) {
    return context?.directory ?? DEFAULT_SCOPE_KEY;
  }
}

export { BusEvent } from "./bus-event.js";
export { GlobalBus } from "./global.js";
export type { BusEventDefinition, BusEventPayload } from "./bus-event.js";
export type { GlobalBusEventEnvelope, GlobalBusEvents } from "./global.js";
