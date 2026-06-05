import { renderGatewayAdminClientScript } from "./gateway-admin-client-script.js";
import { renderGatewayAdminPageTemplate } from "./gateway-admin-page-template.js";
import { GATEWAY_ADMIN_PAGE_STYLES } from "./gateway-admin-page-styles.js";

type GatewayAdminPageOptions = {
  authEnabled: boolean;
  authHeaderName: string;
};

function jsonScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function renderGatewayAdminPage(options: GatewayAdminPageOptions): string {
  const bootPayload = jsonScript({
    authEnabled: options.authEnabled,
    authHeaderName: options.authHeaderName
  });

  return renderGatewayAdminPageTemplate({
    styles: GATEWAY_ADMIN_PAGE_STYLES,
    script: renderGatewayAdminClientScript(bootPayload)
  });
}
