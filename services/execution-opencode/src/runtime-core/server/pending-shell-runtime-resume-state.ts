import { MessageV2 } from "../session/message-v2.js";
import type { SessionToolContinuationStrategy } from "./session-execution.js";
import {
  collectPendingToolRuntimeResumeMetadata,
  type PendingToolRuntimeResumeState
} from "./pending-tool-runtime-resume-metadata.js";
import { PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY } from "./pending-tool-runtime-resume-resolver.js";
import { SessionLocalPendingToolRuntimeResumeHandlerName } from "./pending-tool-runtime-resume-session-local.js";

export type PendingShellMetadataSource = Pick<MessageV2.ToolPart, "callID" | "tool" | "metadata" | "state">;

export const PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY = "shell_runtime_resume_state";

export type PendingShellRuntimeResumeBacking =
  | "state_only"
  | "runtime_record"
  | "active_execution"
  | "terminal_record";

export type PendingShellRuntimeResumeResolution =
  | "active_execution"
  | "terminal_record"
  | "missing_record"
  | "running_record"
  | "pending_record";

export interface PendingShellRuntimeResumeState {
  scope: "session_local";
  kind: "shell";
  tool: "bash";
  callID: string;
  command: string;
  shell?: string;
  cwd?: string;
  handler: string;
  source: "metadata" | "session_local_default";
  status: "pending" | "running" | "completed" | "error" | "aborted";
  backing: PendingShellRuntimeResumeBacking;
  resolution?: PendingShellRuntimeResumeResolution;
}

export interface PendingShellRuntimeResumeMetadataOptions {
  shellStateStatus?: PendingShellRuntimeResumeState["status"];
  runtimeStateStatus?: PendingToolRuntimeResumeState["status"];
  command?: string;
  shell?: string;
  cwd?: string;
  handler?: string;
  source?: PendingShellRuntimeResumeState["source"];
  backing?: PendingShellRuntimeResumeBacking;
  resolution?: PendingShellRuntimeResumeResolution;
}

export function resolvePendingShellRuntimeResumeState(tool: PendingShellMetadataSource) {
  const candidate =
    tool.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY] ??
    ("metadata" in tool.state ? tool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY] : undefined);

  if (!candidate || typeof candidate !== "object") {
    return undefined;
  }

  const value = candidate as Record<string, unknown>;
  if (
    value.scope !== "session_local" ||
    value.kind !== "shell" ||
    value.tool !== "bash" ||
    typeof value.callID !== "string" ||
    typeof value.command !== "string" ||
    typeof value.handler !== "string" ||
    (value.source !== "metadata" && value.source !== "session_local_default") ||
    !["pending", "running", "completed", "error", "aborted"].includes(String(value.status)) ||
    !["state_only", "runtime_record", "active_execution", "terminal_record"].includes(String(value.backing)) ||
    (value.resolution !== undefined &&
      !["active_execution", "terminal_record", "missing_record", "running_record", "pending_record"].includes(
        String(value.resolution)
      ))
  ) {
    return undefined;
  }

  return {
    scope: "session_local",
    kind: "shell",
    tool: "bash",
    callID: value.callID,
    command: value.command,
    handler: value.handler,
    source: value.source,
    status: value.status as PendingShellRuntimeResumeState["status"],
    backing: value.backing as PendingShellRuntimeResumeBacking,
    ...(typeof value.resolution === "string" ? { resolution: value.resolution as PendingShellRuntimeResumeResolution } : {}),
    ...(typeof value.shell === "string" ? { shell: value.shell } : {}),
    ...(typeof value.cwd === "string" ? { cwd: value.cwd } : {})
  } satisfies PendingShellRuntimeResumeState;
}

