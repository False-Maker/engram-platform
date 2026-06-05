import {
  buildMemoryBundle,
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
import type { MemoryBundle, MemoryRecord } from "@engram/shared-types";
import type { MemoryGraphHealthStatus } from "@engram/service-memory-graph";

export type GatewayMemoryBackendKind = "memory" | "memory-graph";
export type GatewayMemoryRuntimeMode = "in_memory" | "external_service";
export type GatewayMemoryRuntimeStatus = "healthy" | "degraded";

export type GatewayMemoryRuntimeSummary = {
  backend: GatewayMemoryBackendKind;
  mode: GatewayMemoryRuntimeMode;
  status: GatewayMemoryRuntimeStatus;
  available: boolean;
  boot: {
    validateOnBoot: boolean;
    checkedAt?: string;
    ok?: boolean;
    detail?: string;
    hint?: string;
    baseUrl?: string;
    statusCode?: number;
  };
  degradedOperations: {
    readCount: number;
    writeCount: number;
    syncCount: number;
  };
  lastError?: {
    operation: string;
    at: string;
    message: string;
  };
};

export type GatewayMemoryRuntime = {
  inspect(): GatewayMemoryRuntimeSummary;
};

type FailureKind = "read" | "write" | "sync";

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  const fallback = String(error);
  return fallback.trim().length > 0 ? fallback : "unknown memory backend error";
}

function formatFailure(operation: string, message: string): string {
  return `Gateway memory backend degraded during ${operation}: ${message}`;
}

type GatewayManagedMemoryStoreOptions = {
  backend: GatewayMemoryBackendKind;
  mode: GatewayMemoryRuntimeMode;
  now: () => string;
  delegate: MemoryStore;
  validateOnBoot: boolean;
  bootHealth?: MemoryGraphHealthStatus;
};

export class GatewayManagedMemoryStore implements MemoryStore, GatewayMemoryRuntime {
  private status: GatewayMemoryRuntimeStatus;
  private available: boolean;
  private degradedReadCount = 0;
  private degradedWriteCount = 0;
  private degradedSyncCount = 0;
  private lastError?: GatewayMemoryRuntimeSummary["lastError"];

  constructor(private readonly options: GatewayManagedMemoryStoreOptions) {
    this.available = options.bootHealth ? options.bootHealth.ok : true;
    this.status = this.available ? "healthy" : "degraded";

    if (options.bootHealth && !options.bootHealth.ok) {
      this.lastError = {
        operation: "boot.healthcheck",
        at: options.bootHealth.checkedAt,
        message: options.bootHealth.detail
      };
      console.warn(formatFailure("boot.healthcheck", options.bootHealth.detail));
    }
  }

  inspect(): GatewayMemoryRuntimeSummary {
    const boot: GatewayMemoryRuntimeSummary["boot"] = {
      validateOnBoot: this.options.validateOnBoot
    };

    if (this.options.bootHealth) {
      boot.checkedAt = this.options.bootHealth.checkedAt;
      boot.ok = this.options.bootHealth.ok;
      boot.detail = this.options.bootHealth.detail;
      if (this.options.bootHealth.hint) {
        boot.hint = this.options.bootHealth.hint;
      }
      boot.baseUrl = this.options.bootHealth.baseUrl;
      if (typeof this.options.bootHealth.statusCode === "number") {
        boot.statusCode = this.options.bootHealth.statusCode;
      }
    }

    return {
      backend: this.options.backend,
      mode: this.options.mode,
      status: this.status,
      available: this.available,
      boot,
      degradedOperations: {
        readCount: this.degradedReadCount,
        writeCount: this.degradedWriteCount,
        syncCount: this.degradedSyncCount
      },
      ...(this.lastError ? { lastError: this.lastError } : {})
    };
  }

  private noteSuccess(): void {
    this.available = true;
    this.status = "healthy";
  }

