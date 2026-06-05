import { MemoryGraphBackend } from "@engram/adapter-memory-graph";
import {
  buildMemoryBundle,
  type MemoryBackend,
  type MemoryBatchWriteResult,
  type MemoryBundleQuery,
  type MemoryDeleteResult,
  type MemoryQuery,
  type MemorySearchResult,
  type MemoryStore,
  type MemorySyncSource,
  type MemoryWriteResult,
  type SyncPullResult,
  type SyncPushResult,
  type SyncRecord,
  type SyncState
} from "@engram/core-memory";
import type { MemoryRecord, MemoryScope } from "@engram/shared-types";

import { createMemoryGraphTransport } from "./transport.js";
import { resolveMemoryGraphServiceConfig } from "./config.js";
import type {
  MemoryGraphEnvSource,
  MemoryGraphServiceConfig,
  MinimalHttpClient
} from "./types.js";

function buildBundleSearchQuery(input: MemoryBundleQuery): MemoryQuery {
  const preferredScopes = input.preferredScopes ?? ["task", "session", "workspace", "user"];
  const limitPerScope = input.limitPerScope ?? 3;

  const query: MemoryQuery = {
    limit: Math.max(preferredScopes.length * limitPerScope, limitPerScope)
  };

  if (input.objective) {
    query.text = input.objective;
  }

  if (input.taskId) {
    query.taskId = input.taskId;
  }

  if (input.sessionId) {
    query.sessionId = input.sessionId;
  }

  if (input.threadId) {
    query.threadId = input.threadId;
  }

  if (input.workspaceId) {
    query.workspaceId = input.workspaceId;
  }

  if (input.userId) {
    query.userId = input.userId;
  }

  return query;
}

function resolveBundleScopeId(scope: MemoryScope, input: MemoryBundleQuery): string | undefined {
  switch (scope) {
    case "task":
      return input.taskId;
    case "session":
      return input.sessionId;
    case "workspace":
      return input.workspaceId;
    case "user":
      return input.userId;
    case "turn_local":
      return input.threadId;
  }
}

export class MemoryGraphStore implements MemoryStore {
  constructor(private readonly backend: MemoryBackend) {}

  readonly sync = {
    push: async (source: MemorySyncSource, records: SyncRecord[]): Promise<SyncPushResult> =>
      this.backend.sync.push(source, records),
    pull: async (source: MemorySyncSource, cursor?: string): Promise<SyncPullResult> =>
      this.backend.sync.pull(source, cursor),
    state: async (source: MemorySyncSource): Promise<SyncState> =>
      this.backend.sync.state(source)
  };

  async upsert(record: MemoryRecord): Promise<MemoryWriteResult> {
    return this.backend.upsert(record);
  }

  async batchUpsert(records: MemoryRecord[]): Promise<MemoryBatchWriteResult> {
    return this.backend.batchUpsert(records);
  }

  async delete(id: string, opts?: { tombstone?: boolean }): Promise<MemoryDeleteResult> {
    return this.backend.delete(id, opts);
  }

  async search(query: MemoryQuery): Promise<MemorySearchResult> {
    return this.backend.search(query);
  }

  async bundle(input: MemoryBundleQuery) {
    const preferredScopes: MemoryScope[] = input.preferredScopes?.length
      ? input.preferredScopes
      : ["task", "session", "workspace", "user"];
    const limitPerScope = typeof input.limitPerScope === "number" ? input.limitPerScope : undefined;
    const aggregated: MemoryRecord[] = [];
    const seen = new Set<string>();

    for (const scope of preferredScopes) {
      const scopeId = resolveBundleScopeId(scope, input);
      if (!scopeId) {
        continue;
      }

      const query: MemoryQuery = {
        scopes: [scope],
        scopeIds: [scopeId]
      };
      if (typeof limitPerScope === "number") {
        query.limit = limitPerScope;
      }

      const result = await this.search(query);
      for (const record of result.records) {
        if (!seen.has(record.id)) {
          seen.add(record.id);
          aggregated.push(record);
        }
      }
    }

    if (aggregated.length === 0 && input.objective) {
      const result = await this.search(buildBundleSearchQuery(input));
      return buildMemoryBundle(result.records);
    }

    return buildMemoryBundle(aggregated);
  }
}

export function createMemoryGraphStore(
  config: MemoryGraphServiceConfig,
  httpClient?: MinimalHttpClient
): MemoryGraphStore {
  return new MemoryGraphStore(
    new MemoryGraphBackend(createMemoryGraphTransport(config, httpClient))
  );
}

export function createMemoryGraphStoreFromEnv(
  env?: MemoryGraphEnvSource,
  httpClient?: MinimalHttpClient
): MemoryGraphStore {
  return createMemoryGraphStore(resolveMemoryGraphServiceConfig(env), httpClient);
}
