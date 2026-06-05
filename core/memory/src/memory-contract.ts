import type {
  JsonObject,
  MemoryBundle,
  MemoryOwner,
  MemoryRecord,
  MemoryRecordType,
  MemoryScope,
  MemoryVisibility,
  Timestamp
} from "@engram/shared-types";

export type MemoryWriteStatus = "created" | "updated" | "noop" | "rejected";

export type MemoryWriteResult = {
  recordId: string;
  status: MemoryWriteStatus;
  engineRecordId?: string;
  serverVersion?: number;
  detail?: string;
};

export type MemoryBatchWriteResult = {
  results: MemoryWriteResult[];
};

export type MemoryDeleteResult = {
  id: string;
  deleted: boolean;
  tombstoned?: boolean;
  detail?: string;
};

export type MemoryQuery = {
  text?: string;
  scopes?: MemoryScope[];
  scopeIds?: string[];
  types?: MemoryRecordType[];
  visibility?: MemoryVisibility[];
  tags?: string[];
  sessionId?: string;
  threadId?: string;
  taskId?: string;
  workspaceId?: string;
  userId?: string;
  limit?: number;
  cursor?: string;
  includeExpired?: boolean;
};

export type MemorySearchResult = {
  records: MemoryRecord[];
  nextCursor?: string;
  total?: number;
  warnings?: string[];
};

export type MemoryBundleQuery = {
  objective?: string;
  taskId?: string;
  sessionId?: string;
  threadId?: string;
  workspaceId?: string;
  userId?: string;
  preferredScopes?: MemoryScope[];
  limitPerScope?: number;
};

export type MemorySyncSource = {
  sourceSystem: string;
  workspaceId?: string;
  clientId?: string;
};

export type SyncRecord = {
  externalId: string;
  recordType: string;
  content: string;
  sourcePath?: string;
  title?: string;
  tags?: string[];
  contentChecksum?: string;
  externalRevision?: string;
  externalUpdatedAt?: Timestamp;
  baseServerVersion?: number;
  clientMutationId?: string;
  scope?: MemoryScope;
  scopeId?: string;
  visibility?: MemoryVisibility;
  owner?: MemoryOwner;
  sessionId?: string;
  threadId?: string;
  taskId?: string;
  artifactId?: string;
  summary?: string;
  confidence?: number;
  freshness?: number;
  pinned?: boolean;
  expiresAt?: Timestamp;
  metadata?: JsonObject;
};

export type SyncPushResultItem = {
  externalId: string;
  status: "created" | "updated" | "noop" | "conflict" | "rejected";
  memoryId?: string;
  serverVersion?: number;
  detail?: string;
};

export type SyncPushResult = {
  results: SyncPushResultItem[];
};

export type SyncPullChange = {
  cursor: string;
  changeType: string;
  memoryId: string;
  externalId?: string;
  serverVersion?: number;
  record?: JsonObject;
};

export type SyncPullResult = {
  nextCursor?: string;
  changes: SyncPullChange[];
};

export type SyncState = {
  workspaceId?: string;
  activeRecords?: number;
  tombstones?: number;
  conflicts?: number;
  lastChangeCursor?: string;
  metadata?: JsonObject;
};

export interface MemoryBackend {
  upsert(record: MemoryRecord): Promise<MemoryWriteResult>;
  batchUpsert(records: MemoryRecord[]): Promise<MemoryBatchWriteResult>;
  delete(id: string, opts?: { tombstone?: boolean }): Promise<MemoryDeleteResult>;
  search(query: MemoryQuery): Promise<MemorySearchResult>;
  sync: {
    push(source: MemorySyncSource, records: SyncRecord[]): Promise<SyncPushResult>;
    pull(source: MemorySyncSource, cursor?: string): Promise<SyncPullResult>;
    state(source: MemorySyncSource): Promise<SyncState>;
  };
}

export interface MemoryStore extends MemoryBackend {
  bundle(input: MemoryBundleQuery): Promise<MemoryBundle>;
}