  private noteFailure(kind: FailureKind, operation: string, error: unknown): string {
    const message = errorMessage(error);
    const detail = formatFailure(operation, message);

    if (kind === "read") {
      this.degradedReadCount += 1;
    } else if (kind === "write") {
      this.degradedWriteCount += 1;
    } else {
      this.degradedSyncCount += 1;
    }

    this.available = false;
    this.status = "degraded";
    this.lastError = {
      operation,
      at: this.options.now(),
      message
    };
    console.warn(detail);
    return detail;
  }

  async upsert(record: MemoryRecord): Promise<MemoryWriteResult> {
    try {
      const result = await this.options.delegate.upsert(record);
      this.noteSuccess();
      return result;
    } catch (error) {
      const detail = this.noteFailure("write", "upsert", error);
      return {
        recordId: record.id,
        status: "rejected",
        detail
      };
    }
  }

  async batchUpsert(records: MemoryRecord[]): Promise<MemoryBatchWriteResult> {
    try {
      const result = await this.options.delegate.batchUpsert(records);
      this.noteSuccess();
      return result;
    } catch (error) {
      const detail = this.noteFailure("write", "batchUpsert", error);
      return {
        results: records.map((record) => ({
          recordId: record.id,
          status: "rejected",
          detail
        }))
      };
    }
  }

  async delete(id: string, opts?: { tombstone?: boolean }): Promise<MemoryDeleteResult> {
    try {
      const result = await this.options.delegate.delete(id, opts);
      this.noteSuccess();
      return result;
    } catch (error) {
      const detail = this.noteFailure("write", "delete", error);
      const result: MemoryDeleteResult = {
        id,
        deleted: false,
        detail
      };

      if (typeof opts?.tombstone === "boolean") {
        result.tombstoned = opts.tombstone;
      }

      return result;
    }
  }

  async search(query: MemoryQuery): Promise<MemorySearchResult> {
    try {
      const result = await this.options.delegate.search(query);
      this.noteSuccess();
      return result;
    } catch (error) {
      const detail = this.noteFailure("read", "search", error);
      return {
        records: [],
        total: 0,
        warnings: [detail]
      };
    }
  }

  async bundle(input: MemoryBundleQuery): Promise<MemoryBundle> {
    try {
      const result = await this.options.delegate.bundle(input);
      this.noteSuccess();
      return result;
    } catch (error) {
      this.noteFailure("read", "bundle", error);
      return buildMemoryBundle([], this.options.now());
    }
  }

  readonly sync = {
    push: async (source: MemorySyncSource, records: SyncRecord[]): Promise<SyncPushResult> => {
      try {
        const result = await this.options.delegate.sync.push(source, records);
        this.noteSuccess();
        return result;
      } catch (error) {
        const detail = this.noteFailure("sync", "sync.push", error);
        return {
          results: records.map((record) => ({
            externalId: record.externalId,
            status: "rejected",
            detail
          }))
        };
      }
    },
    pull: async (source: MemorySyncSource, cursor?: string): Promise<SyncPullResult> => {
      try {
        const result = await this.options.delegate.sync.pull(source, cursor);
        this.noteSuccess();
        return result;
      } catch (error) {
        this.noteFailure("sync", "sync.pull", error);
        return {
          changes: []
        };
      }
    },
    state: async (source: MemorySyncSource): Promise<SyncState> => {
      try {
        const result = await this.options.delegate.sync.state(source);
        this.noteSuccess();
        return result;
      } catch (error) {
        const detail = this.noteFailure("sync", "sync.state", error);
        return {
          ...(source.workspaceId ? { workspaceId: source.workspaceId } : {}),
          metadata: {
            degraded: true,
            detail,
            sourceSystem: source.sourceSystem
          }
        };
      }
    }
  };
}

export function createGatewayManagedMemoryStore(
  options: GatewayManagedMemoryStoreOptions
): GatewayManagedMemoryStore {
  return new GatewayManagedMemoryStore(options);
}
