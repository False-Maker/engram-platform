import type { MemoryGraphSmokeInput } from "@engram/service-memory-graph";

export {};

function getRuntimeEnv(): Record<string, string | undefined> {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }

  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }

  return fallback;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const memoryGraph = await import("@engram/service-memory-graph");
const env = getRuntimeEnv();
const config = memoryGraph.resolveMemoryGraphServiceConfig(env);
const now = new Date().toISOString();
const runToken = now.replaceAll(":", "-").replaceAll(".", "-");
const deleteAfter = parseBoolean(env.ENGRAM_MEMORY_GRAPH_SMOKE_DELETE_AFTER, true);
const runSyncSmoke = parseBoolean(env.ENGRAM_MEMORY_GRAPH_SMOKE_SYNC, true);
const workspaceId = env.ENGRAM_MEMORY_GRAPH_WORKSPACE_ID ?? "workspace_main";
const sessionId = env.ENGRAM_MEMORY_GRAPH_SMOKE_SESSION_ID ?? "session_memory_graph_smoke";
const threadId = env.ENGRAM_MEMORY_GRAPH_SMOKE_THREAD_ID ?? "thread_memory_graph_smoke";
const taskId = env.ENGRAM_MEMORY_GRAPH_SMOKE_TASK_ID ?? "task_memory_graph_smoke";
const syncSourceSystem = env.ENGRAM_MEMORY_GRAPH_SMOKE_SYNC_SOURCE_SYSTEM ?? "engram_platform_smoke";
const syncClientId = env.ENGRAM_MEMORY_GRAPH_SMOKE_SYNC_CLIENT_ID ?? "engram-platform.gateway-smoke";
const syncExternalId = env.ENGRAM_MEMORY_GRAPH_SMOKE_SYNC_EXTERNAL_ID
  ?? `engram-platform/smoke/workspace-change-${runToken}.md`;
const syncSourcePath = env.ENGRAM_MEMORY_GRAPH_SMOKE_SYNC_SOURCE_PATH
  ?? `smoke/engram-platform-workspace-change-${runToken}.md`;
const syncContent = env.ENGRAM_MEMORY_GRAPH_SMOKE_SYNC_CONTENT
  ?? `workspace_file_change: ${syncSourcePath} @ ${now}`;

const smokeInput: MemoryGraphSmokeInput = {
  config,
  content: env.ENGRAM_MEMORY_GRAPH_SMOKE_CONTENT
    ?? `Engram memory graph smoke record created at ${now}.`,
  deleteAfter,
  metadata: {
    source: "engram-platform.gateway-smoke",
    platform: "engram-platform",
    scope: "workspace",
    scope_id: workspaceId,
    workspace_id: workspaceId,
    record_type: "fact",
    title: "Engram memory graph smoke record",
    summary: "Engram memory graph smoke record",
    tags: ["engram-platform", "smoke", "memory-graph"],
    external_id: `engram-memory-graph-smoke:${now}`,
    visibility: "model",
    owner: "platform",
    session_id: sessionId,
    thread_id: threadId,
    task_id: taskId,
    confidence: 0.9,
    freshness: 0.8,
    pinned: false
  }
};

if (env.ENGRAM_MEMORY_GRAPH_SMOKE_QUERY) {
  smokeInput.queryText = env.ENGRAM_MEMORY_GRAPH_SMOKE_QUERY;
}

if (runSyncSmoke) {
  smokeInput.sync = {
    source: {
      sourceSystem: syncSourceSystem,
      workspaceId,
      clientId: syncClientId
    },
    record: {
      externalId: syncExternalId,
      sourcePath: syncSourcePath,
      recordType: "workspace_file_change",
      title: "Engram platform workspace change smoke record",
      content: syncContent,
      tags: ["engram-platform", "smoke", "sync", "workspace_file_change"],
      externalUpdatedAt: now,
      scope: "workspace",
      scopeId: workspaceId,
      visibility: "system",
      owner: "platform",
      sessionId,
      threadId,
      taskId,
      summary: "Engram platform workspace file-change sync smoke record",
      confidence: 1,
      freshness: 1,
      pinned: false
    }
  };
}

const result = await memoryGraph.runMemoryGraphSmoke(smokeInput);

console.log(JSON.stringify(result, null, 2));

if (!result.health.ok) {
  throw new Error(result.health.hint ?? result.health.detail);
}

assert(result.created, "memory-graph smoke did not create a memory");
assert(result.fetched, "memory-graph smoke did not fetch the created memory");
assert(result.fetched.metadata?.workspace_id === workspaceId, "fetched memory did not round-trip workspace_id");

if (smokeInput.queryText) {
  assert(result.queryResult, "memory-graph smoke queryText was set but no query result was returned");
}

if (runSyncSmoke) {
  assert(result.sync, "memory-graph smoke sync result is missing");
  assert(result.sync.push?.results.length === 1, "memory-graph smoke sync push did not return exactly one result");
  assert(result.sync.push.results[0]?.externalId === syncExternalId, "memory-graph smoke sync push externalId mismatch");
  assert(
    ["created", "updated", "noop"].includes(result.sync.push.results[0]?.status ?? ""),
    `memory-graph smoke sync push returned unexpected status: ${result.sync.push.results[0]?.status ?? "unknown"}`
  );
  assert(result.sync.stateBefore?.workspaceId === workspaceId, "memory-graph smoke sync stateBefore workspace mismatch");
  assert(result.sync.stateAfter?.workspaceId === workspaceId, "memory-graph smoke sync stateAfter workspace mismatch");
  assert(
    (result.sync.stateAfter?.activeRecords ?? 0) >= (result.sync.stateBefore?.activeRecords ?? 0),
    "memory-graph smoke sync active record count regressed"
  );
  assert(
    result.sync.pull?.changes.some((change) => change.externalId === syncExternalId),
    "memory-graph smoke sync pull did not return the pushed externalId"
  );
}
