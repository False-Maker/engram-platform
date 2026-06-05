import type {
  MemoryBackend,
  MemoryBatchWriteResult,
  MemoryDeleteResult,
  MemoryQuery,
  MemorySearchResult,
  MemorySyncSource,
  MemoryWriteResult,
  SyncPullResult,
  SyncPushResult,
  SyncRecord,
  SyncState
} from "@engram/core-memory";
import type {
  MemoryRecord,
  JsonObject
} from "@engram/shared-types";

import { toMemoryGraphListRequest, toMemoryGraphQueryRequest } from "./query-map.js";
import { fromMemoryGraphResponse, toMemoryGraphCreateRequest } from "./record-map.js";
import { mapSyncPullResult, mapSyncPushResult, mapSyncState, toSyncPayload } from "./sync-map.js";
import type {
  MemoryGraphQuerySource,
  MemoryGraphMemoryResponse,
  MemoryGraphTransport
} from "./types.js";

type MemoryGraphSearchResult = MemorySearchResult & {
  warnings?: string[];
};

const DEFAULT_LIST_PAGE_SIZE = 50;

function annotateQueryRecord(record: MemoryRecord, source: MemoryGraphQuerySource): MemoryRecord {
  const metadata: JsonObject = {
    ...(record.metadata ?? {}),
    querySource: "memory-graph.query",
    queryRelevance: source.relevance
  };

  if (source.community_id) {
    metadata.queryCommunityId = source.community_id;
  }

  if (source.community_summary) {
    metadata.queryCommunitySummary = source.community_summary;
  }

  record.metadata = metadata;
  return record;
}

function recordFromQuerySource(source: MemoryGraphQuerySource): MemoryRecord {
  const response: MemoryGraphMemoryResponse = {
    id: source.memory_id,
    content: source.content,
    metadata: {
      source: source.source ?? "memory-graph.query",
      ...(source.workspace_id ? { workspace_id: source.workspace_id } : {}),
      ...(source.external_id ? { external_id: source.external_id } : {}),
      ...(source.source_path ? { source_path: source.source_path } : {}),
      ...(source.record_type ? { record_type: source.record_type } : {}),
      ...(source.title ? { title: source.title } : {}),
      ...(source.tags ? { tags: source.tags } : {}),
      ...(source.timestamp ? { timestamp: source.timestamp } : {}),
      ...(source.scope ? { scope: source.scope } : {}),
      ...(source.scope_id ? { scope_id: source.scope_id } : {}),
      ...(source.visibility ? { visibility: source.visibility } : {}),
      ...(source.owner ? { owner: source.owner } : {}),
      ...(source.session_id ? { session_id: source.session_id } : {}),
      ...(source.thread_id ? { thread_id: source.thread_id } : {}),
      ...(source.task_id ? { task_id: source.task_id } : {}),
      ...(source.artifact_id ? { artifact_id: source.artifact_id } : {}),
      ...(source.summary ? { summary: source.summary } : {}),
      ...(typeof source.confidence === "number" ? { confidence: source.confidence } : {}),
      ...(typeof source.freshness === "number" ? { freshness: source.freshness } : {}),
      ...(typeof source.pinned === "boolean" ? { pinned: source.pinned } : {}),
      ...(source.expires_at ? { expires_at: source.expires_at } : {})
    },
    ...(source.summary ? { summary: source.summary } : {}),
    created_at: source.timestamp ?? new Date().toISOString()
  };

  if (source.community_summary) {
    response.summary = source.community_summary;
  }

  return annotateQueryRecord(
    fromMemoryGraphResponse(response),
    source
  );
}

function parseTimestampMs(value: string | undefined): number | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function isExpiredRecord(record: MemoryRecord, nowMs: number): boolean {
  const expiresAtMs = parseTimestampMs(record.expiresAt);
  return expiresAtMs !== undefined && expiresAtMs <= nowMs;
}

function matchesScopedId(
  record: MemoryRecord,
  scope: MemoryRecord["scope"],
  scopeId: string | undefined
): boolean {
  return Boolean(scopeId) && record.scope === scope && record.scopeId === scopeId;
}

