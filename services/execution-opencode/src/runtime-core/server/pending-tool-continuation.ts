import { MessageV2 } from "../session/message-v2.js";
import type { SessionToolContinuationStrategy } from "./session-execution.js";
import {
  buildPendingContinuationAbortDetail,
  buildPendingContinuationCompletionDetail,
  buildPendingContinuationSummary,
  buildPendingContinuationSyntheticErrorDetail,
  truncateExecutionText
} from "./execution-copy.js";
import {
  collectPendingToolRuntimeResumeMetadata,
  resolvePendingToolRuntimeResumeState,
  type PendingToolMetadataSource,
  type PendingToolRuntimeResumeMetadataOptions
} from "./pending-tool-runtime-resume-metadata.js";
import {
  createPendingToolRuntimeResumeResolver,
  type PendingToolRuntimeResumeResolver
} from "./pending-tool-runtime-resume-resolver.js";
import {
  createUnimplementedPendingToolRuntimeResumeHandler,
  type PendingToolRuntimeResumeHandler
} from "./pending-tool-runtime-resume.js";
import {
  createSessionLocalPendingToolRuntimeResumeRecord,
  type SessionLocalPendingToolRuntimeResumeStore
} from "./pending-tool-runtime-resume-session-local.js";
import {
  createCompletedToolPartSeed,
  createErroredToolPartSeed,
  createRunningToolPartSeed
} from "./tool-part-seed.js";

const DEFAULT_DELAY_MS = 15;

type PendingToolContinuationErrorReason = "abort" | "synthetic_error" | "runtime_resume";

export interface PendingToolContinuationInput {
  tool: MessageV2.ToolPart;
  strategy: SessionToolContinuationStrategy;
  startedAt: number;
  signal?: AbortSignal;
  replaceToolPart(
    callID: string,
    part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
  ): Promise<void>;
}

export interface PendingToolContinuationResult {
  summary: string;
  aborted: boolean;
  outcome: "completed" | "error" | "continuing";
}

export interface PendingToolContinuationAdapter {
  continue(input: PendingToolContinuationInput): Promise<PendingToolContinuationResult>;
}

export interface PendingToolContinuationAdapterOptions {
  delayMs?: number;
  pause?(ms: number): Promise<void>;
  runtimeResumeHandler?: PendingToolRuntimeResumeHandler;
  runtimeResumeResolver?: PendingToolRuntimeResumeResolver;
  pendingToolRuntimeResumeStore?: SessionLocalPendingToolRuntimeResumeStore;
}

