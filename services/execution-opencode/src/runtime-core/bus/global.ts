import type { BusEventPayload } from "./bus-event.js";

type EventMap = Record<string, unknown[]>;

type Listener<Args extends unknown[]> = (...args: Args) => void;

export class TypedEventEmitter<Events extends EventMap> {
  private readonly listeners = new Map<keyof Events, Set<Listener<any>>>();

  emit<EventName extends keyof Events>(event: EventName, ...args: Events[EventName]): boolean {
    const listeners = this.listeners.get(event);
    if (!listeners || listeners.size === 0) {
      return false;
    }

    for (const listener of Array.from(listeners)) {
      listener(...args);
    }

    return true;
  }

  on<EventName extends keyof Events>(event: EventName, listener: Listener<Events[EventName]>): this {
    const listeners = this.listeners.get(event) ?? new Set<Listener<any>>();
    listeners.add(listener as Listener<any>);
    this.listeners.set(event, listeners);
    return this;
  }

  once<EventName extends keyof Events>(event: EventName, listener: Listener<Events[EventName]>): this {
    const wrapped: Listener<Events[EventName]> = (...args) => {
      this.off(event, wrapped);
      listener(...args);
    };

    return this.on(event, wrapped);
  }

  off<EventName extends keyof Events>(event: EventName, listener: Listener<Events[EventName]>): this {
    const listeners = this.listeners.get(event);
    if (!listeners) {
      return this;
    }

    listeners.delete(listener as Listener<any>);
    if (listeners.size === 0) {
      this.listeners.delete(event);
    }

    return this;
  }

  removeAllListeners<EventName extends keyof Events>(event?: EventName): this {
    if (event === undefined) {
      this.listeners.clear();
      return this;
    }

    this.listeners.delete(event);
    return this;
  }
}

export interface GlobalBusEventEnvelope {
  directory?: string;
  payload: BusEventPayload | { type: string; properties: unknown };
}

export type GlobalBusEvents = {
  event: [GlobalBusEventEnvelope];
};

export const GlobalBus = new TypedEventEmitter<GlobalBusEvents>();
