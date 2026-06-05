import type {
  MemoryRecord,
  MemoryRecordType,
  MemoryScope,
  MemoryVisibility,
  MemoryOwner
} from "@engram/shared-types";

import type {
  MemoryGraphCreateRequest,
  MemoryGraphMetadata,
  MemoryGraphMemoryResponse
} from "./types.js";
import type { MemoryGraphMappingResult } from "./types-and-mapping.js";

function mapRecordType(type: MemoryRecordType): string {
  return type;
}

export function toMemoryGraphCreateRequest(
  record: MemoryRecord
): MemoryGraphMappingResult<MemoryGraphCreateRequest> {
  const warnings: string[] = [];

  if (record.scope !== "workspace") {
    warnings.push("Memory_graph 当前更适合作为 workspace 级长期记忆主落点");
  }

  const metadata: MemoryGraphMetadata = {
    source: record.sourceRef.sourceType,
    scope: record.scope,
    scope_id: record.scopeId,
    record_type: mapRecordType(record.type),
    tags: record.tags,
    visibility: record.visibility,
    owner: record.owner,
    confidence: record.confidence,
    freshness: record.freshness,
    pinned: record.pinned,
    timestamp: record.updatedAt,
    external_updated_at: record.updatedAt,
    platform: "engram-platform"
  };

  if (record.workspaceId) {
    metadata.workspace_id = record.workspaceId;
  }

  if (record.externalId) {
    metadata.external_id = record.externalId;
  }

  if (record.sourceRef.sourcePath) {
    metadata.source_path = record.sourceRef.sourcePath;
  }

  if (record.summary) {
    metadata.summary = record.summary;
    metadata.title = record.summary;
  }

  if (record.sessionId) {
    metadata.session_id = record.sessionId;
  }

  if (record.threadId) {
    metadata.thread_id = record.threadId;
  }

  if (record.taskId) {
    metadata.task_id = record.taskId;
  }

  if (record.artifactId) {
    metadata.artifact_id = record.artifactId;
  }

  const contentChecksum = record.metadata?.contentChecksum;
  if (typeof contentChecksum === "string") {
    metadata.content_checksum = contentChecksum;
  }

  if (record.externalRevision) {
    metadata.external_revision = record.externalRevision;
  }

  if (record.threadId) {
    metadata.conversation_id = record.threadId;
  }

  if (record.expiresAt) {
    metadata.expires_at = record.expiresAt;
  }

  const request: MemoryGraphCreateRequest = {
    content: record.content,
    metadata
  };

  return {
    value: request,
    warnings
  };
}

export function fromMemoryGraphResponse(response: MemoryGraphMemoryResponse): MemoryRecord {
  const record: MemoryRecord = {
    id: response.id,
    scope: (response.metadata?.scope as MemoryScope | undefined) ?? "workspace",
    scopeId: response.metadata?.scope_id ?? response.metadata?.workspace_id ?? "workspace:unknown",
    type: (response.metadata?.record_type as MemoryRecordType | undefined) ?? "fact",
    content: response.content,
    tags: response.metadata?.tags ?? [],
    visibility: (response.metadata?.visibility as MemoryVisibility | undefined) ?? "model",
    owner: (response.metadata?.owner as MemoryOwner | undefined) ?? "platform",
    confidence: response.metadata?.confidence ?? 0.5,
    freshness: response.metadata?.freshness ?? 0.5,
    pinned: response.metadata?.pinned ?? false,
    sourceRef: {
      sourceType: "sync_record",
      sourceId: response.id
    },
    createdAt: response.created_at,
    updatedAt: response.created_at
  };

  if (response.metadata?.source) {
    record.sourceRef.sourceSystem = response.metadata.source;
  }

  if (response.metadata?.source_path) {
    record.sourceRef.sourcePath = response.metadata.source_path;
  }

  if (response.metadata?.external_id) {
    record.sourceRef.externalId = response.metadata.external_id;
  }

  if (response.metadata?.session_id) {
    record.sourceRef.sessionId = response.metadata.session_id;
  }

  const responseThreadId = response.metadata?.thread_id ?? response.metadata?.conversation_id;
  if (responseThreadId) {
    record.sourceRef.threadId = responseThreadId;
  }

  if (response.summary) {
    record.summary = response.summary;
  } else if (response.metadata?.summary) {
    record.summary = response.metadata.summary;
  } else if (response.metadata?.title) {
    record.summary = response.metadata.title;
  }

  if (response.metadata?.workspace_id) {
    record.workspaceId = response.metadata.workspace_id;
  }

  if (response.metadata?.external_id) {
    record.externalId = response.metadata.external_id;
  }

  if (response.metadata?.external_revision) {
    record.externalRevision = response.metadata.external_revision;
  }

  if (response.metadata?.session_id) {
    record.sessionId = response.metadata.session_id;
  }

  if (responseThreadId) {
    record.threadId = responseThreadId;
  }

  if (response.metadata?.task_id) {
    record.taskId = response.metadata.task_id;
  }

  if (response.metadata?.artifact_id) {
    record.artifactId = response.metadata.artifact_id;
  }

  if (response.metadata?.expires_at) {
    record.expiresAt = response.metadata.expires_at;
  }

  return record;
}
