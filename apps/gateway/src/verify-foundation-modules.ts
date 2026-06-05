import assert from "node:assert/strict";

import { createAcpAdapter, createJsonRpcRequest } from "@engram/adapter-acp";
import { createHermesChannelAdapter } from "@engram/adapter-channels-hermes";
import { chooseModelRoute, createModelRegistry } from "@engram/core-models";
import {
  formatClarificationRequest,
  createTodoTracker,
  detectLoopPattern,
  dispatchSubagentRuns,
  summarizeMessages
} from "@engram/core-orchestration";
import { evaluateApproval, redactSensitive } from "@engram/core-policies";
import { createDockerSandboxBackend, createLocalSandboxBackend, createSshSandboxBackend } from "@engram/core-sandbox";
import { filterSkillSnapshots, injectSkillPrompt, parseFrontmatter } from "@engram/core-skills";
import { createToolRegistry, resolveToolset } from "@engram/core-tools";
import { loadHermesGatewayConfig } from "@engram/service-gateway-hermes";
import type { JsonObject, SessionContext, SkillSnapshot } from "@engram/shared-types";

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message);
  }
  return value;
}

function createSessionContext(): SessionContext {
  const now = new Date().toISOString();
  return {
    id: "session_foundation",
    threadId: "thread_foundation",
    workspaceId: "workspace_main",
    source: "gateway",
    memoryScopeOrder: ["turn_local", "task", "session", "workspace", "user"],
    approvalMode: "never",
    createdAt: now,
    updatedAt: now
  };
}

async function verifyToolRegistry() {
  const registry = createToolRegistry();
  registry.register({
    name: "read_file",
    toolset: "filesystem",
    schema: {
      name: "read_file",
      description: "Read a file",
      parameters: { path: "string" } as unknown as JsonObject,
      required: ["path"]
    },
    capabilities: ["readonly", "filesystem"],
    requiresApproval: false,
    description: "Read a file",
    async handler() {
      return { output: "ok" };
    }
  });
  assert.equal(registry.listAll().length, 1);
  assert.equal(registry.listByToolset("filesystem").length, 1);
  assert.equal(registry.getSchemas({ capabilities: ["filesystem"] }).length, 1);

  const toolset = resolveToolset(
    "default",
    new Map([
      ["shared", { name: "shared", description: "shared", tools: ["a"] }],
      ["default", { name: "default", description: "default", tools: ["b"], includes: ["shared"] }]
    ])
  );
  assert.deepEqual(toolset, ["b", "a"]);
}

function verifySkills() {
  const parsed = parseFrontmatter([
    "---",
    "name: Build",
    "description: Build project",
    "tags: coding,build",
    "platform: linux",
    "enabled: true",
    "---",
    "Use pnpm build"
  ].join("\n"));
  assert.equal(parsed.frontmatter.name, "Build");

  const skills: SkillSnapshot[] = [
    {
      id: "build",
      name: "Build",
      description: "Build project",
      format: "markdown",
      tags: ["coding", "build"],
      platform: "linux",
      enabled: true,
      loadedAt: new Date().toISOString()
    },
    {
      id: "mac-only",
      name: "Mac",
      description: "Mac only",
      format: "markdown",
      tags: ["ops"],
      platform: "macos",
      enabled: true,
      loadedAt: new Date().toISOString()
    }
  ];

  const filtered = filterSkillSnapshots(skills, {
    enabledOnly: true,
    currentPlatform: "linux",
    tags: ["coding"]
  });
  assert.equal(filtered.length, 1);
  assert.match(injectSkillPrompt("Base prompt", filtered), /Available skills:/);
}

function verifyModelsAndPolicies() {
  const registry = createModelRegistry();
  registry.register({
    id: "cheap",
    provider: "openai",
    displayName: "Cheap",
    contextLength: 16000,
    capabilities: ["streaming"]
  });
  registry.register({
    id: "primary",
    provider: "openai",
    displayName: "Primary",
    contextLength: 128000,
    capabilities: ["reasoning", "tool_use"]
  });

  const cheapDecision = required(
    chooseModelRoute("hello", {
      enabled: true,
      primaryModelId: "primary",
      cheapModelId: "cheap"
    }, (id) => registry.get(id)),
    "Expected model route"
  );
  assert.equal(cheapDecision.model.id, "cheap");

  const primaryDecision = required(
    chooseModelRoute("please debug this failing build", {
      enabled: true,
      primaryModelId: "primary",
      cheapModelId: "cheap"
    }, (id) => registry.get(id)),
    "Expected primary route"
  );
  assert.equal(primaryDecision.model.id, "primary");

  assert.equal(evaluateApproval({ toolName: "shell", command: "rm -rf tmp" }).decision, "ask");
  const redacted = redactSensitive("email=test@example.com password=secret123");
  assert.match(redacted.redacted, /\[REDACTED_EMAIL]/);
  assert.match(redacted.redacted, /\[REDACTED_PASSWORD]/);
}

