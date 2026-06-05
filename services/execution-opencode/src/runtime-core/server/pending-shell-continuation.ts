import { MessageV2 } from "../session/message-v2.js";
import {
  createPendingToolContinuationAdapter,
  createCompletedPendingToolPart,
  createErroredPendingToolPart,
  createRunningPendingToolPart,
  resolvePendingToolStartTime,
  type PendingToolContinuationAdapter,
  type PendingToolContinuationResult
} from "./pending-tool-continuation.js";
import {
  buildPendingContinuationAbortDetail,
  buildPendingContinuationSummary
} from "./execution-copy.js";
import type { SessionContinuationItem, SessionToolContinuationStrategy } from "./session-execution.js";
import {
  createUnimplementedPendingShellRuntimeResumeHandler,
  type PendingShellRuntimeResumeHandler,
  type PendingShellRuntimeResumeResult
} from "./pending-shell-runtime-resume.js";
import type { PendingShellRuntimeResumeResolver } from "./pending-shell-runtime-resume-resolver.js";
import { createSessionLocalPendingShellRuntimeResumeResolver } from "./pending-shell-runtime-resume-session-local.js";
import {
  buildPendingShellRuntimeResumeState,
} from "./pending-shell-runtime-resume-state.js";
import { withShellToolPartMetadata } from "./shell-tool-part-metadata.js";

const DEFAULT_DELAY_MS = 15;

export interface PendingShellContinuationInput {
  item: Extract<SessionContinuationItem, { kind: "shell" }>;
  startedAt: number;
  signal?: AbortSignal;
  replaceToolPart(
    callID: string,
    part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
  ): Promise<void>;
}

export type PendingShellContinuationResult = PendingToolContinuationResult;

export interface PendingShellContinuationAdapter {
  continue(input: PendingShellContinuationInput): Promise<PendingShellContinuationResult>;
}

export interface PendingShellContinuationAdapterOptions {
  pendingToolContinuationAdapter?: PendingToolContinuationAdapter;
  runtimeResumeHandler?: PendingShellRuntimeResumeHandler;
  runtimeResumeResolver?: PendingShellRuntimeResumeResolver;
  delayMs?: number;
  pause?(ms: number): Promise<void>;
}

export function createPendingShellContinuationAdapter(
  options: PendingShellContinuationAdapterOptions = {}
): PendingShellContinuationAdapter {
  const pendingToolContinuationAdapter =
    options.pendingToolContinuationAdapter ?? createPendingToolContinuationAdapter();
  const runtimeResumeResolver =
    options.runtimeResumeResolver ??
    createSessionLocalPendingShellRuntimeResumeResolver({
      bashHandler: options.runtimeResumeHandler,
      fallbackHandler: options.runtimeResumeHandler ?? createUnimplementedPendingShellRuntimeResumeHandler()
    });
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const pause = options.pause ?? defaultPause;

  return {
    async continue(input) {
      if (input.item.strategy !== "runtime_resume") {
        return pendingToolContinuationAdapter.continue({
          tool: input.item.tool,
          strategy: input.item.strategy,
          startedAt: input.startedAt,
          signal: input.signal,
          replaceToolPart: input.replaceToolPart
        });
      }

      const startTime = resolvePendingToolStartTime(input.item.tool, input.startedAt);

      if (input.item.tool.state.status === "pending") {
        const runningPart = createRunningPendingShellToolPart(input.item.tool, startTime, input.item.strategy);
        await input.replaceToolPart(
          input.item.tool.callID,
          runningPart
        );
      }

      await pause(delayMs);

      const completedAt = Date.now();
      if (input.signal?.aborted) {
        const abortedPart = createErroredPendingShellToolPart(
          input.item.tool,
          startTime,
          completedAt,
          input.item.strategy,
          "abort",
          {
            shellStateStatus: "aborted",
            runtimeStateStatus: "aborted"
          }
        );
        await input.replaceToolPart(
          input.item.tool.callID,
          abortedPart
        );
        return {
          summary: buildPendingContinuationSummary({
            kind: "shell",
            label: input.item.command ?? input.item.resumeState.command ?? input.item.tool.tool,
            callID: input.item.tool.callID,
            resolution: "abort",
            outcome: "error",
            detail: buildPendingContinuationAbortDetail("during_resume")
          }),
          aborted: true,
          outcome: "error"
        };
      }

      const resolution = runtimeResumeResolver.resolve(input.item);
      const runningResumeState =
        buildPendingShellRuntimeResumeState(input.item.tool, {
          shellStateStatus: "running"
        }) ?? input.item.resumeState;
      const resumeResult = await resolution.handler.resume({
        item: input.item,
        state: runningResumeState,
        startedAt: startTime,
        signal: input.signal
      });
      const runtimeCompletedAt = resumeResult.completedAt ?? Date.now();
      const replacement =
        resumeResult.outcome === "completed"
          ? createCompletedPendingShellToolPart(input.item.tool, startTime, runtimeCompletedAt, input.item.strategy, {
              output: resumeResult.output,
              shellStateStatus:
                resumeResult.shellStateStatus === "aborted" ? "aborted" : "completed",
              runtimeStateStatus:
                resumeResult.runtimeStateStatus === "aborted" ? "aborted" : "completed",
              backing: "terminal_record",
              resolution: toCompletedShellRuntimeResolution(resumeResult.runtimeResolution)
            })
          : createErroredPendingShellToolPart(input.item.tool, startTime, runtimeCompletedAt, input.item.strategy, "runtime_resume", {
              error: resumeResult.error,
              shellStateStatus:
                resumeResult.shellStateStatus === "aborted" ? "aborted" : "error",
              runtimeStateStatus:
                resumeResult.runtimeStateStatus === "aborted" ? "aborted" : "error",
              backing: resumeResult.shellStateBacking,
              resolution: resumeResult.runtimeResolution
            });
      await input.replaceToolPart(
        input.item.tool.callID,
        replacement
      );
      return {
        summary: buildPendingContinuationSummary({
          kind: "shell",
          label: input.item.command ?? input.item.resumeState.command ?? input.item.tool.tool,
          callID: input.item.tool.callID,
          resolution: resumeResult.runtimeResolution,
          outcome: resumeResult.outcome,
          backing: resumeResult.shellStateBacking,
          detail: resumeResult.summary
        }),
        aborted: resumeResult.aborted,
        outcome: resumeResult.outcome
      };
    }
  };
}