export function createPendingToolContinuationAdapter(
  options: PendingToolContinuationAdapterOptions = {}
): PendingToolContinuationAdapter {
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const pause = options.pause ?? defaultPause;
  const pendingToolRuntimeResumeStore = options.pendingToolRuntimeResumeStore;
  const runtimeResumeResolver =
    options.runtimeResumeResolver ??
    createPendingToolRuntimeResumeResolver({
      fallbackHandler: options.runtimeResumeHandler ?? createUnimplementedPendingToolRuntimeResumeHandler()
    });

  return {
    async continue(input) {
      const startTime = resolvePendingToolStartTime(input.tool, input.startedAt);

      if (input.tool.state.status === "pending") {
        await input.replaceToolPart(input.tool.callID, createRunningPendingToolPart(input.tool, startTime, input.strategy));
      }

      if (input.strategy === "runtime_resume") {
        persistPendingToolRuntimeRunningRecord(pendingToolRuntimeResumeStore, input.tool, startTime);
      }

      await pause(delayMs);

      const completedAt = Date.now();
      if (input.signal?.aborted) {
        if (input.strategy === "runtime_resume") {
          persistPendingToolRuntimeTerminalRecord(pendingToolRuntimeResumeStore, input.tool, {
            status: "aborted",
            startedAt: startTime,
            completedAt,
            error: `Pending inline tool "${input.tool.tool}" was aborted during resume.`
          });
        }
        await input.replaceToolPart(
          input.tool.callID,
          createErroredPendingToolPart(input.tool, startTime, completedAt, input.strategy, "abort")
        );
        return {
          summary: buildPendingContinuationSummary({
            kind: "tool",
            label: input.tool.tool,
            callID: input.tool.callID,
            outcome: "error",
            detail: buildPendingContinuationAbortDetail("during_resume")
          }),
          aborted: true,
          outcome: "error"
        };
      }

      if (input.strategy === "runtime_resume") {
        const resolution = runtimeResumeResolver.resolve(input.tool);
        const runtimeResumeState = resolvePendingToolRuntimeResumeState(input.tool);
        const resumeResult = await resolution.handler.resume({
          tool: input.tool,
          startedAt: startTime,
          signal: input.signal
        });
        const runtimeStateBacking =
          resumeResult.runtimeStateBacking ?? (resumeResult.outcome === "completed" ? "terminal_record" : undefined);
        const runtimeResolution =
          resumeResult.runtimeResolution ?? (resumeResult.outcome === "completed" ? "terminal_record" : undefined);
        if (resumeResult.outcome === "continuing") {
          await input.replaceToolPart(
            input.tool.callID,
            createRunningPendingToolPart(input.tool, startTime, input.strategy, {
              runtimeResumeMetadata: {
                resolution,
                stateStatus: resumeResult.runtimeStateStatus ?? "continuing",
                backing: runtimeStateBacking,
                runtimeResolution
              }
            })
          );
          return {
            summary: buildPendingContinuationSummary({
              kind: "tool",
              label: input.tool.tool,
              callID: input.tool.callID,
              resolution: runtimeResolution ?? resolution.matchedBy,
              backing: runtimeStateBacking,
              outcome: "continuing",
              handler: resolution.entryName ?? runtimeResumeState?.handler,
              detail: resumeResult.summary
            }),
            aborted: resumeResult.aborted,
            outcome: "continuing"
          };
        }
        const runtimeCompletedAt = resumeResult.completedAt ?? Date.now();
        persistPendingToolRuntimeTerminalResult(
          pendingToolRuntimeResumeStore,
          input.tool,
          startTime,
          runtimeCompletedAt,
          resumeResult
        );
        await input.replaceToolPart(
          input.tool.callID,
          resumeResult.outcome === "completed"
            ? createCompletedPendingToolPart(input.tool, startTime, runtimeCompletedAt, input.strategy, {
                output: resumeResult.output,
                runtimeResumeMetadata: {
                  resolution,
                  stateStatus: resumeResult.runtimeStateStatus ?? "completed",
                  backing: runtimeStateBacking,
                  runtimeResolution
                }
              })
            : createErroredPendingToolPart(input.tool, startTime, runtimeCompletedAt, input.strategy, "runtime_resume", {
                error: resumeResult.error,
                runtimeResumeMetadata: {
                  resolution,
                  stateStatus: resumeResult.runtimeStateStatus ?? "error",
                  backing: runtimeStateBacking,
                  runtimeResolution
                }
              })
        );
        return {
          summary: buildPendingContinuationSummary({
            kind: "tool",
            label: input.tool.tool,
            callID: input.tool.callID,
            resolution: runtimeResolution ?? resolution.matchedBy,
            backing: runtimeStateBacking,
            outcome: resumeResult.outcome,
            handler: resolution.entryName ?? runtimeResumeState?.handler,
            detail: resumeResult.summary
          }),
          aborted: resumeResult.aborted,
          outcome: resumeResult.outcome
        };
      }

      if (input.strategy === "synthetic_error") {
        await input.replaceToolPart(
          input.tool.callID,
          createErroredPendingToolPart(input.tool, startTime, completedAt, input.strategy, "synthetic_error")
        );
        return {
          summary: buildPendingContinuationSummary({
            kind: "tool",
            label: input.tool.tool,
            callID: input.tool.callID,
            outcome: "error",
            detail: buildPendingContinuationSyntheticErrorDetail()
          }),
          aborted: false,
          outcome: "error"
        };
      }

      await input.replaceToolPart(
        input.tool.callID,
        createCompletedPendingToolPart(input.tool, startTime, completedAt, input.strategy)
      );
      return {
        summary: buildPendingContinuationSummary({
          kind: "tool",
          label: input.tool.tool,
          callID: input.tool.callID,
          outcome: "completed",
          detail: buildPendingContinuationCompletionDetail()
        }),
        aborted: false,
        outcome: "completed"
      };
    }
  };
}

