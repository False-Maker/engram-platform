import { createHash } from "crypto";
import type { SyncPullResult, SyncPushResult, SyncRecord, SyncState } from "@engram/core-memory";
import type { JsonObject, JsonValue } from "@engram/shared-types";

function readMetadataValue(record: SyncRecord, keys: string[]): JsonValue | undefined {
  const metadata = record.metadata;
  if (!metadata) {
    return undefined;
  }

  for (const key of keys) {
    const value = metadata[key];
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

function readMetadataString(record: SyncRecord, keys: string[]): string | undefined {
  const value = readMetadataValue(record, keys);
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readMetadataStringArray(record: SyncRecord, keys: string[]): string[] | undefined {
  const value = readMetadataValue(record, keys);
  if (!Array.isArray(value)) {
    return undefined;
  }

  const normalized = value.filter((item): item is string => typeof item === "string" && item.length > 0);
  return normalized.length > 0 ? normalized : [];
}

function readMetadataNumber(record: SyncRecord, keys: string[]): number | undefined {
  const value = readMetadataValue(record, keys);
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readMetadataBoolean(record: SyncRecord, keys: string[]): boolean | undefined {
  const value = readMetadataValue(record, keys);
  return typeof value === "boolean" ? value : undefined;
}

function resolveContentChecksum(record: SyncRecord): string {
  const fromRecord = record.contentChecksum?.trim();
  if (fromRecord) {
    return fromRecord;
  }

  const fromMetadata = readMetadataString(record, ["content_checksum", "contentChecksum"]);
  if (fromMetadata) {
    return fromMetadata;
  }

  return `sha256:${createHash("sha256").update(record.content).digest("hex")}`;
}

function resolveClientMutationId(record: SyncRecord, contentChecksum: string): string {
  const fromRecord = record.clientMutationId?.trim();
  if (fromRecord) {
    return fromRecord;
  }

  const fromMetadata = readMetadataString(record, ["client_mutation_id", "clientMutationId"]);
  if (fromMetadata) {
    return fromMetadata;
  }

  const fingerprint = JSON.stringify({
    externalId: record.externalId,
    sourcePath: record.sourcePath ?? readMetadataString(record, ["source_path", "sourcePath"]) ?? record.externalId,
    recordType: record.recordType,
    title: record.title,
    contentChecksum,
    externalRevision: record.externalRevision,
    externalUpdatedAt: record.externalUpdatedAt,
    baseServerVersion: record.baseServerVersion,
    scope: record.scope,
    scopeId: record.scopeId,
    visibility: record.visibility,
    owner: record.owner,
    sessionId: record.sessionId,
    threadId: record.threadId,
    taskId: record.taskId,
    artifactId: record.artifactId,
    summary: record.summary,
    confidence: record.confidence,
    freshness: record.freshness,
    pinned: record.pinned,
    expiresAt: record.expiresAt,
    metadata: record.metadata
  });

  return `engram:${createHash("sha256").update(fingerprint).digest("hex")}`;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function toCursorString(value: unknown): string | undefined {
  if (typeof value === "string" && value.length > 0) {
    return value;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  return undefined;
}

function toSyncStatus(value: unknown): SyncPushResult["results"][number]["status"] {
  switch (value) {
    case "created":
    case "updated":
    case "noop":
    case "conflict":
    case "rejected":
      return value;
    default:
      return "noop";
  }
}

export function toSyncPayload(record: SyncRecord): JsonObject {
  const sourcePath = record.sourcePath
    ?? readMetadataString(record, ["source_path", "sourcePath"])
    ?? record.externalId;
  const tags = record.tags ?? readMetadataStringArray(record, ["tags"]);
  const contentChecksum = resolveContentChecksum(record);
  const clientMutationId = resolveClientMutationId(record, contentChecksum);
  const payload: JsonObject = {
    external_id: record.externalId,
    source_path: sourcePath,
    record_type: record.recordType,
    content: record.content,
    content_checksum: contentChecksum,
    client_mutation_id: clientMutationId
  };

  if (record.title) {
    payload.title = record.title;
  }
  if (tags) {
    payload.tags = tags;
  }
  if (record.externalRevision) {
    payload.external_revision = record.externalRevision;
  }
  if (record.externalUpdatedAt) {
    payload.external_updated_at = record.externalUpdatedAt;
  }
  if (typeof record.baseServerVersion === "number") {
    payload.base_server_version = record.baseServerVersion;
  }

  const optionalScalarFields = [
    ["scope", record.scope ?? readMetadataString(record, ["scope"])],
    ["scope_id", record.scopeId ?? readMetadataString(record, ["scope_id", "scopeId"])],
    ["visibility", record.visibility ?? readMetadataString(record, ["visibility"])],
    ["owner", record.owner ?? readMetadataString(record, ["owner"])],
    ["session_id", record.sessionId ?? readMetadataString(record, ["session_id", "sessionId"])],
    ["thread_id", record.threadId ?? readMetadataString(record, ["thread_id", "threadId"])],
    ["task_id", record.taskId ?? readMetadataString(record, ["task_id", "taskId"])],
    ["artifact_id", record.artifactId ?? readMetadataString(record, ["artifact_id", "artifactId"])],
    ["summary", record.summary ?? readMetadataString(record, ["summary"])],
    ["expires_at", record.expiresAt ?? readMetadataString(record, ["expires_at", "expiresAt"])]
  ] as const;

  for (const [key, value] of optionalScalarFields) {
    if (value) {
      payload[key] = value;
    }
  }

  const confidence = record.confidence ?? readMetadataNumber(record, ["confidence"]);
  if (confidence !== undefined) {
    payload.confidence = confidence;
  }

  const freshness = record.freshness ?? readMetadataNumber(record, ["freshness"]);
  if (freshness !== undefined) {
    payload.freshness = freshness;
  }

  const pinned = record.pinned ?? readMetadataBoolean(record, ["pinned"]);
  if (pinned !== undefined) {
    payload.pinned = pinned;
  }

  return payload;
}

export function mapSyncPushResult(raw: JsonObject): SyncPushResult {
  const results = Array.isArray(raw.results) ? raw.results : [];
  return {
    results: results.flatMap((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return [];
      }

      const item = entry as Record<string, unknown>;
      const mapped: SyncPushResult["results"][number] = {
        externalId: asString(item.externalId) ?? asString(item.external_id) ?? "",
        status: toSyncStatus(asString(item.status) ?? asString(item.result)),
      };
      const memoryId = asString(item.memoryId) ?? asString(item.memory_id);
      if (memoryId) {
        mapped.memoryId = memoryId;
      }
      const serverVersion = asNumber(item.serverVersion) ?? asNumber(item.server_version);
      if (serverVersion !== undefined) {
        mapped.serverVersion = serverVersion;
      }
      const detail = asString(item.detail);
      if (detail) {
        mapped.detail = detail;
      }

      return [mapped];
    })
  };
}

export function mapSyncPullResult(raw: JsonObject): SyncPullResult {
  const changes = Array.isArray(raw.changes) ? raw.changes : [];
  const result: SyncPullResult = {
    changes: changes.flatMap((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return [];
      }

      const item = entry as Record<string, unknown>;
      const mapped: SyncPullResult["changes"][number] = {
        cursor: toCursorString(item.cursor) ?? "",
        changeType: asString(item.changeType) ?? asString(item.change_type) ?? "",
        memoryId: asString(item.memoryId) ?? asString(item.memory_id) ?? ""
      };
      const externalId = asString(item.externalId) ?? asString(item.external_id);
      if (externalId) {
        mapped.externalId = externalId;
      }
      const serverVersion = asNumber(item.serverVersion) ?? asNumber(item.server_version);
      if (serverVersion !== undefined) {
        mapped.serverVersion = serverVersion;
      }
      if (item.record && typeof item.record === "object" && !Array.isArray(item.record)) {
        mapped.record = item.record as JsonObject;
      }

      return [mapped];
    })
  };

  const nextCursor = toCursorString(raw.nextCursor) ?? toCursorString(raw.next_cursor);
  if (nextCursor) {
    result.nextCursor = nextCursor;
  }

  return result;
}

export function mapSyncState(raw: JsonObject): SyncState {
  const result: SyncState = {};
  const workspaceId = asString(raw.workspaceId) ?? asString(raw.workspace_id);
  if (workspaceId) {
    result.workspaceId = workspaceId;
  }

  const activeRecords = asNumber(raw.activeRecords) ?? asNumber(raw.active_records);
  if (activeRecords !== undefined) {
    result.activeRecords = activeRecords;
  }

  const tombstones = asNumber(raw.tombstones);
  if (tombstones !== undefined) {
    result.tombstones = tombstones;
  }

  const conflicts = asNumber(raw.conflicts);
  if (conflicts !== undefined) {
    result.conflicts = conflicts;
  }

  const lastChangeCursor = toCursorString(raw.lastChangeCursor) ?? toCursorString(raw.last_change_cursor);
  if (lastChangeCursor) {
    result.lastChangeCursor = lastChangeCursor;
  }

  if (raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata)) {
    result.metadata = raw.metadata as JsonObject;
  }

  return result;
}
