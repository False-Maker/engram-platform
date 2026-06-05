import type { JsonObject } from "@engram/shared-types";
import type { HermesGatewayConfig } from "./config.js";

export type HermesMessageRequest = {
  platform: string;
  userId: string;
  content: string;
  sessionId?: string;
  metadata?: JsonObject;
};

export type HermesMessageResponse = {
  delivered: boolean;
  messageId?: string;
  error?: string;
};

export async function sendViaHermes(
  config: HermesGatewayConfig,
  request: HermesMessageRequest
): Promise<HermesMessageResponse> {
  try {
    const res = await fetch(`${config.baseUrl}/api/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(config.timeout)
    });
    if (!res.ok) {
      return { delivered: false, error: `HTTP ${res.status}` };
    }
    const body = await res.json() as { messageId?: string };
    const response: HermesMessageResponse = { delivered: true };
    if (body.messageId) {
      response.messageId = body.messageId;
    }
    return response;
  } catch (err: unknown) {
    return { delivered: false, error: String(err) };
  }
}
