import type {
  Artifact,
  JsonObject,
  MemoryRecord,
  MemoryScope,
  SessionContext,
  TaskRequest,
  TaskRoutingDecision,
  TaskState
} from "@engram/shared-types";
import type {
  ArtifactBatchWriteResult,
  ArtifactDeleteResult,
  ArtifactQuery,
  ArtifactStore,
  ArtifactWriteResult
} from "@engram/core-artifacts";
import { buildMemoryBundle, type MemoryStore } from "@engram/core-memory";
import { selectExecutionTarget, type ExecutionRouter } from "@engram/core-execution";
import { createRoutingDecision, resolveTaskType, type TaskRouter } from "@engram/core-routing";
import type {
  MemoryBatchWriteResult,
  MemoryDeleteResult,
  MemoryBundleQuery,
  MemoryQuery,
  MemorySearchResult,
  MemorySyncSource,
  MemoryWriteResult,
  SyncPullResult,
  SyncPushResult,
  SyncRecord,
  SyncState
} from "@engram/core-memory";
import type { ExecutionRoutingInput } from "@engram/core-execution";
import type { PlatformClock, PlatformIdGenerator, PlatformServices } from "@engram/core-platform";
import {
  InMemorySessionStore,
  type SessionQuery,
  type SessionStore,
  type SessionTaskBinding,
  type SessionTaskQuery,
  type TaskTimelineEvent,
  type TaskTimelineQuery
} from "@engram/core-sessions";
import {
  createWorkspaceDescriptor,
  type WorkspaceDescriptor,
  type WorkspaceResolutionInput,
  type WorkspaceResolver
} from "@engram/core-workspace";

type StoredTask = TaskState;

function matchesScopedId(
  record: MemoryRecord,
  scope: MemoryRecord["scope"],
  scopeId: string | undefined
): boolean {
  return Boolean(scopeId) && record.scope === scope && record.scopeId === scopeId;
}