export function createAbortedPendingShellToolPart(
  item: Extract<SessionContinuationItem, { kind: "shell" }>,
  abortedAt: number
) {
  return createErroredPendingShellToolPart(
    item.tool,
    resolvePendingToolStartTime(item.tool, abortedAt),
    abortedAt,
    item.strategy,
    "abort",
    {
      shellStateStatus: "aborted",
      runtimeStateStatus: "aborted"
    }
  );
}

export function buildPendingShellAbortRemainingSummary(item: Extract<SessionContinuationItem, { kind: "shell" }>) {
  return buildPendingContinuationSummary({
    kind: "shell",
    label: item.command ?? item.resumeState.command ?? item.tool.tool,
    callID: item.tool.callID,
    resolution: "abort_remaining",
    outcome: "error",
    detail: buildPendingContinuationAbortDetail("before_resume_reached_it")
  });
}

function defaultPause(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function toCompletedShellRuntimeResolution(
  resolution: PendingShellRuntimeResumeResult["runtimeResolution"]
): "active_execution" | "terminal_record" | undefined {
  return resolution === "active_execution" || resolution === "terminal_record" ? resolution : undefined;
}

function createRunningPendingShellToolPart(
  tool: MessageV2.ToolPart,
  startedAt: number,
  strategy: SessionToolContinuationStrategy
) {
  return withShellToolPartMetadata(
    tool,
    strategy,
    createRunningPendingToolPart(tool, startedAt, strategy),
    {
      shellStateStatus: "running",
      runtimeStateStatus: "continuing"
    }
  );
}

function createCompletedPendingShellToolPart(
  tool: MessageV2.ToolPart,
  startedAt: number,
  completedAt: number,
  strategy: SessionToolContinuationStrategy,
  options: {
    output?: string;
    shellStateStatus?: "completed" | "aborted";
    runtimeStateStatus?: "completed" | "aborted";
    backing?: "terminal_record";
    resolution?: "active_execution" | "terminal_record";
  } = {}
) {
  return withShellToolPartMetadata(
    tool,
    strategy,
    createCompletedPendingToolPart(tool, startedAt, completedAt, strategy, {
      output: options.output,
      runtimeResumeMetadata: {
        stateStatus: options.runtimeStateStatus ?? "completed"
      }
    }),
    {
      shellStateStatus: options.shellStateStatus ?? "completed",
      runtimeStateStatus: options.runtimeStateStatus ?? "completed",
      backing: options.backing ?? "terminal_record",
      resolution: options.resolution
    }
  );
}

function createErroredPendingShellToolPart(
  tool: MessageV2.ToolPart,
  startedAt: number,
  completedAt: number,
  strategy: SessionToolContinuationStrategy,
  reason: "abort" | "runtime_resume",
  options: {
    error?: string;
    shellStateStatus?: "error" | "aborted";
    runtimeStateStatus?: "error" | "aborted";
    backing?: "state_only" | "runtime_record" | "active_execution" | "terminal_record";
    resolution?: "active_execution" | "terminal_record" | "missing_record" | "running_record" | "pending_record";
  } = {}
) {
  return withShellToolPartMetadata(
    tool,
    strategy,
    createErroredPendingToolPart(tool, startedAt, completedAt, strategy, reason, {
      error: options.error,
      runtimeResumeMetadata: {
        stateStatus: options.runtimeStateStatus ?? (reason === "abort" ? "aborted" : "error")
      }
    }),
    {
      shellStateStatus: options.shellStateStatus ?? (reason === "abort" ? "aborted" : "error"),
      runtimeStateStatus: options.runtimeStateStatus ?? (reason === "abort" ? "aborted" : "error"),
      backing: options.backing,
      resolution: options.resolution
    }
  );
}
