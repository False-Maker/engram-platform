import type { HermesGatewayConfig } from "./config.js";

export type HermesHealthResult = {
  reachable: boolean;
  statusCode?: number;
  detail?: string;
};

export async function checkHermesHealth(config: HermesGatewayConfig): Promise<HermesHealthResult> {
  try {
    const url = `${config.baseUrl}${config.healthEndpoint}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(config.timeout) });
    return { reachable: res.ok, statusCode: res.status };
  } catch (err: unknown) {
    return { reachable: false, detail: String(err) };
  }
}
