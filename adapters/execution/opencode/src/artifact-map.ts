import type {
  ExecutionArtifactMapInput,
  ExecutionArtifactMapper
} from "@engram/core-execution";
import type { Artifact } from "@engram/shared-types";

import type { OpencodeRuntimeResult } from "./types.js";

export class OpencodeArtifactMapper implements ExecutionArtifactMapper<OpencodeRuntimeResult> {
  toArtifacts(input: ExecutionArtifactMapInput<OpencodeRuntimeResult>): Artifact[] {
    const createdAt = input.createdAt ?? input.rawResult.completedAt;
    const artifacts: Artifact[] = [];
    const diff = input.rawResult.diff ?? [];
    const workspaceId =
      typeof input.run.metadata?.workspaceId === "string" ? input.run.metadata.workspaceId : undefined;
    const rawArtifacts = input.rawResult.artifacts ?? [];

    for (const [index, rawArtifact] of rawArtifacts.entries()) {
      const artifact: Artifact = {
        id: rawArtifact.id ?? `${input.run.id}:artifact:${index + 1}`,
        kind: rawArtifact.kind,
        scope: rawArtifact.scope ?? "task",
        label: rawArtifact.label,
        taskId: input.run.taskId,
        sessionId: input.run.sessionId,
        executionRunId: input.run.id,
        createdAt
      };

      if (rawArtifact.description) {
        artifact.description = rawArtifact.description;
      }

      if (rawArtifact.mimeType) {
        artifact.mimeType = rawArtifact.mimeType;
      }

      if (rawArtifact.path) {
        artifact.path = rawArtifact.path;
      }

      if (rawArtifact.uri) {
        artifact.uri = rawArtifact.uri;
      }

      if (rawArtifact.content) {
        artifact.content = rawArtifact.content;
      }

      if (rawArtifact.metadata) {
        artifact.metadata = rawArtifact.metadata;
      }

      if (input.run.threadId) {
        artifact.threadId = input.run.threadId;
      }

      if (rawArtifact.scope === "workspace" && workspaceId) {
        artifact.workspaceId = workspaceId;
      }

      artifacts.push(artifact);
    }

    if (diff.length > 0 && !artifacts.some((artifact) => artifact.kind === "patch")) {
      const artifact: Artifact = {
        id: `${input.run.id}:patch`,
        kind: "patch",
        scope: "task",
        label: "opencode session diff",
        taskId: input.run.taskId,
        sessionId: input.run.sessionId,
        executionRunId: input.run.id,
        metadata: {
          files: diff.map((entry) => entry.file)
        },
        createdAt
      };

      if (input.run.threadId) {
        artifact.threadId = input.run.threadId;
      }

      if (input.run.workingDirectory) {
        artifact.path = input.run.workingDirectory;
      }

      if (workspaceId) {
        artifact.workspaceId = workspaceId;
      }

      artifacts.push(artifact);
    }

    if (input.rawResult.assistantText && !artifacts.some((artifact) => artifact.kind === "summary")) {
      const artifact: Artifact = {
        id: `${input.run.id}:summary`,
        kind: "summary",
        scope: "task",
        label: "opencode assistant summary",
        taskId: input.run.taskId,
        sessionId: input.run.sessionId,
        executionRunId: input.run.id,
        content: input.rawResult.assistantText,
        createdAt
      };

      if (input.run.threadId) {
        artifact.threadId = input.run.threadId;
      }

      if (workspaceId) {
        artifact.workspaceId = workspaceId;
      }

      artifacts.push(artifact);
    }

    return artifacts;
  }
}
