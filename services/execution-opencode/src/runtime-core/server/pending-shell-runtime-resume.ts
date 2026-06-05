import type { SessionContinuationItem } from "./session-execution.js";
import type {
  PendingShellRuntimeResumeBacking,
  PendingShellRuntimeResumeResolution,
  PendingShellRuntimeResumeState
} from "./pending-shell-runtime-resume-state.js";
import { buildPendingShellRuntimeResumeUnimplementedDetail } from "./execution-copy.js";

export interface PendingShellRuntimeResumeInput {
  item: Extract<SessionContinuationItem, { kind: "shell" }>;
  state: PendingShellRuntimeResumeState;
  startedAt: number;
  signal?: AbortSignal;
}

export interface PendingShellRuntimeResumeResult {
  summary: string;
  aborted: boolean;
  outcome: "completed" | "error";
  completedAt?: number;
  output?: string;
  error?: string;
  shellStateStatus?: "completed" | "error" | "aborted";
  runtimeStateStatus?: "completed" | "error" | "aborted";
  shellStateBacking?: PendingShellRuntimeResumeBacking;
  runtimeResolution?: PendingShellRuntimeResumeResolution;
}

export interface PendingShellRuntimeResumeHandler {
  resume(input: PendingShellRuntimeResumeInput): Promise<PendingShellRuntimeResumeResult>;
}

export function createUnimplementedPendingShellRuntimeResumeHandler(): PendingShellRuntimeResumeHandler {
  return {
    async resume(input) {
      const command = input.state.command;
      return {
        summary: buildPendingShellRuntimeResumeUnimplementedDetail("session-local shell"),
        aborted: false,
        outcome: "error",
        error: `No compatible runtime-resume handler is available for pending shell command "${command}".`,
        shellStateStatus: "error",
        runtimeStateStatus: "error",
        shellStateBacking: "state_only",
        runtimeResolution: "missing_record"
      };
    }
  };
}
