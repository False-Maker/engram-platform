import type { JsonObject, Timestamp } from "./common.js";

export type MemoryScope = "turn_local" | "task" | "session" | "workspace" | "user";

export type MemoryRecordType =
  | "fact"
  | "decision"
  | "preference"
  | "procedure"
  | "summary"
  | "state_hint";

export type MemoryVisibility = "model" | "system" | "restricted";

export type MemoryOwner = "platform" | "workspace" | "user" | "external_sync";

export type MemorySourceType =
  | "message"
  | "task_result"
  | "artifact"
  | "sync_record"
  | "manual";

export type MemorySourceRef = {
  sourceType: MemorySourceType;
  sourceId: string;
  sourceSystem?: string;
  sourcePath?: string;
  artifactId?: string;
  messageId?: string;
  taskId?: string;
  sessionId?: string;
  threadId?: string;
  externalId?: string;
  externalRevision?: string;
};

export type MemoryRecord = {
  id: string;
  scope: MemoryScope;
  scopeId: string;
  type: MemoryRecordType;
  content: string;
  summary?: string;
  tags: string[];
  visibility: MemoryVisibility;
  owner: MemoryOwner;
  confidence: number;
  freshness: number;
  pinned: boolean;
  sessionId?: string;
  threadId?: string;
  taskId?: string;
  artifactId?: string;
  workspaceId?: string;
  externalId?: string;
  externalRevision?: string;
  sourceRef: MemorySourceRef;
  metadata?: JsonObject;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  expiresAt?: Timestamp;
};

export type MemoryBundle = {
  objectiveSummary?: string;
  pinnedFacts: string[];
  relevantDecisions: string[];
  workspaceFacts: string[];
  userPreferences: string[];
  openQuestions: string[];
  sourceRefs: string[];
  learningHighlights?: string[];
  learningWarnings?: string[];
  recalledSkills?: string[];
  generatedAt?: Timestamp;
};