function matchesQuery(record: MemoryRecord, query: MemoryQuery, nowMs: number): boolean {
  if (!query.includeExpired && isExpiredRecord(record, nowMs)) {
    return false;
  }

  if (query.scopes && query.scopes.length > 0 && !query.scopes.includes(record.scope)) {
    return false;
  }

  if (query.scopeIds && query.scopeIds.length > 0 && !query.scopeIds.includes(record.scopeId)) {
    return false;
  }

  if (query.workspaceId && record.workspaceId !== query.workspaceId) {
    if (!matchesScopedId(record, "workspace", query.workspaceId)) {
      return false;
    }
  }

  if (query.sessionId && record.sessionId !== query.sessionId) {
    if (!matchesScopedId(record, "session", query.sessionId)) {
      return false;
    }
  }

  if (query.taskId && record.taskId !== query.taskId) {
    if (!matchesScopedId(record, "task", query.taskId)) {
      return false;
    }
  }

  if (query.threadId && record.threadId !== query.threadId) {
    if (!matchesScopedId(record, "turn_local", query.threadId)) {
      return false;
    }
  }

  if (query.userId && !matchesScopedId(record, "user", query.userId)) {
    return false;
  }

  if (query.types && query.types.length > 0 && !query.types.includes(record.type)) {
    return false;
  }

  if (query.visibility && query.visibility.length > 0 && !query.visibility.includes(record.visibility)) {
    return false;
  }

  if (query.tags && query.tags.length > 0) {
    const tagMatch = record.tags.some((tag) => query.tags?.includes(tag));
    if (!tagMatch) {
      return false;
    }
  }

  if (query.text && !record.content.includes(query.text) && !(record.summary?.includes(query.text) ?? false)) {
    return false;
  }

  return true;
}

function dedupeRecords(records: MemoryRecord[]): MemoryRecord[] {
  const seen = new Set<string>();
  const deduped: MemoryRecord[] = [];

  for (const record of records) {
    if (!seen.has(record.id)) {
      seen.add(record.id);
      deduped.push(record);
    }
  }

  return deduped;
}

