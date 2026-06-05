import assert from "node:assert/strict";
import { createServer } from "node:http";

import { createHermesChannelAdapter } from "@engram/adapter-channels-hermes";
import { checkHermesHealth, loadHermesGatewayConfig, sendViaHermes } from "@engram/service-gateway-hermes";
import type { SessionContext } from "@engram/shared-types";

function getRuntimeEnv(): Record<string, string | undefined> {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
}

function createSessionContext(): SessionContext {
  const now = new Date().toISOString();
  return {
    id: "session_hermes_verify",
    threadId: "thread_hermes_verify",
    workspaceId: "workspace_main",
    source: "gateway",
    memoryScopeOrder: ["turn_local", "task", "session", "workspace", "user"],
    approvalMode: "never",
    createdAt: now,
    updatedAt: now
  };
}

const requests: Array<{ method?: string; url?: string; body?: string }> = [];

const server = createServer((req: any, res: any) => {
  let body = "";
  req.on("data", (chunk: unknown) => {
    body += String(chunk);
  });
  req.on("end", () => {
    requests.push({
      method: req.method,
      url: req.url,
      body
    });

    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method === "POST" && req.url === "/api/send") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ messageId: "msg_hermes_1" }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });
});

const port: number = await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (address && typeof address === "object") {
      resolve(address.port);
      return;
    }
    throw new Error("Failed to bind mock Hermes server");
  });
});

try {
  const env = getRuntimeEnv();
  env.ENGRAM_HERMES_GATEWAY_URL = `http://127.0.0.1:${port}`;
  env.ENGRAM_HERMES_GATEWAY_TIMEOUT = "3000";
  env.ENGRAM_HERMES_GATEWAY_PLATFORMS = "telegram,discord";

  const config = loadHermesGatewayConfig();
  const health = await checkHermesHealth(config);
  assert.equal(health.reachable, true);
  assert.equal(health.statusCode, 200);

  const adapter = createHermesChannelAdapter();
  const taskRequest = adapter.toTaskRequest(
    {
      platform: "telegram",
      userId: "user_1",
      channelId: "channel_1",
      content: "hello from hermes",
      timestamp: new Date().toISOString()
    },
    createSessionContext(),
    (prefix) => `${prefix}_hermes_1`
  );

  assert.equal(taskRequest.requester.userId, "user_1");
  assert.equal(taskRequest.metadata?.platform, "telegram");
  assert.equal(taskRequest.workspace?.workspaceId, "workspace_main");

  const deliveryRequest = {
    platform: "telegram",
    userId: "user_1",
    content: "hello from hermes",
    sessionId: taskRequest.sessionId
  } as {
    platform: string;
    userId: string;
    content: string;
    sessionId: string;
    metadata?: typeof taskRequest.metadata;
  };
  if (taskRequest.metadata) {
    deliveryRequest.metadata = taskRequest.metadata;
  }

  const delivery = await sendViaHermes(config, deliveryRequest);

  assert.equal(delivery.delivered, true);
  assert.equal(delivery.messageId, "msg_hermes_1");
  assert.equal(requests.length, 2);
  assert.equal(requests[0]?.url, "/health");
  assert.equal(requests[1]?.url, "/api/send");

  const sentBody = JSON.parse(requests[1]?.body ?? "{}") as {
    platform?: string;
    userId?: string;
    content?: string;
    sessionId?: string;
  };
  assert.equal(sentBody.platform, "telegram");
  assert.equal(sentBody.userId, "user_1");
  assert.equal(sentBody.content, "hello from hermes");
  assert.equal(sentBody.sessionId, taskRequest.sessionId);

  console.log(JSON.stringify({
    verified: true,
    port,
    health,
    delivery,
    requestCount: requests.length
  }, null, 2));
} finally {
  await new Promise<void>((resolve, reject) => {
    server.close((error?: Error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}
