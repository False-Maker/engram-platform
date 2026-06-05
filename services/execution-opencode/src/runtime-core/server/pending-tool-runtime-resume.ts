import { MessageV2 } from "../session/message-v2.js";
import { buildPendingToolRuntimeResumeUnimplementedDetail } from "./execution-copy.js";
import type {
  PendingToolRuntimeResumeBacking,
  PendingToolRuntimeResumeResolutionType,
  PendingToolRuntimeResumeState
} from "./pending-tool-runtime-resume-metadata.js";

export interface PendingToolRuntimeResumeInput {
  tool: MessageV2.ToolPart;
  startedAt: number;
  signal?: AbortSignal;
}

export interface PendingToolRuntimeResumeResult {
  summary: string;
  aborted: boolean;
  outcome: "completed" | "error" | "continuing";
  completedAt?: number;
  output?: string;
  error?: string;
  runtimeStateStatus?: PendingToolRuntimeResumeState["status"];
  runtimeStateBacking?: PendingToolRuntimeResumeBacking;
  runtimeResolution?: PendingToolRuntimeResumeResolutionType;
}

export interface PendingToolRuntimeResumeHandler {
  resume(input: PendingToolRuntimeResumeInput): Promise<PendingToolRuntimeResumeResult>;
}

export function createUnimplementedPendingToolRuntimeResumeHandler(): PendingToolRuntimeResumeHandler {
  return {
    async resume(input) {
      return {
        summary: buildPendingToolRuntimeResumeUnimplementedDetail(),
        aborted: false,
        outcome: "error",
        error: `Pending inline tool "${input.tool.tool}" requires runtime-backed resume but no compatible runtime handler is available.`,
        runtimeStateStatus: "error",
        runtimeStateBacking: "state_only"
      };
    }
  };
}
