import type { Artifact } from "@engram/shared-types";

export type ArtifactWriteResult = {
  artifactId: string;
  status: "created" | "updated" | "noop";
};

export type ArtifactBatchWriteResult = {
  results: ArtifactWriteResult[];
};

export type ArtifactDeleteResult = {
  artifactId: string;
  status: "deleted" | "missing";
};

export type ArtifactQuery = {
  taskId?: string;
  sessionId?: string;
  workspaceId?: string;
  kind?: Artifact["kind"];
  limit?: number;
};

export interface ArtifactStore {
  get(id: string): Promise<Artifact | undefined>;
  upsert(artifact: Artifact): Promise<ArtifactWriteResult>;
  batchUpsert(artifacts: Artifact[]): Promise<ArtifactBatchWriteResult>;
  delete(id: string): Promise<ArtifactDeleteResult>;
  list(query?: ArtifactQuery): Promise<Artifact[]>;
  listByTask(taskId: string): Promise<Artifact[]>;
  listBySession(sessionId: string): Promise<Artifact[]>;
  listByWorkspace(workspaceId: string): Promise<Artifact[]>;
}