export function buildPendingShellRuntimeResumeState(
  tool: PendingShellMetadataSource,
  options: PendingShellRuntimeResumeMetadataOptions = {}
) {
  if (tool.tool !== "bash") {
    return undefined;
  }

  const existingState = resolvePendingShellRuntimeResumeState(tool);
  const command =
    options.command ??
    existingState?.command ??
    resolveString(tool.state.input.command);
  if (!command) {
    return undefined;
  }

  const handler =
    options.handler ??
    existingState?.handler ??
    resolvePendingShellRuntimeResumeHandlerName(tool) ??
    SessionLocalPendingToolRuntimeResumeHandlerName.Bash;
  const source =
    options.source ??
    existingState?.source ??
    (resolvePendingShellRuntimeResumeHandlerName(tool) ? "metadata" : "session_local_default");
  const shell =
    options.shell ??
    existingState?.shell ??
    resolveString(tool.state.input.shell);
  const cwd =
    options.cwd ??
    existingState?.cwd ??
    resolveMetadataString(tool, "cwd");

  return {
    scope: "session_local",
    kind: "shell",
    tool: "bash",
    callID: tool.callID,
    command,
    handler,
    source,
    status: options.shellStateStatus ?? existingState?.status ?? inferShellStateStatus(tool.state.status),
    backing: options.backing ?? existingState?.backing ?? inferShellRuntimeBacking(tool.state.status),
    ...(options.resolution ? { resolution: options.resolution } : {}),
    ...(!options.resolution && existingState?.resolution ? { resolution: existingState.resolution } : {}),
    ...(shell ? { shell } : {}),
    ...(cwd ? { cwd } : {})
  } satisfies PendingShellRuntimeResumeState;
}

export function collectPendingShellRuntimeResumeMetadata(
  tool: PendingShellMetadataSource,
  strategy: SessionToolContinuationStrategy,
  options: PendingShellRuntimeResumeMetadataOptions = {}
) {
  const baseMetadata = collectPendingToolRuntimeResumeMetadata(tool, strategy, {
    stateStatus: options.runtimeStateStatus
  });

  if (strategy !== "runtime_resume" || tool.tool !== "bash") {
    return baseMetadata;
  }

  const state = buildPendingShellRuntimeResumeState(tool, options);
  if (!state) {
    return baseMetadata;
  }

  return {
    ...baseMetadata,
    [PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY]: state
  };
}

export function formatPendingShellRuntimeResumeKind(state: PendingShellRuntimeResumeState) {
  return `${state.tool}[${state.backing}]#${state.callID}`;
}

export function formatPendingShellRuntimeResumeStateSummary(state: PendingShellRuntimeResumeState) {
  const fields = [
    `callID=${state.callID}`,
    `status=${state.status}`,
    `backing=${state.backing}`,
    ...(state.resolution ? [`resolution=${state.resolution}`] : [])
  ];
  return `${state.tool}{${fields.join(",")}}`;
}

function resolvePendingShellRuntimeResumeHandlerName(tool: PendingShellMetadataSource) {
  const candidate =
    tool.metadata?.[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY] ??
    ("metadata" in tool.state ? tool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY] : undefined);

  return typeof candidate === "string" && candidate.trim().length > 0 ? candidate : undefined;
}

function resolveMetadataString(tool: PendingShellMetadataSource, key: string) {
  const candidate =
    ("metadata" in tool.state ? tool.state.metadata?.[key] : undefined) ??
    tool.metadata?.[key];

  return typeof candidate === "string" && candidate.trim().length > 0 ? candidate : undefined;
}

function resolveString(value: unknown) {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function inferShellStateStatus(status: MessageV2.ToolPart["state"]["status"]): PendingShellRuntimeResumeState["status"] {
  switch (status) {
    case "running":
      return "running";
    case "completed":
      return "completed";
    case "error":
      return "error";
    default:
      return "pending";
  }
}

function inferShellRuntimeBacking(
  status: MessageV2.ToolPart["state"]["status"]
): PendingShellRuntimeResumeBacking {
  switch (status) {
    case "completed":
    case "error":
      return "terminal_record";
    default:
      return "state_only";
  }
}
