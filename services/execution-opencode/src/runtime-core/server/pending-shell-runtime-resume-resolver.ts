import { PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY } from "./pending-tool-runtime-resume-resolver.js";
import {
  createUnimplementedPendingShellRuntimeResumeHandler,
  type PendingShellRuntimeResumeHandler
} from "./pending-shell-runtime-resume.js";
import { resolvePendingShellRuntimeResumeState } from "./pending-shell-runtime-resume-state.js";
import type { SessionContinuationItem } from "./session-execution.js";

export interface PendingShellRuntimeResumeResolverEntry {
  name: string;
  handler: PendingShellRuntimeResumeHandler;
  tool?: string;
}

export interface PendingShellRuntimeResumeResolution {
  handler: PendingShellRuntimeResumeHandler;
  matchedBy: "handler_name" | "tool" | "fallback";
  entryName?: string;
}

export interface PendingShellRuntimeResumeResolver {
  resolve(item: Extract<SessionContinuationItem, { kind: "shell" }>): PendingShellRuntimeResumeResolution;
}

export interface PendingShellRuntimeResumeResolverOptions {
  entries?: PendingShellRuntimeResumeResolverEntry[];
  fallbackHandler?: PendingShellRuntimeResumeHandler;
}

export function createPendingShellRuntimeResumeResolver(
  options: PendingShellRuntimeResumeResolverOptions = {}
): PendingShellRuntimeResumeResolver {
  const entries = options.entries ?? [];
  const fallbackHandler = options.fallbackHandler ?? createUnimplementedPendingShellRuntimeResumeHandler();
  const entriesByName = new Map(entries.map((entry) => [entry.name, entry] as const));

  return {
    resolve(item) {
      const handlerName = resolvePendingShellRuntimeResumeHandlerName(item);
      if (handlerName) {
        const namedEntry = entriesByName.get(handlerName);
        if (namedEntry) {
          return {
            handler: namedEntry.handler,
            matchedBy: "handler_name",
            entryName: namedEntry.name
          };
        }
      }

      const toolEntry = entries.find((entry) => entry.tool === item.tool.tool);
      if (toolEntry) {
        return {
          handler: toolEntry.handler,
          matchedBy: "tool",
          entryName: toolEntry.name
        };
      }

      return {
        handler: fallbackHandler,
        matchedBy: "fallback"
      };
    }
  };
}

export function resolvePendingShellRuntimeResumeHandlerName(item: Extract<SessionContinuationItem, { kind: "shell" }>) {
  const stateHandler = item.resumeState.handler ?? resolvePendingShellRuntimeResumeState(item.tool)?.handler;
  if (stateHandler) {
    return stateHandler;
  }

  const metadataHandler =
    item.tool.metadata?.[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY] ??
    ("metadata" in item.tool.state ? item.tool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY] : undefined);

  return typeof metadataHandler === "string" && metadataHandler.trim().length > 0 ? metadataHandler : undefined;
}
