import type { JsonObject, Timestamp } from "./common.js";

export type ArtifactKind =
  | "patch"
  | "file"
  | "report"
  | "summary"
  | "log"
  | "attachment"
  | "structured_output";

export type ArtifactScope = "task" | "session" | "workspace" | "external";

export type Artifact = {
  id: string;
  kind: ArtifactKind;
  scope: ArtifactScope;
  label: string;
  description?: string;
  taskId: string;
  sessionId?: string;
  threadId?: string;
  workspaceId?: string;
  executionRunId?: string;
  mimeType?: string;
  path?: string;
  uri?: string;
  content?: string;
  checksum?: string;
  sizeBytes?: number;
  metadata?: JsonObject;
  createdAt: Timestamp;
  updatedAt?: Timestamp;
};
