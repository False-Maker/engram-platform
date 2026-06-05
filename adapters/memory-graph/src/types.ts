import type { JsonObject, Timestamp } from "@engram/shared-types";

export type MemoryGraphMetadata = {
  source?: string;
  workspace_id?: string;
  external_id?: string;
  source_path?: string;
  record_type?: string;
  title?: string;
  tags?: string[];
  timestamp?: Timestamp;
  content_checksum?: string;
  external_revision?: string;
  external_updated_at?: Timestamp;
  platform?: string;
  conversation_id?: string;
  scope?: string;
  scope_id?: string;
  visibility?: string;
  owner?: string;
  session_id?: string;
  thread_id?: string;
  task_id?: string;
  artifact_id?: string;
  summary?: string;
  confidence?: number;
  freshness?: number;
  pinned?: boolean;
  expires_at?: Timestamp;
};

export type MemoryGraphCreateRequest = {
  content: string;
  metadata?: MemoryGraphMetadata;
};

export type MemoryGraphMemoryResponse = {
  id: string;
  content: string;
  summary?: string;
  metadata?: MemoryGraphMetadata;
  created_at: Timestamp;
};

export type MemoryGraphQueryRequest = {
  question: string;
  strategy?: "vector" | "graph" | "hybrid" | "graphrag";
  retrieval_mode?: "local" | "global" | "hybrid";
  top_k?: number;
  include_sources?: boolean;
  session_id?: string;
  scopes?: string[];
  scope_ids?: string[];
  types?: string[];
  visibility?: string;
  tags?: string[];
  workspace_id?: string;
  task_id?: string;
  thread_id?: string;
  user_id?: string;
  cursor?: string;
  include_expired?: boolean;
};

export type MemoryGraphQuerySource = {
  memory_id: string;
  content: string;
  relevance: number;
  source?: string;
  workspace_id?: string;
  external_id?: string;
  source_path?: string;
  record_type?: string;
  title?: string;
  tags?: string[];
  timestamp?: Timestamp;
  scope?: string;
  scope_id?: string;
  visibility?: string;
  owner?: string;
  session_id?: string;
  thread_id?: string;
  task_id?: string;
  artifact_id?: string;
  summary?: string;
  confidence?: number;
  freshness?: number;
  pinned?: boolean;
  expires_at?: Timestamp;
  community_id?: string;
  community_summary?: string;
};

export type MemoryGraphCollectionDiagnostics = {
  applied_filters?: Record<string, unknown>;
  server_side_filtered?: boolean;
  truncated?: boolean;
  candidate_window?: number | null;
  warnings?: string[];
};

export type MemoryGraphQueryResponse = {
  answer: string;
  sources: MemoryGraphQuerySource[];
  processing_time_ms: number;
  next_cursor?: string;
  diagnostics?: MemoryGraphCollectionDiagnostics;
};

export type MemoryGraphListRequest = {
  limit?: number;
  offset?: number;
  cursor?: string;
  workspace_id?: string;
  session_id?: string;
  task_id?: string;
  thread_id?: string;
  scope?: string;
  scope_id?: string;
  record_type?: string;
  tags?: string[];
  visibility?: string;
  include_expired?: boolean;
};

export type MemoryGraphListResponse = {
  memories: MemoryGraphMemoryResponse[];
  total: number;
  limit: number;
  offset: number;
  next_cursor?: string;
  diagnostics?: MemoryGraphCollectionDiagnostics;
};

export interface MemoryGraphTransport {
  createMemory(request: MemoryGraphCreateRequest): Promise<MemoryGraphMemoryResponse>;
  getMemory?(id: string): Promise<MemoryGraphMemoryResponse>;
  listMemories?(request?: MemoryGraphListRequest): Promise<MemoryGraphListResponse>;
  query(request: MemoryGraphQueryRequest): Promise<MemoryGraphQueryResponse>;
  deleteMemory?(id: string): Promise<{ deleted: boolean }>;
  get?(url: string, params?: Record<string, string | undefined>): Promise<JsonObject>;
  post?(url: string, body: JsonObject): Promise<JsonObject>;
}