function resolveBundleScopeId(scope: MemoryRecord["scope"], input: MemoryBundleQuery): string | undefined {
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

export class DemoClock implements PlatformClock {
  now(): string {
    return new Date().toISOString();
  }
}

export class DemoIds implements PlatformIdGenerator {
  next(prefix: string): string {
    const uuid = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return `${prefix}_${uuid}`;
  }
}

export class DemoTaskRouter implements TaskRouter {
  async route(input: { request: TaskRequest }): Promise<TaskRoutingDecision> {
    return createRoutingDecision(resolveTaskType(input.request));
  }
}

export class DemoExecutionRouter implements ExecutionRouter {
  async resolveTarget(input: ExecutionRoutingInput) {
    return selectExecutionTarget(input);
  }
}

// InMemorySessionStore implementation lives in @engram/core-sessions; re-exported here for gateway consumers.
export { InMemorySessionStore };

function matchesArtifactQuery(artifact: Artifact, query: ArtifactQuery): boolean {
  if (query.taskId && artifact.taskId !== query.taskId) {
    return false;
  }

  if (query.sessionId && artifact.sessionId !== query.sessionId) {
    return false;
  }

  if (query.workspaceId && artifact.workspaceId !== query.workspaceId) {
    return false;
  }

  if (query.kind && artifact.kind !== query.kind) {
    return false;
  }

  return true;
}

export class InMemoryArtifactStore implements ArtifactStore {
  private readonly artifacts = new Map<string, Artifact>();

  async get(id: string): Promise<Artifact | undefined> {
    return this.artifacts.get(id);
  }

  async upsert(artifact: Artifact): Promise<ArtifactWriteResult> {
    const existing = this.artifacts.get(artifact.id);
    this.artifacts.set(artifact.id, artifact);

    if (!existing) {
      return {
        artifactId: artifact.id,
        status: "created"
      };
    }

    const previous = JSON.stringify(existing);
    const next = JSON.stringify(artifact);
    return {
      artifactId: artifact.id,
      status: previous === next ? "noop" : "updated"
    };
  }

  async batchUpsert(artifacts: Artifact[]): Promise<ArtifactBatchWriteResult> {
    const results = await Promise.all(artifacts.map((artifact) => this.upsert(artifact)));
    return {
      results
    };
  }

  async delete(id: string): Promise<ArtifactDeleteResult> {
    const existed = this.artifacts.delete(id);
    return {
      artifactId: id,
      status: existed ? "deleted" : "missing"
    };
  }

  async list(query: ArtifactQuery = {}): Promise<Artifact[]> {
    const matches = [...this.artifacts.values()].filter((artifact) => matchesArtifactQuery(artifact, query));
    const limited = typeof query.limit === "number" && query.limit >= 0 ? matches.slice(0, query.limit) : matches;
    return limited;
  }

  async listByTask(taskId: string): Promise<Artifact[]> {
    return this.list({
      taskId
    });
  }

  async listBySession(sessionId: string): Promise<Artifact[]> {
    return this.list({
      sessionId
    });
  }

  async listByWorkspace(workspaceId: string): Promise<Artifact[]> {
    return this.list({
      workspaceId
    });
  }
}

export class InMemoryWorkspaceResolver implements WorkspaceResolver {
  async resolve(input: WorkspaceResolutionInput): Promise<WorkspaceDescriptor> {
    return createWorkspaceDescriptor(input);
  }

  isPathWritable(workspace: WorkspaceDescriptor, path: string): boolean {
    return workspace.writeRoots.some((root) => path.startsWith(root));
  }
}

export class InMemoryMemoryStore implements MemoryStore {
  private readonly records = new Map<string, MemoryRecord>();

  constructor(initialRecords: MemoryRecord[] = []) {
    for (const record of initialRecords) {
      this.records.set(record.id, record);
    }
  }

  async upsert(record: MemoryRecord): Promise<MemoryWriteResult> {
    const existing = this.records.get(record.id);
    this.records.set(record.id, record);

    if (!existing) {
      return {
        recordId: record.id,
        status: "created"
      };
    }

    const previous = JSON.stringify(existing);
    const next = JSON.stringify(record);
    return {
      recordId: record.id,
      status: previous === next ? "noop" : "updated"
    };
  }

  async batchUpsert(records: MemoryRecord[]): Promise<MemoryBatchWriteResult> {
    const results = await Promise.all(records.map((record) => this.upsert(record)));
    return {
      results
    };
  }

  async delete(id: string): Promise<MemoryDeleteResult> {
    return {
      id,
      deleted: this.records.delete(id)
    };
  }

  async search(query: MemoryQuery): Promise<MemorySearchResult> {
    const nowMs = Date.now();
    const records = [...this.records.values()].filter((record) => {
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
    });

    const total = records.length;
    const limited = typeof query.limit === "number" && query.limit >= 0 ? records.slice(0, query.limit) : records;
    return {
      records: limited,
      total
    };
  }

  async bundle(input: MemoryBundleQuery) {
    const defaultScopes: MemoryScope[] = ["task", "session", "workspace", "user"];
    const scopes: MemoryScope[] = input.preferredScopes?.length ? input.preferredScopes : defaultScopes;
    const limit = typeof input.limitPerScope === "number" ? input.limitPerScope : undefined;
    const seen = new Set<string>();
    const aggregated: MemoryRecord[] = [];

    for (const scope of scopes) {
      const scopeId = resolveBundleScopeId(scope, input);
      if (!scopeId) {
        continue;
      }

      const query: MemoryQuery = {
        scopes: [scope],
        scopeIds: [scopeId]
      };
      if (typeof limit === "number") {
        query.limit = limit;
      }
      const { records } = await this.search(query);
      for (const record of records) {
        if (!seen.has(record.id)) {
          seen.add(record.id);
          aggregated.push(record);
        }
      }
    }

    return buildMemoryBundle(aggregated);
  }

  readonly sync = {
    push: async (_source: MemorySyncSource, _records: SyncRecord[]): Promise<SyncPushResult> => ({
      results: []
    }),
    pull: async (_source: MemorySyncSource): Promise<SyncPullResult> => ({
      changes: []
    }),
    state: async (_source: MemorySyncSource): Promise<SyncState> => ({
      activeRecords: this.records.size
    })
  };
}

export function createDemoWorkspaceResolver(): WorkspaceResolver {
  return {
    async resolve(input: WorkspaceResolutionInput) {
      return createWorkspaceDescriptor(input);
    },
    isPathWritable(workspace, path) {
      return workspace.writeRoots.some((root) => path.startsWith(root));
    }
  };
}

export type DemoPlatformDependencies = Pick<
  PlatformServices,
  | "clock"
  | "ids"
  | "taskRouter"
  | "executionRouter"
  | "execution"
  | "artifactStore"
  | "sessionStore"
  | "workspaceResolver"
  | "memoryStore"
>;
