export type HermesGatewayConfig = {
  baseUrl: string;
  healthEndpoint: string;
  timeout: number;
  platforms: string[];
};

export function loadHermesGatewayConfig(): HermesGatewayConfig {
  return {
    baseUrl: process.env.ENGRAM_HERMES_GATEWAY_URL ?? "http://127.0.0.1:8100",
    healthEndpoint: "/health",
    timeout: Number(process.env.ENGRAM_HERMES_GATEWAY_TIMEOUT ?? "30000"),
    platforms: (process.env.ENGRAM_HERMES_GATEWAY_PLATFORMS ?? "telegram,discord,slack").split(",").map((s: string) => s.trim())
  };
}
