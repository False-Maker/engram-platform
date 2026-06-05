import type {
  Artifact,
  ExecutionResult,
  MemoryRecord,
  TaskArtifactPolicy,
  TaskState
} from "@engram/shared-types";

import type { PlatformServices } from "./platform-types.js";

const MEMORY_WRITE_POLICY_VERSION = "v3";
const DEFAULT_TEXT_LIMIT = 1200;
const DEFAULT_SUMMARY_LIMIT = 240;
const DEFAULT_FILE_CHANGE_LIMIT = 8;
const DEFAULT_ARTIFACT_LIMIT = 6;
const DEFAULT_HISTORY_LIMIT = 5;
const DEFAULT_SESSION_SUMMARY_HISTORY_LIMIT = 3;
const DEFAULT_TASK_SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60_000;
const DEFAULT_ROLLUP_COMPRESSION_CAP = 20;

export type MemoryWritePolicyRuleId =
  | "session_execution_summary"
  | "task_execution_fact"
  | "workspace_recent_activity"
  | "workspace_artifact_inventory";

export type MemoryWritePolicy = {
  version: typeof MEMORY_WRITE_POLICY_VERSION;
  artifactPolicy: TaskArtifactPolicy;
  ruleIds: MemoryWritePolicyRuleId[];
};

type MemoryWritePolicyInput = {
  services: PlatformServices;
  task: TaskState;
  executionResult: ExecutionResult;
};

type MemoryRecordClass = "aggregate" | "task_snapshot";
type RollupState = {
  entries: string[];
  compressedCount: number;
  capReached: boolean;
};

type MemoryWriteRuleBuilder = (input: MemoryWritePolicyInput) => Promise<MemoryRecord | undefined>;

function uniqueStrings(values: Array<string | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value && value.trim().length > 0)))];
}

function truncateText(value: string, limit = DEFAULT_TEXT_LIMIT): string {
  if (value.length <= limit) {
    return value;
  }

  return `${value.slice(0, Math.max(0, limit - 1)).trimEnd()}...`;
}

function truncateSummary(value: string): string {
  return truncateText(value, DEFAULT_SUMMARY_LIMIT);
}

function limitList(values: string[], limit: number): string[] {
  return values.slice(0, limit);
}

function readMetadataStringArray(record: MemoryRecord | undefined, key: string): string[] {
  const raw = record?.metadata?.[key];
  if (!Array.isArray(raw)) {
    return [];
  }

  return raw.filter((entry): entry is string => typeof entry === "string");
}

function readMetadataNumber(record: MemoryRecord | undefined, key: string): number | undefined {
  const raw = record?.metadata?.[key];
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return undefined;
  }

  return Math.max(0, Math.trunc(raw));
}