export function resolvePendingToolContinuationStrategy(tool: MessageV2.ToolPart): SessionToolContinuationStrategy {
  const strategy =
    tool.metadata?.continuation_strategy ??
    ("metadata" in tool.state ? tool.state.metadata?.continuation_strategy : undefined);

  switch (strategy) {
    case "synthetic_error":
    case "runtime_resume":
      return strategy;
    default:
      return "synthetic_complete";
  }
}

export function resolvePendingToolStartTime(tool: MessageV2.ToolPart, fallbackStartTime: number) {
  return tool.state.status === "running" ? tool.state.time.start : fallbackStartTime;
}

export function createRunningPendingToolPart(
  tool: MessageV2.ToolPart,
  startedAt: number,
  strategy: SessionToolContinuationStrategy,
  options: {
    runtimeResumeMetadata?: PendingToolRuntimeResumeMetadataOptions;
  } = {}
): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return createRunningToolPartSeed({
    callID: tool.callID,
    tool: tool.tool,
    toolInput: tool.state.input,
    startedAt,
    title: "Resumed pending tool",
    metadata: collectPendingToolContinuationMetadata(tool, strategy, {
      stateStatus: strategy === "runtime_resume" ? "continuing" : undefined,
      ...options.runtimeResumeMetadata
    })
  });
}

export function createCompletedPendingToolPart(
  tool: MessageV2.ToolPart,
  startedAt: number,
  completedAt: number,
  strategy: SessionToolContinuationStrategy,
  options: {
    output?: string;
    runtimeResumeMetadata?: PendingToolRuntimeResumeMetadataOptions;
  } = {}
): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return createCompletedToolPartSeed({
    callID: tool.callID,
    tool: tool.tool,
    toolInput: tool.state.input,
    output: options.output ?? buildPendingToolCompletionOutput(tool, strategy),
    title: `Inline tool completed: ${tool.tool}`,
    metadata: collectPendingToolContinuationMetadata(tool, strategy, options.runtimeResumeMetadata),
    startedAt,
    completedAt
  });
}

export function createErroredPendingToolPart(
  tool: MessageV2.ToolPart,
  startedAt: number,
  completedAt: number,
  strategy: SessionToolContinuationStrategy,
  reason: PendingToolContinuationErrorReason,
  options: {
    error?: string;
    runtimeResumeMetadata?: PendingToolRuntimeResumeMetadataOptions;
  } = {}
): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return createErroredToolPartSeed({
    callID: tool.callID,
    tool: tool.tool,
    toolInput: tool.state.input,
    error: options.error ?? buildPendingToolError(tool, reason),
    metadata: collectPendingToolContinuationMetadata(tool, strategy, {
      stateStatus: reason === "abort" ? "aborted" : reason === "runtime_resume" ? "error" : undefined,
      backing: reason === "abort" && strategy === "runtime_resume" ? "terminal_record" : options.runtimeResumeMetadata?.backing,
      ...options.runtimeResumeMetadata
    }),
    startedAt,
    completedAt
  });
}

export function collectPendingToolContinuationMetadata(
  tool: PendingToolMetadataSource,
  strategy: SessionToolContinuationStrategy,
  runtimeResumeMetadata?: PendingToolRuntimeResumeMetadataOptions
) {
  return {
    ...collectPendingToolRuntimeResumeMetadata(tool, strategy, runtimeResumeMetadata),
    continuation_strategy: strategy,
    ...(tool.state.status === "pending" ? { raw: tool.state.raw } : {})
  };
}

