import { routeEntries } from "../adapter.js";
import { createExperimentalRouteModule, type ExperimentalRouteHandlers } from "../experimental-module.js";

export function createExperimentalRoutes(handlers: ExperimentalRouteHandlers) {
  const module = createExperimentalRouteModule(handlers);
  return routeEntries({
    WorktreeCreate: module.WorktreeCreate,
    WorktreeList: module.WorktreeList,
    WorktreeRemove: module.WorktreeRemove,
    WorktreeReset: module.WorktreeReset,
    SessionList: module.SessionList
  });
}
