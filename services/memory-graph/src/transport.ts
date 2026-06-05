import type {
  MemoryGraphCreateRequest,
  MemoryGraphCollectionDiagnostics,
  MemoryGraphListRequest,
  MemoryGraphMemoryResponse,
  MemoryGraphQueryRequest,
  MemoryGraphQueryResponse,
  MemoryGraphTransport
} from "@engram/adapter-memory-graph";

import type {
  MemoryGraphCreateApiResponse,
  MemoryGraphDeleteApiResponse,
  MemoryGraphListApiResponse,
  MemoryGraphServiceConfig,
  MinimalHttpClient
} from "./types.js";
import type { JsonObject } from "@engram/shared-types";

function trimTrailingSlash(value: string): string {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const normalized = value.filter((item): item is string => typeof item === "string");
  return normalized.length > 0 ? normalized : [];
}

async function readErrorBody(
  response: Awaited<ReturnType<MinimalHttpClient>>
): Promise<string> {
  const body = await response.text().catch(() => "");
  return body.length > 0 ? body : `HTTP ${response.status}`;
}

function toMemoryGraphMemoryResponse(value: unknown): MemoryGraphMemoryResponse {
  if (!isObject(value)) {
    throw new Error("Invalid Memory_graph memory response");
  }

  const id = asString(value.id);
  const content = asString(value.content);
  const createdAt = asString(value.created_at);
  if (!id || !content || !createdAt) {
    throw new Error("Memory_graph memory response is missing required fields");
  }

  const response: MemoryGraphMemoryResponse = {
    id,
    content,
    created_at: createdAt
  };

  const summary = asString(value.summary);
  if (summary) {
    response.summary = summary;
  }

  if (isObject(value.metadata)) {
    const metadata = value.metadata as NonNullable<MemoryGraphMemoryResponse["metadata"]>;
    response.metadata = metadata;
    if (!response.summary && typeof metadata.summary === "string" && metadata.summary.length > 0) {
      response.summary = metadata.summary;
    }
    if (!response.summary && typeof metadata.title === "string" && metadata.title.length > 0) {
      response.summary = metadata.title;
    }
  }

  return response;
}

function toMemoryGraphCreateApiResponse(value: unknown): MemoryGraphCreateApiResponse {
  const memoryId = isObject(value) ? asString(value.memory_id) : undefined;
  if (!memoryId) {
    throw new Error("Invalid Memory_graph create response");
  }

  return {
    memory_id: memoryId
  };
}

function toMemoryGraphQueryResponse(value: unknown): MemoryGraphQueryResponse {
  if (!isObject(value)) {
    throw new Error("Invalid Memory_graph query response");
  }

  const response: MemoryGraphQueryResponse = {
    answer: asString(value.answer) ?? "",
    sources: Array.isArray(value.sources)
      ? value.sources
          .filter(isObject)
          .flatMap((source) => {
            const memoryId = asString(source.memory_id);
            const content = asString(source.content);
            const relevance = asNumber(source.relevance);
            if (!memoryId || !content || relevance === undefined) {
              return [];
            }

            const mapped: MemoryGraphQueryResponse["sources"][number] = {
              memory_id: memoryId,
              content,
              relevance
            };

            const communityId = asString(source.community_id);
            if (communityId) {
              mapped.community_id = communityId;
            }

            const communitySummary = asString(source.community_summary);
            if (communitySummary) {
              mapped.community_summary = communitySummary;
            }

            const scalarFields = [
              "source",
              "workspace_id",
              "external_id",
              "source_path",
              "record_type",
              "title",
              "timestamp",
              "scope",
              "scope_id",
              "visibility",
              "owner",
              "session_id",
              "thread_id",
              "task_id",
              "artifact_id",
              "summary",
              "expires_at"
            ] as const;

            for (const field of scalarFields) {
              const fieldValue = asString(source[field]);
              if (fieldValue) {
                mapped[field] = fieldValue;
              }
            }

            const tags = asStringArray(source.tags);
            if (tags) {
              mapped.tags = tags;
            }

            const confidence = asNumber(source.confidence);
            if (confidence !== undefined) {
              mapped.confidence = confidence;
            }

            const freshness = asNumber(source.freshness);
            if (freshness !== undefined) {
              mapped.freshness = freshness;
            }

            const pinned = asBoolean(source.pinned);
            if (pinned !== undefined) {
              mapped.pinned = pinned;
            }

            return [mapped];
          })
      : [],
    processing_time_ms: asNumber(value.processing_time_ms) ?? 0
  };

  const nextCursor = asString(value.next_cursor);
  if (nextCursor) {
    response.next_cursor = nextCursor;
  }

  if (isObject(value.diagnostics)) {
    const diagnostics: MemoryGraphCollectionDiagnostics = {};
    if (isObject(value.diagnostics.applied_filters)) {
      diagnostics.applied_filters = value.diagnostics.applied_filters;
    }
    const serverSideFiltered = asBoolean(value.diagnostics.server_side_filtered);
    if (serverSideFiltered !== undefined) {
      diagnostics.server_side_filtered = serverSideFiltered;
    }
    const truncated = asBoolean(value.diagnostics.truncated);
    if (truncated !== undefined) {
      diagnostics.truncated = truncated;
    }
    const candidateWindow = asNumber(value.diagnostics.candidate_window);
    if (candidateWindow !== undefined) {
      diagnostics.candidate_window = candidateWindow;
    } else if (value.diagnostics.candidate_window === null) {
      diagnostics.candidate_window = null;
    }
    const warnings = asStringArray(value.diagnostics.warnings);
    if (warnings) {
      diagnostics.warnings = warnings;
    }
    response.diagnostics = diagnostics;
  }

  return response;
}