async function verifySandboxBackends() {
  const local = createLocalSandboxBackend({
    kind: "local",
    workingDirectory: process.cwd(),
    timeout: 5000
  });
  const result = await local.execute("printf foundation");
  assert.equal(result.returnCode, 0);
  assert.equal(result.output, "foundation");

  const docker = createDockerSandboxBackend({
    kind: "docker",
    workingDirectory: "/workspace",
    timeout: 1000,
    env: { DOCKER_IMAGE: "node:20-alpine" },
  });
  assert.equal(docker.kind, "docker");
  await docker.cleanup();

  const ssh = createSshSandboxBackend({
    kind: "ssh",
    workingDirectory: "/tmp",
    timeout: 1000,
    env: { SSH_HOST: "localhost", SSH_USER: "tester" },
  });
  assert.equal(ssh.kind, "ssh");
}

function verifyAdaptersAndGatewayConfig() {
  const sent: string[] = [];
  const adapter = createAcpAdapter({
    async send(line) {
      sent.push(line);
    },
    async dispose() {
      sent.push("disposed");
    }
  });
  void adapter.request("ping", { ok: true } as unknown as JsonObject);
  assert.match(sent[0] ?? "", /"method":"ping"/);

  const rpc = createJsonRpcRequest(1, "ping");
  assert.equal(rpc.method, "ping");

  const channelAdapter = createHermesChannelAdapter();
  const request = channelAdapter.toTaskRequest(
    {
      platform: "telegram",
      userId: "u1",
      channelId: "c1",
      content: "hello",
      timestamp: new Date().toISOString()
    },
    createSessionContext(),
    (prefix) => `${prefix}_1`
  );
  assert.equal(request.workspace?.workspaceId, "workspace_main");
  assert.equal(request.requester.userId, "u1");

  process.env.ENGRAM_HERMES_GATEWAY_URL = "http://127.0.0.1:8100";
  process.env.ENGRAM_HERMES_GATEWAY_TIMEOUT = "1234";
  process.env.ENGRAM_HERMES_GATEWAY_PLATFORMS = "telegram,discord";
  const config = loadHermesGatewayConfig();
  assert.equal(config.baseUrl, "http://127.0.0.1:8100");
  assert.equal(config.timeout, 1234);
  assert.deepEqual(config.platforms, ["telegram", "discord"]);
}

async function verifyOrchestrationHelpers() {
  const todos = createTodoTracker();
  todos.write([{ id: "t1", content: "Check logs", status: "pending" }]);
  assert.equal(todos.update("t1", "completed"), true);
  assert.equal(todos.list()[0]?.status, "completed");

  const summary = summarizeMessages({
    title: "Run",
    messages: ["a".repeat(20), "b".repeat(20)],
    maxChars: 25
  });
  assert.equal(summary.truncated, true);

  const loop = detectLoopPattern(["same", "same", "same"]);
  assert.equal(loop.shouldWarn, true);

  const clarification = formatClarificationRequest({
    question: "Choose a mode",
    context: "Need one more detail",
    options: ["fast", "safe"]
  });
  assert.match(clarification, /1\. fast/);

  const dispatched = await dispatchSubagentRuns({
    parentTaskId: "task_parent",
    sessionId: "session_parent",
    threadId: "thread_parent",
    workspaceId: "workspace_main",
    depth: 1,
    now: new Date().toISOString(),
    tasks: [{ purpose: "analysis" }, { purpose: "coding", executionTarget: "opencode" }],
    nextId: (prefix) => `${prefix}_${Math.random().toString(16).slice(2, 8)}`,
    mode: "parallel"
  });
  assert.equal(dispatched.length, 2);
  assert.equal(dispatched[1]?.executionTarget, "opencode");
}

async function main() {
  await verifyToolRegistry();
  verifySkills();
  verifyModelsAndPolicies();
  await verifySandboxBackends();
  verifyAdaptersAndGatewayConfig();
  await verifyOrchestrationHelpers();

  console.log(JSON.stringify({ verified: true }, null, 2));
}

await main();