function parseCursorOffset(cursor: string | undefined): number {
  if (!cursor) {
    return 0;
  }

  const parsed = Number.parseInt(cursor, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function paginateRecords(records: MemoryRecord[], query: MemoryQuery): {
  records: MemoryRecord[];
  total: number;
  nextCursor?: string;
} {
  const offset = parseCursorOffset(query.cursor);
  const total = records.length;
  const paged = typeof query.limit === "number" && query.limit >= 0
    ? records.slice(offset, offset + query.limit)
    : records.slice(offset);

  const result: {
    records: MemoryRecord[];
    total: number;
    nextCursor?: string;
  } = {
    records: paged,
    total
  };

  if (typeof query.limit === "number" && query.limit >= 0 && offset + paged.length < total) {
    result.nextCursor = String(offset + paged.length);
  }

  return result;
}

function shouldUseListFallback(query: MemoryQuery, transport: MemoryGraphTransport): boolean {
  return Boolean(transport.listMemories) && !query.text;
}

function requireSyncWorkspaceId(source: MemorySyncSource): string {
  const workspaceId = source.workspaceId?.trim();
  if (!workspaceId) {
    throw new Error("Memory_graph sync requires source.workspaceId");
  }

  return workspaceId;
}

export class MemoryGraphBackend implements MemoryBackend {
  readonly sync = {
    push: async (source: MemorySyncSource, records: SyncRecord[]): Promise<SyncPushResult> => {
      if (!this.transport.post) {
        throw new Error("Memory_graph sync push transport is not available");
      }

      const workspaceId = requireSyncWorkspaceId(source);
      const body: JsonObject = {
        source_system: source.sourceSystem,
        workspace_id: workspaceId,
        client_id: source.clientId ?? "engram-platform",
        records: records.map(r => toSyncPayload(r))
      };
      const res = await this.transport.post("/api/v1/sync/push", body);
      return mapSyncPushResult(res);
    },
    pull: async (source: MemorySyncSource, cursor?: string): Promise<SyncPullResult> => {
      if (!this.transport.get) {
        throw new Error("Memory_graph sync pull transport is not available");
      }

      const workspaceId = requireSyncWorkspaceId(source);
      const params = {
        sourceSystem: source.sourceSystem,
        workspaceId,
        cursor
      };
      const res = await this.transport.get("/api/v1/sync/pull", params);
      return mapSyncPullResult(res);
    },
    state: async (source: MemorySyncSource): Promise<SyncState> => {
      if (!this.transport.get) {
        throw new Error("Memory_graph sync state transport is not available");
      }

      const workspaceId = requireSyncWorkspaceId(source);
      const params = {
        sourceSystem: source.sourceSystem,
        workspaceId
      };
      const res = await this.transport.get("/api/v1/sync/state", params);
      return mapSyncState(res);
    }
  };

  constructor(private readonly transport: MemoryGraphTransport) {}

  private async loadListedCandidates(query: MemoryQuery): Promise<MemorySearchResult> {
    if (!this.transport.listMemories) {
      return {
        records: [],
        total: 0
      };
    }

    const mapped = toMemoryGraphListRequest(query);
    const warnings = [...mapped.warnings];
    const offset = parseCursorOffset(query.cursor);
    const limit = typeof query.limit === "number" && query.limit >= 0 ? query.limit : undefined;

    if (mapped.warnings.length === 0) {
      const page = await this.transport.listMemories(mapped.value);
      const result: MemorySearchResult = {
        records: page.memories.map((memory) => fromMemoryGraphResponse(memory)),
        total: page.total
      };

      if (page.next_cursor) {
        result.nextCursor = page.next_cursor;
      }

      const remoteWarnings = page.diagnostics?.warnings ?? [];
      if (remoteWarnings.length > 0) {
        result.warnings = remoteWarnings;
      }

      return result;
    }

    const targetMatches = typeof limit === "number" ? offset + limit + 1 : undefined;
    const pageSize = Math.max(
      DEFAULT_LIST_PAGE_SIZE,
      typeof limit === "number" ? Math.min(Math.max(limit * 2, 10), DEFAULT_LIST_PAGE_SIZE * 2) : DEFAULT_LIST_PAGE_SIZE
    );
    const nowMs = Date.now();
    const collected: MemoryRecord[] = [];
    const seen = new Set<string>();
    let nextCursor: string | undefined;
    while (true) {
      const page = await this.transport.listMemories({
        ...mapped.value,
        limit: pageSize,
        ...(nextCursor ? { cursor: nextCursor } : {})
      });
      if (page.memories.length === 0) {
        break;
      }

      for (const memory of page.memories) {
        const record = fromMemoryGraphResponse(memory);
        if (!seen.has(record.id) && matchesQuery(record, query, nowMs)) {
          seen.add(record.id);
          collected.push(record);
        }
      }

      nextCursor = page.next_cursor;
      if (!nextCursor) {
        break;
      }

      if (typeof targetMatches === "number" && collected.length >= targetMatches) {
        break;
      }
    }

    const paged = paginateRecords(collected, query);
    const result: MemorySearchResult = {
      records: paged.records,
      total: paged.total
    };

    if (paged.nextCursor) {
      result.nextCursor = paged.nextCursor;
    }

    if (warnings.length > 0) {
      result.warnings = warnings;
    }

    return result;
  }

  async upsert(record: MemoryRecord): Promise<MemoryWriteResult> {
    const mapped = toMemoryGraphCreateRequest(record);
    const response = await this.transport.createMemory(mapped.value);
    const result: MemoryWriteResult = {
      recordId: record.id,
      status: "created",
      engineRecordId: response.id
    };

    if (mapped.warnings.length > 0) {
      result.detail = mapped.warnings.join("; ");
    }

    return result;
  }

  async batchUpsert(records: MemoryRecord[]): Promise<MemoryBatchWriteResult> {
    const results = await Promise.all(records.map((record) => this.upsert(record)));
    return { results };
  }

  async delete(id: string, opts?: { tombstone?: boolean }): Promise<MemoryDeleteResult> {
    if (!this.transport.deleteMemory) {
      const result: MemoryDeleteResult = {
        id,
        deleted: false,
        detail: "Memory_graph delete transport is not wired"
      };

      if (typeof opts?.tombstone === "boolean") {
        result.tombstoned = opts.tombstone;
      }

      return result;
    }

    const result = await this.transport.deleteMemory(id);
    const deleteResult: MemoryDeleteResult = {
      id,
      deleted: result.deleted
    };

    if (typeof opts?.tombstone === "boolean") {
      deleteResult.tombstoned = opts.tombstone;
    }

    return deleteResult;
  }

  async search(query: MemoryQuery): Promise<MemoryGraphSearchResult> {
    const mapped = toMemoryGraphQueryRequest(query);
    const warnings = [...mapped.warnings];

    if (shouldUseListFallback(query, this.transport)) {
      return this.loadListedCandidates(query);
    }

    const response = await this.transport.query(mapped.value);
    const candidates = dedupeRecords(
      response.sources.map((source) => recordFromQuerySource(source))
    );
    const filtered = mapped.warnings.length > 0
      ? candidates.filter((record) => matchesQuery(record, query, Date.now()))
      : candidates;
    const result: MemoryGraphSearchResult = {
      records: filtered
    };

    if (response.next_cursor) {
      result.nextCursor = response.next_cursor;
    } else {
      result.total = filtered.length;
    }

    warnings.push(...(response.diagnostics?.warnings ?? []));
    if (warnings.length > 0) {
      if (mapped.warnings.length > 0) {
        warnings.unshift("当前文本检索仍存在 adapter 本地过滤；服务端 diagnostics 仅覆盖原始候选窗口");
      }
      result.warnings = warnings;
    }

    return result;
  }
}
