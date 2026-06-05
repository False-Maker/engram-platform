import { MessageV2 } from "../session/message-v2.js";
import {
  createUnimplementedPendingToolRuntimeResumeHandler,
  type PendingToolRuntimeResumeHandler
} from "./pending-tool-runtime-resume.js";

export const PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY = "runtime_resume_handler";

export interface PendingToolRuntimeResumeResolverEntry {
  name: string;
  handler: PendingToolRuntimeResumeHandler;
  tool?: string;
}

export interface PendingToolRuntimeResumeResolution {
  handler: PendingToolRuntimeResumeHandler;
  matchedBy: "handler_name" | "tool" | "fallback";
  entryName?: string;
}

export interface PendingToolRuntimeResumeResolver {
  resolve(tool: MessageV2.ToolPart): PendingToolRuntimeResumeResolution;
}

export interface PendingToolRuntimeResumeResolverOptions {
  entries?: PendingToolRuntimeResumeResolverEntry[];
  fallbackHandler?: PendingToolRuntimeResumeHandler;
}

export function createPendingToolRuntimeResumeResolver(
  options: PendingToolRuntimeResumeResolverOptions = {}
): PendingToolRuntimeResumeResolver {
  const entries = options.entries ?? [];
  const fallbackHandler = options.fallbackHandler ?? createUnimplementedPendingToolRuntimeResumeHandler();
  const entriesByName = new Map(entries.map((entry) => [entry.name, entry] as const));

  return {
    resolve(tool) {
      const handlerName = resolvePendingToolRuntimeResumeHandlerName(tool);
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

      const toolEntry = entries.find((entry) => entry.tool === tool.tool);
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

export function resolvePendingToolRuntimeResumeHandlerName(tool: MessageV2.ToolPart) {
  const candidate =
    tool.metadata?.[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY] ??
    ("metadata" in tool.state ? tool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY] : undefined);

  return typeof candidate === "string" && candidate.trim().length > 0 ? candidate : undefined;
}
