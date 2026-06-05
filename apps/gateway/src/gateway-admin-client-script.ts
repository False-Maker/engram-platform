import { renderGatewayAdminClientBootstrap } from "./gateway-admin-client-bootstrap.js";
import { GATEWAY_ADMIN_CLIENT_HELPERS } from "./gateway-admin-client-helpers.js";
import { GATEWAY_ADMIN_CLIENT_OVERVIEW } from "./gateway-admin-client-overview.js";
import { GATEWAY_ADMIN_CLIENT_QUERY } from "./gateway-admin-client-query.js";
import { GATEWAY_ADMIN_CLIENT_RUNTIME } from "./gateway-admin-client-runtime.js";
import { GATEWAY_ADMIN_CLIENT_WORKSPACES } from "./gateway-admin-client-workspaces.js";

export function renderGatewayAdminClientScript(bootPayload: string): string {
  return [
    renderGatewayAdminClientBootstrap(bootPayload),
    GATEWAY_ADMIN_CLIENT_HELPERS,
    GATEWAY_ADMIN_CLIENT_QUERY,
    GATEWAY_ADMIN_CLIENT_OVERVIEW,
    GATEWAY_ADMIN_CLIENT_WORKSPACES,
    GATEWAY_ADMIN_CLIENT_RUNTIME
  ].join("\n");
}
