import { routeEntries } from "../adapter.js";
import { createEventRouteModule, type EventRouteHandlers } from "../event-module.js";

export function createEventRoutes(handlers: EventRouteHandlers) {
  return routeEntries({
    Subscribe: createEventRouteModule(handlers).Subscribe
  });
}
