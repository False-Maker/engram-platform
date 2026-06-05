import type {
  MemoryGraphCollectionDiagnostics,
  MemoryGraphCreateRequest,
  MemoryGraphMemoryResponse,
  MemoryGraphMetadata,
  MemoryGraphQueryResponse
} from "@engram/adapter-memory-graph";
import type {
  MemorySyncSource,
  SyncPullResult,
  SyncPushResult,
  SyncRecord,
  SyncState
} from "@engram/core-memory";
import type { Timestamp } from "@engram/shared-types";

export type MemoryGraphAuthConfig =
  | {
      type: "none";
    }
  | {
      type: "basic";
      username: string;
      password: string;
    }
  | {
      type: "bearer";
      token: string;
      headerName?: string;
    }
  | {
      type: "header";
      headerName: string;
      headerValue: string;
    };

export type MemoryGraphHttpClientOptions = {
  baseUrl: string;
  defaultHeaders?: Record<string, string>;
};

export type MemoryGraphServiceConfig = {
  auth: MemoryGraphAuthConfig;
  http: MemoryGraphHttpClientOptions;
  boot: {
    validateOnBoot: boolean;
  };
};

export type MemoryGraphEnvSource = Record<string, string | undefined>;

export type MinimalHttpResponse = {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
};

export type MinimalHttpClient = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  }
) => Promise<MinimalHttpResponse>;

export type MemoryGraphHealthStatus = {
  checkedAt: Timestamp;
  ok: boolean;
  detail: string;
  hint?: string;
  baseUrl: string;
  statusCode?: number;
};

export type MemoryGraphSmokeInput = {
  config: MemoryGraphServiceConfig;
  content: string;
  metadata?: MemoryGraphMetadata;
  queryText?: string;
  deleteAfter?: boolean;
  sync?: {
    source: MemorySyncSource;
    record: SyncRecord;
    pullCursor?: string;
  };
};

export type MemoryGraphSmokeResult = {
  health: MemoryGraphHealthStatus;
  created?: MemoryGraphMemoryResponse;
  fetched?: MemoryGraphMemoryResponse;
  queryResult?: MemoryGraphQueryResponse;
  deleted?: boolean;
  sync?: {
    source: MemorySyncSource;
    stateBefore?: SyncState;
    push?: SyncPushResult;
    pull?: SyncPullResult;
    stateAfter?: SyncState;
  };
};

export type MemoryGraphCreateApiResponse = {
  memory_id: string;
};

export type MemoryGraphDeleteApiResponse = {
  success?: boolean;
  memory_id?: string;
};

export type MemoryGraphListApiResponse = {
  memories: MemoryGraphMemoryResponse[];
  total: number;
  limit: number;
  offset: number;
  next_cursor?: string;
  diagnostics?: MemoryGraphCollectionDiagnostics;
};