function buildPendingToolCompletionOutput(tool: MessageV2.ToolPart, strategy: SessionToolContinuationStrategy) {
  if (tool.state.status === "pending") {
    return [
      `Resumed pending inline tool "${tool.tool}" with strategy "${strategy}".`,
      tool.state.raw ? `Raw: ${truncateExecutionText(tool.state.raw, 240)}` : ""
    ]
      .filter(Boolean)
      .join("\n");
  }

  return `Resumed pending inline tool "${tool.tool}" with strategy "${strategy}".`;
}

function buildPendingToolError(
  tool: MessageV2.ToolPart,
  reason: PendingToolContinuationErrorReason
) {
  switch (reason) {
    case "runtime_resume":
      return `Pending inline tool "${tool.tool}" requires runtime-backed resume but no compatible runtime handler is available.`;
    case "synthetic_error":
      return `Pending inline tool "${tool.tool}" was configured for synthetic error continuation.`;
    default:
      return `Pending inline tool "${tool.tool}" was aborted during resume.`;
  }
}

function defaultPause(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function persistPendingToolRuntimeTerminalResult(
  store: SessionLocalPendingToolRuntimeResumeStore | undefined,
  tool: MessageV2.ToolPart,
  startedAt: number,
  completedAt: number,
  result: {
    outcome: "completed" | "error" | "continuing";
    aborted: boolean;
    output?: string;
    error?: string;
    runtimeStateBacking?: "state_only" | "active_execution" | "runtime_record" | "terminal_record";
    runtimeStateStatus?: "pending" | "continuing" | "completed" | "error" | "aborted";
  }
) {
  if (!store || tool.tool === "bash") {
    return;
  }

  if (result.outcome === "continuing") {
    return;
  }

  if (result.outcome === "completed") {
    persistPendingToolRuntimeTerminalRecord(store, tool, {
      status: "completed",
      startedAt,
      completedAt,
      output: result.output
    });
    return;
  }

  if (result.aborted || result.runtimeStateStatus === "aborted") {
    persistPendingToolRuntimeTerminalRecord(store, tool, {
      status: "aborted",
      startedAt,
      completedAt,
      error: result.error
    });
    return;
  }

  if (result.runtimeStateBacking === "terminal_record") {
    persistPendingToolRuntimeTerminalRecord(store, tool, {
      status: "error",
      startedAt,
      completedAt,
      error: result.error
    });
  }
}

function persistPendingToolRuntimeRunningRecord(
  store: SessionLocalPendingToolRuntimeResumeStore | undefined,
  tool: MessageV2.ToolPart,
  startedAt: number
) {
  if (!store || tool.tool === "bash") {
    return;
  }

  const existing = store.get(tool.callID);
  if (existing && isPendingToolRuntimeTerminalRecord(existing.status)) {
    return;
  }

  store.set(
    createSessionLocalPendingToolRuntimeResumeRecord({
      sessionID: tool.sessionID,
      tool,
      status: "running",
      startedAt
    })
  );
}

function persistPendingToolRuntimeTerminalRecord(
  store: SessionLocalPendingToolRuntimeResumeStore | undefined,
  tool: MessageV2.ToolPart,
  input: {
    status: "completed" | "error" | "aborted";
    startedAt: number;
    completedAt: number;
    output?: string;
    error?: string;
  }
) {
  if (!store || tool.tool === "bash") {
    return;
  }

  store.set(
    createSessionLocalPendingToolRuntimeResumeRecord({
      sessionID: tool.sessionID,
      tool,
      status: input.status,
      startedAt: input.startedAt,
      completedAt: input.completedAt,
      ...(input.output !== undefined ? { output: input.output } : {}),
      ...(input.error !== undefined ? { error: input.error } : {})
    })
  );
}

function isPendingToolRuntimeTerminalRecord(status: "pending" | "running" | "completed" | "error" | "aborted") {
  return status === "completed" || status === "error" || status === "aborted";
}
