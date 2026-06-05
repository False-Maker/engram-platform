import type { InboundChannelMessage } from "@engram/adapter-channels-hermes";
import type { SessionContext } from "@engram/shared-types";

import type { GatewayEnvironment } from "./main.js";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function sanitizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_");
}

function buildHermesSessionBase(message: InboundChannelMessage): string {
  return [
    sanitizeToken(message.platform),
    sanitizeToken(message.channelId),
    sanitizeToken(message.userId)
  ].join("_");
}

export function parseHermesInboundMessage(body: unknown): InboundChannelMessage {
  if (!isObject(body)) {
    throw new Error("Inbound Hermes payload must be a JSON object");
  }

  const platform = asNonEmptyString(body.platform);
  const userId = asNonEmptyString(body.userId);
  const channelId = asNonEmptyString(body.channelId);
  const content = asNonEmptyString(body.content);
  const timestamp = asNonEmptyString(body.timestamp);

  if (!platform || !userId || !channelId || !content || !timestamp) {
    throw new Error("Inbound Hermes payload requires platform, userId, channelId, content, and timestamp");
  }

  const message: InboundChannelMessage = {
    platform,
    userId,
    channelId,
    content,
    timestamp
  };

  if (isObject(body.metadata)) {
    message.metadata = body.metadata as NonNullable<InboundChannelMessage["metadata"]>;
  }

  return message;
}

export async function handleHermesInboundMessage(
  env: GatewayEnvironment,
  body: unknown
): Promise<{
  accepted: true;
  taskId: string;
  sessionId: string;
}> {
  if (!env.hermesChannelAdapter) {
    throw new Error("Hermes not enabled");
  }

  const message = parseHermesInboundMessage(body);
  const base = buildHermesSessionBase(message);
  const sessionId = `session_hermes_${base}`;
  const threadId = `thread_hermes_${base}`;
  const existingSession = await env.sessionStore.get(sessionId);
  const session: SessionContext = existingSession ?? {
    id: sessionId,
    threadId,
    source: "gateway",
    userId: message.userId,
    channelId: message.channelId,
    channelType: message.platform,
    memoryScopeOrder: ["task", "session", "workspace", "user"],
    approvalMode: "inherit",
    createdAt: message.timestamp,
    updatedAt: message.timestamp
  };

  const request = env.hermesChannelAdapter.toTaskRequest(
    message,
    session,
    (prefix) => env.ids.next(prefix)
  );

  await env.kernel.handleTask({ request });

  return {
    accepted: true,
    taskId: request.id,
    sessionId: request.sessionId
  };
}
