import type { ExecutionDispatchInput } from "@engram/core-execution";
import type { Artifact, MemoryBundle } from "@engram/shared-types";

import type { OpencodeMessagePartInput, OpencodePromptRequest } from "./types.js";

function renderMemoryBundle(memoryBundle: MemoryBundle): string {
  const sections = [
    memoryBundle.objectiveSummary ? `Objective Summary:\n${memoryBundle.objectiveSummary}` : "",
    memoryBundle.pinnedFacts.length > 0 ? `Pinned Facts:\n- ${memoryBundle.pinnedFacts.join("\n- ")}` : "",
    memoryBundle.relevantDecisions.length > 0
      ? `Relevant Decisions:\n- ${memoryBundle.relevantDecisions.join("\n- ")}`
      : "",
    memoryBundle.workspaceFacts.length > 0 ? `Workspace Facts:\n- ${memoryBundle.workspaceFacts.join("\n- ")}` : "",
    memoryBundle.userPreferences.length > 0
      ? `User Preferences:\n- ${memoryBundle.userPreferences.join("\n- ")}`
      : "",
    memoryBundle.openQuestions.length > 0 ? `Open Questions:\n- ${memoryBundle.openQuestions.join("\n- ")}` : "",
    memoryBundle.learningHighlights && memoryBundle.learningHighlights.length > 0
      ? `Learning Highlights:\n- ${memoryBundle.learningHighlights.join("\n- ")}`
      : "",
    memoryBundle.learningWarnings && memoryBundle.learningWarnings.length > 0
      ? `Learning Warnings:\n- ${memoryBundle.learningWarnings.join("\n- ")}`
      : "",
    memoryBundle.recalledSkills && memoryBundle.recalledSkills.length > 0
      ? `Recalled Skills:\n- ${memoryBundle.recalledSkills.join("\n- ")}`
      : ""
  ];

  return sections.filter((section) => section.length > 0).join("\n\n");
}

type ExecutionDispatchInputWithResolvedArtifacts = ExecutionDispatchInput & {
  resolvedInputArtifacts?: Artifact[];
};

function buildParts(input: ExecutionDispatchInputWithResolvedArtifacts): OpencodeMessagePartInput[] {
  const parts: OpencodeMessagePartInput[] = [
    {
      type: "text",
      text: input.run.input.prompt
    }
  ];

  for (const artifactId of input.run.input.inputArtifactIds) {
    const artifact = input.resolvedInputArtifacts?.find((candidate) => candidate.id === artifactId);
    if (!artifact?.path && !artifact?.uri) {
      throw new Error(`Input artifact ${artifactId} is missing a resolvable path or uri`);
    }
    parts.push({
      type: "file",
      artifactId,
      ...(artifact.path ? { url: artifact.path } : {}),
      ...(artifact.uri ? { url: artifact.uri } : {}),
      ...(artifact?.mimeType ? { mime: artifact.mimeType } : {}),
      ...(artifact?.label ? { filename: artifact.label } : {})
    });
  }

  return parts;
}

export function toOpencodePromptRequest(input: ExecutionDispatchInputWithResolvedArtifacts): OpencodePromptRequest {
  const context: NonNullable<OpencodePromptRequest["context"]> = {
    taskId: input.task.id,
    runId: input.run.id,
    sessionId: input.task.sessionId,
    instruction: input.task.request.instruction
  };

  const request: OpencodePromptRequest = {
    messageId: input.run.id,
    parts: buildParts(input),
    context
  };

  if (input.run.runtimeSessionId) {
    request.sessionId = input.run.runtimeSessionId;
  }

  if (input.run.workingDirectory) {
    request.directory = input.run.workingDirectory;
  }

  if (input.task.threadId) {
    context.threadId = input.task.threadId;
  }

  if (input.task.workspaceId) {
    context.workspaceId = input.task.workspaceId;
  }

  if (input.task.title) {
    context.title = input.task.title;
  }

  if (input.task.request.objective) {
    context.objective = input.task.request.objective;
  }

  if (input.task.request.metadata) {
    context.metadata = input.task.request.metadata;
  }

  if (input.memoryBundle) {
    request.system = renderMemoryBundle(input.memoryBundle);
  }

  return request;
}
