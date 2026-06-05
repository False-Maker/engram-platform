import { jsonResult } from "./adapter.js";
import type { PermissionRouteHandlers } from "./permission-module.js";
import type { SessionRouteContext } from "./session-service.js";
import type { Permission } from "../permission/index.js";
import type { PermissionID } from "../permission/schema.js";

export interface PermissionRouteService {
  listPendingPermissions(context?: SessionRouteContext): Promise<Permission.Request[]>;
  replyToPermission(
    requestID: PermissionID,
    input: {
      reply: Permission.Reply;
      message?: string;
    },
    context?: SessionRouteContext
  ): Promise<boolean>;
}

export function createPermissionRouteHandlersFromService(service: PermissionRouteService): PermissionRouteHandlers {
  return {
    List: async (input) => jsonResult(await service.listPendingPermissions(input.context)),
    Reply: async (input) => jsonResult(await service.replyToPermission(input.params.requestID, input.body, input.context))
  };
}