function toMemoryGraphDeleteApiResponse(value: unknown): MemoryGraphDeleteApiResponse {
  if (!isObject(value)) {
    return {};
  }

  const response: MemoryGraphDeleteApiResponse = {};
  if (typeof value.success === "boolean") {
    response.success = value.success;
  }

  const memoryId = asString(value.memory_id);
  if (memoryId) {
    response.memory_id = memoryId;
  }

  return response;
}

function toMemoryGraphListApiResponse(value: unknown): MemoryGraphListApiResponse {
  if (!isObject(value) || !Array.isArray(value.memories)) {
    throw new Error("Invalid Memory_graph list response");
  }

  const response: MemoryGraphListApiResponse = {
    memories: value.memories.map(toMemoryGraphMemoryResponse),
    total: asNumber(value.total) ?? value.memories.length,
    limit: asNumber(value.limit) ?? value.memories.length,
    offset: asNumber(value.offset) ?? 0
  };

  const nextCursor = asString(value.next_cursor);
  if (nextCursor) {
    response.next_cursor = nextCursor;
  }

  if (isObject(value.diagnostics)) {
    const diagnostics: MemoryGraphCollectionDiagnostics = {};
    if (isObject(value.diagnostics.applied_filters)) {
      diagnostics.applied_filters = value.diagnostics.applied_filters;
    }
    const serverSideFiltered = asBoolean(value.diagnostics.server_side_filtered);
    if (serverSideFiltered !== undefined) {
      diagnostics.server_side_filtered = serverSideFiltered;
    }
    const truncated = asBoolean(value.diagnostics.truncated);
    if (truncated !== undefined) {
      diagnostics.truncated = truncated;
    }
    const candidateWindow = asNumber(value.diagnostics.candidate_window);
    if (candidateWindow !== undefined) {
      diagnostics.candidate_window = candidateWindow;
    } else if (value.diagnostics.candidate_window === null) {
      diagnostics.candidate_window = null;
    }
    const warnings = asStringArray(value.diagnostics.warnings);
    if (warnings) {
      diagnostics.warnings = warnings;
    }
    response.diagnostics = diagnostics;
  }

  return response;
}

export class HttpMemoryGraphTransport implements MemoryGraphTransport {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private readonly httpClient: MinimalHttpClient;

  constructor(
    config: MemoryGraphServiceConfig,
    httpClient: MinimalHttpClient = globalThis.fetch as unknown as MinimalHttpClient
  ) {
    this.baseUrl = trimTrailingSlash(config.http.baseUrl);
    this.headers = config.http.defaultHeaders ?? {};
    this.httpClient = httpClient;
  }

  get baseUrlValue(): string {
    return this.baseUrl;
  }

