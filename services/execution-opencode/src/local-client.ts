import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { JsonObject } from "@engram/shared-types";
import type {
  OpencodeEvent,
  OpencodeFileDiff,
  OpencodeRuntimeArtifact
} from "@engram/adapter-execution-opencode";

import { SessionPrompt } from "./runtime-core/session/prompt.js";
import { Snapshot } from "./runtime-core/snapshot/index.js";
import {
  createInMemorySessionRouteService,
  type InMemorySessionRouteServiceOptions
} from "./runtime-core/server/session-memory.js";
import type { SessionRouteContext } from "./runtime-core/server/session-service.js";
import type { SessionRouteContract } from "./runtime-core/server/session-contract.js";
import { ModelID, ProviderID } from "./runtime-core/provider/schema.js";
import { MessageID, SessionID } from "./runtime-core/session/schema.js";
import type { MessageV2 } from "./runtime-core/session/message-v2.js";
import type {
  EnsureOpencodeSessionInput,
  OpencodeLocalFileWrite,
  OpencodeLocalTaskSpec,
  OpencodeRuntimeClient,
  OpencodeRuntimeModel,
  OpencodeRuntimeSession,
  PromptOpencodeSessionInput,
  PromptOpencodeSessionOutput
} from "./types.js";

type ResolvedWrite = {
  absolutePath: string;
  relativePath: string;
  content: string;
  description?: string;
};

type LocalExecutionReport = {
  kind: "opencode_local_execution_report";
  sessionId: string;
  taskId?: string;
  runId?: string;
  directory: string;
  prompt: string;
  system?: string;
  writes: Array<{
    path: string;
    bytes: number;
    description?: string;
  }>;
  completedAt: string;
};

export interface LocalOpencodeRuntimeClientOptions extends InMemorySessionRouteServiceOptions {
  defaultDirectory?: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.trunc(value);
  return normalized >= 0 ? normalized : undefined;
}

