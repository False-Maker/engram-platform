import { MessageV2 } from "../session/message-v2.js";
import type { SessionToolContinuationStrategy } from "./session-execution.js";
import type { PendingToolRuntimeResumeResolution } from "./pending-tool-runtime-resume-resolver.js";
import { PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY } from "./pending-tool-runtime-resume-resolver.js";
import { resolveSessionLocalPendingToolRuntimeResumeHandlerName } from "./pending-tool-runtime-resume-session-local.js";

export type PendingToolMetadataSource = Pick<MessageV2.ToolPart, "callID" | "tool" | "metadata" | "state">;

export const PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY = "runtime_resume_state";

export type PendingToolRuntimeResumeBacking =
  | "state_only"
  | "active_execution"
  | "runtime_record"
  | "terminal_record";

export type PendingToolRuntimeResumeResolutionType =
  | "active_execution"
  | "terminal_record"
  | "missing_record"
  | "running_record"
  | "pending_record";

export interface PendingToolRuntimeResumeState {
  scope: "session_local";
  kind?: "tool";
  tool: string;
  callID?: string;
  handler: string;
  source: "metadata" | "session_local_default";
  status: "pending" | "continuing" | "completed" | "error" | "aborted";
  matchedBy?: PendingToolRuntimeResumeResolution["matchedBy"];
  entryName?: string;
  backing?: PendingToolRuntimeResumeBacking;
  resolution?: PendingToolRuntimeResumeResolutionType;
}

export interface PendingToolRuntimeResumeMetadataOptions {
  resolution?: PendingToolRuntimeResumeResolution;
  stateStatus?: PendingToolRuntimeResumeState["status"];
  backing?: PendingToolRuntimeResumeBacking;
  runtimeResolution?: PendingToolRuntimeResumeResolutionType;
}

export function resolvePendingToolRuntimeResumeState(tool: PendingToolMetadataSource) {
  const candidate =
    tool.metadata?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY] ??
    ("metadata" in tool.state ? tool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY] : undefined);

  if (!candidate || typeof candidate !== "object") {
    return undefined;
  }

  const value = candidate as Record<string, unknown>;
  if (
    value.scope !== "session_local" ||
    typeof value.tool !== "string" ||
    typeof value.handler !== "string" ||
    (value.source !== "metadata" && value.source !== "session_local_default") ||
    !["pending", "continuing", "completed", "error", "aborted"].includes(String(value.status))
  ) {
    return undefined;
  }

  return {
    scope: "session_local",
    tool: value.tool,
    handler: value.handler,
    source: value.source,
    status: value.status as PendingToolRuntimeResumeState["status"],
    ...(value.kind === "tool" ? { kind: "tool" as const } : {}),
    ...(typeof value.callID === "string" ? { callID: value.callID } : {}),
    ...(typeof value.matchedBy === "string" ? { matchedBy: value.matchedBy as PendingToolRuntimeResumeState["matchedBy"] } : {}),
    ...(typeof value.entryName === "string" ? { entryName: value.entryName } : {}),
    ...(
      typeof value.backing === "string" &&
      ["state_only", "active_execution", "runtime_record", "terminal_record"].includes(value.backing)
        ? { backing: value.backing as PendingToolRuntimeResumeBacking }
        : {}
    ),
    ...(
      typeof value.resolution === "string" &&
      ["active_execution", "terminal_record", "missing_record", "running_record", "pending_record"].includes(value.resolution)
        ? { resolution: value.resolution as PendingToolRuntimeResumeResolutionType }
        : {}
    )
  };
}

export function collectPendingToolRuntimeResumeMetadata(
  tool: PendingToolMetadataSource,
  strategy: SessionToolContinuationStrategy,
  options: PendingToolRuntimeResumeMetadataOptions = {}
) {
  const baseMetadata = {
    ...(tool.metadata ?? {}),
    ...("metadata" in tool.state && tool.state.metadata ? tool.state.metadata : {})
  };

  if (strategy !== "runtime_resume") {
    return baseMetadata;
  }

  const explicitHandlerName = resolvePendingToolRuntimeResumeHandlerName(tool);
  const existingState = resolvePendingToolRuntimeResumeState(tool);
  const sessionLocalHandlerName = resolveSessionLocalPendingToolRuntimeResumeHandlerName(tool.tool);
  const handlerName =
    explicitHandlerName ??
    options.resolution?.entryName ??
    existingState?.handler ??
    sessionLocalHandlerName;

  if (!handlerName) {
    return baseMetadata;
  }

  const source: PendingToolRuntimeResumeState["source"] = existingState?.source === "metadata"
    ? "metadata"
    : existingState?.source === "session_local_default"
      ? "session_local_default"
      : explicitHandlerName
      ? "metadata"
      : "session_local_default";

  return {
    ...baseMetadata,
    [PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY]: handlerName,
    [PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY]: {
      scope: "session_local",
      kind: "tool",
      tool: existingState?.tool ?? tool.tool,
      callID: existingState?.callID ?? tool.callID,
      handler: handlerName,
      source,
      status: options.stateStatus ?? existingState?.status ?? "pending",
      backing: options.backing ?? existingState?.backing ?? inferPendingToolRuntimeResumeBacking(tool.state.status),
      ...(options.resolution?.matchedBy ? { matchedBy: options.resolution.matchedBy } : {}),
      ...(options.resolution?.entryName ? { entryName: options.resolution.entryName } : {}),
      ...(!options.resolution?.entryName && existingState?.entryName ? { entryName: existingState.entryName } : {}),
      ...(!options.resolution?.matchedBy && existingState?.matchedBy ? { matchedBy: existingState.matchedBy } : {}),
      ...(options.runtimeResolution ? { resolution: options.runtimeResolution } : {}),
      ...(!options.runtimeResolution && existingState?.resolution ? { resolution: existingState.resolution } : {})
    } satisfies PendingToolRuntimeResumeState
  };
}

function resolvePendingToolRuntimeResumeHandlerName(tool: PendingToolMetadataSource) {
  const candidate =
    tool.metadata?.[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY] ??
    ("metadata" in tool.state ? tool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY] : undefined);

  return typeof candidate === "string" && candidate.trim().length > 0 ? candidate : undefined;
}

function inferPendingToolRuntimeResumeBacking(
  status: MessageV2.ToolPart["state"]["status"]
): PendingToolRuntimeResumeBacking {
  switch (status) {
    case "completed":
    case "error":
      return "terminal_record";
    default:
      return "state_only";
  }
}