  private async requestJson(
    path: string,
    init?: {
      method?: string;
      body?: unknown;
      query?: Record<string, string | number | boolean | Array<string | number | boolean> | undefined>;
    }
  ): Promise<unknown> {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(init?.query ?? {})) {
      if (Array.isArray(value)) {
        for (const item of value) {
          url.searchParams.append(key, String(item));
        }
      } else if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }

    const headers = {
      ...this.headers
    };

    let body: string | undefined;
    if (init?.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(init.body);
    }

    const requestInit: Parameters<MinimalHttpClient>[1] = {
      method: init?.method ?? "GET",
      headers
    };

    if (body !== undefined) {
      requestInit.body = body;
    }

    const response = await this.httpClient(url.toString(), requestInit);

    if (!response.ok) {
      throw new Error(await readErrorBody(response));
    }

    return response.json();
  }

  async createMemory(request: MemoryGraphCreateRequest): Promise<MemoryGraphMemoryResponse> {
    const created = toMemoryGraphCreateApiResponse(
      await this.requestJson("/api/v1/memories", {
        method: "POST",
        body: request
      })
    );

    return this.getMemory(created.memory_id);
  }

  async getMemory(id: string): Promise<MemoryGraphMemoryResponse> {
    return toMemoryGraphMemoryResponse(
      await this.requestJson(`/api/v1/memories/${encodeURIComponent(id)}`)
    );
  }

  async listMemories(request: MemoryGraphListRequest = {}): Promise<MemoryGraphListApiResponse> {
    return toMemoryGraphListApiResponse(
      await this.requestJson("/api/v1/memories", {
        query: {
          ...(request.limit !== undefined ? { limit: request.limit } : {}),
          ...(request.offset !== undefined ? { offset: request.offset } : {}),
          ...(request.cursor !== undefined ? { cursor: request.cursor } : {}),
          ...(request.workspace_id ? { workspace_id: request.workspace_id } : {}),
          ...(request.session_id ? { session_id: request.session_id } : {}),
          ...(request.task_id ? { task_id: request.task_id } : {}),
          ...(request.thread_id ? { thread_id: request.thread_id } : {}),
          ...(request.scope ? { scope: request.scope } : {}),
          ...(request.scope_id ? { scope_id: request.scope_id } : {}),
          ...(request.record_type ? { record_type: request.record_type } : {}),
          ...(request.visibility ? { visibility: request.visibility } : {}),
          ...(request.include_expired ? { include_expired: true } : {}),
          ...(request.tags && request.tags.length > 0 ? { tags: request.tags } : {})
        }
      })
    );
  }

  async query(request: MemoryGraphQueryRequest): Promise<MemoryGraphQueryResponse> {
    return toMemoryGraphQueryResponse(
      await this.requestJson("/api/v1/query", {
        method: "POST",
        body: request
      })
    );
  }

  async deleteMemory(id: string): Promise<{ deleted: boolean }> {
    const result = toMemoryGraphDeleteApiResponse(
      await this.requestJson(`/api/v1/memories/${encodeURIComponent(id)}`, {
        method: "DELETE"
      })
    );

    return {
      deleted: result.success ?? false
    };
  }

  async get(url: string, params?: Record<string, string | undefined>): Promise<JsonObject> {
    const path = url.startsWith(this.baseUrl) ? url.slice(this.baseUrl.length) : url;
    const init: {
      query?: Record<string, string | number | undefined>;
    } = {};
    if (params) {
      init.query = params;
    }
    return toJsonObject(
      await this.requestJson(path, init)
    );
  }

  async post(url: string, body: JsonObject): Promise<JsonObject> {
    const path = url.startsWith(this.baseUrl) ? url.slice(this.baseUrl.length) : url;
    return toJsonObject(
      await this.requestJson(path, {
        method: "POST",
        body
      })
    );
  }
}

export function createMemoryGraphTransport(
  config: MemoryGraphServiceConfig,
  httpClient?: MinimalHttpClient
): HttpMemoryGraphTransport {
  return new HttpMemoryGraphTransport(config, httpClient);
}

function toJsonObject(value: unknown): JsonObject {
  if (!isObject(value)) {
    throw new Error("Memory_graph sync response is not a JSON object");
  }
  return value as JsonObject;
}
