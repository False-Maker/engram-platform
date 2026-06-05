import { normalizeRoutes } from "./adapter.js";
import { ServerRoutePhase, orderedRouteGroups } from "./registry.js";

export interface ServerRouteModuleSpec {
  name: string;
  basePath: string;
  phase: string;
  usesServerContext: boolean;
  routes: ReturnType<typeof normalizeRoutes>;
}

export function buildMountPlan() {
  return orderedRouteGroups().map((group) => ({
    name: group.name,
    basePath: group.basePath,
    phase: group.phase,
    usesServerContext: group.usesServerContext,
    routes: normalizeRoutes().filter((route) => route.group === group.name)
  }));
}

export function preContextMounts() {
  return buildMountPlan().filter((group) => group.phase === ServerRoutePhase.PreContext);
}

export function instanceContextMounts() {
  return buildMountPlan().filter((group) => group.phase === ServerRoutePhase.InstanceContext);
}