function parseTimestampMs(value: string): number | undefined {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function resolveExpiresAt(createdAt: string, ttlMs: number): string | undefined {
  const createdAtMs = parseTimestampMs(createdAt);
  if (createdAtMs === undefined) {
    return undefined;
  }

  return new Date(createdAtMs + ttlMs).toISOString();
}

function mergeRollupEntries(
  existing: MemoryRecord | undefined,
  metadataKey: string,
  next: string,
  options: {
    historyLimit: number;
    compressionCap: number;
  }
): RollupState {
  const deduped = [next, ...readMetadataStringArray(existing, metadataKey).filter((entry) => entry !== next)];
  const overflowCount = Math.max(0, deduped.length - options.historyLimit);
  const existingCompressedCount = readMetadataNumber(existing, "rollupCompressedCount") ?? 0;
  const compressedCount = Math.min(existingCompressedCount + overflowCount, options.compressionCap);

  return {
    entries: deduped.slice(0, options.historyLimit),
    compressedCount,
    capReached: compressedCount >= options.compressionCap
  };
}

function createSourceRef(task: TaskState): MemoryRecord["sourceRef"] {
  const sourceRef: MemoryRecord["sourceRef"] = {
    sourceType: "task_result",
    sourceId: task.id,
    taskId: task.id,
    sessionId: task.sessionId
  };

  if (task.threadId) {
    sourceRef.threadId = task.threadId;
  }

  return sourceRef;
}

function createBaseTags(task: TaskState, executionResult: ExecutionResult): string[] {
  return uniqueStrings([
    "platform",
    "memory_write",
    task.taskType,
    task.executionTarget,
    executionResult.status
  ]);
}

function createTaskRecordId(taskId: string, ruleId: MemoryWritePolicyRuleId): string {
  return `task:${taskId}:${ruleId}`;
}

function createScopeRecordId(
  scope: Extract<MemoryRecord["scope"], "session" | "workspace">,
  scopeId: string,
  ruleId: MemoryWritePolicyRuleId
): string {
  return `${scope}:${scopeId}:${ruleId}`;
}

function createCommonMetadata(
  task: TaskState,
  executionResult: ExecutionResult,
  ruleId: MemoryWritePolicyRuleId,
  recordClass: MemoryRecordClass
): NonNullable<MemoryRecord["metadata"]> {
  const metadata: NonNullable<MemoryRecord["metadata"]> = {
    policyVersion: MEMORY_WRITE_POLICY_VERSION,
    policyRuleId: ruleId,
    recordClass,
    artifactPolicy: task.routing.artifactPolicy,
    executionStatus: executionResult.status,
    artifactCount: executionResult.artifacts.length,
    fileChangeCount: executionResult.fileChanges.length,
    lastTaskId: task.id
  };

  const runId = task.lastExecutionResult?.runId ?? task.currentExecutionRunId;
  if (runId) {
    metadata.runId = runId;
  }

  return metadata;
}

function withTaskContext(record: MemoryRecord, task: TaskState): MemoryRecord {
  record.sessionId = task.sessionId;
  record.taskId = task.id;

  if (task.threadId) {
    record.threadId = task.threadId;
  }

  if (task.workspaceId) {
    record.workspaceId = task.workspaceId;
  }

  return record;
}

function withAggregateContext(
  record: MemoryRecord,
  task: TaskState,
  options: {
    includeSessionId?: boolean;
    includeWorkspaceId?: boolean;
    includeThreadId?: boolean;
  } = {}
): MemoryRecord {
  if (options.includeSessionId) {
    record.sessionId = task.sessionId;
  }

  if (options.includeWorkspaceId && task.workspaceId) {
    record.workspaceId = task.workspaceId;
  }

  if (options.includeThreadId && task.threadId) {
    record.threadId = task.threadId;
  }

  return record;
}

async function findExistingPolicyRecord(
  services: PlatformServices,
  scope: MemoryRecord["scope"],
  scopeId: string,
  ruleId: MemoryWritePolicyRuleId
): Promise<MemoryRecord | undefined> {
  if (!services.memoryStore) {
    return undefined;
  }

  const result = await services.memoryStore.search({
    scopes: [scope],
    scopeIds: [scopeId],
    limit: 20
  });

  return result.records.find((record) => record.metadata?.policyRuleId === ruleId);
}

function summarizeArtifact(artifact: Artifact): string {
  const segments = [artifact.kind, artifact.label];
  if (artifact.path) {
    segments.push(artifact.path);
  }

  return segments.join(": ");
}

function buildWorkspaceRecentActivityEntry(task: TaskState, executionResult: ExecutionResult): string {
  const changedPaths = limitList(
    executionResult.fileChanges.map((change) => change.path),
    DEFAULT_FILE_CHANGE_LIMIT
  );

  if (changedPaths.length === 0) {
    return `${task.title}: completed with status ${executionResult.status}`;
  }

  return `${task.title}: changed ${executionResult.fileChanges.length} file(s): ${changedPaths.join(", ")}`;
}

function buildWorkspaceArtifactInventoryEntry(task: TaskState, executionResult: ExecutionResult): string {
  const artifactSummaries = limitList(
    executionResult.artifacts.map(summarizeArtifact),
    DEFAULT_ARTIFACT_LIMIT
  );

  return `${task.title}: ${artifactSummaries.join("; ")}`;
}

function buildRecentListContent(
  title: string,
  entries: string[],
  options: {
    compressedCount?: number;
    capReached?: boolean;
  } = {}
): string {
  const lines = [title, ...entries.map((entry) => `- ${entry}`)];
  const compressedCount = options.compressedCount ?? 0;

  if (compressedCount > 0) {
    lines.push(
      `- ... ${compressedCount} older ${compressedCount === 1 ? "entry" : "entries"} compressed${
        options.capReached ? " (cap reached)" : ""
      }`
    );
  }

  return lines.join("\n");
}

const memoryWriteRuleBuilders: Record<MemoryWritePolicyRuleId, MemoryWriteRuleBuilder> = {
  async session_execution_summary({ services, task, executionResult }) {
    const createdAt = services.clock.now();
    const latestSummary = truncateSummary(executionResult.summary);
    const existing = await findExistingPolicyRecord(
      services,
      "session",
      task.sessionId,
      "session_execution_summary"
    );
    const rollup = mergeRollupEntries(
      existing,
      "recentSummaries",
      latestSummary,
      {
        historyLimit: DEFAULT_SESSION_SUMMARY_HISTORY_LIMIT,
        compressionCap: DEFAULT_ROLLUP_COMPRESSION_CAP
      }
    );

    const content =
      rollup.entries.length > 1 || rollup.compressedCount > 0
        ? buildRecentListContent("Recent session execution summaries:", rollup.entries, rollup)
        : truncateText(executionResult.finalResponse ?? executionResult.summary);
    const record: MemoryRecord = {
      id: createScopeRecordId("session", task.sessionId, "session_execution_summary"),
      scope: "session",
      scopeId: task.sessionId,
      type: "summary",
      content,
      summary: latestSummary,
      tags: createBaseTags(task, executionResult),
      visibility: "model",
      owner: "platform",
      confidence: executionResult.status === "success" ? 0.9 : 0.7,
      freshness: 1,
      pinned: false,
      sourceRef: createSourceRef(task),
      metadata: {
        ...createCommonMetadata(task, executionResult, "session_execution_summary", "aggregate"),
        recentSummaries: rollup.entries,
        rollupEntryLimit: DEFAULT_SESSION_SUMMARY_HISTORY_LIMIT,
        rollupCompressedCount: rollup.compressedCount,
        rollupCompressionCap: DEFAULT_ROLLUP_COMPRESSION_CAP,
        rollupCompressionCapReached: rollup.capReached
      },
      createdAt: existing?.createdAt ?? createdAt,
      updatedAt: createdAt
    };

    return withAggregateContext(record, task, {
      includeSessionId: true,
      includeWorkspaceId: true,
      includeThreadId: true
    });
  },
  async task_execution_fact({ services, task, executionResult }) {
    const createdAt = services.clock.now();
    const expiresAt = resolveExpiresAt(createdAt, DEFAULT_TASK_SNAPSHOT_TTL_MS);
    const content = truncateText(
      `Task "${task.title}" completed via ${task.executionTarget ?? "none"} with status ${executionResult.status}. ${executionResult.summary}`
    );
    const record: MemoryRecord = {
      id: createTaskRecordId(task.id, "task_execution_fact"),
      scope: "task",
      scopeId: task.id,
      type: "fact",
      content,
      summary: truncateSummary(executionResult.summary),
      tags: uniqueStrings([...createBaseTags(task, executionResult), "task"]),
      visibility: "system",
      owner: "platform",
      confidence: 0.85,
      freshness: 1,
      pinned: false,
      sourceRef: createSourceRef(task),
      metadata: {
        ...createCommonMetadata(task, executionResult, "task_execution_fact", "task_snapshot"),
        retentionTtlMs: DEFAULT_TASK_SNAPSHOT_TTL_MS,
        artifactIds: executionResult.artifacts.map((artifact) => artifact.id),
        changedFiles: executionResult.fileChanges.map((change) => change.path)
      },
      createdAt,
      updatedAt: createdAt,
      ...(expiresAt ? { expiresAt } : {})
    };

    return withTaskContext(record, task);
  },
  async workspace_recent_activity({ services, task, executionResult }) {
    if (!task.workspaceId) {
      return undefined;
    }

    const createdAt = services.clock.now();
    const existing = await findExistingPolicyRecord(
      services,
      "workspace",
      task.workspaceId,
      "workspace_recent_activity"
    );
    const rollup = mergeRollupEntries(
      existing,
      "recentEntries",
      buildWorkspaceRecentActivityEntry(task, executionResult),
      {
        historyLimit: DEFAULT_HISTORY_LIMIT,
        compressionCap: DEFAULT_ROLLUP_COMPRESSION_CAP
      }
    );
    const summary = truncateSummary(rollup.entries[0] ?? executionResult.summary);
    const record: MemoryRecord = {
      id: createScopeRecordId("workspace", task.workspaceId, "workspace_recent_activity"),
      scope: "workspace",
      scopeId: task.workspaceId,
      type: "fact",
      content: truncateText(buildRecentListContent("Recent workspace activity:", rollup.entries, rollup)),
      summary,
      tags: uniqueStrings([...createBaseTags(task, executionResult), "workspace", "activity"]),
      visibility: "model",
      owner: "platform",
      confidence: executionResult.status === "success" ? 0.85 : 0.65,
      freshness: 0.95,
      pinned: false,
      sourceRef: createSourceRef(task),
      metadata: {
        ...createCommonMetadata(task, executionResult, "workspace_recent_activity", "aggregate"),
        recentEntries: rollup.entries,
        rollupEntryLimit: DEFAULT_HISTORY_LIMIT,
        rollupCompressedCount: rollup.compressedCount,
        rollupCompressionCap: DEFAULT_ROLLUP_COMPRESSION_CAP,
        rollupCompressionCapReached: rollup.capReached
      },
      createdAt: existing?.createdAt ?? createdAt,
      updatedAt: createdAt
    };

    return withAggregateContext(record, task, {
      includeSessionId: true,
      includeWorkspaceId: true,
      includeThreadId: true
    });
  },
  async workspace_artifact_inventory({ services, task, executionResult }) {
    if (!task.workspaceId || executionResult.artifacts.length === 0) {
      return undefined;
    }

    const createdAt = services.clock.now();
    const existing = await findExistingPolicyRecord(
      services,
      "workspace",
      task.workspaceId,
      "workspace_artifact_inventory"
    );
    const rollup = mergeRollupEntries(
      existing,
      "recentEntries",
      buildWorkspaceArtifactInventoryEntry(task, executionResult),
      {
        historyLimit: DEFAULT_HISTORY_LIMIT,
        compressionCap: DEFAULT_ROLLUP_COMPRESSION_CAP
      }
    );
    const summary = truncateSummary(rollup.entries[0] ?? executionResult.summary);
    const record: MemoryRecord = {
      id: createScopeRecordId("workspace", task.workspaceId, "workspace_artifact_inventory"),
      scope: "workspace",
      scopeId: task.workspaceId,
      type: "fact",
      content: truncateText(buildRecentListContent("Recent workspace artifact inventory:", rollup.entries, rollup)),
      summary,
      tags: uniqueStrings([...createBaseTags(task, executionResult), "workspace", "artifact_inventory"]),
      visibility: "system",
      owner: "platform",
      confidence: 0.8,
      freshness: 0.9,
      pinned: false,
      sourceRef: createSourceRef(task),
      metadata: {
        ...createCommonMetadata(task, executionResult, "workspace_artifact_inventory", "aggregate"),
        recentEntries: rollup.entries,
        rollupEntryLimit: DEFAULT_HISTORY_LIMIT,
        rollupCompressedCount: rollup.compressedCount,
        rollupCompressionCap: DEFAULT_ROLLUP_COMPRESSION_CAP,
        rollupCompressionCapReached: rollup.capReached,
        artifactIds: executionResult.artifacts.map((artifact) => artifact.id)
      },
      createdAt: existing?.createdAt ?? createdAt,
      updatedAt: createdAt
    };

    return withAggregateContext(record, task, {
      includeSessionId: true,
      includeWorkspaceId: true,
      includeThreadId: true
    });
  }
};

function resolveRuleIds(artifactPolicy: TaskArtifactPolicy): MemoryWritePolicyRuleId[] {
  switch (artifactPolicy) {
    case "minimal":
      return ["session_execution_summary", "task_execution_fact"];
    case "standard":
      return ["session_execution_summary", "task_execution_fact", "workspace_recent_activity"];
    case "full":
    default:
      return [
        "session_execution_summary",
        "task_execution_fact",
        "workspace_recent_activity",
        "workspace_artifact_inventory"
      ];
  }
}

export function createMemoryWritePolicy(task: TaskState): MemoryWritePolicy {
  return {
    version: MEMORY_WRITE_POLICY_VERSION,
    artifactPolicy: task.routing.artifactPolicy,
    ruleIds: resolveRuleIds(task.routing.artifactPolicy)
  };
}

export async function buildTaskMemoryWriteRecords(input: MemoryWritePolicyInput): Promise<MemoryRecord[]> {
  const policy = createMemoryWritePolicy(input.task);
  const records = await Promise.all(
    policy.ruleIds.map((ruleId) => memoryWriteRuleBuilders[ruleId](input))
  );

  return records.filter((record): record is MemoryRecord => Boolean(record));
}
