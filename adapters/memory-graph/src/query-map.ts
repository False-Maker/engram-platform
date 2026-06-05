import type { MemoryQuery } from "@engram/core-memory";

import type {
  MemoryGraphMappingResult
} from "./types-and-mapping.js";
import type {
  MemoryGraphListRequest,
  MemoryGraphQueryRequest
} from "./types.js";

function normalizeVisibility(
  query: MemoryQuery,
  warnings: string[]
): string | undefined {
  if (!query.visibility || query.visibility.length === 0) {
    return undefined;
  }

  if (query.visibility.length > 1) {
    warnings.push("multi-value visibility filters 当前仍通过 adapter 本地过滤兑现");
    return undefined;
  }

  return query.visibility[0];
}

function buildQuestion(query: MemoryQuery): string {
  return query.text?.trim() || "workspace knowledge";
}

function toServerSideFilters(
  query: MemoryQuery
): MemoryGraphMappingResult<Omit<MemoryGraphQueryRequest, "question" | "strategy" | "retrieval_mode" | "top_k" | "include_sources">> {
  const warnings: string[] = [];
  const visibility = normalizeVisibility(query, warnings);
  return {
    value: {
      ...(query.sessionId ? { session_id: query.sessionId } : {}),
      ...(query.scopes && query.scopes.length > 0 ? { scopes: query.scopes } : {}),
      ...(query.scopeIds && query.scopeIds.length > 0 ? { scope_ids: query.scopeIds } : {}),
      ...(query.types && query.types.length > 0 ? { types: query.types } : {}),
      ...(visibility ? { visibility } : {}),
      ...(query.tags && query.tags.length > 0 ? { tags: query.tags } : {}),
      ...(query.workspaceId ? { workspace_id: query.workspaceId } : {}),
      ...(query.taskId ? { task_id: query.taskId } : {}),
      ...(query.threadId ? { thread_id: query.threadId } : {}),
      ...(query.userId ? { user_id: query.userId } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
      ...(typeof query.includeExpired === "boolean" ? { include_expired: query.includeExpired } : {})
    },
    warnings
  };
}

export function toMemoryGraphQueryRequest(
  query: MemoryQuery
): MemoryGraphMappingResult<MemoryGraphQueryRequest> {
  const filters = toServerSideFilters(query);
  const baseLimit = query.limit ?? 5;
  const topK = filters.warnings.length > 0
    ? Math.max(baseLimit * 5, 25)
    : baseLimit;

  return {
    value: {
      question: buildQuestion(query),
      strategy: "hybrid",
      retrieval_mode: "hybrid",
      top_k: topK,
      include_sources: true,
      ...filters.value
    },
    warnings: filters.warnings
  };
}

export function toMemoryGraphListRequest(
  query: MemoryQuery
): MemoryGraphMappingResult<MemoryGraphListRequest> {
  const filters = toServerSideFilters(query);
  return {
    value: {
      ...(typeof query.limit === "number" && query.limit >= 0 ? { limit: query.limit } : {}),
      ...filters.value
    },
    warnings: filters.warnings
  };
}