function delay(ms: number | undefined): Promise<void> {
  if (!ms || ms <= 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function buildContext(directory?: string): SessionRouteContext | undefined {
  if (!directory) {
    return undefined;
  }

  return {
    directory
  };
}

function toRuntimeSession(session: {
  id: string;
  directory: string;
  title?: string;
  version?: string;
}): OpencodeRuntimeSession {
  const runtime: OpencodeRuntimeSession = {
    id: session.id,
    directory: session.directory
  };

  if (session.title) {
    runtime.title = session.title;
  }

  if (session.version) {
    runtime.metadata = {
      version: session.version
    } satisfies JsonObject;
  }

  return runtime;
}

function toSessionPromptParts(parts: PromptOpencodeSessionInput["parts"]): SessionPrompt.PartInput[] {
  return parts.map((part) => {
    if (part.type === "text") {
      return {
        type: "text",
        text: part.text
      };
    }

    const description = part.filename ?? part.url ?? part.artifactId ?? "attached file";
    return {
      type: "text",
      text: `[file:${description}]`
    };
  });
}

function toModel(input?: OpencodeRuntimeModel) {
  if (!input) {
    return undefined;
  }

  return {
    providerID: ProviderID.make(input.providerId),
    modelID: ModelID.make(input.modelId)
  };
}

function toSessionPromptBody(input: PromptOpencodeSessionInput): SessionRouteContract.PromptBody {
  return {
    messageID: input.messageId ? MessageID.make(input.messageId) : undefined,
    system: input.system,
    noReply: input.noReply,
    agent: input.agent,
    model: toModel(input.model),
    tools: input.tools,
    parts: toSessionPromptParts(input.parts)
  };
}

function extractAssistantText(message: MessageV2.AssistantWithParts): string | undefined {
  const textParts = message.parts.filter(
    (part): part is MessageV2.TextPart => part.type === "text"
  );
  const text = textParts
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join("\n\n");
  return text.length > 0 ? text : undefined;
}

function toOpencodeDiff(entry: Snapshot.FileDiff): OpencodeFileDiff {
  const diff: OpencodeFileDiff = {
    file: entry.file
  };

  if (typeof entry.additions === "number") {
    diff.additions = entry.additions;
  }

  if (typeof entry.deletions === "number") {
    diff.deletions = entry.deletions;
  }

  return diff;
}

function buildStatusEvent(sessionId: string, timestamp: string, message: string): OpencodeEvent {
  return {
    type: "session.status",
    timestamp,
    properties: {
      sessionID: sessionId,
      status: {
        type: "completed",
        message
      }
    }
  };
}

function parseLocalTaskSpec(metadata: JsonObject | undefined): OpencodeLocalTaskSpec | undefined {
  const rawSpec = isObject(metadata) ? metadata.opencodeLocal : undefined;
  if (typeof rawSpec === "undefined") {
    return undefined;
  }

  if (!isObject(rawSpec) || rawSpec.kind !== "workspace_edits" || !Array.isArray(rawSpec.files)) {
    throw new Error("Local opencode runtime requires task.metadata.opencodeLocal.kind=workspace_edits");
  }

  const files = rawSpec.files.flatMap((entry) => {
    if (!isObject(entry)) {
      return [];
    }

    const filePath = asNonEmptyString(entry.path);
    const content = asString(entry.content);
    if (!filePath || content === undefined) {
      return [];
    }

    const file: OpencodeLocalTaskSpec["files"][number] = {
      path: filePath,
      content
    };

    const description = asNonEmptyString(entry.description);
    if (description) {
      file.description = description;
    }

    return [file];
  });

  if (files.length === 0) {
    throw new Error("Local opencode runtime requires at least one valid file write");
  }

  const spec: OpencodeLocalTaskSpec = {
    kind: "workspace_edits",
    files
  };

  const summary = asNonEmptyString(rawSpec.summary);
  if (summary) {
    spec.summary = summary;
  }

  if (isObject(rawSpec.execution)) {
    const execution: NonNullable<OpencodeLocalTaskSpec["execution"]> = {};
    const initialDelayMs = asNonNegativeInteger(rawSpec.execution.initialDelayMs);
    if (typeof initialDelayMs === "number") {
      execution.initialDelayMs = initialDelayMs;
    }

    const perFileDelayMs = asNonNegativeInteger(rawSpec.execution.perFileDelayMs);
    if (typeof perFileDelayMs === "number") {
      execution.perFileDelayMs = perFileDelayMs;
    }

    const finalDelayMs = asNonNegativeInteger(rawSpec.execution.finalDelayMs);
    if (typeof finalDelayMs === "number") {
      execution.finalDelayMs = finalDelayMs;
    }

    const reasoning = asNonEmptyString(rawSpec.execution.reasoning);
    if (reasoning) {
      execution.reasoning = reasoning;
    }

    if (isObject(rawSpec.execution.todo)) {
      const content = asNonEmptyString(rawSpec.execution.todo.content);
      if (content) {
        execution.todo = {
          content
        };

        const priority = rawSpec.execution.todo.priority;
        if (priority === "high" || priority === "medium" || priority === "low") {
          execution.todo.priority = priority;
        }
      }
    }

    if (Object.keys(execution).length > 0) {
      spec.execution = execution;
    }
  }

  if (isObject(rawSpec.report)) {
    const report: NonNullable<OpencodeLocalTaskSpec["report"]> = {};
    const reportPath = asNonEmptyString(rawSpec.report.path);
    if (reportPath) {
      report.path = reportPath;
    }

    const label = asNonEmptyString(rawSpec.report.label);
    if (label) {
      report.label = label;
    }

    const format = rawSpec.report.format;
    if (format === "json" || format === "text") {
      report.format = format;
    }

    spec.report = report;
  }

  return spec;
}

function tryParseInstructionDerivedWrite(
  prompt: string
): OpencodeLocalFileWrite | undefined {
  const normalizedPrompt = prompt.trim();
  if (normalizedPrompt.length === 0) {
    return undefined;
  }

  const pathMatch = normalizedPrompt.match(
    /(?:under|at)\s+([A-Za-z0-9._/\-]+)\s+(?:named\s+)?([A-Za-z0-9._/\-]+\.[A-Za-z0-9]+)\b/i
  );
  if (!pathMatch) {
    return undefined;
  }

  const directory = pathMatch[1]?.trim();
  const filename = pathMatch[2]?.trim();
  if (!directory || !filename) {
    return undefined;
  }

  const exportConstMatch = normalizedPrompt.match(
    /exports?\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([^;.\n]+)\s*;?/i
  );
  if (!exportConstMatch) {
    return undefined;
  }

  const identifier = exportConstMatch[1]?.trim();
  const rawValue = exportConstMatch[2]?.trim();
  if (!identifier || !rawValue) {
    return undefined;
  }

  const filePath = path.posix.join(directory, filename);
  return {
    path: filePath,
    content: `export const ${identifier} = ${rawValue};\n`,
    description: "Instruction-derived workspace file"
  };
}

function buildInstructionDerivedSpec(
  input: PromptOpencodeSessionInput
): OpencodeLocalTaskSpec | undefined {
  const prompt = buildPromptSummary(input);
  const fileWrite = tryParseInstructionDerivedWrite(prompt);
  if (!fileWrite) {
    return undefined;
  }

  return {
    kind: "workspace_edits",
    template: "instruction_derived",
    summary: `Applied instruction-derived workspace edit to ${fileWrite.path}.`,
    files: [fileWrite]
  };
}

function buildPromptSummary(input: PromptOpencodeSessionInput): string {
  return input.parts
    .filter((part): part is Extract<PromptOpencodeSessionInput["parts"][number], { type: "text" }> => part.type === "text")
    .map((part) => part.text.trim())
    .filter((part) => part.length > 0)
    .join("\n\n");
}

function toRelativePath(root: string, absolutePath: string): string {
  return path.relative(root, absolutePath).split(path.sep).join("/");
}

function resolveWorkspacePath(root: string, filePath: string): string {
  const absolutePath = path.resolve(root, filePath);
  const relativePath = path.relative(root, absolutePath);
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    throw new Error(`Local opencode task path escapes workspace root: ${filePath}`);
  }

  return absolutePath;
}

async function applyWrite(
  directory: string,
  file: OpencodeLocalTaskSpec["files"][number]
): Promise<{
  diff: OpencodeFileDiff;
  write: ResolvedWrite;
}> {
  const absolutePath = resolveWorkspacePath(directory, file.path);
  const relativePath = toRelativePath(directory, absolutePath);
  const previousContent = await readFile(absolutePath, "utf8").catch(() => undefined);

  await mkdir(path.dirname(absolutePath), {
    recursive: true
  });
  await writeFile(absolutePath, file.content, "utf8");

  return {
    diff: {
      file: relativePath,
      kind: previousContent === undefined ? "add" : "update"
    },
    write: {
      absolutePath,
      relativePath,
      content: file.content,
      description: file.description
    }
  };
}

async function writeReport(
  input: {
    sessionId: string;
    directory: string;
    taskId?: string;
    runId?: string;
    prompt: string;
    system?: string;
    writes: ResolvedWrite[];
    completedAt: string;
  },
  spec: OpencodeLocalTaskSpec
): Promise<{
  artifact: OpencodeRuntimeArtifact;
  relativePath: string;
}> {
  const defaultReportPath = path.posix.join(
    ".engram",
    "opencode-local",
    input.taskId ?? input.sessionId,
    "execution-report.json"
  );
  const reportPath = spec.report?.path ?? defaultReportPath;
  const absolutePath = resolveWorkspacePath(input.directory, reportPath);
  const relativePath = toRelativePath(input.directory, absolutePath);
  const report: LocalExecutionReport = {
    kind: "opencode_local_execution_report",
    sessionId: input.sessionId,
    directory: input.directory,
    prompt: input.prompt,
    writes: input.writes.map((write) => ({
      path: write.relativePath,
      bytes: write.content.length,
      description: write.description
    })),
    completedAt: input.completedAt
  };

  if (input.system) {
    report.system = input.system;
  }

  if (input.taskId) {
    report.taskId = input.taskId;
  }

  if (input.runId) {
    report.runId = input.runId;
  }

  await mkdir(path.dirname(absolutePath), {
    recursive: true
  });

  const format = spec.report?.format ?? "json";
  const content =
    format === "text"
      ? [
          `sessionId=${report.sessionId}`,
          `taskId=${report.taskId ?? ""}`,
          `runId=${report.runId ?? ""}`,
          `writes=${report.writes.map((write) => write.path).join(",")}`
        ].join("\n")
      : JSON.stringify(report, null, 2);

  await writeFile(absolutePath, content, "utf8");

  return {
    relativePath,
    artifact: {
      kind: "report",
      scope: "workspace",
      label: spec.report?.label ?? "opencode local execution report",
      path: absolutePath,
      mimeType: format === "text" ? "text/plain" : "application/json",
      metadata: {
        relativePath
      }
    }
  };
}

async function executeStructuredLocalTask(
  input: PromptOpencodeSessionInput,
  spec: OpencodeLocalTaskSpec,
  hooks?: import("./types.js").PromptOpencodeSessionHooks
): Promise<PromptOpencodeSessionOutput> {
  const events: OpencodeEvent[] = [];
  const emit = async (event: OpencodeEvent) => {
    events.push(event);
    await hooks?.onEvent?.(event);
  };
  const prompt = buildPromptSummary(input);
  const diff: OpencodeFileDiff[] = [];
  const writes: ResolvedWrite[] = [];
  const startedAt = new Date().toISOString();

  await emit({
    type: "session.status",
    timestamp: startedAt,
    properties: {
      sessionID: input.sessionId,
      status: {
        type: "busy",
        message: "Local workspace edit execution started"
      }
    }
  });

  if (spec.execution?.reasoning) {
    await emit({
      type: "message.reasoning",
      timestamp: new Date().toISOString(),
      properties: {
        sessionID: input.sessionId,
        text: spec.execution.reasoning
      }
    });
  }

  if (spec.execution?.todo) {
    await emit({
      type: "todo.updated",
      timestamp: new Date().toISOString(),
      properties: {
        sessionID: input.sessionId,
        todos: [{
          id: `${input.sessionId}:local_todo:1`,
          content: spec.execution.todo.content,
          status: "in_progress",
          priority: spec.execution.todo.priority ?? "medium"
        }]
      }
    });
  }

  await delay(spec.execution?.initialDelayMs);

  for (const [index, file] of spec.files.entries()) {
    const callID = `${input.sessionId}:local_write:${index + 1}`;
    const runningAt = new Date().toISOString();
    await emit({
      type: "tool.updated",
      timestamp: runningAt,
      properties: {
        sessionID: input.sessionId,
        callID,
        tool: "local.write_file",
        status: "running",
        title: file.path
      }
    });

    await delay(spec.execution?.perFileDelayMs);
    const applied = await applyWrite(input.directory, file);
    diff.push(applied.diff);
    writes.push(applied.write);
    const finishedAt = new Date().toISOString();
    await emit({
      type: "command.executed",
      timestamp: finishedAt,
      properties: {
        sessionID: input.sessionId,
        name: "local.write_file",
        arguments: applied.write.relativePath
      }
    });
    await emit({
      type: "file.edited",
      timestamp: finishedAt,
      properties: {
        file: applied.write.relativePath
      }
    });
    await emit({
      type: "tool.updated",
      timestamp: finishedAt,
      properties: {
        sessionID: input.sessionId,
        callID,
        tool: "local.write_file",
        status: "completed",
        title: applied.write.relativePath,
        output: applied.write.relativePath
      }
    });
  }

  await delay(spec.execution?.finalDelayMs);
  const completedAt = new Date().toISOString();
  const report = await writeReport(
    {
      sessionId: input.sessionId,
      taskId: input.context?.taskId,
        runId: input.context?.runId,
        directory: input.directory,
        prompt,
        system: input.system,
        writes,
        completedAt
      },
    spec
  );

  const artifacts: OpencodeRuntimeArtifact[] = writes.map((write) => ({
    kind: "file",
    scope: "workspace",
    label: `workspace file ${write.relativePath}`,
    description: write.description,
    path: write.absolutePath,
    mimeType: write.absolutePath.endsWith(".ts") ? "text/typescript" : "text/plain",
    metadata: {
      relativePath: write.relativePath
    }
  }));
  artifacts.push(report.artifact);

  const assistantText =
    spec.summary
    ?? `Applied ${writes.length} workspace edit(s): ${writes.map((write) => write.relativePath).join(", ")}. Report: ${report.relativePath}.`;
  artifacts.push({
    kind: "summary",
    scope: "task",
    label: "opencode local execution summary",
    content: assistantText
  });

  if (spec.execution?.todo) {
    await emit({
      type: "todo.updated",
      timestamp: completedAt,
      properties: {
        sessionID: input.sessionId,
        todos: [{
          id: `${input.sessionId}:local_todo:1`,
          content: spec.execution.todo.content,
          status: "completed",
          priority: spec.execution.todo.priority ?? "medium"
        }]
      }
    });
  }

  await emit({
    type: "session.diff",
    timestamp: completedAt,
    properties: {
      sessionID: input.sessionId,
      diff
    }
  });
  await emit(buildStatusEvent(input.sessionId, completedAt, "Local workspace edit execution completed"));

  return {
    sessionId: input.sessionId,
    status: "success",
    summary: assistantText,
    assistantText,
    events,
    diff,
    artifacts,
    aggregatedOutput: assistantText,
    completedAt
  };
}

export class LocalOpencodeRuntimeClient implements OpencodeRuntimeClient {
  private readonly service;

  constructor(options: LocalOpencodeRuntimeClientOptions = {}) {
    this.service = createInMemorySessionRouteService(options);
  }

  async ensureSession(input: EnsureOpencodeSessionInput): Promise<OpencodeRuntimeSession> {
    const context = buildContext(input.directory);
    const session = await this.service.createSession(
      {
        title: input.title
      },
      context
    );

    return toRuntimeSession(session);
  }

  async prompt(
    input: PromptOpencodeSessionInput,
    hooks?: import("./types.js").PromptOpencodeSessionHooks
  ): Promise<PromptOpencodeSessionOutput> {
    const localTask = parseLocalTaskSpec(input.context?.metadata) ?? buildInstructionDerivedSpec(input);
    if (localTask) {
      return executeStructuredLocalTask(input, localTask, hooks);
    }

    const context = buildContext(input.directory);
    const promptBody = toSessionPromptBody(input);
    const runtimeSessionId = SessionID.make(input.sessionId);
    const assistant = await this.service.promptSession(runtimeSessionId, promptBody, context);
    const timestamp = new Date().toISOString();
    const diffEntries = await this.service.diffSession(runtimeSessionId, {}, context);
    const assistantText = extractAssistantText(assistant);

    return {
      sessionId: assistant.info.sessionID,
      status: "success",
      summary: assistantText ?? "Local runtime completed",
      assistantText,
      events: [buildStatusEvent(assistant.info.sessionID, timestamp, "Local runtime completed")],
      diff: diffEntries.map(toOpencodeDiff),
      completedAt: timestamp
    };
  }

  async abortSession(sessionId: string, directory: string): Promise<void> {
    await this.service.abortSession(SessionID.make(sessionId), buildContext(directory));
  }
}
